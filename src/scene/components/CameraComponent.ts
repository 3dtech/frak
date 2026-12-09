import Component from "scene/components/Component";
import type { RenderCallback } from "rendering/camera/Camera";
import type Camera from "rendering/camera/Camera";
import BoundingBox from "scene/geometry/BoundingBox";
import MeshComponent from "scene/components/MeshComponent";
import Ray from "scene/geometry/Ray";
import AntiAliasPostProcess from "rendering/camera/AntiAliasPostProcess";
import type RenderingContext from "../../rendering/RenderingContext";
import type Scene from "../Scene";

/**
 * Base class for components that render the scene through a Camera. The camera's view matrix
 * follows the node's transform, so move the camera by moving its node, or with the helpers here
 * (lookAt, setPosition, fitToView, ...), which update both.
 *
 * The main camera is `scene.cameraComponent`; camera components added to other nodes render as
 * additional cameras (see Scene.cameras), typically into a texture.
 *
 * Starts disabled and enables itself once its uniform block has been created.
 */
abstract class CameraComponent extends Component {
	/** @param camera The Camera to render with */
	constructor(public camera: Camera) {
		super();
		this.disable();
	}

	excluded(): any {
		return super.excluded().concat(["camera"]);
	}

	type(): any {
		return "CameraComponent";
	}

	/** Called when component is added to a node that is in the scene or
		if node is added to the scene
		@param node Parent {Node} */
	onAddScene(node): any {
		this.useCameraViewMatrix();

		node.scene.cameras.push(this);
		node.scene.cameras.sort(function (a, b) { return a.camera.order - b.camera.order; });
	}

	/** Called when component is removed from a node that is in the scene or
		if parent node is removed to the scene
		@param node Parent {Node} */
	onRemoveScene(node): any {
		let cameras = node.scene.cameras;
		for (let i = 0; i < cameras.length; i++) {
			if (cameras[i] === this) {
				cameras.splice(i, 1);
				i--;
			}
		}
	}

	/** Starts the camera's render pipeline */
	onStart(context, engine): any {
		this.initRenderStage(context, engine);

		if (engine.cameraBlockProgram) {
			this.init(context, engine.cameraBlockProgram);
		}
	}

	/** Copies the node's transform into the camera's view matrix */
	onUpdateTransform(absolute): any {
		if (!this.node.transform) { return; }

		mat4.invert(this.camera.blockValues.view, this.node.transform.absolute);
	}

	/**
	 * Turns the camera, from its current position, to face a world-space point.
	 * @param target Point to look at (vec3)
	 * @param up Up vector (vec3), +Y if omitted
	 */
	lookAt(target, up?): any {
		if (!up) { up = [0.0, 1.0, 0.0]; }

		// Set camera viewmatrix to look at given target
		mat4.lookAt(this.camera.blockValues.view, this.camera.getPosition(), target, up);
		this.useCameraViewMatrix();
	}

	/** Sets the camera's near and far clipping planes. No-op unless the subclass supports it */
	// eslint-disable-next-line @typescript-eslint/class-methods-use-this, @typescript-eslint/no-empty-function
	setClipPlanes(near: number, far: number): void { }

	/**
	 * Moves the camera to a world-space position, keeping its orientation.
	 * @param position New position (vec3)
	 */
	setPosition(position): any {
		this.camera.setPosition(position);
		this.useCameraViewMatrix();
	}

	/**
	 * Pans the camera, keeping orientation and distance to the view plane, so the given point is
	 * at the center of the view.
	 * @param point World-space point (vec3)
	 */
	center(point): any {
		this.camera.center(point);
		this.useCameraViewMatrix();
	}

	/**
	 * Centers a bounding volume in view and moves the camera back along its view direction until
	 * the volume fits. Keeps the current orientation. Assumes a perspective projection.
	 * @param boundingVolume World-space BoundingBox or BoundingSphere
	 */
	fitToView(boundingVolume): any {
		this.camera.fitToView(boundingVolume);
		this.useCameraViewMatrix();
	}

	/**
	 * Fits a node and its subtree to view; see fitToView(). Uses the meshes' bounding boxes and the
	 * nodes' current absolute transforms.
	 * @param node Node to fit
	 */
	fitNodeToView(node): any {
		let bounds = new BoundingBox();

		node.onEachChild(function (subnode) {
			if (subnode.getComponent(MeshComponent)) {
				let meshComponent = subnode.getComponent(MeshComponent);

				bounds.encapsulateBox(meshComponent.mesh.boundingBox.transform(subnode.transform.absolute));
			}
		});

		this.fitToView(bounds);
	}

	/**
	 * Converts canvas pixel coordinates into 0..1 coordinates within this camera's viewport.
	 * @param point Canvas coordinates in pixels (vec2), as passed to Controller events
	 * @return Viewport coordinates (vec2), (0, 0) at the viewport's top-left corner
	 */
	screenPointToViewportPoint(point): any {
		let p = vec2.create();
		let pos = this.camera.target.getViewportPosition();
		let size = this.camera.target.getViewportSize();
		if (Math.abs(size[0]) < EPSILON || Math.abs(size[1]) < EPSILON) { return p; }

		p[0] = (point[0] - pos[0]) / size[0];
		p[1] = (point[1] - pos[1]) / size[1];

		return p;
	}

	/**
	 * Converts a canvas point and depth into a world-space position.
	 * @param point (x, y) in canvas pixels, origin top-left, and z: 0 for the near plane, 1 for the far plane
	 * @return World-space position (vec3), or false if the viewport is empty or the matrix is singular
	 */
	unprojectScreenPoint(point): any {
		let size = this.node.scene.camera.target.getViewportSize();
		let offset = vec2.create();
		let p = vec2.fromValues(point[0] - offset[0], size[1] - point[1] + offset[1]);
		if (Math.abs(size[0]) < EPSILON || Math.abs(size[1]) < EPSILON) { return false; }

		let pt = vec4.fromValues(
			2.0 * (p[0] / size[0]) - 1.0,
			2.0 * (p[1] / size[1]) - 1.0,
			2.0 * point[2] - 1.0,
			1.0,
		);
		let mat = mat4.mul(mat4.create(), this.camera.blockValues.projection, this.camera.blockValues.view);
		if (mat4.invert(mat, mat)) {
			vec4.transformMat4(pt, pt, mat);

			if (Math.abs(pt[3]) < EPSILON) { return false; }

			pt[3] = 1.0 / pt[3];

			return vec3.fromValues(pt[0] * pt[3], pt[1] * pt[3], pt[2] * pt[3]);
		}

		return false;
	}

	/**
	 * Creates a world-space Ray through a canvas point, from the near plane to the far plane. Use it
	 * for picking, e.g. from Controller.onClick:
	 *
	 *     const ray = scene.cameraComponent.screenPointToRay(position);
	 *
	 * @param point Canvas coordinates in pixels (vec2)
	 * @return Ray, or false if it could not be computed
	 */
	screenPointToRay(point): any {
		let near = this.unprojectScreenPoint([point[0], point[1], 0.0]);
		let far = this.unprojectScreenPoint([point[0], point[1], 1.0]);
		if (near && far) { return new Ray(near, far); }

		return false;
	}

	/**
	 * Projects a world-space point to canvas pixel coordinates, e.g. to position HTML labels over
	 * the scene. Points behind the camera produce mirrored coordinates; check the direction
	 * yourself if that matters.
	 * @param point World-space point (vec3)
	 * @param out vec2 to write into [optional]
	 * @return Canvas coordinates in pixels (vec2), origin top-left, rounded to integers
	 */
	worldToScreenPoint(point, out?): any {
		if (!out) { out = vec2.create(); }

		let size = this.camera.target.getViewportSize();
		let viewProj = mat4.mul(mat4.create(), this.camera.blockValues.projection, this.camera.blockValues.view);
		let projected = vec4.fromValues(point[0], point[1], point[2], 1.0);

		vec4.transformMat4(projected, projected, viewProj);
		projected[0] /= projected[3];
		projected[1] /= projected[3];
		projected[2] /= projected[3];
		out[0] = Math.round(((projected[0] + 1.0) / 2.0) * size[0]);
		out[1] = Math.round(((1.0 - projected[1]) / 2.0) * size[1]);

		return out;
	}

	/**
	 * Writes the camera's view matrix back to the node's transform. Call after changing the camera's
	 * view matrix directly, otherwise the next frame overwrites it from the transform.
	 */
	useCameraViewMatrix(): any {
		if (!this.node.transform) { return; }

		// Construct new absolute position from inverse camera viewmatrix
		this.node.transform.absolute = mat4.invert(mat4.create(), this.camera.blockValues.view);

		// Calculate new relative transform matrix based on parent absolute and this node absolute matrix
		this.node.calculateRelativeFromAbsolute();
	}

	/** Sizes the render target to the canvas (main camera only) and starts the render pipeline */
	initRenderStage(context, engine): any {
		if (engine.scene.camera === this.camera) {
			let canvas = context.canvas;

			this.camera.target.setSize(canvas.width, canvas.height);
		}

		this.camera.renderStage.start(context, engine, this.camera);
	}

	/** Creates the camera's uniform block and enables the component. Called internally */
	init(context: RenderingContext, program: WebGLProgram) {
		this.camera.block.create(context, program);

		this.enable();
	}

	/** Renders the scene with this camera, if enabled. Called by Scene.render() */
	render(context: RenderingContext, scene: Scene, preRenderCallback: RenderCallback, postRenderCallback: RenderCallback) {
		if (!this.enabled) {
			return;
		}

		this.camera.block.bind(context, 0);
		this.camera.render(context, scene, preRenderCallback, postRenderCallback);
	}

	/** Recreates the render pipeline's GL resources after a context loss */
	onContextRestored(context) {
		this.camera.renderStage.restoreContext(context);
		this.initRenderStage(context, context.engine);
	}
}

globalThis.CameraComponent = CameraComponent;
export default CameraComponent;
