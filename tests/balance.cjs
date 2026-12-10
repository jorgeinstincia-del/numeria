'use strict';
const assert=require('node:assert/strict');
const data=new Map(),handlers=new Map(),nodes=new Map();
const mk=()=>({textContent:'',classList:{add(){},remove(){}},style:{},addEventListener(){},getContext(){return {setTransform(){}}}});
global.window={innerWidth:390,innerHeight:844,devicePixelRatio:1,addEventListener:(name,cb)=>handlers.set(name,cb)};
global.document={getElementById:id=>{if(!nodes.has(id))nodes.set(id,mk());return nodes.get(id);}};
global.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
global.requestAnimationFrame=()=>{};global.setTimeout=()=>{};
const {S,WEAPONS,LANE_X,PLAYER_Y,crowdShape,startLevel,update,opValue}=require('../game.js');
const max=128;
for(let n=0;n<max;n++){
 const a=crowdShape(n,max,390,844),b=crowdShape(n+1,max,390,844);
 assert(a.rx<b.rx&&a.ry<b.ry&&a.icons<=b.icons);
}
// Unassisted movement: the enemy travels down, slower than the side gates,
// reaches the formation and loses units over the visible clash, not before.
startLevel(1,10);
S.pointerX=LANE_X()[0];
const initialY=S.center.y;
for(let t=0;t<30;t++) update(1/60);
assert(S.center.y>initialY&&S.center.y-initialY<S.speed*.5);
let ticks=0;
while(!S.center.clash&&ticks++<600)update(1/60);
assert(S.center.clash);assert.equal(S.center.x,S.px);
const before=S.center.n;const contactY=S.center.y;
for(let t=0;t<23;t++)update(1/60);
assert(S.center.n<before&&S.center.n>0);assert.equal(S.center.y,contactY);
const wins={};
for(const dims of [[320,568],[390,844],[430,932],[1024,768]]){
 [window.innerWidth,window.innerHeight]=dims;handlers.get('resize')();
 for(const hz of [30,60,120]) for(const mode of ['recruit','gear','mixed']) for(let level=1;level<=100;level++){
  startLevel(level,10);let prev=0,seen=new Set(),frames=0,giantKills=0,giantHit=false,lastHp=0;
  while(['playing','bosswalk','bossfight'].includes(S.mode)){
   if(S.mode==='playing'){
    const row=S.rows[0];
    if(!row) S.pointerX=window.innerWidth*.5;
    else {
     const v=row.ops.map(op=>op.k==='w'?(mode!=='recruit'&&op.n>S.weapon?Infinity:-1):opValue(op,S.army));
     if(mode==='mixed'&&row.ops.some(op=>op.k==='w'&&op.n===1))for(let i=0;i<2;i++)if(row.ops[i].k==='w')v[i]=-1;
     S.pointerX=LANE_X()[v[0]>=v[1]?0:1];
    }
    if(lastHp>S.center.giant&&S.center.giant>0)giantHit=true;
    if(lastHp>0&&!S.center.giant&&giantHit)giantKills++;
    lastHp=S.center.giant;seen.add(S.weapon);
   }
   update(1/hz);assert(++frames<150*hz);
  }
  assert.equal(S.mode,'victory',JSON.stringify({dims,hz,mode,level,army:S.army}));
  assert.equal(S.passed,S.rowsTotal);
  if(mode==='gear')assert.deepEqual([...seen],[0,1,2,3]);
  wins[mode]=(wins[mode]||0)+1;
 }
}
startLevel(6,10);for(let i=0;S.mode==='playing'&&i<6000;i++)update(1/60);
assert.equal(S.mode,'gameover');assert.equal(nodes.get('btn-retry').textContent,'REINTENTAR NIVEL 6');
assert.equal(data.get('numeria_level'),'101');
console.log('Victories:',wins,'Scale, retry UI, storage and four visible weapon stages verified.');
