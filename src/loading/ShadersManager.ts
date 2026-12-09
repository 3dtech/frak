import Manager from 'loading/Manager';
import TextManager from 'loading/TextManager';
import ShaderDescriptor from 'scene/descriptors/ShaderDescriptor';
import Shader from 'rendering/shaders/Shader';
import BuiltInShaders from 'rendering/shaders/BuiltInShaders';
import type AssetServer from 'loading/AssetServer';

/**
 * Loads shaders. Usually used through AssetsManager.addShader()/addShaderSource().
 *
 * Shaders bundled with the engine (assets/shaders, built by build-shaders.mjs) are taken from
 * memory; anything else is fetched relative to the assets path.
 */
class ShadersManager extends Manager<ShaderDescriptor, Shader> {
	context: any;
	builtin: any;
	shaderBundle: any;
	textManager: any;
	aliases: any;

	/**
	 * Constructor
	 * @param renderingContext Instance of RenderingContext
	 * @param assetsPath Default search path for any assets requested
	 * @param assetServer Server used to read asset data
	 */
	constructor(context, assetsPath?, assetServer?: AssetServer) {
		super(assetsPath, assetServer);
		this.sourceCallback = function(source) {
			return source;
		};
		this.context = context;
		this.builtin = {};

		this.shaderBundle = 'webgl2';
		if (BuiltInShaders && this.shaderBundle in BuiltInShaders) {
			this.builtin = BuiltInShaders[this.shaderBundle];
		}
		this.setAliases();

		this.textManager = new TextManager(undefined, this.assetServer);
	}

	/** Sets up legacy shader names that map to current built-in shaders */
	setAliases(): any {
		this.aliases = {
			'lines': ['shaders/lines', 'shaders/lines'],

			// Legacy
			'diffuse': ['shaders/mesh', 'shaders/pbr'],
			'transparent': ['shaders/mesh', 'shaders/pbr'],
			'shaders/webgl2/diffuse': ['shaders/mesh', 'shaders/pbr'],
			'shaders/webgl2/transparent': ['shaders/mesh', 'shaders/pbr'],
		};
	}

	/** @return Path of a shader in the legacy webgl2 bundle */
	bundle(shaderName): any {
		return `shaders/webgl2/${shaderName}`;
	}

	/**
	 * @param name Snippet name without the "shaders/" prefix, e.g. "snippets/pbr.glsl"
	 * @return Source of a built-in GLSL snippet
	 */
	getSnippet(name: string): string {
		return BuiltInShaders['snippets'][`shaders/${name}`];
	}

	/** Queues a shader from separate vertex and fragment files. See AssetsManager.addShader() */
	add(vertexSource, fragmentSource, definitions?): Shader {
		vertexSource = this.sourceCallback(vertexSource);
		fragmentSource = this.sourceCallback(fragmentSource);
		return this.addDescriptor(new ShaderDescriptor(vertexSource, fragmentSource, definitions));
	}

	/**
	 * Queues a shader from `<source>.vert` and `<source>.frag`, resolving legacy aliases such as
	 * "diffuse". See AssetsManager.addShaderSource()
	 */
	addSource(source: string, definitions?: string[]): Shader {
		let vert = source;
		let frag = source;

		const alias = source.toLowerCase();
		if (alias in this.aliases)
			[vert, frag] = this.aliases[alias];

		vert = this.sourceCallback(vert);
		frag = this.sourceCallback(frag);

		return this.addDescriptor(new ShaderDescriptor(vert+'.vert', frag+'.frag', definitions));
	}

	// Protected methods
	createResource(shaderDescriptor: ShaderDescriptor) {
		return new Shader(this.context, shaderDescriptor);
	}

	async loadResource(shaderDescriptor: ShaderDescriptor, shaderResource: Shader) {
		const descriptor = this.descriptorCallback(shaderDescriptor);

		if (this.builtin[descriptor.vertexSource] && this.builtin[descriptor.fragmentSource]) {
			// this shader is builtin so load it from memory
			console.log('Built in shader loaded:', descriptor.vertexSource, descriptor.fragmentSource);

			shaderResource.addVertexShader(this.builtin[descriptor.vertexSource]);
			shaderResource.addFragmentShader(this.builtin[descriptor.fragmentSource]);

			return [descriptor, shaderResource] as [ShaderDescriptor, Shader];
		} else {
			const vertexShader = this.textManager.add(this.path + descriptor.getVertexShaderPath());
			const fragmentShader = this.textManager.add(this.path + descriptor.getFragmentShaderPath());

			try {
				await this.textManager.load();
			} catch (e) {
				throw descriptor;
			}

			if (!vertexShader.data || !fragmentShader.data) {
				throw descriptor;
			}

			shaderResource.addVertexShader(vertexShader.data);
			shaderResource.addFragmentShader(fragmentShader.data);

			return [descriptor, shaderResource] as [ShaderDescriptor, Shader];
		}
	}
}

globalThis.ShadersManager = ShadersManager;
export default ShadersManager;
