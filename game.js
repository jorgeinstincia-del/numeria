'use strict';
/* NUMERIA v5: approaching formations and on-contact battles. */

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
const WEAPONS = [
  {name:'Bláster',short:'BLÁSTER',interval:.36,power:1,color:'#fff0a9'},
  {name:'Rifle',short:'RIFLE',interval:.24,power:2,color:'#b6f5ff'},
  {name:'Ametralladora',short:'AMETRALLADORA',interval:.10,power:2,color:'#fdfb72'},
  {name:'Lanzamisiles',short:'LANZAMISILES',interval:.27,power:8,color:'#ffb330'}
];

/* ---------- scenery ---------- */
const clouds = [], bushes = [];
for (let i = 0; i < 5; i++) clouds.push({ x: Math.random(), y: rand(0.04, 0.42), s: rand(0.6, 1.3), v: rand(4, 10) });
for (let i = 0; i < 14; i++) bushes.push({ y: i / 14, side: i % 2, s: rand(0.7, 1.3) });

/* ---------- row generation ---------- */
function rand(a, b) { return a + Math.random() * (b - a); }
function ri(a, b) { return Math.round(rand(a, b)); }

function opValue(op, army) { return op.k==='x'?army*op.n:op.k==='+'?army+op.n:army; }
function opLabel(op) { return op.k==='w'?WEAPONS[op.n].short:(op.k==='x'?'×':'+')+op.n; }
function gatePlan(level) {
  const k=Math.min(level,30)-1;
  const small=1+Math.floor(k/3), big=4+Math.floor(k/2), bonus=8+k;
  const plans=[[small,big],[small+1,big+1],[{k:'w',n:1},big+2],[small,big+2],
    [{k:'x',n:2},bonus],[{k:'w',n:2},bonus],[small+2,big+4],[bonus,big],
    [{k:'w',n:3},bonus+3],[small+2,bonus+2],[{k:'x',n:2},bonus+8],[big+3,bonus+5],
    [small+3,big+2],[{k:'x',n:2},bonus+12]];
  return plans.map((pair,i)=>{const ops=pair.map(n=>typeof n==='number'?{k:'+',n}:n);return {type:'gate',ops:(i+level)%2?ops.reverse():ops}});
}
function bossNumber(level) { return 82+Math.min(30,level-1)*5; }
function showWeapon(){ $('wpn').textContent=WEAPONS[S.weapon].name; }
function startLevel(level,army) {
  S.level=level;S.army=army;S.weapon=0;S.plan=gatePlan(level);S.rowsTotal=S.plan.length;
  S.rowIndex=0;S.passed=0;S.rows=[];S.speed=Math.min(248+(level-1)*4,305);
  S.mode='playing';S.px=W/2;S.pointerX=null;S.dragging=false;S.keys={left:false,right:false};
  S.banner={t:0,txt:'NIVEL '+level};S.shots=[];S.shootT=0;S.scroll=0;S.floats=[];S.particles=[];S.confetti=[];S.flash=0;S.shake=0;S.clash=null;
  const enemies=18+Math.min(level-1,30);
  S.center={x:W/2,y:H*.19,n:enemies,stage:0,giant:0,maxHP:0,hit:0};
  S.boss=null; S.bossNum=bossNumber(level); spawnTimer=.18;
  $('lvl').textContent=level;showWeapon();$('bossn').textContent=enemies;
  hud.classList.remove('hidden');menu.classList.add('hidden');over.classList.add('hidden');win.classList.add('hidden');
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

const BLUE=['#148fd3','#063e65'], RED=['#ed5950','#822a31'];
function drawSoldier(x,y,colors,phase,sz){
  const stride=Math.sin(phase)*3.1;
  ctx.save();ctx.translate(x,y);ctx.scale(sz,sz);ctx.lineCap='round';ctx.lineJoin='round';
  ctx.fillStyle='#0d223a24';ctx.beginPath();ctx.ellipse(0,6,4.8,1.8,0,0,7);ctx.fill();
  const body=()=>{ctx.beginPath();ctx.moveTo(-4,-2+stride*.28);ctx.lineTo(0,-4);ctx.lineTo(4,-2-stride*.28);ctx.moveTo(0,-5);ctx.lineTo(0,1);ctx.lineTo(-3,5+stride*.55);ctx.moveTo(0,1);ctx.lineTo(3,5-stride*.55);ctx.stroke()};
  ctx.strokeStyle=colors[1];ctx.lineWidth=2.6;body();ctx.strokeStyle=colors[0];ctx.lineWidth=1.55;body();
  ctx.fillStyle=colors[0];ctx.strokeStyle=colors[1];ctx.lineWidth=.9;ctx.beginPath();ctx.arc(0,-8.2+(stride*.12),3.25,0,7);ctx.fill();ctx.stroke();ctx.restore();
}
// Both armies use the same monotonic size and density functions for a frame.
// Saturated icon counts are still compared by formation area and numeric badge.
function crowdShape(n,largest,w=W,h=H){
  const base=Math.min(w*.175,h*.092,105),cap=Math.min(72,Math.max(1,Math.round(7+Math.sqrt(largest)*4)));
  const ratio=Math.max(0,n)/Math.max(1,largest);
  return {rx:n?base*Math.pow(ratio,.33):0,ry:n?base*.57*Math.pow(ratio,.33):0,icons:n?Math.min(Math.ceil(n),Math.max(1,Math.round(cap*Math.sqrt(ratio)))):0,unit:Math.min(1.45,Math.max(.65,w/420))};
}
function drawCrowd(x,y,n,colors,largest){
  const f=crowdShape(n,largest);
  if(!f.icons)return f;
  ctx.fillStyle=colors===BLUE?'#148fd32a':'#ed59502a';ctx.beginPath();ctx.ellipse(x,y,f.rx+4,f.ry+5,0,0,7);ctx.fill();
  const dots=[];
  for(let i=0;i<f.icons;i++){const a=i*2.399963,r=Math.sqrt(i/f.icons);dots.push([x+Math.cos(a)*f.rx*r,y+Math.sin(a)*f.ry*r,i]);}
  dots.sort((a,b)=>a[1]-b[1]);
  for(const [xx,yy,i] of dots)drawSoldier(xx,yy,colors,S.runT*16+i*2.2,f.unit);
  return f;
}
// Stylized game icons, not depictions of real equipment operation.
function drawWeapon(x,y,index,size=1){
  ctx.save();ctx.translate(x,y);ctx.scale(size,size);
  const fill=(x,y,w,h,c)=>{ctx.fillStyle=c;rr(x,y,w,h,Math.min(3,h/2));ctx.fill()};
  const purple=['#856dd0','#8462d1','#b583f4','#fd9591'][index],deep='#302549';
  if(index===3){fill(-19,-6,39,12,deep);fill(-16,-4,30,8,purple);fill(13,-8,8,16,'#66345e');fill(-9,4,6,9,deep);fill(2,4,5,8,deep);}
  else{fill(-17,-4,index===0?27:36,8,deep);fill(-11,-5,index===0?16:23,9,purple);fill(-18,-2,7,6,deep);fill(-8,3,5,7,deep);
  if(index===1)fill(0,3,5,7,deep);if(index===2){fill(-3,2,12,8,deep);fill(11,-5,12,2,deep);fill(11,3,12,2,deep);}}
  ctx.restore();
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

function drawGate(row){
  const w=Math.min(W*.218,148),h=57,y=row.y;
  if(y<25||y>H+40)return;
  for(const [i,x] of LANE_X().entries()){
    const op=row.ops[i],weapon=op.k==='w',used=weapon&&op.n<=S.weapon;
    const dark=used?'#475569':weapon?'#6739a5':'#057354';
    const main=used?'#cbd5e1':weapon?'#c6a4fb':'#87eed0';
    ctx.fillStyle=dark;rr(x-w/2-4,y-h/2+1,w+8,h,11);ctx.fill();
    ctx.fillStyle=main;rr(x-w/2,y-h/2,w,h-5,9);ctx.fill();
    ctx.strokeStyle=dark;ctx.lineWidth=2;ctx.stroke();
    ctx.fillStyle=dark;ctx.textAlign='center';ctx.textBaseline='middle';
    if(weapon){drawWeapon(x,y-8,op.n,Math.min(1.05,w/70));ctx.font=`800 ${Math.min(13,w/7.1)}px ${FONT}`;ctx.fillText(opLabel(op),x,y+13,w-6);}
    else{ctx.font=`800 ${Math.min(31,w*.44)}px ${FONT}`;ctx.fillText(opLabel(op),x,y);}
    ctx.textBaseline='alphabetic';
  }
}
function drawGiant(x,y,e){
  const s=Math.min(W/480,1.18),pulse=e.hit>0?'#ffdb92':'#7141ab';
  ctx.save();ctx.translate(x,y);ctx.scale(s,s);
  ctx.fillStyle='#39245c';ctx.beginPath();ctx.ellipse(0,17,30,9,0,0,7);ctx.fill();
  ctx.fillStyle=pulse;ctx.strokeStyle='#382454';ctx.lineWidth=3;rr(-22,-18,44,38,12);ctx.fill();ctx.stroke();
  for(const x of [-25,25]){ctx.fillStyle=pulse;ctx.beginPath();ctx.ellipse(x,2,8,15,0,0,7);ctx.fill();ctx.stroke();}
  ctx.fillStyle='#a579ed';rr(-16,-32,32,25,9);ctx.fill();ctx.stroke();
  ctx.fillStyle='#fdedab';ctx.fillRect(-10,-23,7,4);ctx.fillRect(3,-23,7,4);
  ctx.fillStyle='#39245c';rr(-53,-69,106,31,7);ctx.fill();
  ctx.fillStyle='#ffad65';rr(-46,-49,92*(e.giant/e.maxHP),6,3);ctx.fill();
  ctx.fillStyle='#fff';ctx.font='800 13px '+FONT;ctx.textAlign='center';ctx.fillText('GIGANTE · '+e.giant+' PV',0,-54,94);ctx.restore();
}
function drawApproach(e,largest){
  const f=crowdShape(e.n,largest),clash=e.clash||S.mode==='bossfight';
  if(clash)return;
  const x=e.x,y=e.y+enemyFront(e,f)+13;
  for(let i=0;i<2;i++){
    const p=((S.runT*1.75+i*.5)%1);
    ctx.globalAlpha=.67*(1-p);ctx.strokeStyle='#bd4c50';ctx.lineWidth=3.5;ctx.lineCap='round';
    const dy=y+p*20;
    if(dy<PLAYER_Y()-10){ctx.beginPath();ctx.moveTo(x-8,dy);ctx.lineTo(x,dy+6);ctx.lineTo(x+8,dy);ctx.stroke();}
  }
  ctx.globalAlpha=1;ctx.lineCap='butt';
}
function giantOffset(f){return Math.max(66,f.ry+52);}
function enemyFront(e,f){return e.giant>0?giantOffset(f)+Math.min(W/480,1.18)*21:f.ry+7;}
function drawCenter(e,largest){
  if(!e)return;
  const f=drawCrowd(e.x,e.y,e.n,RED,largest);
  if(e.n>0)drawBadge(e.x,Math.max(96,e.y-f.ry-21),e.n,{bg:'#842f39',border:'#ffc5ae'});
  if(e.giant>0)drawGiant(e.x,e.y+giantOffset(f),e);
}
function drawShot(sh){
  const p=1-sh.t/sh.dur,dx=sh.target.x-sh.x,dy=sh.ty-sh.y,x=sh.x+dx*p,y=sh.y+dy*p;
  const m=Math.hypot(dx,dy)||1,q=sh.weapon===3?18:10;
  ctx.strokeStyle=WEAPONS[sh.weapon].color;ctx.lineWidth=sh.weapon===3?5:2.6;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(x-dx*q/m,y-dy*q/m);ctx.lineTo(x,y);ctx.stroke();
}

function drawProgress() {
  if (S.mode !== 'playing' && S.mode !== 'bosswalk' && S.mode !== 'bossfight') return;
  const w = Math.min(W * 0.42, 240), x = W / 2 - w / 2, y = 64;
  const p = S.mode === 'playing' ? S.passed / S.rowsTotal : 1;
  ctx.fillStyle = 'rgba(10,25,45,.35)'; rr(x, y, w, 12, 6); ctx.fill();
  ctx.fillStyle = '#ffd166'; rr(x + 2, y + 2, Math.max(8, (w - 4) * p), 8, 4); ctx.fill();
  ctx.font = '16px ' + FONT; ctx.textAlign = 'left';
  ctx.fillText('◆', x + w + 6, y + 12);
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
  ctx.font = `900 ${Math.min(64,W*.115)}px ` + FONT; ctx.textAlign = 'center';
  ctx.lineWidth = 10; ctx.strokeStyle = '#1e3a5f';
  ctx.strokeText(S.banner.txt, 0, 0, W*.9);
  const g = ctx.createLinearGradient(0, -40, 0, 20);
  g.addColorStop(0, '#fff6b7'); g.addColorStop(1, '#ffa751');
  ctx.fillStyle = g;
  ctx.fillText(S.banner.txt, 0, 0, W*.9);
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
let lastT = 0, spawnTimer = 0;

function centerFight(dt,e,fromCenter){
  e.hit=Math.max(0,(e.hit||0)-dt);
  S.shootT-=dt;
  const w=WEAPONS[S.weapon],playerY=PLAYER_Y();
  if((e.n>0||e.giant>0)&&e.y>=H*.39&&e.y<=playerY&&S.shootT<=0){
    const giant=e.giant>0;
    S.shots.push({x:S.px,y:playerY-17,ty:giant?Math.min(playerY-19,e.y+giantOffset(crowdShape(e.n,Math.max(S.army,e.n)))):e.y,t:.15,dur:.15,weapon:S.weapon,target:e,giant,power:fromCenter?w.power:Math.max(1,Math.ceil(w.power*.55))});
    S.shootT=w.interval*(fromCenter?.82:1.24);
    if(S.weapon!==2||Math.random()<.33)sfx.shoot();
  }
  for(const sh of S.shots){
    sh.t-=dt;if(sh.t>0||sh.target!==e)continue;
    if(sh.giant&&e.giant){
      e.giant=Math.max(0,e.giant-sh.power);e.hit=.085;
      if(!e.giant){S.army+=6;floatText('GIGANTE VENCIDO · +6',W/2,playerY-132,'#6b21a8',true);burst(W/2,sh.ty,'#c49af6',16);}
    }else if(e.n>0){
      e.n=Math.max(0,e.n-sh.power);
      if(!e.n&&S.mode==='playing')burst(W/2,e.y,'#fb9d83',12);
    }
  }
  S.shots=S.shots.filter(sh=>sh.t>0);
}
function nextWave(e){
  const stage=e.stage+1;
  const hp=stage===1||stage%3===0?24+Math.min(S.level-1,35):0;
  return {stage,x:W/2,y:H*.19,n:18+Math.min(S.level-1,30)+stage*5,giant:hp,maxHP:hp,hit:0};
}
function advanceEnemy(dt,e){
  const speed=Math.min(S.speed*.40,H*(e.stage===0?.108:.145));
  e.y+=speed*dt;
  // Gates stay straight; the center column turns toward the player for contact.
  if(e.y>=H*.43)e.x+=Math.max(-speed*1.45*dt,Math.min(speed*1.45*dt,S.px-e.x));
  const largest=Math.max(1,e.n,S.army),f=crowdShape(e.n,largest),own=crowdShape(S.army,largest);
  const edge=PLAYER_Y()-own.ry-4;
  if(e.y+enemyFront(e,f)<edge)return false;
  e.y=edge-enemyFront(e,f);e.x=S.px;
  return true;
}
function startContact(e,loss){
  S.shots=[];
  e.clash={t:0,loss,a0:S.army,n0:e.n,hp0:e.giant};
  burst(e.x,PLAYER_Y()-35,'#ff9c75',18);
  S.shake=9;sfx.hit();floatText('¡CHOQUE!',W/2,PLAYER_Y()-126,'#8b3035',true);
}
function resolveContact(dt,e){
  const c=e.clash;c.t+=dt;
  const p=Math.min(1,c.t/.78);
  const hit=Math.floor(c.loss*p);S.army=Math.max(0,S.army-hit+(c.applied||0));c.applied=hit;e.n=Math.ceil((1-p)*c.n0);e.giant=Math.ceil((1-p)*c.hp0);
  if(p<1)return false;
  if(c.loss)floatText('-'+c.loss,S.px,PLAYER_Y()-84,'#a82b43',false);
  return true;
}
function update(dt){
  S.runT+=dt;S.bgT+=dt;
  if(S.banner){S.banner.t+=dt;if(S.banner.t>1.05)S.banner=null;}
  if(!['playing','bosswalk','bossfight'].includes(S.mode)){updateFx(dt);return;}
  S.scroll+=S.speed*dt;
  if(S.keys.left){S.px-=520*dt;S.pointerX=null;}
  if(S.keys.right){S.px+=520*dt;S.pointerX=null;}
  if(S.pointerX!=null)S.px+=(clampX(S.pointerX)-S.px)*Math.min(1,dt*17);
  S.px=clampX(S.px);
  const current=S.mode==='playing'?S.center:S.boss;
  if(current?.clash)current.x=S.px;
  if(S.mode==='bossfight'&&current.n)S.px=current.x;
  const py=PLAYER_Y(),center=Math.abs(S.px-W/2)<=CENTER_ZONE();
  if(S.mode==='playing'){
    spawnTimer-=dt;
    if(spawnTimer<=0&&S.rowIndex<S.rowsTotal){S.rows.push({...S.plan[S.rowIndex++],y:-45});spawnTimer+=1.10;}
    for(const row of S.rows){
      row.y+=S.speed*dt;
      if(!row.resolved&&row.y>=py){
        row.resolved=true;S.passed++;
        if(!center){
          const op=row.ops[S.px<W/2?0:1];
          if(op.k==='w'&&op.n>S.weapon){S.weapon=op.n;showWeapon();sfx.powerup();floatText(WEAPONS[S.weapon].short,W/2,py-91,'#572dac',true);burst(S.px,py-25,'#9d72e7',16);}
          if(op.k!=='w'){const old=S.army;S.army=opValue(op,old);S.badgePulse=1;sfx.good();floatText('+'+(S.army-old),S.px,py-89,'#13634c',false);}
        }
      }
    }
    S.rows=S.rows.filter(r=>!r.resolved);
    const e=S.center;let cleared=false;
    if(e.clash){
      if(resolveContact(dt,e)){
        if(!S.army){sfx.lose();return gameOver('El ejército enemigo llegó hasta tu equipo.');}
        cleared=true;
      }
    }else{
      centerFight(dt,e,center);
      if(!e.n&&!e.giant) cleared=true;
      else if(advanceEnemy(dt,e))startContact(e,Math.ceil(e.n*.55)+Math.ceil(e.giant/4));
    }
    if(cleared&&S.passed<S.rowsTotal)S.center=nextWave(e);
    $('bossn').textContent=S.center.n;
    if(cleared&&S.passed>=S.rowsTotal){
      S.mode='bosswalk';S.center=null;S.shots=[];
      S.boss={x:W/2,y:H*.20,n:S.bossNum,giant:0};S.banner={t:0,txt:'EJÉRCITO FINAL'};
    }
  } else if(S.mode==='bosswalk'){
    const b=S.boss;
    centerFight(dt,b,center);$('bossn').textContent=b.n;
    if(!b.n||advanceEnemy(dt,b)){
      S.mode='bossfight';S.shots=[];
      S.clash={t:0,a0:S.army,b0:b.n,aShown:S.army,bShown:b.n,wins:S.army>b.n};
      if(b.n){burst(b.x,py-38,'#ffae8d',22);S.shake=10;sfx.hit();floatText('¡CHOQUE FINAL!',W/2,py-138,'#8b3035',true);}
    }
  } else {
    const c=S.clash;c.t+=dt;
    const p=Math.min(1,c.t/1.3),loss=Math.floor(Math.min(c.a0,c.b0)*p);
    c.aShown=c.a0-loss;c.bShown=c.b0-loss;$('bossn').textContent=c.bShown;
    if(p===1){S.army=c.aShown;S.boss.n=c.bShown;
      if(c.wins){sfx.win();return victory();}
      sfx.lose();return gameOver('Te faltaron unidades frente al ejército final.');}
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

  const live=['playing','bosswalk','bossfight'].includes(S.mode);
  if(live){
    const e=S.mode==='playing'?S.center:S.boss;
    const own=S.clash?S.clash.aShown:S.army,enemy=S.clash?S.clash.bShown:e.n;
    const largest=Math.max(1,own,enemy);
    for(const row of S.rows)drawGate(row);
    drawApproach({...e,n:enemy},largest);
    drawCenter({...e,n:enemy},largest);
    for(const sh of S.shots)drawShot(sh);
    const px=S.px,y=PLAYER_Y(),f=drawCrowd(px,y,own,BLUE,largest);
    if(own){drawWeapon(px,y-13,S.weapon,1.35);drawBadge(px,Math.min(H-22,y+f.ry+25),own,{bg:'#09547b',border:'#b9f2ff',own:true});}
  }else if(S.mode==='menu')drawCrowd(W/2,PLAYER_Y()-10,22,BLUE,22);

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

/* Headless balance tests import the same update code as the browser. */
if(typeof module!=='undefined'&&module.exports)module.exports={S,gatePlan,bossNumber,crowdShape,startLevel,update,opValue,LANE_X,PLAYER_Y,WEAPONS};
