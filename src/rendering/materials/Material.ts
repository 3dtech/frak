/* eslint-disable max-classes-per-file */
import Serializable from "scene/Serializable";
import Sampler from "rendering/shaders/Sampler";
import SamplerAccumulator from "rendering/shaders/SamplerAccumulator";
import DefinitionsHelper from "../DefinitionsHelper";
import type Shader from "../shaders/Shader";
import type Uniform from "../shaders/Uniform";
import { stringHash } from "../../Helpers";

/** Which render path draws a material */
enum RendererType {
	PBR = "PBR",
	Unlit = "Unlit",
	Custom = "Custom",
}

/** How a material's alpha is treated: ignored, blended, or used as a cutout mask (glTF alphaMode) */
enum TransparencyType {
	Opaque = "Opaque",
	Transparent = "Transparent",
	Mask = "Mask",
}

const TransparencyToDefinition = {
	[TransparencyType.Opaque]: "OPAQUE",
	[TransparencyType.Transparent]: "BLEND",
	[TransparencyType.Mask]: "MASK",
};

interface Properties {
	type: RendererType;
	transparency: TransparencyType;
}

/** Render path and transparency of a Material, with a hash used to sort renderers into batches */
class MaterialProperties implements Properties {
	hash = 0;

	constructor(
		public type: RendererType = RendererType.PBR,
		public transparency: TransparencyType = TransparencyType.Opaque,
	) {
		this.hash ^= stringHash(type);
		this.hash ^= stringHash(transparency);
	}

	setType(type: RendererType) {
		if (type === this.type) {
			return;
		}

		this.hash ^= stringHash(this.type);
		this.type = type;
		this.hash ^= stringHash(type);
	}

	setTransparency(transparency: TransparencyType) {
		if (transparency === this.transparency) {
			return;
		}

		this.hash ^= stringHash(this.transparency);
		this.transparency = transparency;
		this.hash ^= stringHash(transparency);
	}
}

interface Uniforms {
	[key: string]: Uniform;
}

/**
 * A shader together with its uniform values and textures, plus the properties that decide how it
 * is rendered (render path, transparency).
 *
 *     const material = new Material(
 *         engine.assetsManager.addShaderSource("shaders/pbr"),
 *         { diffuse: new UniformColor(new Color(1, 0, 0, 1)) },
 *         [new Sampler("diffuse0", texture)],
 *     );
 *     material.setTransparency(TransparencyType.Transparent);
 *
 * Change type and transparency through setType()/setTransparency() rather than `properties`,
 * so the hash and shader definitions stay in sync.
 */
class Material extends Serializable {
	boundSamplers: any;
	/** Stencil bit used to hide this material's renderers in immersive mode */
	stencilLayer = 1;
	/** Set to false to draw on top of other geometry. Only honoured for RendererType.Custom (e.g. lines) */
	depthTested = true;
	/** Render path and transparency. Read-only; use setOptions() to change */
	properties = new MaterialProperties();
	definitions = new DefinitionsHelper([
		"ALPHAMODE_OPAQUE 0",
		"ALPHAMODE_MASK 1",
		"ALPHAMODE_BLEND 2",
		`ALPHAMODE ALPHAMODE_${TransparencyToDefinition[this.properties.transparency]}`,
	]);
	hash = this.properties.hash;

	/**
	 * @param shader Shader to draw with
	 * @param uniforms Uniform values by GLSL uniform name
	 * @param samplers Textures. Samplers named "diffuse0" and "normal0" enable the matching
	 *                 texture code paths in the built-in shaders; this is only checked here, so
	 *                 pass them to the constructor rather than adding them later
	 * @param name Material name, random if omitted
	 */
	constructor(public shader?: Shader, public uniforms?: Uniforms, public samplers: Sampler[] = [], public name?: string) {
		super();
		this.name = name;

		if (!this.name) { this.name = "unnamed_" + Math.round(Math.random() * Math.pow(36, 12)).toString(36); }

		for (const sampler of this.samplers) {
			switch (sampler.name) {
				case "diffuse0":
					this.definitions.addDefinition("DIFFUSE_TEXTURE");

					break;

				case "normal0":
					this.definitions.addDefinition("NORMAL_TEXTURE");

					break;
			}
		}

		this.boundSamplers = new SamplerAccumulator();
	}

	type(): any {
		return "Material";
	}

	/** @deprecated Prefer to bind your requirements directly in the appropriate render stage to avoid repeat work */
	bind(uniforms?, ...samplers): any {
		if (!this.shader) { return; }

		this.shader.use(this.uniforms);

		if (uniforms) {
			this.shader.bindUniforms(uniforms);
		}

		let arg;

		for (var i = 1, l = arguments.length; i < l; ++i) {
			arg = arguments[i];

			if (arg instanceof Sampler) {
				this.boundSamplers.add(arg);
			} else if (arg instanceof Array) {
				for (let j = 0, l2 = arg.length; j < l2; ++j) {
					this.boundSamplers.add(arg[j]);
				}
			}
		}

		for (var i = 0, l3 = this.samplers.length; i < l3; ++i) { this.boundSamplers.add(this.samplers[i]); }

		if (this.boundSamplers.length === 0 && this.shader.context.engine) {
			this.boundSamplers.add(this.shader.context.engine.DiffuseFallbackSampler);
		}

		this.shader.bindSamplers(this.boundSamplers.samplers);
	}

	/** @deprecated Counterpart of bind() */
	unbind(): any {
		if (!this.shader) { return; }

		this.shader.unbindSamplers(this.boundSamplers.samplers);
		this.boundSamplers.clear();
	}

	/** Changes render path and/or transparency, keeping the hash and shader definitions in sync */
	setOptions(options: Partial<Properties>) {
		this.hash ^= this.properties.hash;

		if (options.type !== undefined) {
			this.properties.setType(options.type);
		}

		if (options.transparency !== undefined) {
			this.properties.setTransparency(options.transparency);
			this.definitions.addDefinition("ALPHAMODE", `ALPHAMODE_${TransparencyToDefinition[options.transparency]}`);
		}

		// TODO: More options (presence of textures, etc)

		this.hash ^= this.properties.hash;
	}

	/** Sets which render path (PBR, unlit, custom) draws this material */
	setType(type: RendererType) {
		this.setOptions({ type });
	}

	/** Sets whether alpha is ignored, blended or used as a cutout mask */
	setTransparency(transparency: TransparencyType) {
		this.setOptions({ transparency });
	}

	/**
	 * Creates a copy sharing the shader and textures but with cloned uniforms and samplers, so
	 * per-instance values (e.g. color) can be changed independently. Used by Node.instantiate().
	 */
	instantiate() {
		let uniforms = {};
		for (var i in this.uniforms) {
			uniforms[i] = this.uniforms[i].clone();
		}

		let samplers = [];
		for (var i in this.samplers) {
			if (typeof this.samplers[i] === "object") { samplers.push(this.samplers[i].clone()); }
		}

		let copy = new Material(this.shader, uniforms, samplers);

		copy.definitions = this.definitions.clone();
		copy.setOptions(this.properties);

		// TODO: hash
		copy.name = this.name + " (instance)";

		return copy;
	}
}

globalThis.Material = Material;

export { Material as default, MaterialProperties, RendererType, TransparencyType };
