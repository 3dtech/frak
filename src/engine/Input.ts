// Helper types

/** Map of active pointers for events */
type ActivePointers = Map<number, PointerEvent>;

/** Removes a listener */
type RemoveListener = () => void;
type CreateListener = (target: EventTarget,
	name: string,
	handler: EventListener,
	options?: AddEventListenerOptions,
) => RemoveListener;

/** Callback for pointer events
 * @param {ActivePointers} touches Map of active pointers
 * @param {number} id The id of the pointer that triggered the event
 * */
type PointerEventCallback = (touches: ActivePointers, id: number) => void;

/** Test if the event should be started on pointer down
 * @param {ActivePointers} touches Map of active pointers
 * @param {number} id The id of the pointer that was pressed
 *
 * @returns {boolean} True if the event should be started
 * */
type TestPointerDown = (touches: ActivePointers, id: number) => boolean;

type Vec2 = [number, number];

import type Engine from './Engine';
import type { Events } from '../scene/components/Controller';
import type Controller from '../scene/components/Controller';

const createListener: CreateListener = (
	target: EventTarget,
	name: string,
	handler: EventListener,
	options?: AddEventListenerOptions,
) => {
	target.addEventListener(name, handler, options);

	return () => target.removeEventListener(name, handler, options);
};

/**
 * Turns DOM pointer, wheel and keyboard events into high-level events (click, drag, wheel, pinch,
 * rotate, key up/down) and dispatches them to every registered Controller. Controllers register
 * themselves when their node joins the scene, so you rarely use this class directly; available as
 * `engine.input`.
 *
 * Positions passed to controllers are in canvas pixels (canvas.width/height, not CSS pixels),
 * origin top-left. The position vector is reused between events: copy it if you keep it.
 *
 * Pointer events are listened to on the canvas; keyboard events on the whole document.
 * Listeners are installed by start() (called by Engine.run()) and removed by pause()/stop().
 */
class Input {
	private readonly cacheVec2 = vec2.create();
	private readonly controllers: Controller[] = [];
	private readonly listeners: RemoveListener[] = [];
	private readonly metaListeners: RemoveListener[] = [];

	/** Constructor
	 * @param engine The engine instance
	 * @param canvas The canvas element we want the events from
	 * */
	constructor(public engine: Engine, private readonly canvas: HTMLCanvasElement) {}

	/** Adds a listener with a remove function that removes itself */
	private addListener(
		target: EventTarget,
		name: string,
		handler: EventListener,
		options?: AddEventListenerOptions,
		list = this.listeners,
	): RemoveListener {
		const innerRemove = createListener(target, name, handler, options);
		const remove = () => {
			innerRemove();
			list.splice(list.indexOf(remove), 1);
		};

		list.push(remove);

		return remove;
	}

	/** Adds a listener to the canvas that is removed when the input is stopped */
	private addMetaListener(
		target: EventTarget,
		name: string,
		handler: EventListener,
		options?: AddEventListenerOptions,
	) {
		return this.addListener(target, name, handler, options, this.metaListeners);
	}

	/** Dispatches an event to all controllers */
	private dispatch<K extends keyof Events>(name: K, ...args: Events[K]) {
		for (const controller of this.controllers) {
			controller.onEvent(name, args);
		}
	}

	/** Removes listeners from a given list */
	private removeListeners(list = this.listeners) {
		for (let i = list.length - 1; i >= 0; i--) {
			list[i]();
		}
	}

	private setupClickEvent() {
		const MAX_DELTA_TIME = 250;
		const MAX_DELTA_SQ = 100;

		const startPosition = vec2.create();
		const delta = vec2.create();
		let startTime = 0;
		let deltaSq = 0;
		let button = -1;

		this.setupPanHandler(
			(touches, id) => touches.size === 1,
			(pos, btn) => {
				vec2.copy(startPosition, pos);

				startTime = performance.now();
				deltaSq = 0;
				button = btn;
			},
			(pos, d, btn) => {
				deltaSq += (d[0] * d[0]) + (d[1] * d[1]);
			},
			(pointers, pos) => {
				if (pointers.size !== 0) {
					return;
				}

				vec2.sub(delta, pos, startPosition);

				const endTime = performance.now();
				const deltaTime = endTime - startTime;

				if (deltaTime > MAX_DELTA_TIME) {
					return;
				}

				if (deltaSq > MAX_DELTA_SQ) {
					return;
				}

				this.dispatch('onClick', this.transformCoordinates(pos), button, delta);
			},
		);
	}

	/** Sets up listeners for input events */
	private setupEvents() {
		if (this.listeners.length) {
			return;
		}

		this.setupPanEvent();
		this.setupWheelEvent();
		this.setupClickEvent();
		this.setupPinchEvent();
		this.setupRotateEvent();
		this.setupKeyEvents();
	}

	/** Sets up listeners for key events */
	private setupKeyEvents() {
		const keydown = (ev: KeyboardEvent) => {
			this.dispatch('onKeyDown', ev.key, ev.code);
		};

		const keyup = (ev: KeyboardEvent) => {
			this.dispatch('onKeyUp', ev.key, ev.code);
		};

		this.addListener(document, 'keydown', keydown, { passive: false });
		this.addListener(document, 'keyup', keyup, { passive: false });
	}

	/** Sets up listeners for meta events */
	private setupMetaEvents() {
		if (this.metaListeners.length) {
			return;
		}

		// Prevent page scroll
		this.addMetaListener(this.canvas, 'touchmove', ev => {
			if (ev.cancelable) {
				ev.preventDefault();
			}
		});

		this.addMetaListener(this.canvas, 'contextmenu', ev => {
			if (ev.cancelable) {
				ev.preventDefault();
			}
		});
	}

	private setupPanEvent() {
		this.setupPanHandler(
			(touches, id) => touches.size === 1,
			undefined,
			(pos: Vec2, delta: Vec2, button: number) => {
				this.dispatch('onMouseMove', this.transformCoordinates(pos), button, delta);
			},
		);
	}

	/** Helper for handling events involving panning */
	private setupPanHandler(
		startPredicate: TestPointerDown,
		started = (pos: Vec2, button: number) => {},
		moved = (pos: Vec2, delta: Vec2, button: number) => {},
		ended = (touches: ActivePointers, pos: Vec2) => {},
	) {
		let id = 0;
		let button = -1;
		const lastXY = vec2.create();
		const xy = vec2.create();
		const delta = vec2.create();

		const start = (touches: ActivePointers, pointerId: number) => {
			const ev = touches.get(pointerId);

			id = pointerId;
			button = ev.button;

			vec2.set(lastXY, ev.clientX, ev.clientY);
			started(lastXY, button);
		};

		const move = (touches: ActivePointers, pointerId: number) => {
			if (pointerId !== id) {
				return;
			}

			const ev = touches.get(pointerId);

			vec2.set(xy, ev.clientX, ev.clientY);
			vec2.sub(delta, xy, lastXY);
			vec2.copy(lastXY, xy);

			moved(xy, delta, button);
		};

		const end = (touches: ActivePointers, pointerId: number) => {
			id = 0;
			button = -1;
			vec2.set(delta, 0, 0);
			ended(touches, lastXY);
		};

		this.setupPointerHandler(start, move, end, startPredicate);
	}

	private setupPinchEvent() {
		const center = vec2.create();
		let aId = 0;
		let bId = 0;
		let startDistance = 0;
		let lastScale = 0;

		this.setupPointerHandler(
			(touches, id) => {
				[aId, bId] = [...touches.keys()];

				const a = touches.get(aId);
				const b = touches.get(bId);

				lastScale = 0;
				startDistance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
			},
			(touches, id) => {
				const a = touches.get(aId);
				const b = touches.get(bId);

				const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

				vec2.set(center, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);

				const eventScale = distance / startDistance;
				const scale = eventScale - lastScale;

				lastScale = eventScale - 1;

				this.dispatch('onPinch', this.transformCoordinates(center), scale);
			},
			() => {},
			(touches, id) => touches.size === 2,
		);
	}

	private setupRotateEvent() {
		const center = vec2.create();
		let aId = 0;
		let bId = 0;
		let lastRotation = 0;

		this.setupPointerHandler(
			(touches, id) => {
				[aId, bId] = [...touches.keys()];
				const a = touches.get(aId);
				const b = touches.get(bId);

				lastRotation = Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * (180 / Math.PI);
			},
			(touches, id) => {
				const a = touches.get(aId);
				const b = touches.get(bId);

				const rotation = Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * (180 / Math.PI);

				vec2.set(center, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);

				let delta = rotation - lastRotation;
				while (delta < -180) {
					delta += 360;
				}

				while (delta > 180) {
					delta -= 360;
				}

				lastRotation = rotation;

				this.dispatch('onRotate', this.transformCoordinates(center), delta);
			},
			() => {

			},
			(touches, id) => touches.size === 2,
		);
	}

	private setupWheelEvent() {
		const pos = vec2.create();
		const handler = (ev: WheelEvent) => {
			if (ev.cancelable) {
				ev.preventDefault();
			}

			let delta = ev.deltaY;
			if (delta === 0) {
				return;
			}

			const direction = Math.sign(delta);

			vec2.set(pos, ev.clientX, ev.clientY);

			this.dispatch('onMouseWheel', this.transformCoordinates(pos), delta, direction);
		};

		this.addListener(this.canvas, 'wheel', handler, { passive: false });
	}

	private transformCoordinates(xy: Vec2) {
		const rect = this.canvas.getBoundingClientRect();

		return vec2.set(
			this.cacheVec2,
			(xy[0] - rect.left) * this.canvas.width / this.canvas.offsetWidth,
			(xy[1] - rect.top) * this.canvas.height / this.canvas.offsetHeight,
		) as Vec2;
	}

	/** Removes the event listeners, but keeps the canvas' scroll/context menu suppression. start() resumes */
	pause() {
		this.removeListeners();
	}

	/**
	 * Starts sending events to a controller. Done automatically when a Controller's node joins the
	 * scene. Events are dispatched to controllers in registration order.
	 * @return False if it was already registered
	 */
	registerController(controller: Controller) {
		const index = this.controllers.indexOf(controller);
		if (index === -1) {
			this.controllers.push(controller);

			return true;
		}

		return false;
	}

	/** Used to set up handlers for events involving pointers
	 * @param start The callback for when the event is started
	 * @param move The callback for when a pointer is moved
	 * @param end The callback for when the event is ended
	 * @param testPointerDown The test for if the event should be started on pointer down,
	 * called *after* pointer added to active pointers
	 * */
	setupPointerHandler(
		start: PointerEventCallback,
		move: PointerEventCallback,
		end: PointerEventCallback,
		testPointerDown: TestPointerDown,
	) {
		const activePointers: ActivePointers = new Map();
		let active = false;
		let removeMove: RemoveListener | null = null;
		let removeUp: RemoveListener | null = null;

		const clear = () => {
			activePointers.clear();

			removeUp?.();
			removeMove?.();

			removeUp = null;
			removeMove = null;

			active = false;
		};

		const pointerUp = (ev: PointerEvent) => {
			if (!activePointers.has(ev.pointerId)) {
				// Ignore other pointers

				return;
			}

			activePointers.delete(ev.pointerId);

			if (active) {
				end(activePointers, ev.pointerId);
			}

			clear();
		};

		const pointerMove = (ev: PointerEvent) => {
			if (activePointers.has(ev.pointerId)) {
				activePointers.set(ev.pointerId, ev);
			} else {
				// Ignore other pointers
				return;
			}

			if (active) {
				// Prevent page panning with touch
				if (ev.cancelable) { // Browser complains
					ev.preventDefault();
				}

				move(activePointers, ev.pointerId);
			}
		};

		const pointerDown = (ev: PointerEvent) => {
			activePointers.set(ev.pointerId, ev);

			if (activePointers.size > 0 && !removeMove && !removeUp) {
				removeUp = this.addListener(window, 'pointerup', pointerUp);
				removeMove = this.addListener(window, 'pointermove', pointerMove);
			}

			const test = testPointerDown(activePointers, ev.pointerId);
			if (!active && test) {
				active = true;

				start(activePointers, ev.pointerId);
			} else if (active && !test) {
				// Too many pointers
				end(activePointers, ev.pointerId);
				clear();
			}
		};

		this.addListener(this.canvas, 'pointerdown', pointerDown);
	}

	/** Installs the event listeners. Called by Engine.run(); safe to call repeatedly */
	start() {
		this.setupMetaEvents();
		this.setupEvents();
	}

	/** Removes all listeners, including the canvas' scroll/context menu suppression */
	stop() {
		this.removeListeners(this.metaListeners);
		this.removeListeners();
	}

	/**
	 * Stops sending events to a controller. Done automatically when a Controller leaves the scene.
	 * @return False if it was not registered
	 */
	unregisterController(controller: Controller) {
		const index = this.controllers.indexOf(controller);
		if (index !== -1) {
			this.controllers.splice(index, 1);

			return true;
		}

		return false;
	}

	/** No-op, kept for backwards compatibility. Events are dispatched as they arrive */
	// eslint-disable-next-line @typescript-eslint/class-methods-use-this, @typescript-eslint/no-empty-function
	update() {}

	/**
	 * @deprecated No-op, kept for backwards compatibility. Key bindings are not supported any more;
	 * override Controller.onKeyDown or poll Controller.key() instead
	 */
	// eslint-disable-next-line @stylistic/max-len
	// eslint-disable-next-line @typescript-eslint/member-ordering, @typescript-eslint/class-methods-use-this, @typescript-eslint/no-empty-function
	bind(...args: any[]) {}
}

globalThis.Input = Input;
export default Input;
