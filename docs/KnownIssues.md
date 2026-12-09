# Known issues

Found during the documentation pass of December 2026. Line numbers are as of that pass and will drift.
Remove entries as they are fixed.

## Bugs

Ordered roughly by impact.

### 1. `Transform.calculateRelativeFromAbsolute` multiplies in the wrong order
`src/scene/components/Transform.ts` (`calculateRelativeFromAbsolute`)

Computes `relative = absolute * parentInverse`, but `Node.updateChildTransforms` builds
`absolute = parentAbsolute * relative`, so the inverse must be `relative = parentInverse * absolute`.
Wrong whenever the parent has rotation or scale (pure translations commute, which is why it goes unnoticed: the
camera sits under the identity root).

Affects `Node.calculateRelativeFromAbsolute`, `Node.setAbsolutePosition`, `CameraComponent.useCameraViewMatrix`,
`OrbitController.onUpdate`, and anything else that writes `transform.absolute` under a transformed parent.

Fix: `mat4.multiply(this.relative, referenceInverse, this.absolute)`.

### 2. Engine options are shared between engines
`src/engine/Engine.ts` (constructor), `src/Helpers.ts` (`merge`)

`merge(DEFAULT_OPTIONS, options)` writes into and returns the module-level `DEFAULT_OPTIONS`. Every Engine
instance shares one options object: a second `new Engine()` inherits the first one's options, and runtime changes
like `startIdle()` change the defaults.

Fix: `merge({ ...DEFAULT_OPTIONS }, options)`.

### 3. `Camera.fitToView` / `center` + `setPosition` land in the wrong place
`src/rendering/camera/Camera.ts` (`getPosition`, `setPosition`, `fitToView`)

`getPosition()` reads `blockValues.viewInverse`, which is only refreshed when the camera renders.
`setPosition()` derives its offset from `getPosition()`, so a second `setPosition` before the next frame works from
a stale position. `fitToView` does exactly that (`center()` → `setPosition()`, then `setPosition()` again), so the
final position is off by the centering offset. `CameraComponent.lookAt` has the same staleness.

Fix: compute the position from `view` directly, or update `viewInverse` in `setPosition`.

### 4. `RendererComponent.setCastShadows()` does not reach the renderers
`src/scene/components/RendererComponent.ts` (`setCastShadows`), `src/scene/components/MeshRendererComponent.ts`
(`onUpdate`)

`setCastShadows` also sets `previousCastShadows`, so `MeshRendererComponent.onUpdate` never sees a change and never
copies the value to its `SubmeshRenderer`s. Assigning `castShadows` directly (the "backwards compatibility" path)
works; the new API does not.

### 5. Renderer settings only propagate when the node moves
`src/scene/components/MeshRendererComponent.ts` (`onUpdateTransform`)

`onUpdateTransform` returns early when the transform is unchanged, but it is also the only place `node.layer`,
`receiveShadows`, `lightContribution` and `reflectivity` are copied to the renderers. Changing those on a static node
has no effect, and a node whose absolute transform is the identity (the initial cached value) never gets them at
all, including after `updateRenderers()` creates fresh renderers.

Fix: propagate settings separately from the matrix, or reset the cached transform when renderers are (re)created.

### 6. `Controller.keyCode()` never works
`src/scene/components/Controller.ts` (`onKeyDown`, `onKeyUp`)

Both write `keyCodeStates[key]` instead of `keyCodeStates[code]`.

### 7. Asset load errors are swallowed, and a non-descriptor throw hangs loading
`src/loading/Manager.ts` (`load`), `src/loading/ModelsManager.ts`, `TexturesManager.ts`, `ShadersManager.ts`,
`TextManager.ts` (`loadResource`)

The managers catch the real error and `throw descriptor` instead, so the cause of a failed load is never logged.
`Manager.load` then relies on that convention: its `catch (e)` calls `e.serialize(...)`. If anything else is thrown
(a custom manager, a bug in a loader, a `descriptorCallback` returning a new object), the catch block itself throws,
`onLoaded` is never called, and `AssetsManager.load`'s callback never fires.

`removeLoadedResource` also compares descriptors by identity, so a `descriptorCallback` that returns a new object
leaves the entry in `loading` forever.

Fix: throw/reject with a proper error that carries the descriptor (and the cause), log the cause, and keep the
original descriptor from the queue entry for bookkeeping.

### 8. Two `ModelResource`s with the same source share one Node
`src/scene/components/resources/ModelResource.ts` (`load`)

`modelsManager.addDescriptor` returns the cached Node for a repeated source, and `load` adds that same Node under
each ModelResource's node. A Node can only have one parent, so the model ends up in two subnode lists with one
`parent`.

Fix: add `this.model.instantiate()` (or instantiate when the model was already cached).

### 9. Disabled components are never started, or never ended
`src/scene/Scene.ts` (`start`, `end`)

`Scene.start` skips components that are disabled at that point, and `Component.enable()` only calls `onEnable`,
never `onStart`, so they stay unstarted forever. `Scene.end` likewise skips disabled components that have started,
so their `onEnd` never runs and `started` stays true.

Note `Node.addNode` starts components regardless of `enabled`, so behaviour also depends on when the node was added.

### 10. `Node.addComponent` never calls `onLoad`
`src/scene/Node.ts` (`addComponent`)

`addNode` calls `onLoad` then `start` for new components in a running scene; `addComponent` only calls `start`.
Components that queue assets in `onLoad` silently break when added to a live node.

### 11. `Transform.setPosition` / `setRotation` reset scale
`src/scene/components/Transform.ts`

Both rebuild `relative` with `mat4.fromRotationTranslation`, dropping scale. Use `fromRotationTranslationScale`
with the current scale, as `setScale` does.

### 12. Slow drags register as clicks
`src/engine/Input.ts` (`setupClickEvent`)

The click threshold sums the squared per-event deltas (`deltaSq += dx² + dy²`), not the distance from the start
point. Many small moves stay under the limit: 100 moves of 1px is `deltaSq = 100`, still a click after 100px of
travel.

Fix: compare `vec2.squaredDistance(pos, startPosition)` (the `delta` computed in the end handler) against the limit.

### 13. Controllers receive input while disabled
`src/engine/Input.ts` (`dispatch`)

Events are dispatched to all registered controllers regardless of `enabled`. Disabling an `OrbitController` does not
stop mouse rotation or panning (only `zoomIn`/`zoomOut`/`accelerateDelta` check `enabled`).

Fix: skip disabled controllers in `dispatch`.

### 14. Possible frame skipping at the display refresh rate (unverified)
`src/engine/Engine.ts` (`update`)

Frames run only when `delta > interval`. With `requestedFPS: 60` on a 60 Hz display, `requestAnimationFrame`
timestamps jitter around 16.67 ms, so frames slightly under the interval are skipped, causing occasional 30 fps
stutter. Worth measuring; a small tolerance (e.g. `delta > interval - 1`) would avoid it.

### 15. `Node.setAbsolutePosition` ignores the position without a parent
`src/scene/Node.ts` (`setAbsolutePosition`)

When the node has no parent transform it calls `calculateRelativeFromAbsolute()` without ever writing `position`.
Only affects the root and detached nodes. With a parent it also depends on bug 1.

### 16. `Material.instantiate` drops properties
`src/rendering/materials/Material.ts` (`instantiate`)

`stencilLayer` and `depthTested` are not copied to the instance.

### 17. `CameraComponent.unprojectScreenPoint` uses the wrong viewport
`src/scene/components/CameraComponent.ts`

Uses `this.node.scene.camera.target` (the main camera) instead of `this.camera.target`, and ignores the viewport
position (`offset` is always zero). Wrong for secondary cameras and offset viewports. `screenPointToViewportPoint`
and `worldToScreenPoint` use the component's own camera, so the three are inconsistent.

### 18. `captureScreenshot` likely captures a blank image
`src/engine/Engine.ts` (`update`, `_captureScreenshot`)

The capture runs inside `update()`, which is called before the frame renders. Without
`preserveDrawingBuffer: true` the drawing buffer has already been cleared at that point. Capture after
`scene.render` instead.

### 19. Auto model format detection is fragile
`src/scene/descriptors/ModelDescriptor.ts` (`getFormat`)

Takes everything after the last `.`, so `model.glb?v=2` gives `glb?v=2` and `MODEL.GLB` gives `GLB`; neither has a
loader. Strip query/hash and lowercase. URLs without an extension need an explicit format.

### 20. `TexturesManager.imageCache` never shrinks and caches failures
`src/loading/TexturesManager.ts` (`loadImage`)

Every decoded image stays referenced for the life of the manager (`cleanCache` doesn't touch it), and a rejected
promise stays cached, so a failed image can never be retried.

### 21. `Manager.removeFromCache` takes a key, not a descriptor
`src/loading/Manager.ts`

Deletes `cache[descriptor]`, which only works if given the serialized key, and decrements `cacheSize` even when
nothing was removed, which skews `getProgress()`.

### 22. Engine cannot be torn down
`src/engine/Engine.ts` (constructor)

Listeners on `document` (`visibilitychange`, fullscreen events) and the canvas are never removed, and there is no
`destroy()`. Creating engines repeatedly (single-page apps, hot reload) leaks them, and old engines keep reacting to
visibility changes.

### 23. Keyboard events are captured page-wide
`src/engine/Input.ts` (`setupKeyEvents`)

Key listeners are on `document`, so typing into an `<input>` elsewhere on the page reaches controllers. Consider
ignoring events whose target is an editable element, or listening on a focusable canvas.

Related: keys held when the window loses focus stay "down" in `Controller.key()`; clear key state on `blur`.

### 24. `Engine.getImmersiveSupport` never reports WebXR
`src/engine/Engine.ts`

The WebXR checks are commented out, so only `legacy-ar` / `legacy-vr` are ever returned, while `startImmersive`
still defaults to `"ar"`.

### 25. `FRAK.isWebGLSupported` checks the wrong version
`src/Helpers.ts`

Checks WebGL 1; the engine requires WebGL 2.

### 26. `Input.addListener` remover can delete the wrong listener
`src/engine/Input.ts` (`addListener`)

`list.splice(list.indexOf(remove), 1)` removes the last listener if `remove` is called twice (`indexOf` returns -1).
Not currently triggered, but easy to hit. Guard on the index.

## Dead code and unused options

- `Input.bind` is a no-op, so `Controller.bind` does nothing and the WASD/arrow bindings in `FlightController` and
  `OrbitController` are dead. `accelerateDelta` would produce NaN if they were revived, since the bindings pass no
  `deltaTime`.
- `Controller.getPriority`, `onPan`, `onButtonDown`, `onButtonUp`, `onKeyStateChange` and
  `Component.onAfterStart` are never called by the engine.
- `MeshRendererComponent.setTransparency` sets `renderer.transparent`, which nothing reads.
- `Input.update` and `Engine.resize` are empty.
- Engine options `debug`, `softShadows` and `ssao` are never read. Conversely `ssaoGDisplace`, `ssaoRadius`,
  `ssaoDivider`, `ssaoLuminanceInfluence` and `ssaoBrightness` are read by the SSAO stages but are not part of the
  `Options` type, and `merge` ignores unknown keys, so they can't be passed to the constructor (only assigned to
  `engine.options` afterwards).
- `Helpers.ts`: `FRAK.raf`, `FRAK.caf`, `FRAK.requestAnimationFrame`, `FRAK.cancelAnimationFrame`,
  `FRAK.parseJSON`, `FrakCallback` (use `.bind`) and the vendor-prefixed fullscreen fallbacks are legacy.

## Suggestions

- **Consistent "not found" values.** `getComponent` returns `null`, while `getComponents`, `find`,
  `findChildWithName`, `getSubmeshRenderer`, `screenPointToRay` and `unprojectScreenPoint` return `false`, and
  `Node.scene`/`Node.parent` use `false` for "none". Standardise on `null` (and `[]` for lists) in the next major
  version.
- **Types.** Most public fields and parameters are `any` (`Node.scene`, `Node.parent`, `Scene.light`, the vec/mat
  parameters). Typing the core classes (Node, Scene, Transform, camera components) would catch several of the bugs
  above at compile time.
- **`MeshRendererComponent.onUpdate` runs every frame** for every mesh renderer just to watch `castShadows`. With
  `setCastShadows` fixed, the polling (and the `onUpdate` override) could go, which also takes these components out
  of `Scene.updatedComponents`.
- **`ModelsManager.load` callback** fires before the models' textures and shaders have loaded. Either wait for them
  before calling back, or keep it and rely on `AssetsManager.load` (documented for now).
- **Mouse wheel zoom ignores magnitude.** `OrbitController.onMouseWheel` zooms a full step per event, so
  trackpads (many small events) zoom very fast. Scale by `delta`.
- **`Scene.start` busy-waits** in 50 ms slices with `Date`. `performance.now()` and yielding with
  `requestAnimationFrame` or `scheduler.yield()` would be cleaner.
- **Error handling.** Several places `throw` strings (`Node.addNode`, `RenderingContext`, `Shader`); throw `Error`s
  so stack traces survive.
- **`Camera.stereo` / `stereoEyeDistance`** are closures assigned in the constructor, and
  `stereoEyeDistance(0)` cannot set 0. Make them plain fields or accessors.
- **`ShadersManager` logs every built-in shader load** with `console.log`; drop it or put it behind `options.debug`
  (which would give that option a purpose).
- **No automated tests.** `npm test` is a stub; the HTML pages in `tests/` are manual. Several bugs above (1, 2, 3,
  6, 11, 12) are pure logic and could be covered by unit tests without WebGL.
