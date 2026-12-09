import Serializable from "scene/Serializable";
import type RenderingContext from "rendering/RenderingContext";
import VertexShader from "rendering/shaders/VertexShader";
import FragmentShader from "rendering/shaders/FragmentShader";
import ExplicitAttributeLocations from "./AttributeLocations";
import { stringHash } from "../../Helpers";
import type ShaderDescriptor from "../../scene/descriptors/ShaderDescriptor";
import DefinitionsHelper from "../DefinitionsHelper";
import BlockLocations from "./BlockLocations";

/**
 * A GLSL program made of a vertex and a fragment shader. Usually obtained from the assets manager
 * (addShader/addShaderSource), which fills in the sources once loaded. Compiles and links lazily
 * on first use(); compile and link errors are logged and mark the shader as failed.
 *
 * #define lines are prepended to the sources at compile time; the renderer creates
 * per-material variants with RenderingContext.selectShader().
 */
class Shader extends Serializable {
	descriptor: ShaderDescriptor;
	context: any;
	program: any;
	shaders: any;
	requirements = {};	// Legacy
	linked: any;
	failed: any;
	uniformLocations: any;
	bindings: any;
	definitions = new DefinitionsHelper([], "SH_");
	vertexShader: VertexShader;
	fragmentShader: FragmentShader;
	nameHash: number;
	hash: number;

	/** Constructor
		@param context Rendering context
		@param descriptor Shader source descriptor normally passed to shader by ShadersManager to make it identifiable later [optional] */
	constructor(context: RenderingContext, descriptor: ShaderDescriptor) {
		if (!context) {
			throw "Shader: RenderingContext required";
		}

		super();

		this.descriptor = descriptor;
		this.context = context;
		this.program = context.gl.createProgram();
		this.shaders = [];
		this.linked = false;
		this.failed = false;
		this.uniformLocations = {};

		this.bindings = {};

		this.nameHash = stringHash(descriptor.vertexSource) ^ stringHash(descriptor.fragmentSource);
		this.hash = this.nameHash;

		for (const definition of descriptor.definitions) {
			const [name, value] = definition.split(" ");

			this.addDefinition(name, value);
		}
	}

	excluded(): any {
		return true;
	}

	included(): any {
		return ["descriptor"];
	}

	/** Creates a vertex shader from given code and adds it to this shader program
		@param code Shader code */
	addVertexShader(code): any {
		this.vertexShader = new VertexShader(this, code);

		this.addShader(this.vertexShader);
	}

	/** Creates a fragment shader from given code and adds it to this shader program
		@param code Shader code */
	addFragmentShader(code): any {
		this.fragmentShader = new FragmentShader(this, code);

		this.addShader(this.fragmentShader);
	}

	/** Adds a shader
		@param shader Instance of VertexShader or FragmentShader */
	addShader(shader): any {
		this.shaders.push(shader);
		shader.attach();
	}

	/**
	 * Adds a #define, replacing an existing one with the same name. Only affects compilation, so
	 * call before the shader is first used.
	 * @param name Macro name
	 * @param value Macro value, if any
	 */
	addDefinition(name: string, value?: string) {
		this.hash ^= this.definitions.hash;	// Remove old hash
		this.definitions.addDefinition(name, value);
		this.hash ^= this.definitions.hash;	// Add new hash
	}

	/** Compiles and links the shader program */
	link(): any {
		if (this.failed) {
			return;
		}

		for (let i = 0; i < this.shaders.length; i++) {
			this.shaders[i].compile(this.context, this.definitions.definitions);
		}

		this.uniformLocations = {};
		this.linked = true;
		this.context.gl.linkProgram(this.program);
		let status = this.context.gl.getProgramParameter(this.program, this.context.gl.LINK_STATUS);
		if (!status) {
			console.error("Shader linking failed: ", this.context.gl.getProgramInfoLog(this.program));
			this.linked = false;
			this.failed = true;

			return;
		}

		// if supported, map standard binding blocks immediately
		this.updateGlobalBlockBindings(this.context);
	}

	/** Uses the shader program. Links automatically, if not linked
		@param uniforms Object of named uniform variables (all values must be instances of Uniform)
						that will be passed to shader [optional] */
	use(uniforms?): any {
		if (this.failed) { return; }

		if (this.shaders.length < 2) { return; }	// Don't try to use, there are not enough added subshaders (ie vertex and fragment)

		if (!this.linked) { this.link(); }

		if (!this.linked) { return; }

		this.context.gl.useProgram(this.program);
		this.bindUniforms(uniforms);
	}

	/** @return Location of a vertex attribute; built-in attribute names have fixed locations */
	getAttribLocation(bufferName): any {
		if (bufferName in ExplicitAttributeLocations) {
			return ExplicitAttributeLocations[bufferName];
		}

		return this.context.gl.getAttribLocation(this.program, bufferName);
	}

	/** @return Location of a uniform (cached), or null if the program does not use it */
	getUniformLocation(uniformName): any {
		if (!(uniformName in this.uniformLocations)) {
			this.uniformLocations[uniformName] = this.context.gl.getUniformLocation(this.program, uniformName);
		}

		return this.uniformLocations[uniformName];
	}

	/** Binds uniform variables to this shader.
		This method is called by Shader.use, if uniforms are passed to it, but it can be called separately
		as well during batching.
		@param uniforms Uniform variables that will be passed to shader
	*/
	bindUniforms(uniforms?): any {
		if (!uniforms) {
			return;
		}

		if (!this.linked) {
			return;
		}

		for (let uniformName in uniforms) {
			let uniformLocation = this.getUniformLocation(uniformName);

			if (uniformLocation === null || uniformLocation == -1) {
				continue;
			}

			let uniform = uniforms[uniformName];
			if (!uniform) {
				throw "Uniform '" + uniformName + "' is undefined.";
			}

			uniform.bind(this.context, uniformLocation);
		}
	}

	/** Binds all texture samplers.
		@param samplers Array of named texture samplers (values must be instances
						of of Sampler). Eg [new Sampler("texture1", texture)] */
	bindSamplers(samplers): any {
		if (!samplers || samplers.length == 0 || !this.linked) {
			return;
		}

		let gl = this.context.gl;
		let slotIndex = 0;
		for (let i = 0; i < samplers.length; ++i) {
			let sampler = samplers[i];
			if (!sampler) {
				break;
			}

			let uniformLocation = this.getUniformLocation(sampler.name);
			if (uniformLocation === null || uniformLocation == -1) {
				continue;
			}

			sampler.bind(this.context, uniformLocation, slotIndex);
			slotIndex++;
		}

		gl.activeTexture(gl.TEXTURE0);
	}

	/** Unbinds all texture samplers.
		@param samplers Array of named texture samplers (values must be instances
						of of Sampler). Eg [new Sampler("texture1", texture)] */
	unbindSamplers(samplers): any {
		if (!samplers || samplers.length == 0 || !this.linked) {
			return;
		}

		let gl = this.context.gl;
		let slotIndex = 0;
		for (let i = 0; i < samplers.length; ++i) {
			let sampler = samplers[i];
			if (!sampler) {
				break;
			}

			let uniformLocation = this.getUniformLocation(sampler.name);
			if (uniformLocation === null || uniformLocation == -1) {
				continue;
			}

			sampler.unbind(this.context, uniformLocation, slotIndex);
			slotIndex++;
		}

		gl.activeTexture(gl.TEXTURE0);
	}

	/** Recreates and relinks the program after a context loss */
	onContextRestored(context): any {
		this.context = context;
		this.program = context.gl.createProgram();
		this.uniformLocations = {};
		this.failed = false;
		this.linked = false;

		for (let i = 0; i < this.shaders.length; ++i) {
			this.shaders[i].onContextRestored(context);
		}

		this.link();
	}

	/** Binds the engine's shared uniform blocks (e.g. Camera) to their fixed binding points */
	updateGlobalBlockBindings(context: RenderingContext) {
		for (const blockName in BlockLocations) {
			const index = context.gl.getUniformBlockIndex(this.program, blockName);
			if (index !== context.gl.INVALID_INDEX) {
				context.gl.uniformBlockBinding(this.program, index, BlockLocations[blockName]);
			}
		}
	}
}

globalThis.Shader = Shader;

export default Shader;
