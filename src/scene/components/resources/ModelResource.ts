import Resource from 'scene/components/resources/Resource';
import ModelDescriptor from 'scene/descriptors/ModelDescriptor';

/**
 * Loads a model when started and adds it as a child of this component's node. Mostly used by
 * serialized scenes; in code, AssetsManager.addModel() is usually simpler.
 *
 *     const resource = new ModelResource();
 *     resource.descriptor.source = "models/chair.glb";
 *     resource.onLoaded = () => console.log("chair ready");
 *     node.addComponent(resource);
 */
class ModelResource extends Resource {
	model: any;
	engine: any;

	constructor() {
		super();
		this.descriptor=new ModelDescriptor();	// One of the descriptor types
		this.model=false;
	}

	type(): any {
		return "ModelResource";
	}

	excluded(): any {
		return super.excluded().concat(['model', 'engine']);
	}

	/**
	 * Requests the model and adds it under this node once loaded. Called automatically on start.
	 * Does nothing if descriptor.source is empty.
	 * @param callback Called with (context, engine) after the model has been added
	 */
	load(callback?): any {
		if(!this.descriptor.source) return;

		var me=this;
		this.model=this.engine.assetsManager.modelsManager.addDescriptor(this.descriptor);

		this.engine.assetsManager.load(function() {
			me.node.addNode(me.model);
			me.onLoaded();
			if(callback) callback(me.engine.context, me.engine);
		});
	}

	onStart(context, engine): any {
		this.engine=engine;
		this.load();
	}

	/** Called after the model has been loaded and added. Override or assign to react */
	onLoaded() {}
}

globalThis.ModelResource = ModelResource;
export default ModelResource;
