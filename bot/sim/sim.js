// Offline simulator: engine logic ported from the bundle, runs the real autopilot.js under a DOM shim.
const fs=require('fs');
function mulberry(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const ne=[`Golden Ticket`,`Kerberoasting`,`DCSync`,`Pass-the-Hash`,`ZeroLogon`,`DCShadow`,`AS-REP Roast`,`Password Spray`,`Silver Ticket`,`NTDS.dit Dump`,`Skeleton Key`,`AdminSDHolder`],re=[`a.levi`,`m.cohen`,`svc-backup`,`ci-runner`,`helpdesk-01`,`o.bar`,`svc-jenkins`,`n.katz`,`dev-lab-03`,`r.shani`],ie=[`MFA`,`Tier 0`,`Least Privilege`,`LAPS`,`gMSA`,`Break-glass`];
const A={duration:120,bulletSpeed:720,knightEase:.26,boostMs:4e3,boostFire:80,fallFrom:92,fallTo:360,spawnFrom:950,spawnTo:300,comboCap:5,lifeBonus:250,levelEvery:30,suddenAt:90,brutalSpawnFrom:700,brutalSpawnTo:100,brutalFallTo:720};
const le={1:{hacker:18,ransom:2,user:8,control:4,power:1},2:{hacker:20,ransom:4,user:8,control:4,power:2},3:{hacker:33,ransom:8,user:8,control:6,power:2},4:{hacker:56,ransom:18,user:10,control:10,power:4}};
const O=116,k=400;
function runRound({botSrc,seed=1,fps=60,viewW=390,viewH=664,cfg=null,jitter=0,trace=false,forceBoostAt=0}){
  const rnd=mulberry(seed);
  const N=(e,t)=>e+rnd()*(t-e),P=e=>e[rnd()*e.length|0],M=(e,t,n)=>e<t?t:e>n?n:e;
  const ue=e=>{let n=Object.keys(e).flatMap(t=>Array(e[t]).fill(t));for(let e=n.length-1;e>0;e--){let r=Math.floor(rnd()*(e+1));[n[e],n[r]]=[n[r],n[e]]}return n};
  const de=e=>(e/A.duration)**1.45,fe=e=>Math.max(0,(e-A.suddenAt)/(A.duration-A.suddenAt)),j=(e,t,n)=>e+(t-e)*n;
  const pe=e=>e<A.suddenAt?A.spawnFrom-(A.spawnFrom-A.spawnTo)*de(e):j(A.brutalSpawnFrom,A.brutalSpawnTo,fe(e)**2);
  const me=e=>{let t=e=>(A.fallTo-A.fallFrom)*de(e);return e<A.suddenAt?t(e):j(t(A.suddenAt),A.brutalFallTo-A.fallFrom,fe(e))};
  const he=(e,t)=>e===3&&t%6==5||e===4&&t%3==2,ge=e=>Math.min(4,1+Math.floor(e/A.levelEvery));
  const c=k*viewH/viewW;
  const f={t:0,running:true,hero:{x:200,tx:200,y:0},bullets:[],tokens:[],fireT:0,boostT:0,score:0,combo:0,lives:3,maxLives:3,firing:false,shots:0,level:1,deck:ue(le[1]),deckLevel:1,blocked:0,leaked:0,ownGoals:0,defended:0,suddenDeath:false};
  const pw=(l,pad)=>M(l.length*6.6+pad,80,168);
  function m(e){let t=N(A.fallFrom,A.fallFrom+35)+me(f.t),n='',r=1,i=30;if(e==='hacker')n=P(ne);else if(e==='ransom'){n='RANSOMWARE';r=2;i=34}else if(e==='user'){n=P(re);i=28}else if(e==='control'){n=P(ie);i=28}else i=34;
    if(e==='power'){f.tokens.push({kind:e,x:N(30,370),y:-30,vy:t*.8,w:34,h:i,hp:r,label:n});return}
    let a=pw(n,e==='ransom'?46:42);f.tokens.push({kind:e,x:N(a/2+6,k-a/2-6),y:-30,vy:t,w:a,h:i,hp:r,label:n})}
  let se=0,st=1,sn=0;
  const h=r=>{let i=[];for(;se<=r*1e3&&se<A.duration*1e3;){let r=ge(se/1e3);r!==st&&(st=r,sn=0);i.push({level:r,count:he(r,sn)?2:1});sn++;se+=pe(se/1e3)}return i};
  function g(e,t){e!==f.deckLevel&&(f.deckLevel=e,f.deck=ue(le[e]));for(let i=0;i<t;i++){let e=f.deck.pop();e&&m(e)}}
  const heroW=278*108/300;
  const b=()=>({x:f.hero.x,y:f.hero.y-108+16+.297*108});
  function x(){if(f.fireT>0)return;f.fireT=f.boostT>0?A.boostFire:175;let e=b();f.boostT>0?f.bullets.push({x:e.x-4,y:e.y},{x:e.x,y:e.y-5},{x:e.x+4,y:e.y}):f.bullets.push({x:e.x,y:e.y});f.shots++}
  const log=[];
  function S(e){if(e.kind==='hacker'||e.kind==='ransom'){if(e.hp--,e.hp>0)return;e.dead=true;f.combo=Math.min(f.combo+1,5);f.defended++;f.score+=(e.kind==='ransom'?300:100)*f.combo;f.blocked++}
    else if(e.kind==='user'){e.dead=true;f.combo=0;f.score-=150;f.ownGoals++;log.push(['own',f.t]);f.t>=90&&(f.suddenDeath=true)}
    else if(e.kind==='control'){e.dead=true;f.combo=0;f.score-=200;f.ownGoals++;log.push(['own',f.t]);f.t>=90&&(f.suddenDeath=true)}
    else{e.dead=true;f.boostT=A.boostMs}}
  function C(e){f.t+=e;let t=f.hero;t.y=c-O-116;let n=Math.min(heroW/2,70);t.x+=(t.tx-t.x)*A.knightEase;t.x=M(t.x,n*.55,k-n*.55);f.boostT>0&&(f.boostT-=e*1e3);f.fireT-=e*1e3;f.firing&&f.fireT<=0&&x();
    for(let t of f.bullets)t.y-=720*e;f.bullets=f.bullets.filter(e=>e.y>-20&&!e.dead);
    let r=ge(f.t);r!==f.level&&(f.level=r);for(let e of h(f.t))g(e.level,e.count);let a=c-O-96;
    for(let t of f.tokens){if(f.suddenDeath)break;t.y+=t.vy*e;for(let e of f.bullets)if(!e.dead&&!(e.y<t.y-t.h/2-6||e.y>t.y+t.h/2+6)&&!(Math.abs(e.x-t.x)>t.w/2)&&(e.dead=true,S(t),t.dead))break;
      if(!t.dead&&t.y-t.h/2>a){if(t.dead=true,t.kind==='hacker'||t.kind==='ransom'){f.lives--;f.leaked++;f.combo=0;log.push(['leak',f.t,t.kind]);if(f.lives<=0)break}else t.kind==='user'?(f.score+=50,f.defended++):t.kind==='control'&&(f.score+=100,f.defended++,f.lives<f.maxLives&&f.lives++)}}
    f.tokens=f.tokens.filter(e=>!e.dead&&e.y<c+40)}
  // DOM shim
  let rafQ=[];
  const canvas={getBoundingClientRect:()=>({left:0,top:0,width:viewW,height:viewH}),dispatchEvent(ev){const wx=ev.clientX/viewW*k,wy=ev.clientY/viewH*c;if(wy<c-O)f.hero.tx=M(wx,0,k)}};
  const win={__idgBotCfg:cfg,__idgState:f,dispatchEvent(ev){if(ev.code!=='Space')return;if(ev.type==='keydown'){if(f.running){f.firing=true;x()}}else f.firing=false}};
  const sandbox={window:win,document:{getElementById:()=>canvas},requestAnimationFrame:cb=>rafQ.push(cb),KeyboardEvent:function(type,o){Object.assign(this,o,{type})},PointerEvent:function(type,o){Object.assign(this,o,{type})},Date,Math,Map,Set,Object,Infinity,console};
  new Function(...Object.keys(sandbox),botSrc)(...Object.values(sandbox));
  const jr=mulberry(seed*7919+13);
  const hist=[];while(f.running){const q=rafQ;rafQ=[];for(const cb of q)cb(); if(trace)hist.push({shots:f.shots,t:+f.t.toFixed(2),hx:Math.round(f.hero.x),tx:Math.round(f.hero.tx),fir:f.firing,lives:f.lives,combo:f.combo,tgt:win.__idgBot.tgt&&[win.__idgBot.tgt.kind[0],Math.round(win.__idgBot.tgt.x),Math.round(win.__idgBot.tgt.y),Math.round(win.__idgBot.tgt.aim),+win.__idgBot.tgt.prio.toFixed(2)],tok:f.tokens.map(t=>t.kind[0]+t.hp+'@'+Math.round(t.x)+','+Math.round(t.y)+'w'+Math.round(t.w)).join(' '),bul:f.bullets.map(b=>Math.round(b.x)+','+Math.round(b.y)).join(' ')});
    let dt=1/fps; if(jitter&&jr()<jitter)dt*=2; dt=Math.min(dt,.05);
    if(forceBoostAt&&f.t>=forceBoostAt&&!f._fb){f._fb=1;f.boostT=4000}C(dt);if(f.t>=90&&f.boostT>0&&!f.sdBoostAt)f.sdBoostAt=f.t;if(f.t>=120||f.lives<=0||f.suddenDeath){f.running=false;f.firing=false}}
  { const q=rafQ;rafQ=[];for(const cb of q)cb(); }
  const sd=f.suddenDeath;return{sdBoostAt:f.sdBoostAt,hist,score:Math.max(0,f.score+(sd?0:Math.max(0,f.lives)*250)),t:f.t,blocked:f.blocked,leaked:f.leaked,own:f.ownGoals,lives:f.lives,sd,log,shots:f.shots,err:win.__idgBot&&win.__idgBot.lastError}}
module.exports={runRound};
if(require.main===module&&process.argv.includes('--trace')){const a=Object.fromEntries(process.argv.slice(2).map(a=>a.replace(/^--/,'').split('=')));const r=runRound({botSrc:fs.readFileSync(a.bot||require('path').join(__dirname,'..','autopilot.js'),'utf8'),seed:+a.seed,trace:true,fps:+(a.fps||60),viewH:+(a.h||664),cfg:a.cfg?JSON.parse(a.cfg):null});for(const h of r.hist)if(h.t>=+a.from&&h.t<=+a.to)console.log(JSON.stringify(h));console.log(r.score,JSON.stringify(r.log))}else if(require.main===module){
  const args=Object.fromEntries(process.argv.slice(2).map(a=>a.replace(/^--/,'').split('=')));
  const botSrc=fs.readFileSync(args.bot||require('path').join(__dirname,'..','autopilot.js'),'utf8');
  const n=+(args.n||40);const res=[];
  for(let s=1;s<=n;s++)res.push(runRound({botSrc,seed:s,fps:+(args.fps||60),viewW:+(args.w||390),viewH:+(args.h||664),cfg:args.cfg?JSON.parse(args.cfg):null,jitter:+(args.jitter||0)}));
  const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;const sc=res.map(r=>r.score).sort((a,b)=>a-b);
  console.log(`${args.tag||''} n=${n} mean=${avg(sc).toFixed(0)} med=${sc[n>>1]} min=${sc[0]} max=${sc[n-1]} | endT=${avg(res.map(r=>r.t)).toFixed(1)} blocked=${avg(res.map(r=>r.blocked)).toFixed(1)} leaked=${avg(res.map(r=>r.leaked)).toFixed(2)} own=${avg(res.map(r=>r.own)).toFixed(2)} sd=${res.filter(r=>r.sd).length} err=${res.filter(r=>r.err).length}`);
  if(args.v){for(const r of res)console.log(r.score,r.t.toFixed(1),r.sd?'SD':'',JSON.stringify(r.log.map(l=>[l[0][0],+l[1].toFixed(1)])))}
  if(res.find(r=>r.err))console.log(res.find(r=>r.err).err)
}
