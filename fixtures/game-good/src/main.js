const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const W = cv.width, H = cv.height, ROWS = 5, COLS = 10, BW = 44, BH = 16, GAP = 4, TOP = 60;
const COLORS = ['#e74c3c', '#e67e22', '#f1c40f', '#2ecc71', '#3498db'];
const keys = {};
let state, score, lives, bricks, paddle, ball;

function reset() {
  state = 'ready'; score = 0; lives = 3;
  bricks = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++)
    bricks.push({ x: GAP + c * (BW + GAP) + 2, y: TOP + r * (BH + GAP), alive: true, color: COLORS[r] });
  paddle = { x: W / 2 - 40, y: H - 30, w: 80, h: 12 };
  serve();
}
function serve() { ball = { x: W / 2, y: H - 60, vx: 180, vy: -320, r: 6 }; }

addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Space') {
    e.preventDefault();
    if (state === 'ready') state = 'playing';
    else if (state === 'over' || state === 'won') { reset(); state = 'playing'; }
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

function update(dt) {
  const dir = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0);
  paddle.x = Math.max(0, Math.min(W - paddle.w, paddle.x + dir * 480 * dt));
  if (state !== 'playing') return;
  ball.x += ball.vx * dt; ball.y += ball.vy * dt;
  if (ball.x < ball.r) { ball.x = ball.r; ball.vx = Math.abs(ball.vx); }
  if (ball.x > W - ball.r) { ball.x = W - ball.r; ball.vx = -Math.abs(ball.vx); }
  if (ball.y < ball.r) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); }
  if (ball.vy > 0 && ball.y + ball.r >= paddle.y && ball.y < paddle.y + paddle.h &&
      ball.x >= paddle.x && ball.x <= paddle.x + paddle.w) {
    ball.vy = -Math.abs(ball.vy);
    ball.vx = ((ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2)) * 300;
  }
  for (const b of bricks) {
    if (!b.alive) continue;
    if (ball.x + ball.r > b.x && ball.x - ball.r < b.x + BW && ball.y + ball.r > b.y && ball.y - ball.r < b.y + BH) {
      b.alive = false; ball.vy = -ball.vy; score += 10; break;
    }
  }
  if (ball.y - ball.r > H) {
    lives -= 1;
    if (lives <= 0) state = 'over'; else serve();
  }
  if (bricks.every((b) => !b.alive)) state = 'won';
}

function draw() {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  for (const b of bricks) if (b.alive) { ctx.fillStyle = b.color; ctx.fillRect(b.x, b.y, BW, BH); }
  ctx.fillStyle = '#fff'; ctx.fillRect(paddle.x, paddle.y, paddle.w, paddle.h);
  ctx.beginPath(); ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2); ctx.fill();
  ctx.font = '16px system-ui'; ctx.fillText(`Score ${score}   Lives ${lives}`, 10, 24);
  const msg = { ready: 'Press Space to start', over: 'Game over - Space to restart', won: 'You win! - Space to restart' }[state];
  if (msg) { ctx.textAlign = 'center'; ctx.font = '24px system-ui'; ctx.fillText(msg, W / 2, H / 2); ctx.textAlign = 'left'; }
}

function publish() {
  window.game = {
    state, score, lives, bricksLeft: bricks.filter((b) => b.alive).length,
    paddle: { x: paddle.x, y: paddle.y, w: paddle.w, h: paddle.h },
    ball: { x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy }, width: W, height: H,
  };
}

let last = performance.now();
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  update(dt); draw(); publish();
  requestAnimationFrame(frame);
}
reset(); publish(); requestAnimationFrame(frame);
