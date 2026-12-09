import Serializable from 'scene/Serializable';
import Node from 'scene/Node';
import DynamicSpace from 'rendering/spaces/DynamicSpace';
import MeshComponent from 'scene/components/MeshComponent';
import Light from 'scene/components/Light';
import Camera, { RenderCallback } from 'rendering/camera/Camera';
import Engine from 'engine/Engine';
import Color from 'rendering/Color';
import PerspectiveCamera from './components/PerspectiveCamera';
import DirectionalLight from './lights/DirectionalLight';
import RendererOrganizer from '../rendering/camera/RendererOrganizer';
import CameraComponent from './components/CameraComponent';
import AmbientLight from './lights/AmbientLight';
import ImageBasedLight from './lights/ImageBasedLight';
import RenderingContext from '../rendering/RenderingContext';
import XRCamera from './components/XRCamera';
import Material from '../rendering/materials/Material';
import LegacyImmersiveCamera from './components/LegacyImmersiveCamera';

/**
 * Holds the node tree and the bookkeeping the renderer needs: cameras, lights, and lists of
 * components that have update/render hooks. Each Engine creates one; reach it through
 * `engine.scene` and add content under `scene.root`.
 *
 * A new scene already contains a "Camera" node with a PerspectiveCamera (`defaultCamera`) and a
 * "Light" node with a DirectionalLight (`light`).
 */
class Scene extends Serializable {
	/** Root of the node tree */
	root = new Node();
	dynamicSpace = new DynamicSpace();
	organizer = new RendererOrganizer();
	rendererDamage = -1;
	/**
	 * Camera used for the main render. Its view matrix is overwritten from the camera node's
	 * transform every frame, so move the camera through its component or node instead
	 */
	camera: Camera;
	/** Additional cameras (e.g. render-to-texture), rendered before the main camera in `order` */
	cameras: CameraComponent[] = [];
	/** Component of the main camera. Swapped out while in immersive mode */
	cameraComponent: CameraComponent;
	/** The PerspectiveCamera created with the scene, on the "Camera" node */
	defaultCamera: PerspectiveCamera;
	legacyImmersiveCamera: LegacyImmersiveCamera | null = null;
	xrCamera: XRCamera | null = null;
	lights: Light[] = [];
	ambientLights: AmbientLight[] = [];
	directionalLights: DirectionalLight[] = [];
	imageBasedLights: ImageBasedLight[] = [];
	pointLights: any = []; // TODO
	/** If scene is being started, it is set to true */
	starting = false;
	/** If scene has started, it's set to true */
	started = false;
	startingQueue: any;
	components: any;
	preRenderedComponents: any;
	postRenderedComponents: any;
	updatedComponents: any;
	processPreRenderList: RenderCallback;
	processPostRenderList: RenderCallback;
	/** Node holding the default camera */
	cameraNode: Node;
	/** Node holding the default directional light */
	lightNode: any;
	/** The default DirectionalLight. Disable or remove its node if you want your own lighting only */
	light: any;
	xrFrame?: XRFrame;

	constructor(public engine: Engine) {
		super();
		this.root.scene = this;
		this.startingQueue = []; ///< Starting queue where the components that are still starting can be pushed

		this.components = []; ///< List of all components
		this.preRenderedComponents = []; ///< List of components that have defined onPreRender method
		this.postRenderedComponents = []; ///< List of components that have defined onPostRender method
		this.updatedComponents = []; ///< List of components that have defined onUpdate method

		var scope = this;
		// Pre-render components
		this.processPreRenderList = function(context, camera) {
			for(var i = 0; i < scope.preRenderedComponents.length; ++i) {
				var component = scope.preRenderedComponents[i];
				if (component.node.layer & camera.layerMask) {
					context.modelview.push();
					context.modelview.multiply(component.node.transform.absolute);
					component.onPreRender(context, camera);
					context.modelview.pop();
				}
			}
		}

		// Post-render components
		this.processPostRenderList = function(context, camera) {
			for(var i = 0; i < scope.postRenderedComponents.length; ++i) {
				var component = scope.postRenderedComponents[i];
				if (component.node.layer & camera.layerMask) {
					context.modelview.push();
					context.modelview.multiply(component.node.transform.absolute);
					component.onPostRender(context, camera);
					context.modelview.pop();
				}
			}
		}

		// Create default camera node and add camera component to it
		this.root.name="Root";

		this.cameraNode=new Node("Camera");
		this.defaultCamera=this.cameraNode.addComponent(new PerspectiveCamera());
		this.camera=this.defaultCamera.camera;	///< Main camera used for rendering scene. Beware! This is not camera component meaning that its view matrix gets overwritten by camera component each frame
		this.cameraComponent = this.defaultCamera;
		this.root.addNode(this.cameraNode);

		this.lightNode=new Node("Light");
		this.light=new DirectionalLight();
		this.light.color= new Color(1, 1, 1, 1);
		this.light.intensity = 1.0;
		this.light.setLightDirection(vec3.fromValues(0.9, 1.0, 0.9));
		this.lightNode.addComponent(this.light);
		this.root.addNode(this.lightNode);
	}

	fields(): any {
		return ["root"];
	}

	/**
	 * Starts the scene: calls onLoad on every enabled component, then onStart on each of them,
	 * spread over several frames (about 50 ms of work per slice) to keep the page responsive.
	 * Calls engine.sceneStarted() when done. Called by Engine.run(); not usually called directly.
	 *
	 * Components that are disabled at this point are skipped and will not be started later when
	 * enabled.
	 */
	start(context): any {
		if (this.started || this.starting)
			return;
		this.starting = true;

		var me = this;

		this.root.onEachChildComponent(function(component) {
			if (!component.enabled)
				return;
			if (component.started)
				return;
			component.onLoad(me.engine.assetsManager, me.engine);
		});

		var internalStart = function() {
			me.root.updateChildTransforms();

			me.root.onEachChildComponent(function(component) {
				if (!component.enabled)
					return;
				if (component.started)
					return;
				me.startingQueue.push(component);
			});

			var timer = function() {
				var delay = 50.0;	// Delay 50 milliseconds
				var maximumTime = (new Date()).getTime() + delay;	// Store current time
				while((new Date()).getTime() < maximumTime) {
					if (me.startingQueue.length === 0) {
						me.started = true;
						me.starting = false;
						if (typeof me.engine.sceneStarted === "function"){
							me.engine.sceneStarted();
						}
						return;
					}
					var c = me.startingQueue.shift();
					if (c.started)
						continue;
					c.start(context, me.engine);
					c.started = true;
				}

				setTimeout(timer, 10);
			};
			timer();
		};

		internalStart();
	}

	/**
	 * Calls Component.onEnd(context, engine) for all started components. Called by Engine.stop().
	 * Components that are disabled at this point are skipped.
	 */
	end(context, engine): any {
		if (!this.started)
			return;

		this.root.updateChildTransforms();

		this.root.onEachChildComponent(function(component) {
			if (!component.enabled)
				return;
			if (!component.started)
				return;
			component.onEnd(context, engine);
			component.started = false;
		});

		this.started = false;
	}

	/** Creates the camera uniform blocks for all cameras. Called internally by Engine.initCameras() */
	initCameras(context: RenderingContext, program: WebGLProgram) {
		for (const camera of this.cameras) {
			camera.init(context, program);
		}

		this.defaultCamera.init(context, program);
		this.legacyImmersiveCamera?.init(context, program);
		this.xrCamera?.init(context, program);
	}

	/**
	 * Renders all additional cameras, then the given main camera. Called by the engine's frame
	 * loop; does nothing until the scene has started.
	 * @param camera Main camera component to render with
	 * @param frame Current XR frame, when in a WebXR session
	 */
	render(context: RenderingContext, camera: CameraComponent, frame?: XRFrame) {
		if (!this.started) {
			return;
		}

		// Batch renderers if the space has changed
		if (this.dynamicSpace.damaged !== this.rendererDamage) {
			this.rendererDamage = this.dynamicSpace.damaged;
			this.organizer.batch(this.dynamicSpace.renderers);
		}

		// Render other cameras
		let c: CameraComponent;
		for (let cameraIndex = 0; cameraIndex < this.cameras.length; ++cameraIndex) {
			c = this.cameras[cameraIndex];
			c.render(context, this, this.processPreRenderList, this.processPostRenderList);
		}

		this.xrFrame = frame;
		camera.render(context, this, this.processPreRenderList, this.processPostRenderList);
	}

	/**
	 * Calls onUpdate on every enabled, started component that overrides it (repeating for
	 * components with updatePasses > 1), then recalculates all absolute transforms.
	 * Called by Engine.update().
	 */
	update(engine): any {
		if (!this.started)
			return; // Not started yet

		var passes = 1;	// Number of update passes

		// TODO: Store components with more than 1 update pass and call onUpdate for these separately
		for (var pass = 0; pass < passes; ++pass) {
			for (var i = 0; i < this.updatedComponents.length; ++i) {
				var component = this.updatedComponents[i];
				if (!component.enabled)
					continue;
				if (pass < component.updatePasses && component.started) {
					component.onUpdate(engine, pass);
				}
				if (passes < component.updatePasses)
					passes = component.updatePasses; // Update maximum passes count
			}
		}

		this.root.updateChildTransforms();
	}

	/** @return Materials of every MeshComponent in the scene. Shared materials appear once per mesh */
	getMaterials(): any {
		var result: Material[] = [];

		this.root.onEachChildComponent(
			function(c) {
				if (c instanceof MeshComponent) {
					for (var i in c.mesh.materials)
						result.push(c.mesh.materials[i]);
				}
			}
		);

		return result;
	}

	/**
	 * Calls a method on every component of the given type in the scene, if it has that method.
	 *
	 *     scene.broadcast(MeshRendererComponent, "setTransparency", true);
	 *
	 * @param componentType Component class to match (subclasses match too)
	 * @param method Name of the method to call
	 * @param data Single argument passed to the method (null if omitted)
	 */
	broadcast(componentType, method, data?) {
		data = data || null;

		// Optimization for Light type components
		if (componentType.prototype instanceof Light) {
			var c;
			for (var i=0; i<this.lights.length; i++) {
				c = this.lights[i];
				if (c instanceof componentType && method in c && typeof(c[method]) == 'function') {
					c[method](data);
				}
			}
			return;
		}

		// Generic component broadcast
		this.root.onEachChildComponent(function(c) {
			if (c instanceof componentType && method in c && typeof(c[method]) == 'function') {
				c[method](data);
			}
		});
	}
}

globalThis.Scene = Scene;
export default Scene;
