import Manager from 'loading/Manager';
import ShadersManager from 'loading/ShadersManager';
import TexturesManager from 'loading/TexturesManager';
import ModelDescriptor from 'scene/descriptors/ModelDescriptor';
import Node from 'scene/Node';
import ModelLoaderGLTF from 'loading/ModelLoaderGLTF';
import ModelLoaderJSON from 'loading/ModelLoaderJSON';
import ModelLoader from 'loading/ModelLoader';
import ThreadedDataParser from 'loading/ThreadedDataParser';
import type AssetServer from 'loading/AssetServer';

type Loader = (manager: ModelsManager, descriptor: ModelDescriptor, resource: Node, data: ArrayBuffer) => Promise<void>;

/**
 * Loads models together with their shaders and textures. Supports glTF (.gltf/.glb), the legacy
 * FRAK JSON format and the legacy binary .data format; add formats with registerLoader().
 * Usually used through AssetsManager.addModel().
 */
class ModelsManager extends Manager<ModelDescriptor, Node> {
	private readonly loaders: Map<string, Loader> = new Map();

	shadersManager: ShadersManager;
	texturesManager: TexturesManager;

	constructor(
		context: RenderingContext,
		assetsPath: string,
		shadersManager?: ShadersManager,
		texturesManager?: TexturesManager,
		assetServer?: AssetServer,
	) {
		super(assetsPath, assetServer);

		this.shadersManager = shadersManager ?? new ShadersManager(context, undefined, this.assetServer);
		this.texturesManager = texturesManager ?? new TexturesManager(context, undefined, this.assetServer);

		const loadGLTF = async (
			manager: ModelsManager,
			descriptor: ModelDescriptor,
			resource: Node,
			data: ArrayBuffer,
		) => {
			const loader = new ModelLoaderGLTF(
				descriptor,
				manager.shadersManager,
				manager.texturesManager,
				manager.assetServer,
			);

			await loader.load(resource, data);
		};

		// TODO: Separate extension and format
		this.registerLoader('gltf', loadGLTF);
		this.registerLoader('glb', loadGLTF);
		this.registerLoader(
			'json',
			async (
				manager: ModelsManager,
				descriptor: ModelDescriptor,
				resource: Node,
				data: ArrayBuffer,
			) => {
				const loader = new ModelLoaderJSON(descriptor, manager.shadersManager, manager.texturesManager);

				await loader.load(resource, data);
			},
		);

		this.registerLoader(
			'binary',
			async (
				manager: ModelsManager,
				descriptor: ModelDescriptor,
				resource: Node,
				data: ArrayBuffer,
			) => {
				const parsedData = await new Promise((resolve, reject) => {
					const parser = this.createParser(
						data,
						resolve,
						() => reject(descriptor),
						null,
						resource,
					);

					parser.parse();
				});

				const loader = new ModelLoader(descriptor, manager.shadersManager, manager.texturesManager);

				await loader.load(resource, parsedData);
			},
		);
	}

	/** This function can be overridden to provide alternative parser instances */
	// eslint-disable-next-line @typescript-eslint/class-methods-use-this
	protected createParser(data, cbOnComplete, cbOnError, cbOnProgress, userdata?) {
		return new ThreadedDataParser(data, cbOnComplete, cbOnError, cbOnProgress, userdata);
	}

	/**
	 * Queues a model. See AssetsManager.addModel().
	 * @param source Path or URL, relative paths are prefixed with the assets path
	 * @param format Format name, or 'auto' to use the file extension
	 * @return Node that the loaded model is added under
	 */
	add(source, format?): any {
		source = this.sourceCallback(source);

		return this.addDescriptor(new ModelDescriptor(source, format));
	}

	// eslint-disable-next-line @typescript-eslint/class-methods-use-this
	createResource() {
		return new Node();
	}

	/** Gets loading progress. The progress per resource also depends on progress of
		shaders and textures manager used by models manager.
		@return Current loading progress from 0 to 1 */
	override getProgress(): number {
		let progress = super.getProgress();
		if (progress >= 1.0) {
			return progress;
		}

		return progress +
			((this.texturesManager.getProgress() + this.shadersManager.getProgress()) / 2.0 / this.getTotalItems());
	}

	/**
	 * Loads all queued models, then the shaders and textures they requested.
	 * Note: the callback runs when the models themselves are done, before their textures and
	 * shaders; await the returned promise, or use AssetsManager.load(), to wait for everything.
	 * @param callback Called once the queued models are loaded
	 * @param progressCallback Called when progress of this manager has changed
	 */
	async load(callback?, progressCallback?) {
		await super.load(callback, progressCallback);

		await this.shadersManager.load();
		await this.texturesManager.load();
	}

	async loadResource(modelDescriptor: ModelDescriptor, resource: Node) {
		const descriptor = this.descriptorCallback(modelDescriptor);

		try {
			const format = modelDescriptor.getFormat();

			if (this.loaders.has(format)) {
				const asset = await this.assetServer.load(descriptor.getFullPath());
				const data = await asset.arrayBuffer();
				const loader = this.loaders.get(format);

				await loader(this, descriptor, resource, data);

				return [descriptor, resource] as [ModelDescriptor, Node];
			} else {
				throw new Error(`No loader for format: ${format}`);
			}
		} catch (e) {
			throw descriptor;
		}
	}

	/**
	 * Registers a loader for a model format, replacing any existing one. With format 'auto' the
	 * format is the file extension, so register under the extension to support new file types.
	 * @param format Format name / file extension, without the dot
	 * @param loader Fills `resource` (a Node) from the file's bytes
	 */
	registerLoader(format: string, loader: Loader) {
		this.loaders.set(format, loader);
	}
}

globalThis.ModelsManager = ModelsManager;
export default ModelsManager;
