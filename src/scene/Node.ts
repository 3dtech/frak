import Serializable from 'scene/Serializable';
import Transform from './components/Transform';
import Component from './components/Component';
import MeshRendererComponent from './components/MeshRendererComponent';
import BoundingBox from './geometry/BoundingBox';
import BoundingSphere from './geometry/BoundingSphere';

/**
 * A node in the scene tree. A node has a name, child nodes (`subnodes`) and components; behaviour
 * comes entirely from its components. Every node is created with a Transform component.
 *
 *     const node = new Node("Marker");
 *     node.transform.setPosition([0, 2, 0]);
 *     node.addComponent(new MeshComponent(mesh));
 *     node.addComponent(new MeshRendererComponent());
 *     engine.scene.root.addNode(node);
 */
class Node extends Serializable {
	/** Name used by find() and findChildWithName(). Need not be unique */
	name: any;
	/** Child nodes. Use addNode/removeNode rather than modifying this directly */
	subnodes: any;
	/** Components attached to this node, including its Transform */
	components: Component[];
	/** Scene this node belongs to, or false if it is not attached to one */
	scene: any;
	/** Parent node, or false for a root or detached node */
	parent: any;
	/** Layer bitmask; the node is only rendered by cameras whose layerMask shares a bit with it */
	layer: any;
	/** Free-form tags for application use; not used by the engine */
	tags: any;
	/** The node's Transform component */
	transform: Transform;
	isInstanced: boolean;
	localCollisionID: any;

	/** @param name Node name, "Node" if omitted */
	constructor(name?) {
		super();
		this.name = name ? name : "Node";
		this.subnodes = [];
		this.components = [];
		this.scene = false;
		this.parent = false;
		this.layer = 1;
		this.tags = [];
		this.transform = this.addComponent(new Transform());
		this.localCollisionID = -1; // This is used to map nodes in the model sub-graph
	}

	/** Fields skipped by the Serializer */
	excluded(): any {
		return ["parent", "scene", "transform"];
	}

	type(): any {
		return "EmptyNode";
	}

	// --------- Methods ---------
	/**
	 * Adds a child node. If this node is in a scene, the child's subtree joins it, and if the engine
	 * has started its components are loaded and started immediately (otherwise when the scene
	 * starts).
	 *
	 * The node is not detached from a previous parent; remove it from there first. To add the same
	 * loaded model more than once, add `model.instantiate()` copies.
	 * @param node Node to add
	 * @return The added node
	 */
	addNode(node): any {
		if (!(node instanceof Node))
			throw "addNode: The given node is not a subclass of EmptyNode";

		this.subnodes.push(node);
		var me = this;
		node.parent = this;
		node.onEachChild(function (n) { n.scene = me.scene; });
		if (node.scene) {
			node.onEachChildComponent(function (c) { c.onAddScene(me); c.node.onAddComponent(c); });
		}
		node.onAdd(this);
		if (me.scene.engine) {
			node.onEachChildComponent(function (c) {
				if (!c.started) {
					if (me.scene.starting || me.scene.started === false) {
						me.scene.startingQueue.push(c);
					}
					else {
						c.onLoad(me.scene.engine.assetsManager, me.scene.engine);
						c.start(me.scene.engine.context, me.scene.engine);
						c.started = true;
					}
				}
			});
		}
		return node;
	}

	/**
	 * Removes a child node, ending its components (onEnd) and detaching its subtree from the scene.
	 * The removed node can be added again elsewhere.
	 * @param node Child node to remove
	 * @return The removed node
	 */
	removeNode(node): any {
		var scope = this;
		if (this.scene.engine) {
			node.onEachChildComponent(function (c) {
				if (c.started)
					c.onEnd(scope.scene.engine.context, scope.scene.engine);
				c.started = false;
			});
		}
		node.onRemove(this);
		if (node.scene) {
			node.onEachChildComponent(function (c) {
				c.onRemoveScene(scope);
				c.node.onRemoveComponent(c);
			});
		}
		node.onEachChild(function (n) {
			n.scene = false;
		});
		node.parent = false;
		for (var i = 0; i < this.subnodes.length; i++) {
			if (this.subnodes[i] == node) {
				this.subnodes.splice(i, 1);
				break;
			}
		}
		return node;
	}

	/** Removes all subnodes of this node */
	removeSubnodes(): any {
		var nodes = this.subnodes.slice(0);	// Create a temporary copy of nodes list
		for (var i = 0; i < nodes.length; i++) {
			this.removeNode(nodes[i]);
		}
	}

	/**
	 * Adds a component. If the node is in a started scene the component is started immediately.
	 *
	 * Unlike addNode(), this does not call the component's onLoad, so components that load assets
	 * in onLoad should be added before their node joins a running scene.
	 * @param component Component to add; its type() must return a non-empty string
	 * @return The added component, for chaining
	 */
	addComponent<T extends Component>(component: T): T {
		if (!component.type())
			throw "Unable to add a component that doesn't define it's type by returning it from type() method";

		this.components.push(component);
		component.node = this;
		component.onAdd(this);

		if (this.scene) {
			component.onAddScene(this);
			this.onAddComponent(component);
		}
		if (!component.started && this.scene && this.scene.engine && (this.scene.started || this.scene.starting)) {
			component.start(this.scene.engine.context, this.scene.engine);
			component.started = true;
		}
		return component;
	}

	/**
	 * Removes a component, ending it (onEnd) if it had started.
	 * @return The removed component
	 */
	removeComponent(component: Component): Component {
		for (var c = 0; c < this.components.length; c++) {
			if (this.components[c] === component) {
				this.components.splice(c, 1);
				break;
			}
		}
		if (this.scene.engine && component.started) {
			component.onEnd(this.scene.engine.context, this.scene.engine);
			component.started = false;
		}
		if (this.scene) {
			component.onRemoveScene(this);
			this.onRemoveComponent(component);
		}
		component.onRemove(this);
		component.node = undefined;
		return component;
	}

	/**
	 * Removes all components that are instances of the given class (subclasses included).
	 * @param componentType Component class
	 * @return Array of removed components
	 */
	removeComponentsByType(componentType): any {
		var removed = [];
		for (var i = 0; i < this.components.length; i++) {
			if (this.components[i] instanceof componentType) {
				removed.push(this.components[i]);
				this.components.splice(i, 1);
				i--;
			}
		}
		for (var i = 0; i < removed.length; i++) {
			if (this.scene.engine && removed[i].started) {
				removed[i].onEnd(this.scene.engine.context, this.scene.engine);
				removed[i].started = false;
			}
			if (this.scene) {
				removed[i].onRemoveScene(this);
				this.onRemoveComponent(removed[i]);
			}
			removed[i].onRemove(this);
			removed[i].node = undefined;
		}
		return removed;
	}

	/**
	 * Returns the first component that is an instance of the given class (subclasses included).
	 *
	 *     const renderer = node.getComponent(MeshRendererComponent);
	 *
	 * @return The component, or null if there is none
	 */
	getComponent<A extends Component>(componentType: new (...args: any[]) => A): A {
		for (var c = 0; c < this.components.length; c++) {
			if (this.components[c] instanceof componentType)
				return this.components[c] as A;
		}
		return null;
	}

	/**
	 * Returns all components that are instances of the given class (subclasses included).
	 * Only searches this node; see getChildComponentsOfType() for the whole subtree.
	 * @return Array of components, or false (not an empty array) if there are none
	 */
	getComponents(componentType): any {
		var a = [];
		for (var c = 0; c < this.components.length; c++) {
			if (this.components[c] instanceof componentType)
				a.push(this.components[c]);
		}
		if (a.length == 0)
			return false;
		return a;
	}

	/**
	 * Recomputes transform.relative from transform.absolute and the parent's absolute transform.
	 * Use after writing transform.absolute directly.
	 */
	calculateRelativeFromAbsolute(): any {
		if (!this.parent.transform) return;
		this.transform.calculateRelativeFromAbsolute(this.parent.transform.absolute);
	}

	/**
	 * Creates a semi-deep copy of this node and its subtree, e.g. to place a loaded model several
	 * times. Each component decides via its instantiate() what is copied and what is shared: in
	 * general geometry is shared, and materials are copied with shaders and textures shared but
	 * uniforms cloned. The copy is detached; add it with addNode().
	 * @return The new Node
	 */
	instantiate(): any {
		var instance = new Node(this.name);
		instance.isInstanced = true;
		instance.localCollisionID = this.localCollisionID;
		instance.removeComponentsByType(Transform);
		instance.layer = this.layer;
		instance.tags = this.tags.slice(0);
		for (var i = 0; i < this.subnodes.length; i++) {
			instance.addNode(this.subnodes[i].instantiate());
		}
		for (var c = 0; c < this.components.length; c++) {
			instance.addComponent(this.components[c].instantiate());
		}
		instance.transform = instance.getComponent(Transform);
		return instance;
	}

	/**
	 * Enables all components of this node and, by default, its subnodes. There is no node-level
	 * enabled flag; this just calls Component.enable().
	 * @param onlyThisNode If true, subnodes are left alone
	 */
	enable(onlyThisNode?): any {
		if (onlyThisNode) this.onEachComponent(function (c) { c.enable(); });
		else this.onEachChildComponent(function (c) { c.enable(); });
	}

	/**
	 * Disables all components of this node and, by default, its subnodes. Disabled renderers are
	 * hidden and disabled components get no onUpdate calls.
	 * @param onlyThisNode If true, subnodes are left alone
	 */
	disable(onlyThisNode?): any {
		if (onlyThisNode) this.onEachComponent(function (c) { c.disable(); });
		else this.onEachChildComponent(function (c) { c.disable(); });
	}

	// --------- Events ---------
	/** Called when this node is added to parent node */
	onAdd(parent): any { }

	/** Called when this node is removed from parent node */
	onRemove(parent): any { }

	/** Called when component is added and this node is under a scene */
	onAddComponent(component): any {
		this.scene.components.push(component);

		if (component.onUpdate != Component.prototype.onUpdate) this.scene.updatedComponents.push(component);
		if (component.onPreRender != Component.prototype.onPreRender) this.scene.preRenderedComponents.push(component);
		if (component.onPostRender != Component.prototype.onPostRender) this.scene.postRenderedComponents.push(component);
	}

	/** Called when component is removed and this node was under a scene */
	onRemoveComponent(component): any {
		function removeIfExists(list, component) {
			var index = list.indexOf(component);
			if (index != -1) {
				list.splice(index, 1);
				return;
			}
		};

		removeIfExists(this.scene.components, component);

		if (component.onUpdate != Component.prototype.onUpdate) removeIfExists(this.scene.updatedComponents, component);
		if (component.onPreRender != Component.prototype.onPreRender) removeIfExists(this.scene.preRenderedComponents, component);
		if (component.onPostRender != Component.prototype.onPostRender) removeIfExists(this.scene.postRenderedComponents, component);
	}

	// --------- Iterators ---------
	/**
	 * Calls the callback on this node and every descendant, depth first. Return true from the
	 * callback to stop the traversal.
	 * @return True if the traversal was stopped by the callback
	 */
	onEachChild(callback): any {
		if (callback(this) === true)
			return true;
		for (var i = 0; i < this.subnodes.length; i++) {
			if (this.subnodes[i].onEachChild(callback) === true)
				return true;
		}
	}

	/** Like onEachChild(), but skips this node itself */
	onEachChildExclusive(callback): any {
		for (var i = 0; i < this.subnodes.length; i++) {
			if (this.subnodes[i].onEachChild(callback) === true)
				return true;
		}
	}

	/** Calls the callback on direct children only. Return true from the callback to stop */
	onEachDirectChild(callback): any {
		for (var i = 0; i < this.subnodes.length; i++) {
			if (callback(this.subnodes[i]) === true)
				return true;
		}
	}

	/** Calls the callback on each component of this node. Return true from the callback to stop */
	onEachComponent(callback): any {
		for (var c = 0; c < this.components.length; c++) {
			if (callback(this.components[c]) === true)
				return true;
		}
	}

	/**
	 * Calls the callback on each component of this node and all descendants. Returning true from
	 * the callback stops the traversal.
	 */
	onEachChildComponent(callback): any {
		this.onEachChild(function (child) {
			if (child.onEachComponent(callback) === true)
				return true;
		});
	}

	/** Like onEachChildComponent(), but skips this node's own components */
	onEachChildComponentExclusive(callback): any {
		this.onEachChildExclusive(function (child) {
			if (child.onEachComponent(callback) === true)
				return true;
		});
	}

	/**
	 * Gets all components of a class in this node and its descendants.
	 * @param type Component class to search for (subclasses match too)
	 * @return Array of components, empty if none
	 */
	getChildComponentsOfType(type): any {
		var result = [];
		this.onEachChildComponent(function (c) {
			if (c instanceof type) result.push(c);
		});
		return result;
	}

	/**
	 * Finds a node by a slash-delimited path of names. A leading '/' starts from the scene root
	 * (whose own name is not part of the path); otherwise the path is relative to this node.
	 * Each segment matches the first child with that name.
	 *
	 *     scene.root.find("Building/Floor 1/Room 101");
	 *     scene.root.find("/Camera");
	 *
	 * @param path Path to the node
	 * @return The node, or false if not found
	 */
	find(path): any {
		var parts = path.split("/");
		if (parts.length == 0) return false;
		var node: any = this;
		if (parts[0] === "") {
			if (!this.scene)
				return false;
			node = this.scene.root;
			parts.shift();
		}
		for (var i = 0; i < parts.length; i++) {
			node = node.findChildWithName(parts[i]);
			if (node === false)
				return false;
		}
		return node;
	}

	/**
	 * Returns the first direct child with the given name.
	 * @param name Name of the child
	 * @return The node, or false if not found
	 */
	findChildWithName(name): any {
		for (var i = 0; i < this.subnodes.length; i++) {
			if (this.subnodes[i].name === name)
				return this.subnodes[i];
		}
		return false;
	}

	/**
	 * Returns the absolute path of this node in the scene tree
	 * as a slash-delimited string. Mostly useful in debug situations.
	 */
	path() {
		var path = [];
		var node = this;
		while (node) {
			path.push(node.name);
			node = node.parent;
		}
		return '/' + path.reverse().join('/');
	}

	/**
	 * Calculates the world-space axis-aligned bounding box of all MeshRendererComponents in this
	 * node and its subnodes. Only reflects components that have started.
	 * @param excludeInvisible Skip renderers that are currently hidden
	 * @return BoundingBox
	 */
	getBoundingBox(excludeInvisible?): any {
		var bb = new BoundingBox();
		this.onEachChildComponent(function (c) {
			if (c instanceof MeshRendererComponent) bb.encapsulateBox(c.getBoundingBox(excludeInvisible));
		});
		return bb;
	}

	/**
	 * Calculates the world-space bounding sphere of all MeshRendererComponents in this node and
	 * its subnodes. Only reflects components that have started.
	 * @param excludeInvisible Skip renderers that are currently hidden
	 * @return BoundingSphere
	 */
	getBoundingSphere(excludeInvisible?): any {
		var bb = new BoundingSphere();
		this.onEachChildComponent(function (c) {
			if (c instanceof MeshRendererComponent) bb.encapsulateSphere(c.getBoundingSphere(excludeInvisible));
		});
		return bb;
	}


	/**
	 * Recomputes transform.absolute of all descendants from their relative transforms, and calls
	 * onUpdateTransform on this node's components. The scene does this once per frame; call it
	 * yourself only if you need up-to-date absolute transforms within the same frame.
	 */
	updateChildTransforms(): any {
		var index, c, l1, l2, subnode;
		var absolute = this.transform.absolute;
		var subnodes = this.subnodes;
		for (index = 0, l1 = subnodes.length; index < l1; index++) {
			subnode = subnodes[index];
			if (!subnode.transform) continue;

			mat4.multiply(subnode.transform.absolute, absolute, subnode.transform.relative);
			subnode.updateChildTransforms();
		}

		for (c = 0, l2 = this.components.length; c < l2; c++) {
			this.components[c].onUpdateTransform(absolute);
		}
	}

	/**
	 * Moves the node so that its world position is `position`, keeping rotation and scale.
	 * @param position World position as vec3
	 */
	setAbsolutePosition(position) {
		if (!this.parent || !this.parent.transform) {	// No parent given
			this.transform.calculateRelativeFromAbsolute();
			return;
		}
		// This one loses scale:
		mat4.fromRotationTranslationScale(this.transform.absolute, quat.fromMat4(quat.create(), this.transform.absolute), position, mat4.getScale(vec3.create(), this.transform.absolute));
		this.transform.calculateRelativeFromAbsolute(this.parent.transform.absolute);
	}
}

globalThis.FrakNode = Node;
export default Node;
