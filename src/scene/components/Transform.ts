import Component from 'scene/components/Component';

/**
 * Position, rotation and scale of a node. Every Node has one, available as `node.transform`.
 *
 * `relative` is the transform relative to the parent node and is the one to modify;
 * `absolute` (world space) is recalculated from it once per frame by the scene. Setters and
 * the translate/rotate/scale helpers operate on `relative`.
 */
class Transform extends Component {
	/** Transform relative to the parent node (mat4). Modify this one */
	relative: any;
	/** World-space transform (mat4), recalculated every frame from the parent chain. Read-only in practice */
	absolute: any;

	/** Constructor
		@param relative Relative 4x4 transformation matrix [optional]. If omitted an identity matrix is created instead */
	constructor(relative?) {
		super();
		if(relative) {
			this.relative=relative;
		}
		else {
			this.relative=mat4.identity(mat4.create());
		}

		this.absolute=mat4.copy(mat4.create(), this.relative);							// Default absolute transformation is the same as relative
	}

	onAdd(node): any {
		node.transform=this;
	}

	type(): any {
		return "Transform";
	}

	excluded(): any {
		return super.excluded().concat(["absolute"]);
	}

	/**
	 * Recomputes `relative` from `absolute`. Prefer Node.calculateRelativeFromAbsolute(), which
	 * supplies the parent matrix for you.
	 * @param referenceMatrix Parent's absolute matrix. If omitted, relative is set equal to absolute
	 */
	calculateRelativeFromAbsolute(referenceMatrix?): any {
		if(!referenceMatrix) {
			mat4.copy(this.relative, this.absolute);
			return;
		}

		// Construct inverse matrix from parent absolute matrix
		var referenceInverse=mat4.invert(mat4.create(), referenceMatrix);

		// Take back absolute parent axis (ie multiply new absolute matrix with parent inverse) to calculate relative transform
		mat4.multiply(this.relative, this.absolute, referenceInverse);
	}

	/**
	 * Returns the world position. Reflects the last transform update, so changes to `relative`
	 * made this frame are not visible yet.
	 * @param out vec3 to write into [optional]
	 * @return World position (vec3)
	 */
	getPosition(out?): any {
		if (!out)
			out=vec3.create();
		return mat4.translation(out, this.absolute);
	}

	/**
	 * @param out vec3 to write into [optional]
	 * @return Position relative to the parent (vec3)
	 */
	getRelativePosition(out?): any {
		if (!out)
			out=vec3.create();
		return mat4.translation(out, this.relative);
	}

	/**
	 * Sets the position relative to the parent, keeping rotation. Note: also resets scale to 1.
	 * @param position Position as vec3
	 */
	setPosition(position): any {
		mat4.fromRotationTranslation(this.relative, this.getRelativeRotation(), position);
	}

	/**
	 * Returns the world rotation. Reflects the last transform update.
	 * @param out quat to write into [optional]
	 * @return World rotation (quat)
	 */
	getRotation(out?): any {
		if (!out)
			out = quat.create();
		return quat.fromMat4(out, this.absolute);
	}

	/**
	 * @param out quat to write into [optional]
	 * @return Rotation relative to the parent (quat)
	 */
	getRelativeRotation(out?): any {
		if (!out)
			out = quat.create();
		return quat.fromMat4(out, this.relative);
	}

	/**
	 * Sets the rotation relative to the parent, keeping position. Note: also resets scale to 1.
	 * @param rotation Rotation as quat
	 */
	setRotation(rotation): any {
		mat4.fromRotationTranslation(this.relative, rotation, this.getRelativePosition());
	}

	/**
	 * Sets the scale relative to the parent, keeping position and rotation.
	 * @param scale Scale per axis as vec3
	 */
	setScale(scale) {
		const translation = this.getRelativePosition();
		const rotation = this.getRelativeRotation();

		mat4.fromRotationTranslationScale(this.relative, rotation, translation, scale);
	}

	/**
	 * Moves the node along its own (local, already rotated and scaled) axes.
	 * @param offset Translation offset (vec3)
	 */
	translate(offset): any {
		this.relative=mat4.translate(this.relative, this.relative, offset);
	}

	/**
	 * Rotates the node around one of its own local axes.
	 * @param angle Rotation angle in radians
	 * @param axis Rotation axis (vec3), in local space
	 */
	rotate(angle, axis): any {
		this.relative=mat4.rotate(this.relative, this.relative, angle, axis);
	}

	/**
	 * Multiplies the current scale. Use setScale() for an absolute value.
	 * @param scale Scale factor per axis (vec3)
	 */
	scale(scale): any {
		this.relative=mat4.scale(this.relative, this.relative, scale);
	}

	/** Returns a clone of this transformation.
		@return a new instance of {Transform} */
	clone(): this {
		var t = super.clone();
		t.relative=mat4.clone(this.relative);
		t.absolute=mat4.clone(this.absolute);
		return t;
	}
}

globalThis.Transform = Transform;
export default Transform;
