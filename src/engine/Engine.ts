import FPS from "engine/FPS";
import AssetsManager from "loading/AssetsManager";
import Texture from "rendering/materials/Texture";
import Sampler from "rendering/shaders/Sampler";
import RenderingContext, { type Canvas } from "rendering/RenderingContext";
import Input from "engine/Input";
import FRAK, { FrakCallback, merge } from "Helpers";
import Scene from "scene/Scene";
import XRCamera from "../scene/components/XRCamera";
import Camera from "../rendering/camera/Camera";
import LegacyImmersiveCamera from "../scene/components/LegacyImmersiveCamera";
import pkg from "../../package.json";

type Tonemap = "aces" | null;
type Filtering = 2 | 4 | 8 | 16 | false;

/**
 * Options accepted by the Engine constructor. Every field is optional; omitted fields keep the
 * value listed here. Unknown keys are silently ignored.
 */
const DEFAULT_OPTIONS = {
	/** Anisotropic filtering level for textures (2, 4, 8 or 16), or false to disable */
	anisotropicFiltering: 4 as Filtering,
	/** Enables the FXAA post-process */
	antialias: false,
	/** Prefix prepended to every relative asset path requested through the AssetsManager */
	assetsPath: "",
	/** Internal flag set by captureScreenshot(); there is normally no reason to set it yourself */
	captureScreenshot: false,
	/**
	 * Called when a WebGL2 context cannot be created. Return true to suppress the default red
	 * "WebGL seems to be unavailable" banner. The constructor throws either way.
	 */
	contextErrorCallback: undefined as (() => boolean) | undefined,
	/** Called after the engine has paused itself because the WebGL context was lost */
	contextLostCallback: undefined as (() => void) | undefined,
	/** Attributes passed to canvas.getContext("webgl2", ...) */
	contextOptions: undefined as WebGLContextAttributes | undefined,
	/** Currently unused */
	debug: false,
	/** Frame rate that stopIdle() returns to */
	defaultRequestedFPS: 60.0,
	/** Width and height in pixels of directional light shadow maps */
	directionalShadowResolution: 2048,
	/** Enables the emissive render pass. Turned off automatically if the GPU has too few draw buffers */
	emissiveEnabled: false, // TODO: Remove this for an automatic detection
	/** Uses the legacy ambient lighting pass. Turned off automatically if the GPU has too few draw buffers */
	legacyAmbient: true,
	/** Resolution multiplier for the main camera's render target, relative to the canvas size */
	renderScale: 1.0,
	/** Target frame rate. Frames are skipped to stay at or below this; see startIdle() */
	requestedFPS: 60.0,
	/** Keep rendering while the page is hidden. By default the engine pauses on visibilitychange */
	runInBackground: false,
	/** Only re-render a light's shadow map on frames where its `updateThisFrame` flag is set */
	shadowManualUpdate: false,
	/** Draws an FPS / renderer-count overlay over the canvas */
	showDebug: false,
	/** Currently unused */
	softShadows: false,
	/** Currently unused; SSAO is controlled through the camera pipeline's SSAOPostProcess stage */
	ssao: false,
	/** Tonemapping operator applied to the final image, or null for none */
	tonemap: "aces" as Tonemap,
};
type Options = typeof DEFAULT_OPTIONS;
type XRMode = "ar" | "vr";
type LegacyImmersiveMode = "legacy-ar" | "legacy-vr";
type ImmersiveMode = LegacyImmersiveMode | XRMode;

const [major, minor, patch] = pkg.version.split(".").map(Number);

/**
 * The FRAK engine: owns the WebGL2 context, the scene, the asset managers and the frame loop.
 *
 * Typical usage:
 *
 *     const engine = new Engine("canvas-id", { assetsPath: "assets/" });
 *     const model = engine.assetsManager.addModel("models/building.glb");
 *
 *     engine.assetsManager.load(() => {
 *         engine.scene.root.addNode(model);
 *         engine.scene.cameraComponent.fitNodeToView(model);
 *     });
 *
 *     engine.run();
 *
 * Note that `Scene.start` (and therefore every `Component.onStart`) runs on the first `run()`, so
 * components added before then start together; components added later start immediately.
 */
class Engine {
	/** FRAK version, taken from package.json at build time */
	static readonly majorVersion = major;
	static readonly minorVersion = minor;
	static readonly patchVersion = patch;
	static readonly version = `${major}.${minor}.${patch}`;

	/**
	 * Lists the immersive modes this device can start, best first. Pass one of them to startImmersive().
	 *
	 * Non-legacy modes (`ar`, `vr`) are WebXR; the legacy modes use device orientation events and,
	 * for `legacy-ar`, the rear camera as a background. WebXR detection is currently commented out,
	 * so only `legacy-ar` and `legacy-vr` are ever returned.
	 * Does not prompt for any permissions.
	 * @return Supported modes, empty if none
	 */
	static async getImmersiveSupport(): Promise<ImmersiveMode[]> {
		const modes: ImmersiveMode[] = [];

		/* if (navigator.xr) {
			try {
				if (await navigator.xr.isSessionSupported('immersive-ar')) {
					modes.push('ar');
				}

				if (await navigator.xr.isSessionSupported('immersive-vr')) {
					modes.push('vr');
				}
			} catch (e) {
				// Probably not in HTTPS, ignore, we'll try legacy modes
			}
		}

		if (modes.length) {
			return modes;
		} */

		if (window.hasOwnProperty("ondeviceorientationabsolute") || window.hasOwnProperty("ondeviceorientation")) {
			if (navigator.mediaDevices) {
				const devices = await navigator.mediaDevices.enumerateDevices();
				const cams = devices.filter(d => d.kind === "videoinput");
				if (cams.length > 0) {
					modes.push("legacy-ar");
				}
			}

			modes.push("legacy-vr");

			return modes;
		}

		return [];
	}

	/** @deprecated Whether the requested immersive mode is supported */
	static async isImmersiveSupported(mode: XRMode = "ar") {
		return navigator.xr?.isSessionSupported(`immersive-${mode}`);
	}

	private currentlyUpdating = false;
	private externallyPaused = false;
	private immersiveExitCB?: () => void;
	private immersiveMode: ImmersiveMode | null = null;
	private queuedImmersiveFrame: number | null = null;
	private queuedInlineFrame: number | null = null;
	private stopCamera?: () => void;

	/** Options the engine was created with, merged over the defaults. Some can be changed at runtime (e.g. requestedFPS) */
	options: Options;
	/** Wrapper around the WebGL2 context and canvas */
	context: RenderingContext;
	/** The scene being rendered. Add content under `scene.root` */
	scene: Scene;
	/** Frame rate meter; see `fps.getAverage()` */
	fps: FPS;
	/** True between run() and pause()/stop() */
	running: boolean;
	/** Pointer, wheel and keyboard input, dispatched to Controller components */
	input: Input;
	screenshot: any;
	onScreenshotCaptured: any;
	debugCTX: any;
	debugWidth: any;
	debugFPS: any;
	debugCount: any;
	/** Loads and caches models, textures, shaders and text. See AssetsManager */
	assetsManager: AssetsManager;
	/** Shared 1x1 opaque white texture, useful as a neutral fallback */
	WhiteTexture: Texture;
	WhiteTextureSampler: Sampler;
	DiffuseFallbackSampler: Sampler;
	useUpscaling: any;
	_savedCanvasStyles: any;
	cameraBlockProgram?: WebGLProgram;

	immersiveSession: XRSession | null = null;
	immersiveRefSpace: XRReferenceSpace | null = null;

	/** The FRAK version of this engine instance */
	readonly majorVersion = Engine.majorVersion;

	/**
	 * Creates the rendering context, scene, assets manager and input handling. Does not start
	 * rendering; call run() for that.
	 * @param canvas Canvas element, its ID, or a jQuery object wrapping it
	 * @param [options] Engine options; see DEFAULT_OPTIONS for what each one does
	 * @throws If WebGL2 is not available or the canvas cannot be found
	 */
	constructor(canvas: Canvas, options: Partial<Options> = {}) {
		this.options = merge(DEFAULT_OPTIONS, options);

		this.context = new RenderingContext(
			canvas,
			this,
			this.options.contextOptions,
			this.options.contextErrorCallback,
		);

		this.context.renderScale = this.options.renderScale;

		this.validateOptions(this.context);

		this.scene = new Scene(this);
		this.fps = new FPS();
		this.running = false;
		this.screenshot = false;
		this.onScreenshotCaptured = false;
		this.debugCTX = false;
		this.debugWidth = 256;
		this.debugFPS = [];
		this.debugCount = 24;

		this.assetsManager = new AssetsManager(this.context, this.options.assetsPath);

		// Universal 1x1 opaque white texture
		this.WhiteTexture = new Texture(this.context);
		this.WhiteTexture.name = "WhiteTexture";
		this.WhiteTexture.mipmapped = false;
		this.WhiteTexture.clearImage(this.context, [0xFF, 0xFF, 0xFF, 0xFF]);
		this.WhiteTextureSampler = new Sampler("tex0", this.WhiteTexture);
		this.DiffuseFallbackSampler = new Sampler("diffuse0", this.WhiteTexture);

		document.addEventListener("visibilitychange", FrakCallback(this, this.onVisibilityChange));

		// Register context lost and restored event handlers
		this.context.canvas.addEventListener("webglcontextlost", FrakCallback(this, this.onContextLost), false);
		this.context.canvas.addEventListener("webglcontextrestored", FrakCallback(this, this.onContextRestored), false);

		if (FRAK.fullscreenEnabled) {
			this.useUpscaling = false;
			const fsHandler = FrakCallback(this, this.onFullscreenChange);

			document.addEventListener("fullscreenchange", fsHandler);
			document.addEventListener("webkitfullscreenchange", fsHandler);
			document.addEventListener("mozfullscreenchange", fsHandler);
			document.addEventListener("MSFullscreenChange", fsHandler);
		}

		this.input = new Input(this, this.context.canvas);
	}

	private onExitImmersive() {
		if (this.immersiveMode) {
			this.immersiveSession = null;
			this.immersiveMode = null;
			this.scene.camera = this.scene.defaultCamera.camera;
			this.scene.cameraComponent = this.scene.defaultCamera;
			this.immersiveExitCB?.();
			this.immersiveExitCB = undefined;
			this.stopCamera?.();
			this.stopCamera = undefined;
		}

		if (this.running) {
			this.runWindow();
		}
	}

	private pauseInline() {
		if (this.queuedInlineFrame) {
			window.cancelAnimationFrame(this.queuedInlineFrame);
			this.queuedInlineFrame = null;
		}
	}

	// TODO: Combine the following two functions
	private runWindow() {
		let then = performance.now();
		let lastThen = then;
		const draw = (t: DOMHighResTimeStamp) => {
			this.queuedInlineFrame = window.requestAnimationFrame(draw);

			if (this.currentlyUpdating) {
				return;
			}

			this.currentlyUpdating = true;

			then = this.update(then, t);

			// Update returns a new then value if it updated
			// If it's the same, then our FPS is limited and we skip rendering
			if (then !== lastThen) {
				this.scene.render(this.context, this.scene.cameraComponent);
				lastThen = then;
			}

			this.currentlyUpdating = false;
		};

		if (!this.scene.started) {
			this.scene.start(this.context);
		}

		if (!this.queuedInlineFrame) {
			this.queuedInlineFrame = window.requestAnimationFrame(draw);
		}
	}

	private runXR(session: XRSession) {
		let then = performance.now();
		const draw = (t: DOMHighResTimeStamp, frame: XRFrame) => {
			this.queuedImmersiveFrame = frame.session.requestAnimationFrame(draw);

			if (this.currentlyUpdating) {
				return;
			}

			this.currentlyUpdating = true;

			then = this.update(then, t);

			// We always render in XR mode to avoid motion sickness
			this.scene.render(this.context, this.scene.xrCamera, frame);

			this.currentlyUpdating = false;
		};

		if (!this.scene.started) {
			this.scene.start(this.context);
		}

		this.queuedImmersiveFrame = session.requestAnimationFrame(draw);
	}

	private async startLegacyImmersive(mode: LegacyImmersiveMode = "legacy-ar", _domOverlay?: Element) {
		if (
			window.DeviceOrientationEvent !== undefined &&
			typeof (window.DeviceOrientationEvent as any).requestPermission === "function"
		) {
			try {
				const response = await (window.DeviceOrientationEvent as any).requestPermission();
				if (response !== "granted") {
					console.error("Device orientation permission denied");

					return;
				}
			} catch (e) {
				console.error(`Device orientation permission request failed: ${e}`);

				return;
			}
		}

		if (mode === "legacy-ar") {
			// ask for camera
			if (navigator.mediaDevices?.getUserMedia) {
				try {
					const stream = await navigator.mediaDevices.getUserMedia({
						video: { facingMode: { exact: "environment" } },
						audio: false,
					});

					if (stream.getVideoTracks().length > 0) {
						// this.arCam = stream;
						let camOut = document.createElement("video");

						camOut.setAttribute("autoplay", "true");

						camOut.style.width = "100%";
						camOut.style.height = "100%";
						camOut.style.objectFit = "cover";
						camOut.style.position = "absolute";

						if (this.context.canvas.parentElement) {
							this.context.canvas.parentElement.insertBefore(camOut, this.context.canvas);
						} else {
							document.body.insertBefore(camOut, this.context.canvas);
						}

						camOut.srcObject = stream;

						this.stopCamera = () => {
							stream.getTracks().forEach(track => track.stop());
							camOut.remove();
						};
					}
				} catch (error) {
					console.warn(error);

					// Camera probably denied, fallback to VR
					mode = "legacy-vr";
				}
			}
		}

		if (!this.scene.legacyImmersiveCamera) {
			this.scene.legacyImmersiveCamera = new LegacyImmersiveCamera(new Camera(mat4.create(), mat4.create()));
			this.scene.cameraNode.addComponent(this.scene.legacyImmersiveCamera);
		}

		this.scene.camera = this.scene.legacyImmersiveCamera.camera;
		this.scene.cameraComponent = this.scene.legacyImmersiveCamera;

		this.immersiveMode = mode;

		this.scene.camera.renderStage.generator.setImmersive(mode === "legacy-ar");

		this.runWindow();

		// this.requestFullscreen();
	}

	private async startXR(mode: XRMode = "ar", domOverlay?: Element) {
		const options: XRSessionInit = {
			optionalFeatures: ["local-floor"],
			requiredFeatures: ["local"],
		};

		if (domOverlay) {
			options.domOverlay = { root: domOverlay };
			options.optionalFeatures.push("dom-overlay");
		}

		let err = "No XR support";

		try {
			this.immersiveSession = await navigator.xr?.requestSession(
				`immersive-${mode}`,
				options,
			);
		} catch (e) {
			err = e;
			this.immersiveSession = null;
		}

		if (!this.immersiveSession) {
			console.error(`Failed to start immersive session: ${err}`);

			return;
		}

		if (!this.scene.xrCamera) {
			this.scene.xrCamera = new XRCamera(new Camera(mat4.create(), mat4.create()));
			this.scene.cameraNode.addComponent(this.scene.xrCamera);
		}

		this.scene.camera = this.scene.xrCamera.camera;
		this.scene.cameraComponent = this.scene.xrCamera;

		this.immersiveMode = mode;
		this.immersiveSession.addEventListener("end", this.onExitImmersive.bind(this));

		this.scene.camera.renderStage.generator.setImmersive(mode === "ar");

		await this.immersiveSession.updateRenderState({
			baseLayer: new XRWebGLLayer(this.immersiveSession, this.context.gl),
		});

		if (this.immersiveSession.enabledFeatures?.includes("local-floor")) {
			this.immersiveRefSpace = await this.immersiveSession.requestReferenceSpace("local-floor");
		} else {
			this.immersiveRefSpace = await this.immersiveSession.requestReferenceSpace("local");

			// No local-floor means we're probably running on a phone, so let's guess an average phone holding height
			this.scene.xrCamera.yOffset = 1.5;
		}

		this.runXR(this.immersiveSession);
	}

	/** Handler for `webglcontextlost`: pauses the engine and calls options.contextLostCallback */
	onContextLost(event) {
		console.log("FRAK: Rendering context lost");
		event.preventDefault();
		this.pause();

		this.options.contextLostCallback?.();
	}

	/** Handler for `webglcontextrestored`: recreates GL resources and resumes rendering */
	onContextRestored(event) {
		console.log("FRAK: Rendering context restored");
		this.context.engine = this;
		this.context.restore();
		this.run();
	}

	/**
	 * Handler for `visibilitychange`: pauses while the page is hidden and resumes when it is shown
	 * again, unless options.runInBackground is set. An engine that was already paused when the page
	 * was hidden stays paused.
	 */
	onVisibilityChange() {
		if (!this.options.runInBackground) {
			if (document.hidden) {
				if (!this.running) {
					this.externallyPaused = true;

					return;
				}

				this.pause();
			} else {
				if (this.externallyPaused) {
					this.externallyPaused = false;

					return;
				}

				this.run();
			}
		}
	}

	/**
	 * Handler for the fullscreen change events: stretches the canvas over the screen on enter and
	 * restores its previous styles and size on exit. Also exits legacy immersive mode on exit.
	 */
	onFullscreenChange() {
		const canvas = this.context.canvas;
		if (FRAK.isFullscreen()) {
			// Save original canvas state
			this._savedCanvasStyles = {
				position: canvas.style.position,
				left: canvas.style.left,
				right: canvas.style.right,
				top: canvas.style.top,
				bottom: canvas.style.bottom,
				width: canvas.style.width,
				height: canvas.style.height,
				canvasWidth: canvas.getAttribute("width"),
				canvasHeight: canvas.getAttribute("height"),
			};

			// Stretch canvas to fill the entire screen
			canvas.style.position = "absolute";
			canvas.style.left = "0";
			canvas.style.right = "0";
			canvas.style.top = "0";
			canvas.style.bottom = "0";
			canvas.style.width = "100%";
			canvas.style.height = "100%";

			setTimeout(() => {
				// Set aspect ratio
				if (!this.useUpscaling) {
					// If not using upscaling then resize the RenderTarget
					const width = canvas.clientWidth;
					const height = Math.max(1, canvas.clientHeight);

					canvas.setAttribute("width", `${width}`);
					canvas.setAttribute("height", `${height}`);
				}
			}, 2000 / this.options.requestedFPS);
		} else {
			if (this._savedCanvasStyles) {
				// Restore canvas size and aspect ratio for perspective cameras
				canvas.style.position = this._savedCanvasStyles.position;
				canvas.style.left = this._savedCanvasStyles.left;
				canvas.style.right = this._savedCanvasStyles.right;
				canvas.style.top = this._savedCanvasStyles.top;
				canvas.style.bottom = this._savedCanvasStyles.bottom;
				canvas.style.width = this._savedCanvasStyles.width;
				canvas.style.height = this._savedCanvasStyles.height;

				// If not using upscaling then resize the RenderTarget
				if (!this.useUpscaling) {
					canvas.setAttribute("width", this._savedCanvasStyles.canvasWidth);
					canvas.setAttribute("height", this._savedCanvasStyles.canvasHeight);
				}

				delete this._savedCanvasStyles;
			}

			if (this.immersiveMode?.startsWith("legacy")) {
				void this.exitImmersive();
			}
		}
	}

	/**
	 * Creates the camera uniform blocks for every camera in the scene. Called internally once a
	 * shader exposing the Camera block has been linked; not intended to be called by users.
	 */
	initCameras(program: WebGLProgram) {
		this.cameraBlockProgram = program;
		this.scene.initCameras(this.context, program);
	}

	/**
	 * Starts (or resumes) the frame loop and input handling. The first call also starts the scene,
	 * which calls onLoad/onStart on all components. Frames are driven by requestAnimationFrame and
	 * throttled to options.requestedFPS (60 by default). Does nothing if already running.
	 */
	run() {
		if (this.running) {
			return;
		}

		this.running = true;

		this.input.start();
		this.runWindow();
	}

	/**
	 * Switches rendering to an immersive camera. Call Engine.getImmersiveSupport() first to find a
	 * mode this device supports.
	 * @param cb Called when immersive mode ends, including when it fails to start
	 * @param mode Mode to start
	 * @param domOverlay Element to show over the scene (WebXR `dom-overlay`, ignored in legacy modes)
	 */
	async startImmersive(cb?: () => void, mode: ImmersiveMode = "ar", domOverlay?: Element) {
		this.pauseInline();

		// So the callback gets called even when we fail to start immersive mode
		this.immersiveExitCB = cb;

		if (!mode.startsWith("legacy")) {
			if (!navigator.xr) {
				console.error("XR is not supported in this browser, did you forget to call Engine.getImmersiveSupport()?");

				this.onExitImmersive();

				return;
			}

			await this.startXR(mode as XRMode, domOverlay);
		} else {
			await this.startLegacyImmersive(mode as LegacyImmersiveMode, domOverlay);
		}

		if (!this.immersiveMode) {
			console.error("Failed to start immersive session");

			this.onExitImmersive();
		}
	}

	/** Exits immersive mode and returns to the default camera. Safe to call when not immersive */
	async exitImmersive() {
		await this.immersiveSession?.end();
		this.onExitImmersive(); // For legacy immersive sessions, where end event is not fired
	}

	/**
	 * Called once the scene has finished starting, i.e. after every queued component's onStart has
	 * run. Does nothing by default; assign a function to get notified:
	 *
	 *     engine.sceneStarted = () => hideSpinner();
	 *
	 * XXX: It would probably make more sense to have this callback in the Scene class.
	 */
	// eslint-disable-next-line class-methods-use-this
	sceneStarted() { }

	/**
	 * Pauses the engine, removes all input listeners and ends the scene, calling
	 * Component.onEnd(context, engine) on every started component. A later run() starts the scene
	 * again from scratch (onLoad/onStart are called again).
	 */
	stop() {
		this.running = false;
		this.pause();
		this.input.stop();

		if (this.scene.started) {
			this.scene.end(this.context, this);
		}
	}

	/**
	 * Stops the frame loop and pointer input without ending the scene; run() resumes where it left
	 * off. Also ends any immersive session.
	 */
	pause() {
		this.running = false;
		void this.immersiveSession?.end();
		this.onExitImmersive();
		this.pauseInline();
		this.input.pause();
	}

	/** Calls run() if paused, pause() if running */
	togglePause() {
		if (!this.running) {
			this.run();
		} else {
			this.pause();
		}
	}

	/**
	 * Requests fullscreen for the canvas. Must be called from a user gesture handler.
	 * @param useUpscaling If true, keep the canvas resolution and let CSS stretch it;
	 *                     otherwise the canvas is resized to the screen
	 */
	requestFullscreen(useUpscaling?) {
		if (!FRAK.fullscreenEnabled) {
			console.warn("FRAK: Fullscreen API is disabled in this browser.");

			return;
		}

		this.useUpscaling = useUpscaling;
		FRAK.requestFullscreen(this.context.canvas);
	}

	/** Requests engine to exit fullscreen */
	// eslint-disable-next-line class-methods-use-this
	exitFullscreen() {
		if (!FRAK.fullscreenEnabled) {
			console.warn("FRAK: Fullscreen API is disabled in this browser.");

			return;
		}

		FRAK.exitFullscreen();
	}

	/**
	 * Lowers the frame rate to save power, e.g. while the user is not interacting. Updates and
	 * rendering both run at this rate. Undo with stopIdle().
	 * @param fps Frame rate to idle at
	 */
	startIdle(fps = 1.0) {
		this.options.requestedFPS = fps;
	}

	/** Returns to options.defaultRequestedFPS after startIdle() */
	stopIdle() {
		this.options.requestedFPS = this.options.defaultRequestedFPS;
	}

	/**
	 * Runs one update step (input, components' onUpdate, transforms) if enough time has passed for
	 * options.requestedFPS. Rendering is done by the caller. Used by the frame loop; not usually
	 * called directly.
	 * @param then Timestamp of the last update
	 * @param now Current timestamp
	 * @return The new `then`; equal to the given one if the update was skipped
	 */
	update(then: DOMHighResTimeStamp, now: DOMHighResTimeStamp): DOMHighResTimeStamp {
		let delta = now - then;
		let interval = 1000 / this.options.requestedFPS;
		if (delta > interval) {
			then = now - (delta % interval);

			this.context.engine = this;
			this.input.update();
			this.scene.update(this);
			this.fps.measure();

			if (this.options.captureScreenshot) {
				this._captureScreenshot();
			}

			if (this.options.showDebug) {
				this.renderDebugInfo();
			}
		}

		return then;
	}

	/** Turns off options the GPU cannot support (based on MAX_DRAW_BUFFERS), with a warning */
	validateOptions(context: RenderingContext) {
		const gl = context.gl;
		const maxBuffers = gl.getParameter(gl.MAX_DRAW_BUFFERS);
		if (maxBuffers < 4) {
			if (this.options.emissiveEnabled) {
				console.warn("FRAK: Emissive rendering is not supported by this browser.");
				this.options.emissiveEnabled = false;
			}

			if (this.options.legacyAmbient) {
				console.warn("FRAK: Legacy ambient rendering is not supported by this browser.");
				this.options.legacyAmbient = false;
			}
		} else if (maxBuffers < 5 && this.options.legacyAmbient && this.options.emissiveEnabled) {
			console.warn("FRAK: Emissive rendering is not supported by this browser.");
			this.options.emissiveEnabled = false;
		}
	}

	/** @deprecated No-op, kept for backwards compatibility. Cameras follow the canvas size automatically */
	// eslint-disable-next-line class-methods-use-this
	resize() {
		// Legacy
	}

	/** Logs the number of visible opaque and transparent renderers to the console */
	stats() {
		if (!this.scene) {
			return;
		}

		const organizer = this.scene.organizer;

		console.log("=============== Statistics =====================");
		console.log(`  Visible renderers (opaque/transparent): ${organizer.opaqueRenderers.count}/${organizer.transparentRenderers.count}`);
		console.log("================================================");
	}

	/** Draws the options.showDebug overlay. Called by update() */
	renderDebugInfo() {
		const organizer = this.scene.organizer;

		if (!this.debugCTX) {
			const canvas = document.createElement("canvas");

			canvas.width = this.debugWidth;
			canvas.height = this.debugWidth / 2;

			canvas.style.position = "absolute";
			canvas.style.top = "0";
			canvas.style.zIndex = "100";
			canvas.style.backgroundColor = "rgba(0, 0, 0, 0.5)";

			const parent = this.context.canvas.parentNode;

			parent.insertBefore(canvas, parent.firstChild);

			this.debugCTX = canvas.getContext("2d");
		}

		if (this.debugCTX && this.debugCount < 1) {
			const ctx = this.debugCTX;

			ctx.clearRect(0, 0, this.debugWidth, this.debugWidth / 2);
			ctx.font = "Normal 20px Arial";
			ctx.fillStyle = "rgba(240,240,240,0.75)";
			ctx.fillText("FPS: " + this.fps.getAverage().toFixed(2), 10, 20);
			ctx.font = "Normal 12px Arial";
			ctx.fillText("Renderers (opaque / transparent): " + organizer.opaqueRenderers.count + " / " + organizer.transparentRenderers.count, 10, 60);

			ctx.fillText("RequestedFPS: " + this.options.requestedFPS, this.debugWidth / 2, 45);

			const gl = this.context.gl;
			const renderer = gl.getParameter(gl.RENDERER);

			ctx.fillText(renderer, 10, 105);
			this.debugFPS.push(this.fps.getAverage().toFixed(2));

			if (this.debugFPS.length > 60) {
				this.debugFPS.shift();
			}

			const x = this.debugWidth / 2;
			const y = 25;

			for (let i = 0; i < this.debugFPS.length; i++) {
				if (this.debugFPS[i] < 20) {
					ctx.fillStyle = "#FF0000";
				} else if (this.debugFPS[i] < 30) {
					ctx.fillStyle = "#f6921e";
				} else {
					ctx.fillStyle = "#00FF00";
				}

				ctx.fillRect(x + (i * 2), y - (this.debugFPS[i] / 60) * 20, 2, 2);
			}

			this.debugCount = Math.max(3, Math.floor(this.fps.getAverage() / 2));
		}

		this.debugCount--;
	}

	/** Grabs the canvas contents for a pending captureScreenshot() request */
	_captureScreenshot() {
		const shot = (this.context.gl.canvas as HTMLCanvasElement).toDataURL();
		if (shot && this.onScreenshotCaptured) {
			this.options.captureScreenshot = false;
			this.onScreenshotCaptured(shot);
		}
	}

	/**
	 * Captures the canvas as a PNG data URL on the next update and passes it to the callback.
	 * Requires the context to be created with `contextOptions: { preserveDrawingBuffer: true }`,
	 * otherwise the image may come out blank.
	 * @param callback Receives the data URL
	 */
	captureScreenshot(callback: (dataUrl: string) => void) {
		if (typeof callback === "function") {
			this.options.captureScreenshot = true;
			this.onScreenshotCaptured = callback;
		}
	}
}

globalThis.Engine = Engine;
export default Engine;
