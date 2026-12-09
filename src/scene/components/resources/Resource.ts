import Component from 'scene/components/Component';

/** Resource component */
class Resource extends Component {
	descriptor: any;

	constructor() {
		super();
		this.descriptor=false;	// One of the descriptor types
	}

	excluded(): any {
		return super.excluded().concat(["resource"]);
	}

	type() {
		return "ResourceComponent";
	}
}

export default Resource;
