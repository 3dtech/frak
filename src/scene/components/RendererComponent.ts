import Component from 'scene/components/Component';
import Engine from "../../engine/Engine";

/** Base class for components that add renderers to the scene, holding their shared render settings */
class RendererComponent extends Component {
	protected previousCastShadows: boolean;
	/** Whether this renders into shadow maps. Change it with setCastShadows() */
	castShadows: boolean;
	/** Whether shadows are drawn onto this */
	receiveShadows: any;
	/** 0..1 multiplier for lighting; 0 renders unlit */
	lightContribution: any;
	/** 0..1 reflectivity */
	reflectivity: any;

	constructor() {
		super();
		this.castShadows = true;
		this.receiveShadows = true;
		this.lightContribution = 1.0;
		this.reflectivity = 0.0;
		this.previousCastShadows = true;
	}

	type(): any {
		return "RendererComponent";
	}

	onEnable() {
		this.getScene()?.dynamicSpace.damage();
	}

	onDisable() {
		this.getScene()?.dynamicSpace.damage();
	}

	instantiate(): any {
		var instance = super.instantiate();
		instance.setCastShadows(this.castShadows);
		instance.receiveShadows = this.receiveShadows;
		instance.lightContribution = this.lightContribution;
		instance.reflectivity = this.reflectivity;
		return instance;
	}

	/** Sets castShadows and marks the scene's renderer batches for rebuilding */
	setCastShadows(castShadows: boolean) {
		this.castShadows = castShadows;
		this.previousCastShadows = castShadows;
		this.getScene()?.dynamicSpace.damage();
	}

	onUpdate(engine: Engine) {
		// Backwards compatibility
		if (this.castShadows !== this.previousCastShadows) {
			this.previousCastShadows = this.castShadows;
			this.getScene()?.dynamicSpace.damage();
		}
	}

	/** Recreates GL resources after a context loss. Called by RenderingContext.restore() */
	onContextRestored(context) {}
}

globalThis.RendererComponent = RendererComponent;
export default RendererComponent;
