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
- 2026-12-06: the local relight after an edit seeded its refill only from neighbours of the cells it had cleared, so carving a block beside open-sky air (sky above the heightmap is virtual, never stored) cleared nothing and left the dug tunnel at sky 0; sealing a lit tunnel left the old daylight inside, which a comment called acceptable "until a full relightColumn". Its tests only edited next to stored light, and the real level hid the bug because the lamp edits re-flooded the corridor → test an incremental update (local relight, partial re-mesh, cache) against the full recomputation of the same world over many random edits of every kind (carve, place, emitter on/off) next to every kind of source (stored sky, open sky, block light, a border); and seed a refill from the changed cell's six neighbours, not only from cells that were cleared.
- 2026-12-07: test 15 ("edits match a full relight") read light through getLight, which runs the lazy exact relight on stale columns, in a 2x2-column world where every column was within that fix-up's reach, and its reference was the engine's own relightColumn; it passed while one block placed at the corridor exit dropped the corridor entrance's sky 34 blocks away from 14 to 0 → compare the raw stored result (bypass lazy fix-up hooks), in a world bigger than any fix-up's reach, against a reference written independently from the spec (one global flood, no columns).
- 2026-12-07: the plan's "time to first playable frame < 2 s" was printed but never checked (smoke only required geometry within 15 s), so a 7.9 s boot passed and was committed → every row of the plan's performance table is a check against the plan's own number.
- 2026-12-07: Step 4 required a browser check (break the LAMP; frames until the edited section and all dirty sections re-mesh; loop JS on those frames), smoke never got one, and PROGRESS still said "mining stays within 1 frame" → before committing, tick each required check in the task against output you pasted; a required check that doesn't exist is a missing item, not a pass.
- 2026-12-07: a light-edit fix made every setBlock 17–37 ms because its clear still wiped the whole connected lit region (8,616 cells) to change 0–164 cells, 30× the cost of relighting a whole column (0.7 ms), and no check printed it → for any incremental update, print its time next to the full recompute's, and the cells it touched next to the cells whose value changed; touched ≫ changed is a bug even when the result is right.
- 2026-12-07: the browser edit check called world.setBlock before wrapping the animation loop, so a 33 ms relight was reported as "worst loop JS 3.1 ms"; in the game, mining runs in the click handler, also outside the loop → time the action itself and add it to the loop JS of the frame it delays; a check must enclose the work it claims to measure.
- 2026-12-07: relightColumn's border table had the right x pair and a wrong z entry ([0, 0, CZ - 1] instead of [CZ - 1, 0, 1]), so the +z border was never relit and the full relight depended on column order (1,490 cells too dark in reverse order); it went unseen through Stage D because the border test only crossed an x border → when code lists axes or directions separately, test every axis and direction (both orders), not one representative.
- 2026-12-08: re-ran the 4-minute smoke check only to find the screenshot path, which the first run had already printed (`info  screenshot …`) → before re-running a slow command, search the output you already have; to keep a long output whole, `2>&1 | tee /tmp/<name>.log | tail -n 60` and grep the log.
- 2026-12-13: ran smoke five times with `background: true` and polled it with ps/tail; the model generating alongside loaded the machine, smoke's frame-time checks failed (loop JS 25.8 ms), and the commit's Flaky-ok blamed "machine load" without saying the load was its own → run smoke in the foreground with timeout 600000, and before blaming load, check what was running during the measurement.
- 2026-12-13: compacted mid-step (the step was pasted into a session already at 79K tokens), then typed the prompt's 150-line smoke block from the summary: a different pool layout and helpers that don't exist. It caught this a minute later, replaced the block by extracting it byte for byte from the prompt file, and checked every code fence against the repo; PROGRESS didn't mention the slip → after a compaction, copy reference code only from the prompt file, then check it byte for byte, and report any slip you fixed.
- 2026-12-17: applied a step's 33 replace pairs with its own script, from a hand-typed table of prompt line numbers; two old blocks were typed one line short, so a file got a stray `}` twice. The script's "old block matches exactly once" guard passed, because the shorter block still matched once; `node --check` caught it → when a script applies a prompt's code, find each block by parsing the ``` fence lines, never by typed line numbers; then run `node --check` on every changed file and compare the last commit plus the pairs with the result before running any test.
- 2026-12-17: edited PROGRESS.md after `git add`, committed without adding it again, and the step ended as two commits (the guard refuses amends) → after the last edit, `git add` the step's files again and read `git status --short` before `git commit`: every file of the step in the left column, nothing in the right column.
