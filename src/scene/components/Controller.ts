import Component from 'scene/components/Component';

type Vec2 = [number, number];

interface Events {
	onClick: [position: Vec2, button: number, delta: Vec2];
	onKeyDown: [key: string, code: string];
	onKeyUp: [key: string, code: string];
	onMouseMove: [position: Vec2, button: number, delta: Vec2];
	onMouseWheel: [position: Vec2, delta: number, direction: number];
	onRotate: [position: Vec2, rotation: number];
	onPinch: [position: Vec2, scale: number];
}

/**
 * Base class for input-handling components. While its node is in the scene, a controller receives
 * events from Engine.input through the `on*` methods below; override the ones you need:
 *
 *     class Picker extends Controller {
 *         type() { return "Picker"; }
 *         onClick(position, button) {
 *             const ray = this.getScene().cameraComponent.screenPointToRay(position);
 *             // ... test the ray against colliders
 *         }
 *     }
 *
 * Positions are canvas pixel coordinates (vec2), origin top-left; the vector is reused, so copy
 * it to keep it. Events are delivered even while the component is disabled, so check
 * `this.enabled` in handlers if that matters.
 *
 * For held keys, poll key()/keyCode() in onUpdate instead of tracking onKeyDown/onKeyUp yourself
 * (if you override those, call super to keep key() working).
 */
class Controller extends Component {
	protected keyCodeStates: { [key: string]: boolean } = {};
	protected keyStates: { [key: string]: boolean } = {};

	delta: any;
	dragDelta: any;
	position: any;
	oldPosition: any;
	startDragPosition: any;
	buttons: any;

	constructor() {
		super();
		this.delta = vec2.create();
		this.dragDelta = vec2.create();
		this.position = false;
		this.oldPosition = false;
		this.startDragPosition = false;
		this.buttons = [false, false, false];
	}

	excluded(): any {
		return super.excluded().concat(['delta', 'dragDelta', 'position', 'oldPosition', 'startDragPosition', 'buttons', 'keyStates']);
	}

	type(): any {
		return 'Controller';
	}

	/** Registers with Engine.input */
	onAddScene(node): any {
		node.scene.engine.input.registerController(this);
	}

	/** Unregisters from Engine.input */
	onRemoveScene(node): any {
		node.scene.engine.input.unregisterController(this);
	}

	// Methods
	/** @deprecated Does nothing: Input.bind is a no-op. Use onKeyDown or key() instead */
	bind(key, callback, obj): any {
		if (this.node) {
			if (key && callback && obj) {
				this.node.scene.engine.input.bind(key, callback, obj);
			}
		}
	}

	/** Currently not used by Input; events go to all controllers in registration order */
	getPriority(eventName): any {
		return 0;
	}

	/**
	 * @param key KeyboardEvent.key value, e.g. "a", "A", "Shift", "ArrowUp" (layout- and case-dependent)
	 * @return Whether the key is currently held
	 */
	key(key: string): boolean {
		return this.keyStates[key] ?? false;
	}

	/**
	 * @param code KeyboardEvent.code value, e.g. "KeyW", "Space" (physical key, layout-independent)
	 * @return Whether the key is currently held
	 */
	keyCode(code: string): boolean {
		return this.keyCodeStates[code] ?? false;
	}

	// Events
	/** Resets button state */
	onStart(context, engine): any {
		for (let i = 0; i < this.buttons.length; i++) { this.buttons[i] = false; }
	}

	onUpdate(engine, pass): any {
	}

	/** Dispatches an Input event to the matching handler method. Called by Input */
	onEvent<K extends keyof Events>(event: K, args: Events[K]): any {
		this[event].apply(this, args);
	}

	/** Not called by Input at the moment */
	onKeyStateChange(key, state): any { }

	/**
	 * Called when a key is pressed anywhere on the page (also repeatedly while held). Call super
	 * when overriding to keep key()/keyCode() up to date.
	 * @param key KeyboardEvent.key
	 * @param code KeyboardEvent.code
	 */
	onKeyDown(key: string, code: string) {
		this.keyStates[key] = true;
		this.keyCodeStates[key] = true;
	}

	/**
	 * Called when a key is released. Call super when overriding.
	 * @param key KeyboardEvent.key
	 * @param code KeyboardEvent.code
	 */
	onKeyUp(key: string, code: string) {
		this.keyStates[key] = false;
		this.keyCodeStates[key] = false;
	}

	/** Not called by Input at the moment */
	onButtonDown(position, button, delta): any { }

	/** Not called by Input at the moment */
	onButtonUp(position, button, delta): any { }

	/**
	 * Called for a single-pointer press and release that is short (under 250 ms) and barely moves.
	 * @param position Canvas position of the release
	 * @param button Mouse button (0 left, 1 middle, 2 right); 0 for touch
	 * @param delta Movement between press and release
	 */
	onClick(position, button, delta): any { }

	/**
	 * Called while a single pointer is dragged (mouse button held, or one finger down). Not
	 * called for plain hover.
	 * @param position Current canvas position
	 * @param button Mouse button held (0 left, 1 middle, 2 right); 0 for touch
	 * @param delta Movement since the previous event, in pixels
	 */
	onMouseMove(position, button, delta): any {}

	/** Not called by Input at the moment; drags arrive as onMouseMove */
	onPan(position, delta) {}

	/**
	 * Called on wheel / trackpad scroll over the canvas. Page scrolling is prevented.
	 * @param position Canvas position of the pointer
	 * @param delta WheelEvent.deltaY; its scale varies between devices and browsers
	 * @param direction Sign of delta: -1 scrolling up/away, 1 down/towards
	 */
	onMouseWheel(position, delta, direction) {}

	/**
	 * Called while two fingers twist.
	 * @param position Midpoint between the fingers, canvas coordinates
	 * @param rotation Change in angle since the previous event, in degrees
	 */
	onRotate(position, rotation) {}

	/**
	 * Called while two fingers pinch.
	 * @param position Midpoint between the fingers, canvas coordinates
	 * @param scale About 1 plus the relative change in finger distance since the previous event
	 *              (above 1 spreading, below 1 pinching)
	 */
	onPinch(position, scale) {}
}

globalThis.Controller = Controller;
export type { Events };
export { Controller as default };
