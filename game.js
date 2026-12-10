'use strict';
/* NUMERIA - math-runner battle game. Vanilla canvas, no dependencies. */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);
const hud = $('hud'), menu = $('menu'), over = $('over'), win = $('win');

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * DPR; canvas.height = H * DPR;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);
resize();

const LANE_X = () => [W * 0.28, W * 0.72];
const PLAYER_Y = () => H * 0.78;

/* ---------- audio (tiny WebAudio bleeps) ---------- */
let AC = null;
function beep(freq, dur, type, vol) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.06, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + dur);
  } catch (e) {}
}
const sfx = {
  good: () => { beep(523, .12, 'square'); setTimeout(() => beep(784, .15, 'square'), 90); },
  bad: () => beep(160, .25, 'sawtooth', .08),
  hit: () => beep(90, .18, 'sawtooth', .1),
  win: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .18, 'square'), i * 120)); },
  lose: () => { [330, 262, 196, 131].forEach((f, i) => setTimeout(() => beep(f, .22, 'sawtooth', .08), i * 140)); }
};

/* ---------- game state ---------- */
const S = {
  mode: 'menu',          // menu | playing | bosswalk | gameover | victory
  level: 1, army: 10,
  rows: [],              // active rows coming down
  rowIndex: 0, rowsTotal: 0,
  speed: 170,            // px/s scroll
  px: 0, targetLane: 0,  // player x + lane
  boss: null,
  particles: [], floats: [], confetti: [],
  shake: 0, best: parseInt(localStorage.getItem('numeria_best') || '1', 10),
  bgT: 0
};
$('best').textContent = S.best;

/* ---------- row generation ---------- */
function rand(a, b) { return a + Math.random() * (b - a); }
function ri(a, b) { return Math.round(rand(a, b)); }

function opValue(op, army) {
  switch (op.k) {
    case '+': return army + op.n;
    case '-': return Math.max(1, army - op.n);
    case 'x': return army * op.n;
    case '/': return Math.max(1, Math.floor(army / op.n));
  }
}
function opLabel(op) { return (op.k === 'x' ? '×' : op.k === '/' ? '÷' : op.k) + op.n; }

function genGatePair(army, level) {
  // once the army is big, multipliers show up more often (they're the right choice)
  const pool = army >= 40 ? [
    { k: 'x', n: 2 },
    { k: 'x', n: Math.random() < 0.35 ? 3 : 2 },
    { k: 'x', n: 2 },
    { k: '+', n: ri(15 + level * 4, 35 + level * 8) },
    { k: '-', n: ri(8, 20 + level * 4) },
    { k: '/', n: 2 }
  ] : [
    { k: '+', n: ri(8 + level * 3, 20 + level * 6) },
    { k: '+', n: ri(15 + level * 4, 35 + level * 8) },
    { k: 'x', n: 2 },
    { k: 'x', n: Math.random() < 0.25 ? 3 : 2 },
    { k: '-', n: ri(8, 20 + level * 4) },
    { k: '/', n: 2 }
  ];
  // pick two distinct, make sure at least one is not a downgrade in 85% of rows
  let a, b, tries = 0;
  do {
    a = pool[ri(0, pool.length - 1)];
    b = pool[ri(0, pool.length - 1)];
    tries++;
  } while (tries < 30 && (a === b || (opLabel(a) === opLabel(b)) ||
    (opValue(a, army) <= army && opValue(b, army) <= army)));
  return [a, b];
}

function genRow(army, level, idx) {
  const isEnemy = idx > 1 && Math.random() < 0.30;
  const y = -80;
  if (isEnemy) {
    // the weak lane never kills: deaths only come from picking the big squad
    const weak = Math.min(Math.max(2, Math.round(army * rand(0.12, 0.38))), Math.max(1, army - 1));
    // strong squad: sometimes beatable (costly), sometimes a wall
    const strong = Math.random() < 0.55
      ? Math.round(army * rand(0.5, 0.85))
      : Math.round(army * rand(1.2, 1.9));
    return { type: 'enemy', y, nums: Math.random() < 0.5 ? [weak, strong] : [strong, weak], resolved: false };
  }
  return { type: 'gate', y, ops: genGatePair(army, level), resolved: false };
}

/* ---------- level setup ---------- */
function startLevel(level, army) {
  S.level = level; S.army = army;
  S.rowsTotal = Math.min(8 + level, 14);
  S.rowIndex = 0; S.rows = [];
  S.speed = Math.min(170 + (level - 1) * 14, 300);
  S.boss = null; S.mode = 'playing';
  S.px = LANE_X()[0]; S.targetLane = 0;
  $('lvl').textContent = level;
  hud.classList.remove('hidden');
  menu.classList.add('hidden'); over.classList.add('hidden'); win.classList.add('hidden');
  // boss number: tuned so thoughtful play wins, sloppy play falls short
  const b = Math.round(150 * Math.pow(2.2, level - 1));
  S.bossNum = b;
  $('bossn').textContent = b;
}

/* ---------- effects ---------- */
function floatText(txt, x, y, color) {
  S.floats.push({ txt, x, y, t: 0, color: color || '#fff' });
}
function burst(x, y, color, n) {
  for (let i = 0; i < (n || 14); i++) {
    const a = rand(0, Math.PI * 2), v = rand(60, 220);
    S.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, color });
  }
}
function makeConfetti() {
  for (let i = 0; i < 120; i++) {
    S.confetti.push({
      x: rand(0, W), y: rand(-H, 0), w: rand(5, 9), h: rand(8, 14),
      vy: rand(120, 300), vx: rand(-40, 40), rot: rand(0, 6), vr: rand(-4, 4),
      color: ['#ffd166', '#ff6b6b', '#4ecdc4', '#a78bfa', '#f6f6f6'][ri(0, 4)]
    });
  }
}

/* ---------- drawing helpers ---------- */
function drawCrowd(x, y, count, color, maxDots) {
  const dots = Math.min(count, maxDots || 60);
  const r = Math.max(3, Math.min(5.5, 260 / Math.max(10, count) * 0.4));
  ctx.fillStyle = color;
  for (let i = 0; i < dots; i++) {
    const a = (i / dots) * Math.PI * 2 * 2.39996; // golden angle spiral
    const rad = 4 + Math.sqrt(i) * r * 1.9;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * rad, y + Math.sin(a) * rad * 0.6, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // number badge
  ctx.font = '800 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const label = String(count);
  const tw = ctx.measureText(label).width + 22;
  ctx.fillStyle = 'rgba(8,12,22,.78)';
  ctx.beginPath();
  ctx.roundRect(x - tw / 2, y - 66, tw, 30, 15);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(label, x, y - 44);
}

function drawGate(row) {
  const lx = LANE_X();
  const gy = row.y;
  const laneW = W * 0.40, gateH = 58;
  for (let i = 0; i < 2; i++) {
    const x = lx[i];
    const val = opValue(row.ops[i], S.army);
    const good = val > S.army;
    ctx.fillStyle = good ? 'rgba(46,204,113,.25)' : 'rgba(231,76,60,.25)';
    ctx.strokeStyle = good ? '#2ecc71' : '#e74c3c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(x - laneW / 2, gy - gateH / 2, laneW, gateH, 12);
    ctx.fill(); ctx.stroke();
    ctx.font = '900 26px system-ui, sans-serif';
    ctx.fillStyle = good ? '#7dffb2' : '#ff9a8b';
    ctx.textAlign = 'center';
    ctx.fillText(opLabel(row.ops[i]), x, gy + 9);
  }
}

function drawEnemyRow(row) {
  const lx = LANE_X();
  for (let i = 0; i < 2; i++) {
    drawCrowd(lx[i], row.y, row.nums[i], '#e74c3c', 34);
  }
}

function drawBackground(dt) {
  S.bgT += dt;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#16233a'); g.addColorStop(1, '#0b1322');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // road
  ctx.fillStyle = 'rgba(255,255,255,.045)';
  ctx.fillRect(W * 0.08, 0, W * 0.84, H);
  // moving dashes
  ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 4;
  ctx.setLineDash([26, 34]);
  ctx.lineDashOffset = -(S.bgT * S.speed) % 60;
  ctx.beginPath(); ctx.moveTo(W * 0.5, 0); ctx.lineTo(W * 0.5, H); ctx.stroke();
  ctx.setLineDash([]);
}

/* ---------- update ---------- */
let lastT = 0, spawnTimer = 0;

function update(dt) {
  if (S.mode !== 'playing' && S.mode !== 'bosswalk') return;

  // spawn rows
  if (S.mode === 'playing' && S.rowIndex < S.rowsTotal) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      S.rows.push(genRow(S.army, S.level, S.rowIndex));
      S.rowIndex++;
      spawnTimer = 1.05; // seconds between rows
    }
  }

  // player lane movement
  const tx = LANE_X()[S.targetLane];
  S.px += (tx - S.px) * Math.min(1, dt * 12);

  const py = PLAYER_Y();

  // scroll rows
  for (const row of S.rows) {
    row.y += S.speed * dt;
    if (!row.resolved && row.y >= py) {
      row.resolved = true;
      const lane = S.px < W / 2 ? 0 : 1;
      if (row.type === 'gate') {
        const op = row.ops[lane];
        const before = S.army;
        S.army = opValue(op, S.army);
        const diff = S.army - before;
        if (diff > 0) { sfx.good(); floatText('+' + diff, S.px, py - 90, '#7dffb2'); burst(S.px, py - 40, '#2ecc71'); }
        else if (diff < 0) { sfx.bad(); floatText(String(diff), S.px, py - 90, '#ff9a8b'); burst(S.px, py - 40, '#e74c3c'); S.shake = 8; }
        else floatText(opLabel(op), S.px, py - 90, '#fff');
      } else {
        const n = row.nums[lane];
        if (n >= S.army) {
          S.army = 0; S.shake = 18; sfx.lose();
          burst(S.px, py - 40, '#e74c3c', 30);
          return gameOver('El escuadrón de ' + n + ' te aplastó en el nivel ' + S.level);
        }
        S.army -= n; S.shake = 10; sfx.hit();
        floatText('-' + n, S.px, py - 90, '#ff9a8b');
        burst(S.px, py - 40, '#e74c3c');
      }
    }
  }
  S.rows = S.rows.filter(r => r.y < H + 120);

  // boss phase
  if (S.mode === 'playing' && S.rowIndex >= S.rowsTotal && S.rows.length === 0) {
    S.mode = 'bosswalk';
    S.boss = { y: -140, n: S.bossNum, engaged: false };
  }
  if (S.mode === 'bosswalk' && S.boss) {
    S.boss.y += S.speed * 0.85 * dt;
    if (!S.boss.engaged && S.boss.y >= py) {
      S.boss.engaged = true;
      if (S.army > S.boss.n) {
        S.shake = 16; sfx.win();
        burst(W / 2, py - 60, '#ffd166', 40);
        return victory();
      }
      S.shake = 20; sfx.lose();
      burst(W / 2, py - 60, '#e74c3c', 40);
      return gameOver('El ejército central de ' + S.boss.n + ' era mayor que el tuyo (' + S.army + ')');
    }
  }

  // fx
  S.shake = Math.max(0, S.shake - dt * 30);
  for (const p of S.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt; }
  S.particles = S.particles.filter(p => p.t < 0.7);
  for (const f of S.floats) { f.t += dt; f.y -= 60 * dt; }
  S.floats = S.floats.filter(f => f.t < 1);
}

/* ---------- render ---------- */
function render() {
  ctx.save();
  if (S.shake > 0) ctx.translate(rand(-S.shake, S.shake) * .5, rand(-S.shake, S.shake) * .5);

  drawBackground(0);

  for (const row of S.rows) {
    if (row.type === 'gate') drawGate(row); else drawEnemyRow(row);
  }
  if (S.boss && S.mode === 'bosswalk') {
    drawCrowd(W / 2, S.boss.y, S.boss.n, '#c0392b', 80);
    ctx.font = '900 24px system-ui'; ctx.fillStyle = '#ffd166'; ctx.textAlign = 'center';
    ctx.fillText('👑 EJÉRCITO CENTRAL', W / 2, S.boss.y - 110);
  }

  // player army
  if (S.mode === 'playing' || S.mode === 'bosswalk') {
    drawCrowd(S.px, PLAYER_Y() - 20, S.army, '#4ecdc4');
  }

  // particles
  for (const p of S.particles) {
    ctx.globalAlpha = 1 - p.t / 0.7;
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
  }
  ctx.globalAlpha = 1;

  // floating texts
  for (const f of S.floats) {
    ctx.globalAlpha = 1 - f.t;
    ctx.font = '900 30px system-ui'; ctx.fillStyle = f.color; ctx.textAlign = 'center';
    ctx.fillText(f.txt, f.x, f.y);
  }
  ctx.globalAlpha = 1;

  // confetti (victory overlay backdrop also gets some)
  for (const c of S.confetti) {
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    ctx.fillStyle = c.color; ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    ctx.restore();
  }
  ctx.restore();
}

function loop(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0);
  lastT = t;
  update(dt);
  // confetti keeps falling on victory screen
  for (const c of S.confetti) { c.y += c.vy * dt; c.x += c.vx * dt; c.rot += c.vr * dt; if (c.y > H + 20) c.y = rand(-60, -10); }
  render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/* ---------- flow ---------- */
function gameOver(reason) {
  S.mode = 'gameover';
  if (S.level > S.best) { S.best = S.level; localStorage.setItem('numeria_best', String(S.best)); $('best').textContent = S.best; }
  $('over-reason').textContent = reason;
  $('over-lvl').textContent = S.level;
  $('over-army').textContent = Math.max(0, S.army);
  setTimeout(() => over.classList.remove('hidden'), 600);
}
function victory() {
  S.mode = 'victory';
  makeConfetti();
  if (S.level + 1 > S.best) { S.best = S.level + 1; localStorage.setItem('numeria_best', String(S.best)); $('best').textContent = S.best; }
  $('win-army').textContent = S.army;
  $('win-boss').textContent = S.boss.n;
  $('win-next').textContent = 'Nivel ' + (S.level + 1) + ': el ejército central será de ' + Math.round(150 * Math.pow(2.2, S.level)) + '.';
  setTimeout(() => win.classList.remove('hidden'), 700);
}

function shareText() {
  return '🎖️ Nivel ' + S.level + ' en NUMERIA con un ejército de ' + S.army +
    '. ¿Puedes superarme? https://numeria-bw5.pages.dev';
}
function doShare() {
  const txt = shareText();
  if (navigator.share) { navigator.share({ text: txt }).catch(() => {}); return; }
  const wa = 'https://wa.me/?text=' + encodeURIComponent(txt);
  window.open(wa, '_blank');
}

/* ---------- input ---------- */
function pickLane(i) {
  if (S.mode !== 'playing' && S.mode !== 'bosswalk') return;
  S.targetLane = i;
}
canvas.addEventListener('pointerdown', e => pickLane(e.clientX < W / 2 ? 0 : 1));
window.addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' || e.key === 'a') pickLane(0);
  if (e.key === 'ArrowRight' || e.key === 'd') pickLane(1);
});

$('btn-start').addEventListener('click', () => { startLevel(1, 10); });
$('btn-retry').addEventListener('click', () => { S.confetti = []; startLevel(1, 10); });
$('btn-next').addEventListener('click', () => { S.confetti = []; startLevel(S.level + 1, 10); });
$('btn-share1').addEventListener('click', doShare);
$('btn-share2').addEventListener('click', doShare);
