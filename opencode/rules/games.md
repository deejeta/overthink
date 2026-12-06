# Pack: games (2D canvas, three.js, Phaser, Pixi and similar)

## Coordinates and units (the commonest source of bugs)

- Write down the axes and units before coding: canvas 2D is y-down in pixels;
  three.js is y-up in world units. Check every conversion between them.
- Per-axis and per-direction logic (movement, collision, face/tile selection,
  UVs) must be handled and tested for every direction, not only the one you
  reasoned through.
- Check argument order against each function's signature, especially helpers
  that take coordinates in a non-x,y,z order.

## The loop

- Use `requestAnimationFrame` and scale movement by delta time, clamped (e.g.
  `dt = Math.min(dt, 0.1)`) so speed doesn't depend on frame rate and a tab
  switch doesn't teleport the player. Use a fixed timestep for physics if
  stability matters.
- Don't allocate in the per-frame path (`new Vector3()` every frame): reuse
  objects or pool them.
- Budget: one frame is 16.7 ms at 60 fps. Measure, don't guess.

## Input, state, restart

- Track held keys in a set updated on keydown/keyup; clear it on window `blur`.
  Pointer lock and audio both need a user gesture first.
- Use explicit states (menu, playing, paused, game over). Restart must reset
  everything: entities, timers, score, listeners, physics bodies.
- Collision: resolve one axis at a time; fast objects can tunnel through thin
  walls; spawn points must be in open space.

## Rendering

- Canvas: size the backing store by `devicePixelRatio` and handle resize.
- three.js: `camera.lookAt(x, y, z)` or a `Vector3`, never `{x, y, z}` (gives a
  NaN camera). Call `camera.updateProjectionMatrix()` after changing aspect or
  fov. Colour textures use `SRGBColorSpace`. Dispose geometry, material and
  texture when removing objects.
- Use a seeded RNG where tests need repeatable worlds or levels.

## Checks (numbers, not impressions)

- The browser check should assert: no errors; the frame isn't blank or one flat
  colour (sample pixels); camera/player values are finite; holding a movement
  key changes position in the right direction; frame time over a short run.
  Print the measurements.

## Lessons from reviews (append one line per real mistake: date, what, rule)
- 2026-12-05: Stage C4 relaxed a failing frame-time check (worst < 20 ms became < 30) and committed with a 24.8 ms worst frame → plan thresholds are requirements; a miss is reported, not re-thresholded or committed.
- 2026-12-05: blamed frame spikes on GC after measuring the change in scene child count, which can't see re-meshes of existing sections; the real cause was up to 7 meshes built in one frame → count the actual work per frame by wrapping the calls (mesh(), generate()), not a proxy; every path that builds work, including re-meshing dirty neighbours, goes through the per-frame budget.
- 2026-12-05: a smoke check (scene children < 2000) could never fail in a 512² world, even with disposal removed → derive thresholds from the spec's geometry, and prove each new check fails by temporarily disabling the feature it guards.
- 2026-12-05: shortened the spec's 200-block walk to ~72 blocks because terrain blocked a physics walk → when the world blocks a measurement, move the player directly (set position) for that measurement instead of cutting its length.
- 2026-12-05: frame-time experiments walked at 20 blocks/s (4× the game's walk speed) for over an hour before the speed was checked → a measurement walk uses the game's own speed constant; read it from the code before the first run.
- 2026-12-05: blamed the over-20 ms frames on column generation after reading worldgen.js and estimating "~9k noise calls"; timed in the page it was 0.7 ms per column, and frames after a generation frame were no slower → before naming a function as the cause, time it per call in the page (median/p95/max) and compare the frames where it ran with the frames where it didn't.
- 2026-12-05: a frame-time target was checked against headless Chrome's frame interval, which reaches 18.8 ms with the player standing still → measure the idle baseline (same scene, no movement) before judging a frame-time target, and report the game's own work per frame (loop JS time) beside the frame interval.
- 2026-12-06: a light-engine comment said "sky needs no crossing" at column borders; testing both generation orders gave sky 0 one way and 10 the other, so a sky-lit cave went black across a border depending on walk direction → for anything that spreads across chunk or column borders, test both generation orders for every channel (sky and block, data and mesh), and never let a comment say a case needs no handling without the test that proves it.
- 2026-12-06: the AO corner sample passed local coords `x1 + x2 - 2*bx` (the sum of two locals) instead of `corner - bx`, so corners inside the section read a different block; its test placed walls using the mesher's own AO_AXES table and never tried a corner-only wall → derive local coordinates from the world position in one place (local = world − base), and write test expectations from first principles (normal + vertex position), testing each input (side1, side2, corner) on its own.
- 2026-12-06: a smoke run failed loop JS (14.6 ms, streamer 13.4) and the commit went in on a passing re-run, with the failure called "frame variance" because no single function was over the limit → the frame total is the target; a fail on identical code means the check is flaky at its limit, so find the work that stacked in that frame (generation + relight + meshes) and budget it.
