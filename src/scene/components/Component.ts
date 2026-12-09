import Node from 'scene/Node';
import Serializable from 'scene/Serializable';
import Engine from '../../engine/Engine';

/**
 * Base class for everything attached to a Node. Subclass it and override the `on*` hooks you need:
 *
 *     class Spinner extends Component {
 *         speed = 1; // radians per second
 *         type() { return "Spinner"; }
 *         onUpdate(engine: Engine) {
 *             const seconds = engine.fps.getDelta() / 1000;
 *             this.node.transform.rotate(this.speed * seconds, [0, 1, 0]);
 *         }
 *     }
 *
 *     node.addComponent(new Spinner());
 *
 * Lifecycle, in order: onAdd (attached to a node) → onAddScene (node is in a scene) → onLoad
 * (queue assets) → onStart (engine running) → onUpdate / onPreRender / onPostRender each frame →
 * onEnd → onRemoveScene → onRemove.
 *
 * Every subclass must override type() to return a non-empty name. onUpdate, onPreRender and
 * onPostRender are only called for components that override them, so leave them alone if unused.
 * The default clone() calls the constructor without arguments; override clone()/instantiate()
 * if the constructor needs arguments or state should be copied.
 */
class Component extends Serializable {
	/**
	 * How many times per frame onUpdate is called (with pass = 0, 1, ...). Set to 0 to skip
	 * onUpdate without removing the override
	 */
	updatePasses: number;
	/** Whether onStart has been called and onEnd has not */
	started: boolean;
	/** Node this component is attached to, undefined if detached */
	node: Node;
	/** Disabled components get no onUpdate calls; renderers hide. Change through enable()/disable() */
	enabled: boolean;

	constructor() {
		super();
		this.updatePasses=1;		// Number of passes the onUpdate method is called. If onUpdate does nothing, set this to 0 to avoid unnecessary call to onUpdate
		this.started=false;
		this.enable();
	}

	excluded(): string[] {
		return ["started", "node"];
	}

	/** @return The scene this component's node is in, or a falsy value if not in one */
	getScene(): any {
		return this.node?.scene;
	}

	// Methods
	/** Enables the component, calling onEnable if it was disabled and has started */
	enable(): any {
		if(!this.enabled && this.started) this.onEnable();
		this.enabled=true;
	}

	/** Disables the component, calling onDisable if it was enabled and has started */
	disable(): any {
		if(this.enabled && this.started) this.onDisable();
		this.enabled=false;
	}

	/**
	 * Creates a copy of this component for Node.instantiate(). Defaults to clone(); override to
	 * decide which data is shared with the original and which is copied.
	 */
	instantiate(): this {
		return this.clone();
	}

	// Events
	/** Called when component is added to a node
		@param node New parent node */
	onAdd(node): any {}

	/** Called when component is removed from a node
		@param node Old parent node */
	onRemove(node): any {}

	/** Called when component is added to a node that is in the scene or
		if node is added to the scene
		@param node Parent node */
	onAddScene(node): any {}

	/** Called when component is removed from a node that is in the scene or
		if parent node is removed to the scene
		@param node Parent node */
	onRemoveScene(node): any {}

	/** Called when component is enabled and it was previously disabled */
	onEnable(): any {}

	/** Called when component is disabled and it was previously enabled */
	onDisable(): any {}

	/** Called on node immediately after engine has been started or when
		node is added to the scene after engine has been started.

		IMPORTANT NOTE!
		There is no guarantee that onStart methods of components are called in any particular order.
		In particular, onStart methods of components newly added to the scene may sometimes be called before
		onStart methods of components already in the scene.

		@param context Rendering context
		@param engine Starting engine */
	onStart(context, engine): any {}

	/**
	 * Not called by the engine at the moment; kept for subclasses that call it themselves.
	 * @param context Rendering context
	 * @param engine Starting engine
	 */
	onAfterStart(context, engine): any {}

	/** Calls onStart method. NB! This is intended as final method and called by FRAK internal functions! */
	start(context, engine): any {
		this.onStart(context, engine);
	}

	/**
	 * Called before onStart, so assets can be queued in time. Assets added to the manager here
	 * are not necessarily loaded by the time onStart runs; use assetsManager.load(callback) to
	 * wait for them. Not called for components added with Node.addComponent to a node that is
	 * already in a running scene.
	 * @param assetsManager Assets manager to queue resources with
	 * @param engine Starting engine
	 */
	onLoad(assetsManager, engine): any {}

	/** Called on node immediately before engine is stopped or
		when engine has been started and node is removed from the scene
		@param context Rendering context
		@param engine Stopping engine */
	onEnd(context, engine): any {}

	/** Called before rendering scene with camera
		@param context Rendering context
		@param camera Camera that will be rendered */
	onPreRender(context, camera): any { }

	/** Called after rendering scene with camera
		@param context Rendering context
		@param camera Camera that was rendered */
	onPostRender(context, camera): any { }

	/**
	 * Called once per frame with the node's absolute transform, after transforms have been
	 * recalculated, whether or not it changed.
	 * @param absolute The node's absolute transform (mat4)
	 */
	onUpdateTransform(absolute): any { }

	/**
	 * Called once per frame (per update pass) while the component is enabled and started.
	 * Transforms are recalculated after all components have updated.
	 * @param engine Instance of Engine
	 * @param pass Update pass, 0 to updatePasses - 1
	 */
	onUpdate(engine: Engine, pass) { }

	/** Creates a new instance of the same class by calling its constructor without arguments */
	clone(): this {
		return new (this.constructor as any)();
	}
}

globalThis.Component = Component;
export default Component;
