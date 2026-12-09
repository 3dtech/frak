import ShadersManager from "loading/ShadersManager";
import TexturesManager from "loading/TexturesManager";
import ModelsManager from "loading/ModelsManager";
import TextManager from "loading/TextManager";
import type Shader from "../rendering/shaders/Shader";
import AssetServer from "loading/AssetServer";

/**
 * Front door for loading assets. Groups the shader, texture, model and text managers, and
 * reports completion across all of them (including textures and shaders that models pull in).
 * Every Engine has one as `engine.assetsManager`.
 *
 *     const model = engine.assetsManager.addModel("models/building.glb");
 *     const logo = engine.assetsManager.addTexture("textures/logo.png");
 *
 *     engine.assetsManager.load(() => {
 *         // model and logo are filled in now
 *         engine.scene.root.addNode(model);
 *     }, progress => updateProgressBar(progress));
 *
 * `add...()` returns the resource object right away; it is empty until loaded. Requests are
 * cached by path, so adding the same model twice returns the same Node: use
 * `model.instantiate()` to place it more than once.
 *
 * Relative paths are prefixed with the engine's `assetsPath` option. Paths with a URI scheme
 * are resolved through `assetServer`; register a reader there to load from custom sources.
 */
class AssetsManager {
	managers: any;
	assetsPath: any;
	assetServer: AssetServer;
	loadingCount: any;
	loadedCallbacks: any;
	shadersManager: ShadersManager;
	texturesManager: any;
	modelsManager: ModelsManager;
	textManager: any;

	/**
	 * @param renderingContext Instance of RenderingContext
	 * @param assetsPath Prefix for relative asset paths
	 */
	constructor(renderingContext, assetsPath) {
		this.managers = [];
		this.assetsPath = assetsPath;
		this.assetServer = new AssetServer();

		let me = this;

		this.loadingCount = 0;
		this.loadedCallbacks = [];
		let addManager = function(manager) {
			manager.onAddToQueue = function(descriptor) {
				me.loadingCount++;
			};

			manager.onLoaded = function(descriptor) {
				me.loadingCount--;

				if (me.loadingCount <= 0) {
					let callbacks = me.loadedCallbacks.slice(0);

					me.loadedCallbacks = [];

					for (let i = 0; i < callbacks.length; i++) {
						let c = callbacks[i];

						c();
					}
				}
			};

			me.managers.push(manager);
		};

		addManager(this.shadersManager = new ShadersManager(renderingContext, this.assetsPath, this.assetServer));
		addManager(this.texturesManager = new TexturesManager(renderingContext, this.assetsPath, this.assetServer));
		addManager(this.modelsManager = new ModelsManager(
			renderingContext,
			this.assetsPath,
			this.shadersManager,
			this.texturesManager,
			this.assetServer,
		));

		addManager(this.textManager = new TextManager(this.assetsPath, this.assetServer));
	}

	/**
	 * Queues a 2D texture (any image format the browser decodes).
	 * @param source Path or URL of the image
	 * @return Texture, empty until loaded
	 */
	addTexture(source): any {
		return this.texturesManager.add(source);
	}

	/**
	 * Queues a model. Its materials' textures and shaders are queued automatically.
	 * @param source Path or URL of the model
	 * @param format 'gltf', 'glb', 'json', 'binary' (legacy .data) or 'auto' (default), which picks
	 *               the format from the file extension. Pass it explicitly for URLs without one
	 * @return Node that the model's node tree is added under once loaded. Shared between all
	 *         requests for the same source; use instantiate() for copies
	 */
	addModel(source, format?): any {
		return this.modelsManager.add(source, format);
	}

	/**
	 * Queues a GLSL shader loaded from `<source>.vert` and `<source>.frag`. Built-in shaders
	 * (e.g. "shaders/pbr") are taken from the bundle instead of fetched.
	 * @param source Path to the shader files without extension
	 * @param definitions #define lines to compile with, e.g. ["DEPTH", "MAX_LIGHTS 4"]
	 * @return Shader, empty until loaded
	 */
	addShaderSource(source, definitions?): any {
		return this.shadersManager.addSource(source, definitions);
	}

	/**
	 * Queues a GLSL shader from separate vertex and fragment files.
	 * @param vertexSource Path to the vertex shader, with extension
	 * @param fragmentSource Path to the fragment shader, with extension
	 * @param definitions #define lines to compile with
	 * @return Shader, empty until loaded
	 */
	addShader(vertexSource, fragmentSource, definitions?): Shader {
		return this.shadersManager.add(vertexSource, fragmentSource, definitions);
	}

	/**
	 * Queues a text file.
	 * @param source Path or URL
	 * @return Object whose `data` holds the text once loaded (false until then)
	 */
	addText(source): any {
		return this.textManager.add(source);
	}

	/** @return True if any manager has queued or loading items */
	hasItemsInQueue(): any {
		for (let m in this.managers) {
			if (this.managers[m].getWaitingItems() > 0) { return true; }
		}

		return false;
	}

	/**
	 * Starts loading everything queued so far. If nothing is queued, the callback runs
	 * synchronously. Can be called again while loading; all pending callbacks run once
	 * everything, including assets queued later, has finished.
	 *
	 * Failed assets are logged and do not prevent the callback. The callback only means the data
	 * is loaded: components using it have not necessarily started yet.
	 * @param callback Called once all queued assets have loaded or failed
	 * @param progressCallback Called with overall progress from 0 to 1 as assets finish
	 */
	load(callback?, progressCallback?): any {
		let me = this;

		if (callback) {
			this.loadedCallbacks.push(callback);
		}

		if (!this.hasItemsInQueue()) {
			let callbacks = this.loadedCallbacks.slice(0);

			this.loadedCallbacks = [];

			for (let j = 0; j < callbacks.length; j++) {
				callbacks[j]();
			}

			return;
		}

		function onProgress() {
			if (!progressCallback) { return; }

			let progress = 0.0;
			for (let i = 0; i < me.managers.length; i++) {
				if (me.managers[i]) {
					progress += me.managers[i].getProgress();
				} else { progress += 1.0; }
			}

			progressCallback(progress / me.managers.length);
		}

		for (let m = 0; m < this.managers.length; m++) {
			this.managers[m].load(function() {}, onProgress);
		}
	}
}

globalThis.AssetsManager = AssetsManager;
export default AssetsManager;
