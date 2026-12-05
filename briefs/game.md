Make a brick-breaker game in the browser on a 2D canvas: a paddle moved with the Left/Right arrow keys (and A/D), a ball, 5 rows of 10 bricks, a score, 3 lives, and game-over and win screens. Press Space to start and to restart. It should run smoothly at 60 fps.

For automated testing, keep `window.game` up to date with `{ state, score, lives, bricksLeft, paddle: {x, y, w, h}, ball: {x, y, vx, vy}, width, height }`, where `state` is one of `"ready"`, `"playing"`, `"over"`, `"won"`.

Use Vite; `npm run build` must produce a static site in `dist/`.
