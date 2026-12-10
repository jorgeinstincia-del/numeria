'use strict';
/* NUMERIA v3 - math-runner battle game. Vanilla canvas, no dependencies.
   v3: proportional crowds, always-winnable levels (bot-verified), progress
   saving (retry same level), center enemy waves + weapon upgrades. */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);
const hud = $('hud'), menu = $('menu'), over = $('over'), win = $('win');
const FONT = "'Baloo 2', system-ui, sans-serif";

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

const ROAD_L = () => W * 0.10, ROAD_R = () => W * 0.90;
const LANE_X = () => [W * 0.28, W * 0.72];
const CENTER_X = () => W * 0.5;
const CENTER_ZONE = () => W * 0.13; // |px - center| below this = fighting the wave
const PLAYER_Y = () => H * 0.78;
const clampX = x => Math.max(ROAD_L() + 34, Math.min(ROAD_R() - 34, x));
const KILL_RANGE_TOP = () => H * 0.18; // wave can be attacked from here down

/* ---------- audio ---------- */
let AC = null;
function beep(freq, dur, type, vol) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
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
  tick: () => beep(700, .05, 'square', .04),
  shoot: () => beep(880 + Math.random() * 120, .04, 'square', .025),
  powerup: () => { [440, 660, 880].forEach((f, i) => setTimeout(() => beep(f, .12, 'square'), i * 70)); },
  win: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .18, 'square'), i * 120)); },
  lose: () => { [330, 262, 196, 131].forEach((f, i) => setTimeout(() => beep(f, .22, 'sawtooth', .08), i * 140)); }
};

/* ---------- game state ---------- */
const S = {
  mode: 'menu',          // menu | playing | bosswalk | bossfight | gameover | victory
  level: 1, army: 10, weapon: 1,
  rows: [], rowIndex: 0, rowsTotal: 0,
  speed: 170,
  px: 0, pointerX: null, dragging: false,
  keys: { left: false, right: false },
  boss: null, clash: null,
  particles: [], floats: [], confetti: [],
  shake: 0, flash: 0, flashColor: '#fff',
  badgePulse: 0, banner: null,
  runT: 0, bgT: 0, scroll: 0, shootT: 0,
  best: parseInt(localStorage.getItem('numeria_best') || '1', 10),
  savedLevel: parseInt(localStorage.getItem('numeria_level') || '1', 10)
};
$('best').textContent = S.best;

/* weapon: kills per second vs the center wave */
const KILL_RATE = [0, 10, 24, 50, 100, 200];

/* ---------- scenery ---------- */
const clouds = [], bushes = [];
for (let i = 0; i < 5; i++) clouds.push({ x: Math.random(), y: rand(0.04, 0.42), s: rand(0.6, 1.3), v: rand(4, 10) });
for (let i = 0; i < 14; i++) bushes.push({ y: i / 14, side: i % 2, s: rand(0.7, 1.3) });

/* ---------- row generation ---------- */
function rand(a, b) { return a + Math.random() * (b - a); }
function ri(a, b) { return Math.round(rand(a, b)); }

function opValue(op, army, weapon) {
  switch (op.k) {
    case '+': return army + op.n;
    case '-': return Math.max(1, army - op.n);
    case 'x': return army * op.n;
    case '/': return Math.max(1, Math.floor(army / op.n));
    case 'w': return army; // weapon up, army unchanged
  }
}
function opLabel(op) { return op.k === 'w' ? '⚔️+1' : (op.k === 'x' ? '×' : op.k === '/' ? '÷' : op.k) + op.n; }

function genGatePair(army, level, weapon) {
  // mostly small +1/+2/+3 steps; sometimes x2/x3 or a weapon upgrade
  const pool = [
    { k: '+', n: ri(2, 4 + level) },
    { k: '+', n: ri(2, 4 + level) },
    { k: '+', n: ri(3, 6 + level * 2) },
    { k: '+', n: ri(5, 10 + level * 3) },
    { k: 'x', n: 2 },
    { k: '-', n: ri(3, 9 + level * 2) },
    { k: '/', n: 2 }
  ];
  if (army >= 100) pool.push({ k: 'x', n: 3 });
  if (weapon < 5) { pool.push({ k: 'w', n: 1 }); }
  let a, b, tries = 0;
  do {
    a = pool[ri(0, pool.length - 1)];
    b = pool[ri(0, pool.length - 1)];
    tries++;
  } while (tries < 30 && (a === b || opLabel(a) === opLabel(b) ||
    (opValue(a, army, weapon) <= army && a.k !== 'w' && opValue(b, army, weapon) <= army && b.k !== 'w')));
  // a weapon upgrade is guaranteed every few gate rows until maxed
  if (weapon < 5 && S.rowsSinceWeapon >= 4 && a.k !== 'w' && b.k !== 'w') {
    b = { k: 'w', n: 1 };
  }
  // a x2 is guaranteed every few gate rows so the growth floor always beats the boss
  const hasMul = (a.k === 'x' && a.n >= 2) || (b.k === 'x' && b.n >= 2);
  if (!hasMul && S.rowsSinceMul >= 5) {
    b = { k: 'x', n: 2 };
  }
  if (a.k === 'w' || b.k === 'w') S.rowsSinceWeapon = 0; else S.rowsSinceWeapon++;
  if ((a.k === 'x' && a.n >= 2) || (b.k === 'x' && b.n >= 2)) S.rowsSinceMul = 0; else S.rowsSinceMul++;
  return [a, b];
}

function waveKillCapacity(weapon, speed) {
  // what the current weapon can clear if you hold the center for the whole window
  const winTime = (PLAYER_Y() - KILL_RANGE_TOP()) / speed;
  return KILL_RATE[weapon] * winTime;
}

function genRow(army, level, idx, weapon, speed, rowsTotal) {
  const r = Math.random();
  const y = -80;
  // final stretch: always a gate with a guaranteed multiplier option
  if (idx >= rowsTotal - 2) {
    const mul = army >= 30 ? [{ k: 'x', n: 3 }, { k: 'x', n: 2 }] : [{ k: 'x', n: 2 }, { k: '+', n: ri(5, 12 + level * 3) }];
    return { type: 'gate', y, ops: Math.random() < 0.5 ? mul : [mul[1], mul[0]], resolved: false };
  }
  // center enemy wave (oleadas): starts after the first rows. Sized so that
  // holding the center always clears it: skipping it is the real cost.
  if (idx > 1 && r < 0.20) {
    const cap = waveKillCapacity(weapon, speed);
    const n = Math.max(2, Math.round(Math.min(cap * rand(0.45, 0.9), army * 0.35)) + level);
    return { type: 'wave', y, n, n0: n, resolved: false };
  }
  // side enemy squads (uncommon now)
  if (idx > 1 && r < 0.28) {
    const weak = Math.min(Math.max(2, Math.round(army * rand(0.08, 0.22))), Math.max(1, army - 1));
    const strong = Math.random() < 0.5
      ? Math.round(army * rand(0.45, 0.8))
      : Math.round(army * rand(1.1, 1.6));
    return { type: 'enemy', y, nums: Math.random() < 0.5 ? [weak, strong] : [strong, weak], resolved: false };
  }
  return { type: 'gate', y, ops: genGatePair(army, level, weapon), resolved: false };
}

/* ---------- level setup ---------- */
const BOSS_TABLE = [0, 150, 550, 530, 550, 560, 780, 800, 900, 1100, 5600, 7600, 13200, 19000, 43000, 43000, 75000];
function bossNumber(level) {
  if (level < BOSS_TABLE.length) return BOSS_TABLE[level];
  return Math.round(BOSS_TABLE[BOSS_TABLE.length - 1] * Math.pow(1.5, level - BOSS_TABLE.length + 1));
}

function startLevel(level, army) {
  S.level = level; S.army = army; S.weapon = 1;
  S.rowsSinceWeapon = 0;
  S.rowsSinceMul = 0;
  S.rowsTotal = 16 + level * 2;
  S.rowIndex = 0; S.rows = [];
  S.speed = Math.min(175 + (level - 1) * 12, 300);
  S.boss = null; S.clash = null; S.mode = 'playing';
  S.px = W / 2; S.pointerX = null;
  S.banner = { t: 0, txt: 'NIVEL ' + level };
  $('lvl').textContent = level;
  $('wpn').textContent = S.weapon;
  hud.classList.remove('hidden');
  menu.classList.add('hidden'); over.classList.add('hidden'); win.classList.add('hidden');
  S.bossNum = bossNumber(level);
  $('bossn').textContent = S.bossNum;
}

/* ---------- effects ---------- */
function floatText(txt, x, y, color, big) {
  S.floats.push({ txt, x, y, t: 0, color: color || '#fff', big: !!big });
}
function burst(x, y, color, n) {
  for (let i = 0; i < (n || 14); i++) {
    const a = rand(0, Math.PI * 2), v = rand(60, 240);
    S.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, t: 0, r: rand(2.5, 5.5), color });
  }
}
function makeConfetti() {
  for (let i = 0; i < 130; i++) {
    S.confetti.push({
      x: rand(0, W), y: rand(-H, 0), w: rand(5, 9), h: rand(8, 14),
      vy: rand(120, 300), vx: rand(-40, 40), rot: rand(0, 6), vr: rand(-4, 4),
      color: ['#ffd166', '#ff6b6b', '#4ecdc4', '#a78bfa', '#f6f6f6', '#22c55e'][ri(0, 5)]
    });
  }
}

/* ---------- drawing helpers ---------- */
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

function drawCloud(c) {
  const x = ((c.x * W) + W * 0.3) % (W + 240) - 120, y = c.y * H, s = c.s;
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.beginPath();
  ctx.arc(x, y, 22 * s, 0, 7); ctx.arc(x + 24 * s, y - 10 * s, 18 * s, 0, 7);
  ctx.arc(x + 48 * s, y, 20 * s, 0, 7); ctx.arc(x + 24 * s, y + 8 * s, 22 * s, 0, 7);
  ctx.fill();
}

function drawBush(x, y, s) {
  ctx.fillStyle = '#4da34a';
  ctx.beginPath(); ctx.arc(x, y, 16 * s, 0, 7); ctx.arc(x + 14 * s, y + 4 * s, 12 * s, 0, 7); ctx.arc(x - 14 * s, y + 4 * s, 12 * s, 0, 7); ctx.fill();
  ctx.fillStyle = '#5cb85a';
  ctx.beginPath(); ctx.arc(x, y - 5 * s, 12 * s, 0, 7); ctx.fill();
}

function drawBackground(dt) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#6ec1f5'); g.addColorStop(0.55, '#a5dcf9'); g.addColorStop(1, '#d8f1fd');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (const c of clouds) {
    c.x += (c.v * dt) / W + (S.mode === 'playing' || S.mode === 'bosswalk' ? (S.speed * dt * 0.12) / W : 0);
    if (c.x > 1.25) { c.x = -0.25; c.y = rand(0.04, 0.42); }
    drawCloud(c);
  }
  ctx.fillStyle = '#69bd63'; ctx.fillRect(0, 0, ROAD_L(), H); ctx.fillRect(ROAD_R(), 0, W - ROAD_R(), H);
  ctx.fillStyle = 'rgba(0,0,0,.05)';
  const stripeH = 90, off = S.scroll % (stripeH * 2);
  for (let y = -stripeH * 2 + off; y < H; y += stripeH * 2) {
    ctx.fillRect(0, y, ROAD_L(), stripeH); ctx.fillRect(ROAD_R(), y, W - ROAD_R(), stripeH);
  }
  for (const b of bushes) {
    const by = ((b.y * H + S.scroll * 0.9) % (H + 80)) - 40;
    drawBush(b.side ? ROAD_R() + (W - ROAD_R()) / 2 : ROAD_L() / 2, by, b.s);
  }
  ctx.fillStyle = '#e9eff6'; ctx.fillRect(ROAD_L(), 0, ROAD_R() - ROAD_L(), H);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(ROAD_L() - 5, 0, 7, H); ctx.fillRect(ROAD_R() - 2, 0, 7, H);
  // two lane separators (left | center | right)
  ctx.strokeStyle = 'rgba(120,145,170,.45)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.setLineDash([30, 38]);
  ctx.lineDashOffset = -(S.scroll % 68);
  for (const fx of [0.39, 0.61]) {
    ctx.beginPath(); ctx.moveTo(W * fx, -40); ctx.lineTo(W * fx, H + 40); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.lineCap = 'butt';
}

function drawSoldier(x, y, color, dark, bob, scale) {
  const s = scale || 1;
  ctx.fillStyle = 'rgba(15,40,60,.18)';
  ctx.beginPath(); ctx.ellipse(x, y + 13 * s, 8 * s, 3.4 * s, 0, 0, 7); ctx.fill();
  const by = y + bob;
  ctx.fillStyle = color;
  rr(x - 6.5 * s, by - 2 * s, 13 * s, 14 * s, 6 * s); ctx.fill();
  ctx.strokeStyle = dark; ctx.lineWidth = 1.6 * s; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, by - 8 * s, 6.4 * s, 0, 7);
  ctx.fillStyle = color; ctx.fill(); ctx.stroke();
  ctx.fillStyle = dark;
  ctx.beginPath(); ctx.arc(x + 2 * s, by - 9 * s, 1.4 * s, 0, 7); ctx.fill();
}

/* crowd visual area grows with the actual count: a 10 always looks smaller than a 50 */
function drawCrowd(x, y, count, color, dark, scale) {
  const n = Math.max(1, count);
  const dots = Math.min(n, 70);
  const grow = Math.min(2.0, Math.sqrt(n / dots)); // >1 only when capped
  const sc = (scale || 1) * grow;
  for (let i = dots - 1; i >= 0; i--) {
    const a = (i / dots) * Math.PI * 2 * 2.39996;
    const rad = (4 + Math.sqrt(i) * 10.5) * sc;
    const bob = Math.sin(S.runT * 11 + i * 1.7) * 2.2 * sc;
    drawSoldier(x + Math.cos(a) * rad, y + Math.sin(a) * rad * 0.62, color, dark, bob, sc);
  }
}

function drawBadge(x, y, count, opts) {
  opts = opts || {};
  const label = String(Math.max(0, count));
  const pulse = 1 + (opts.own ? S.badgePulse * 0.18 : 0);
  ctx.save();
  ctx.translate(x, y); ctx.scale(pulse, pulse);
  ctx.font = "800 21px " + FONT;
  const tw = ctx.measureText(label).width + 30;
  ctx.fillStyle = opts.bg || 'rgba(10,25,45,.85)';
  rr(-tw / 2, -17, tw, 34, 17); ctx.fill();
  if (opts.border) { ctx.strokeStyle = opts.border; ctx.lineWidth = 2.5; ctx.stroke(); }
  ctx.fillStyle = opts.fg || '#fff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 1);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

function crowdRadius(count) {
  const dots = Math.min(Math.max(1, count), 70);
  const grow = Math.min(2.0, Math.sqrt(Math.max(1, count) / dots));
  return (4 + Math.sqrt(Math.max(1, dots - 1)) * 10.5) * grow + 10;
}

function drawGate(row) {
  const lx = LANE_X();
  const gy = row.y;
  const laneW = W * 0.22, gateH = 64, postW = 10;
  for (let i = 0; i < 2; i++) {
    const x = lx[i];
    const op = row.ops[i];
    const val = opValue(op, S.army, S.weapon);
    const good = op.k === 'w' || val > S.army;
    const isW = op.k === 'w';
    const main = isW ? '#a855f7' : good ? '#22c55e' : '#ef4444';
    const dark = isW ? '#6b21a8' : good ? '#15803d' : '#b91c1c';
    ctx.save();
    ctx.shadowColor = main; ctx.shadowBlur = 18;
    ctx.fillStyle = isW ? 'rgba(168,85,247,.30)' : good ? 'rgba(34,197,94,.30)' : 'rgba(239,68,68,.30)';
    rr(x - laneW / 2, gy - gateH / 2, laneW, gateH, 10); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = main; ctx.lineWidth = 2.5;
    rr(x - laneW / 2, gy - gateH / 2, laneW, gateH, 10); ctx.stroke();
    ctx.fillStyle = dark;
    rr(x - laneW / 2 - postW / 2, gy - gateH / 2 - 8, postW, gateH + 16, 5); ctx.fill();
    rr(x + laneW / 2 - postW / 2, gy - gateH / 2 - 8, postW, gateH + 16, 5); ctx.fill();
    ctx.font = "900 28px " + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = dark;
    ctx.strokeText(opLabel(op), x, gy + 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(opLabel(op), x, gy + 2);
    ctx.textBaseline = 'alphabetic';
    if (good) {
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      for (let c = 0; c < 2; c++) {
        const cy = gy + gateH / 2 + 12 + c * 12 - ((S.bgT * 60) % 24);
        ctx.beginPath();
        ctx.moveTo(x - 8, cy + 7); ctx.lineTo(x, cy); ctx.lineTo(x + 8, cy + 7);
        ctx.lineTo(x + 8, cy + 11); ctx.lineTo(x, cy + 4); ctx.lineTo(x - 8, cy + 11);
        ctx.fill();
      }
    }
  }
}

function drawEnemyRow(row) {
  const lx = LANE_X();
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = 'rgba(239,68,68,.14)';
    ctx.beginPath(); ctx.ellipse(lx[i], row.y + 8, crowdRadius(row.nums[i]) + 14, (crowdRadius(row.nums[i]) + 14) * 0.45, 0, 0, 7); ctx.fill();
    drawCrowd(lx[i], row.y, row.nums[i], '#ef6b5e', '#7f1d1d', 0.95);
    drawBadge(lx[i], row.y - crowdRadius(row.nums[i]) - 22, row.nums[i], { bg: 'rgba(127,29,29,.92)', border: '#fca5a5' });
  }
}

function drawWave(row) {
  const x = CENTER_X();
  const rad = crowdRadius(row.n);
  // marching aura
  ctx.fillStyle = 'rgba(239,68,68,.16)';
  ctx.beginPath(); ctx.ellipse(x, row.y + 8, rad + 16, (rad + 16) * 0.45, 0, 0, 7); ctx.fill();
  drawCrowd(x, row.y, row.n, '#dc2626', '#7f1d1d', 1.05);
  drawBadge(x, row.y - rad - 24, row.n, { bg: 'rgba(127,29,29,.92)', border: '#fca5a5' });
  // "¡OLEADA!" tag
  ctx.font = "800 14px " + FONT; ctx.textAlign = 'center';
  ctx.fillStyle = '#b91c1c';
  ctx.fillText('¡OLEADA!', x, row.y - rad - 48);
}

function drawBoss() {
  const b = S.boss;
  const shown = S.clash ? S.clash.bShown : b.n;
  const rad = crowdRadius(shown) * 1.15;
  ctx.fillStyle = 'rgba(185,28,28,.16)';
  ctx.beginPath(); ctx.ellipse(W / 2, b.y + 10, rad + 22, (rad + 22) * 0.5, 0, 0, 7); ctx.fill();
  drawCrowd(W / 2, b.y, shown, '#dc2626', '#7f1d1d', 1.15);
  const cx = W / 2, cy = b.y - rad - 40;
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.moveTo(cx - 16, cy + 8); ctx.lineTo(cx - 16, cy - 4); ctx.lineTo(cx - 8, cy + 2);
  ctx.lineTo(cx, cy - 9); ctx.lineTo(cx + 8, cy + 2); ctx.lineTo(cx + 16, cy - 4); ctx.lineTo(cx + 16, cy + 8);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#b45309'; ctx.lineWidth = 1.5; ctx.stroke();
  drawBadge(cx, b.y - rad - 16, shown, { bg: 'rgba(120,20,20,.95)', border: '#fbbf24', fg: '#fde68a' });
  if (!S.clash) {
    ctx.font = "900 20px " + FONT; ctx.textAlign = 'center';
    ctx.lineWidth = 4; ctx.strokeStyle = '#7f1d1d';
    ctx.strokeText('👑 EJÉRCITO CENTRAL', W / 2, b.y - rad - 60);
    ctx.fillStyle = '#fde68a';
    ctx.fillText('👑 EJÉRCITO CENTRAL', W / 2, b.y - rad - 60);
  }
}

function drawProgress() {
  if (S.mode !== 'playing' && S.mode !== 'bosswalk' && S.mode !== 'bossfight') return;
  const w = Math.min(W * 0.42, 240), x = W / 2 - w / 2, y = 54;
  const p = S.mode === 'playing' ? S.rowIndex / S.rowsTotal : 1;
  ctx.fillStyle = 'rgba(10,25,45,.35)'; rr(x, y, w, 12, 6); ctx.fill();
  ctx.fillStyle = '#ffd166'; rr(x + 2, y + 2, Math.max(8, (w - 4) * p), 8, 4); ctx.fill();
  ctx.font = '16px ' + FONT; ctx.textAlign = 'left';
  ctx.fillText('👑', x + w + 6, y + 12);
}

function drawBanner() {
  if (!S.banner) return;
  const t = S.banner.t;
  const inT = Math.min(1, t / 0.25), outT = Math.max(0, Math.min(1, (t - 0.85) / 0.3));
  const scale = 0.5 + 0.5 * (1 - Math.pow(1 - inT, 3));
  ctx.save();
  ctx.globalAlpha = inT * (1 - outT);
  ctx.translate(W / 2, H * 0.38);
  ctx.scale(scale, scale);
  ctx.font = "900 64px " + FONT; ctx.textAlign = 'center';
  ctx.lineWidth = 10; ctx.strokeStyle = '#1e3a5f';
  ctx.strokeText(S.banner.txt, 0, 0);
  const g = ctx.createLinearGradient(0, -40, 0, 20);
  g.addColorStop(0, '#fff6b7'); g.addColorStop(1, '#ffa751');
  ctx.fillStyle = g;
  ctx.fillText(S.banner.txt, 0, 0);
  ctx.restore();
}

function drawSpeedLines() {
  if (S.mode !== 'playing' && S.mode !== 'bosswalk') return;
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const x = (i % 2 ? ROAD_R() - 18 : ROAD_L() + 18);
    const y = ((i * 173.3 + S.scroll * 1.9) % (H + 160)) - 80;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 46); ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

/* ---------- update ---------- */
let lastT = 0, spawnTimer = 0, tickTimer = 0;

function update(dt) {
  S.runT += dt; S.bgT += dt;
  if (S.banner) { S.banner.t += dt; if (S.banner.t > 1.2) S.banner = null; }

  if (S.mode !== 'playing' && S.mode !== 'bosswalk' && S.mode !== 'bossfight') { updateFx(dt); return; }
  S.scroll += S.speed * dt;

  if (S.mode === 'playing' && S.rowIndex < S.rowsTotal && (!S.banner || S.banner.t > 0.55)) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      S.rows.push(genRow(S.army, S.level, S.rowIndex, S.weapon, S.speed, S.rowsTotal));
      S.rowIndex++;
      spawnTimer = 0.9; // longer sequences, a bit denser
    }
  }

  // movement: army follows finger / cursor, keyboard nudges
  const KS = 520;
  if (S.keys.left) { S.px -= KS * dt; S.pointerX = null; }
  if (S.keys.right) { S.px += KS * dt; S.pointerX = null; }
  if (S.pointerX != null) S.px += (clampX(S.pointerX) - S.px) * Math.min(1, dt * 16);
  S.px = clampX(S.px);

  const py = PLAYER_Y();
  const inCenter = Math.abs(S.px - CENTER_X()) <= CENTER_ZONE();

  // scroll + resolve rows
  for (const row of S.rows) {
    row.y += S.speed * dt;

    // center wave: auto-fight while the player holds the center
    if (row.type === 'wave' && !row.resolved && inCenter && row.y > KILL_RANGE_TOP() && row.y < py && row.n > 0) {
      const kill = Math.min(row.n, KILL_RATE[S.weapon] * dt);
      row.n -= kill;
      S.shootT -= dt;
      if (S.shootT <= 0) { sfx.shoot(); S.shootT = 0.12; }
      if (Math.random() < dt * 22) {
        S.particles.push({ x: CENTER_X() + rand(-30, 30), y: row.y + rand(-14, 14), vx: rand(-40, 40), vy: rand(-60, 20), t: 0, r: rand(2, 4), color: '#fbbf24' });
      }
      if (row.n <= 0.49) {
        row.n = 0; row.resolved = true;
        sfx.good(); burst(CENTER_X(), row.y, '#fbbf24', 16);
        floatText('¡OLEADA CAÍDA!', CENTER_X(), row.y - 60, '#b45309', true);
      }
    }

    if (!row.resolved && row.y >= py) {
      row.resolved = true;
      if (row.type === 'wave') {
        const n = Math.round(row.n);
        if (n > 0) {
          // the wave hits your army for whatever it has left
          if (n >= S.army) {
            S.army = 0; S.shake = 18; sfx.lose();
            burst(CENTER_X(), py - 40, '#ef4444', 32);
            return gameOver('La oleada de ' + n + ' te aplastó en el nivel ' + S.level);
          }
          S.army -= n; S.shake = 11; sfx.hit(); S.badgePulse = 1;
          S.flash = 0.3; S.flashColor = 'rgba(239,68,68,';
          floatText('-' + n, CENTER_X(), py - 110, '#b91c1c', true);
          burst(CENTER_X(), py - 40, '#ef4444', 20);
        }
      } else if (row.type === 'gate') {
        // gate lanes: left / right; center = no gate
        if (!inCenter) {
          const lane = S.px < W / 2 ? 0 : 1;
          const op = row.ops[lane];
          if (op.k === 'w') {
            S.weapon = Math.min(5, S.weapon + 1);
            $('wpn').textContent = S.weapon;
            sfx.powerup(); S.badgePulse = 1;
            S.flash = 0.35; S.flashColor = 'rgba(168,85,247,';
            floatText('¡ARMA MEJORADA!', S.px, py - 110, '#6b21a8', true);
            burst(S.px, py - 40, '#a855f7', 20);
          } else {
            const before = S.army;
            S.army = opValue(op, S.army, S.weapon);
            const diff = S.army - before;
            S.badgePulse = 1;
            S.flash = 0.35; S.flashColor = diff > 0 ? 'rgba(34,197,94,' : diff < 0 ? 'rgba(239,68,68,' : 'rgba(255,255,255,';
            if (diff > 0) { sfx.good(); floatText('+' + diff, S.px, py - 110, '#15803d', true); burst(S.px, py - 40, '#22c55e', 18); }
            else if (diff < 0) { sfx.bad(); floatText(String(diff), S.px, py - 110, '#b91c1c', true); burst(S.px, py - 40, '#ef4444'); S.shake = 9; }
            else floatText(opLabel(op), S.px, py - 110, '#334155');
          }
        }
      } else {
        const lane = S.px < W / 2 ? 0 : 1;
        const n = row.nums[lane];
        if (n >= S.army) {
          S.army = 0; S.shake = 18; sfx.lose();
          burst(S.px, py - 40, '#ef4444', 32);
          return gameOver('El escuadrón de ' + n + ' te aplastó en el nivel ' + S.level);
        }
        S.army -= n; S.shake = 11; sfx.hit(); S.badgePulse = 1;
        S.flash = 0.3; S.flashColor = 'rgba(239,68,68,';
        floatText('-' + n, S.px, py - 110, '#b91c1c', true);
        burst(S.px, py - 40, '#ef4444', 20);
      }
    }
  }
  S.rows = S.rows.filter(r => r.y < H + 160);

  // boss phase
  if (S.mode === 'playing' && S.rowIndex >= S.rowsTotal && S.rows.length === 0) {
    S.mode = 'bosswalk';
    S.boss = { y: -160, n: S.bossNum, engaged: false };
    S.banner = { t: 0, txt: '¡JEFE FINAL!' };
  }
  if (S.mode === 'bosswalk' && S.boss) {
    S.boss.y += S.speed * 0.85 * dt;
    if (!S.boss.engaged && S.boss.y >= py) {
      S.boss.engaged = true;
      S.mode = 'bossfight';
      const wins = S.army > S.boss.n;
      S.clash = { t: 0, dur: 1.15, a0: S.army, b0: S.boss.n, wins, aShown: S.army, bShown: S.boss.n };
      S.shake = 12;
    }
  }
  if (S.mode === 'bossfight' && S.clash) {
    const c = S.clash;
    c.t += dt;
    const p = Math.min(1, c.t / c.dur);
    if (c.wins) {
      c.bShown = Math.round(c.b0 * (1 - p));
      c.aShown = Math.round(c.a0 - c.b0 * p);
    } else {
      c.aShown = Math.round(c.a0 * (1 - p));
      c.bShown = Math.round(c.b0 - c.a0 * p);
    }
    $('bossn').textContent = Math.max(0, c.bShown);
    tickTimer -= dt;
    if (tickTimer <= 0) { sfx.tick(); tickTimer = 0.09; }
    if (Math.random() < 0.5) burst(W / 2 + rand(-70, 70), py - rand(10, 70), Math.random() < 0.5 ? '#dc2626' : '#4ecdc4', 4);
    S.shake = Math.max(S.shake, 4);
    if (p >= 1) {
      S.army = Math.max(0, c.aShown); S.boss.n = Math.max(0, c.bShown);
      if (c.wins) {
        S.shake = 16; sfx.win();
        burst(W / 2, py - 60, '#ffd166', 42);
        return victory();
      }
      S.shake = 20; sfx.lose();
      burst(W / 2, py - 60, '#ef4444', 42);
      return gameOver('El ejército central de ' + c.b0 + ' era mayor que el tuyo (' + c.a0 + ')');
    }
  }

  updateFx(dt);
}

function updateFx(dt) {
  S.shake = Math.max(0, S.shake - dt * 30);
  S.flash = Math.max(0, S.flash - dt);
  S.badgePulse = Math.max(0, S.badgePulse - dt * 3.2);
  for (const p of S.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; }
  S.particles = S.particles.filter(p => p.t < 0.7);
  for (const f of S.floats) { f.t += dt; f.y -= 65 * dt; }
  S.floats = S.floats.filter(f => f.t < 1);
}

/* ---------- render ---------- */
function render(dt) {
  ctx.save();
  if (S.shake > 0) ctx.translate(rand(-S.shake, S.shake) * .5, rand(-S.shake, S.shake) * .5);

  drawBackground(dt);
  drawSpeedLines();

  for (const row of S.rows) {
    if (row.type === 'gate') drawGate(row);
    else if (row.type === 'wave') drawWave(row);
    else drawEnemyRow(row);
  }
  if (S.boss && (S.mode === 'bosswalk' || S.mode === 'bossfight')) drawBoss();

  // center zone hint while a wave is on track
  if ((S.mode === 'playing') && S.rows.some(r => r.type === 'wave' && !r.resolved && r.y > -40 && r.y < PLAYER_Y())) {
    ctx.strokeStyle = 'rgba(220,38,38,.35)'; ctx.lineWidth = 3;
    ctx.setLineDash([8, 10]);
    rr(CENTER_X() - CENTER_ZONE(), PLAYER_Y() - 120, CENTER_ZONE() * 2, 130, 14); ctx.stroke();
    ctx.setLineDash([]);
  }

  // player army
  if (S.mode === 'playing' || S.mode === 'bosswalk' || S.mode === 'bossfight') {
    const shown = S.clash ? S.clash.aShown : S.army;
    const rad = crowdRadius(shown);
    ctx.fillStyle = 'rgba(78,205,196,.18)';
    ctx.beginPath(); ctx.ellipse(S.px, PLAYER_Y() - 8, rad + 16, (rad + 16) * 0.4, 0, 0, 7); ctx.fill();
    drawCrowd(S.px, PLAYER_Y() - 20, shown, '#4ecdc4', '#0f5f59', 1);
    drawBadge(S.px, PLAYER_Y() - 20 - rad - 24, shown, { bg: 'rgba(10,45,50,.88)', border: '#5eead4', own: true });
  }
  if (S.mode === 'menu') {
    drawCrowd(W / 2, PLAYER_Y() - 10, 14, '#4ecdc4', '#0f5f59', 1);
  }

  for (const p of S.particles) {
    ctx.globalAlpha = 1 - p.t / 0.7;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const f of S.floats) {
    const pop = f.t < 0.15 ? 0.6 + (f.t / 0.15) * 0.4 : 1;
    ctx.save();
    ctx.globalAlpha = 1 - f.t * f.t;
    ctx.translate(f.x, f.y); ctx.scale(pop, pop);
    ctx.font = (f.big ? '900 38px ' : '900 26px ') + FONT;
    ctx.textAlign = 'center';
    ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.strokeText(f.txt, 0, 0);
    ctx.fillStyle = f.color;
    ctx.fillText(f.txt, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  if (S.flash > 0) {
    ctx.fillStyle = S.flashColor + (S.flash * 0.55) + ')';
    ctx.fillRect(0, 0, W, H);
  }

  for (const c of S.confetti) {
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    ctx.fillStyle = c.color; ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    ctx.restore();
  }

  drawBanner();
  drawProgress();
  ctx.restore();
}

function loop(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0);
  lastT = t;
  update(dt);
  for (const c of S.confetti) { c.y += c.vy * dt; c.x += c.vx * dt; c.rot += c.vr * dt; if (c.y > H + 20) c.y = rand(-60, -10); }
  render(dt);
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
  $('btn-retry').textContent = 'REINTENTAR NIVEL ' + S.level;
  setTimeout(() => over.classList.remove('hidden'), 650);
}
function victory() {
  S.mode = 'victory';
  makeConfetti();
  const next = S.level + 1;
  if (next > S.savedLevel) { S.savedLevel = next; localStorage.setItem('numeria_level', String(next)); }
  if (next > S.best) { S.best = next; localStorage.setItem('numeria_best', String(next)); $('best').textContent = S.best; }
  $('win-army').textContent = S.army;
  $('win-boss').textContent = S.boss.n;
  $('win-next').textContent = 'Nivel ' + next + ': el ejército central será de ' + bossNumber(next) + '.';
  setTimeout(() => win.classList.remove('hidden'), 750);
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
canvas.addEventListener('pointerdown', e => {
  S.dragging = true; S.pointerX = e.clientX;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
});
canvas.addEventListener('pointermove', e => {
  if (S.dragging || e.pointerType === 'mouse') S.pointerX = e.clientX;
});
window.addEventListener('pointerup', () => { S.dragging = false; });
window.addEventListener('pointercancel', () => { S.dragging = false; });
window.addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' || e.key === 'a') S.keys.left = true;
  if (e.key === 'ArrowRight' || e.key === 'd') S.keys.right = true;
});
window.addEventListener('keyup', e => {
  if (e.key === 'ArrowLeft' || e.key === 'a') S.keys.left = false;
  if (e.key === 'ArrowRight' || e.key === 'd') S.keys.right = false;
});

function refreshMenu() {
  if (S.savedLevel > 1) {
    $('btn-start').textContent = 'CONTINUAR · NIVEL ' + S.savedLevel;
    $('btn-reset').classList.remove('hidden');
  } else {
    $('btn-start').textContent = 'JUGAR';
    $('btn-reset').classList.add('hidden');
  }
}
refreshMenu();

$('btn-start').addEventListener('click', () => { startLevel(S.savedLevel, 10); });
$('btn-reset').addEventListener('click', () => {
  S.savedLevel = 1; localStorage.setItem('numeria_level', '1');
  startLevel(1, 10);
});
$('btn-retry').addEventListener('click', () => { S.confetti = []; startLevel(S.level, 10); });
$('btn-next').addEventListener('click', () => { S.confetti = []; startLevel(S.level + 1, 10); });
$('btn-share1').addEventListener('click', doShare);
$('btn-share2').addEventListener('click', doShare);

/* debug hook: exposes internals only with ?debug in the URL (used by the balance bot) */
if (typeof location !== 'undefined' && location.search.indexOf('debug') >= 0) {
  window.__G = { S, KILL_RATE, LANE_X, CENTER_X, CENTER_ZONE, PLAYER_Y, KILL_RANGE_TOP, opValue };
}

/* simulation hook (used by the balance bot in node; harmless in the browser) */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { S, genRow, genGatePair, opValue, opLabel, bossNumber, startLevel, update, KILL_RATE, LANE_X, CENTER_X, CENTER_ZONE, PLAYER_Y, KILL_RANGE_TOP };
}
