import Component from 'scene/components/Component';

/**
 * Holds a Mesh (geometry and materials) for other components on the same node to use: a
 * MeshRendererComponent draws it, a MeshCollider makes it pickable. On its own it does nothing.
 */
class MeshComponent extends Component {
	/** The Mesh. Shared, not copied, by instantiate() */
	mesh: any;

	/** @param mesh Mesh to hold */
	constructor(mesh) {
		super();
		this.mesh=mesh;
	}

	type(): any {
		return "MeshComponent";
	}

	instantiate() {
		var c=super.instantiate();
		c.mesh=this.mesh;
		return c;
	}
}

globalThis.MeshComponent = MeshComponent;
export default MeshComponent;
