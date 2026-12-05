# Pack: animation (CSS, Web Animations, GSAP, Motion, anime.js, canvas/SVG)

## Smooth by construction

- Animate `transform` and `opacity`. Animating `width`, `height`, `top`, `left`
  or `margin` forces layout every frame and stutters.
- Don't interleave layout reads (`offsetHeight`, `getBoundingClientRect`) with
  style writes in a loop. Read everything first, then write.
- Scroll effects: `IntersectionObserver`, CSS scroll-driven animations or the
  library's scroll plugin, not raw `scroll` handlers doing layout work.

## Use the project's tool, at its version

- Use the animation library already installed and its current API (GSAP 3
  `gsap.to/timeline`, Motion `animate`, anime.js, or plain CSS/WAAPI). Don't
  add a second library.
- Units differ: GSAP and Motion durations are in seconds; CSS takes `s` or `ms`
  explicitly; WAAPI, anime.js and `setTimeout` use milliseconds.

## Lifecycle

- Kill or revert timelines, cancel `requestAnimationFrame` loops and remove
  listeners when the element, component or page goes away.
- Repeated triggers (hover, click, re-render) must not stack animations:
  overwrite or kill the previous one first.
- Set the starting state in CSS so nothing flashes before the script runs.
- SVG: set `transform-box: fill-box; transform-origin: center` when rotating or
  scaling shapes around their own centre.

## Accessibility

- Respect `prefers-reduced-motion: reduce`: replace large movement, parallax and
  autoplay with a fade or the final state. Nothing important may exist only as
  motion.

## Checks (you cannot watch it)

- Test end states and timings as numbers in the browser check. Wait on
  `Promise.all(el.getAnimations().map(a => a.finished))` (or the timeline's
  duration), then assert computed `transform`/`opacity`. Playwright's
  `page.clock` can step time; `page.emulateMedia({ reducedMotion: 'reduce' })`
  checks the reduced-motion path. Screenshot at fixed times, not "after a while".

## Lessons from reviews (append one line per real mistake: date, what, rule)
