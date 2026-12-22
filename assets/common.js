// Shared by the public site (index.html) and the admin area (admin.html):
// Firebase config, stats helpers and the line chart.
'use strict';

const FIREBASE_CONFIG={
  apiKey:"AIzaSyAamx1N1e7bKPhkFsealyB7R-qI7cpqDog",
  authDomain:"glory-manager-b2823.firebaseapp.com",
  projectId:"glory-manager-b2823",
  storageBucket:"glory-manager-b2823.firebasestorage.app",
  messagingSenderId:"568627462037",
  appId:"1:568627462037:web:07f89fa877a3f8fb89009c"
};
// Used until an admin saves a leaders list of their own.
const DEFAULT_LEADERS=['bzoei','Capp.','silasp'];

function openDb(){
  const app=firebase.apps.length?firebase.app():firebase.initializeApp(FIREBASE_CONFIG);
  return firebase.firestore(app);
}

// Safe in text and in quoted attributes.
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Math.round(n).toLocaleString('en-US');
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
const shortWeek=l=>l.replace(/^Week\s*/i,'W').replace(/\s*[-·].*$/,'');
const plural=(n,w)=>`${n} ${w}${n===1?'':'s'}`;

// ── Week records ─────────────────────────────────────────
// weeks[] is newest first. A week can be saved without clash scans (random
// roll) or without a boss scan; those must read as "no data", never as 0%.
const hasClash=w=>w.players.some(p=>(p.totalFights||0)>0);
const hasBoss=w=>w.players.some(p=>(p.boss||0)>0);
const rowOf=(w,name)=>w.players.find(p=>p.name===name)||null;
// One row per player. Older weeks can hold two rows under one name; the first
// (highest) row counts, here and in rowOf, so every page shows the same figures.
function uniqueRows(w){
  const seen=new Set();
  return w.players.filter(p=>!seen.has(p.name)&&seen.add(p.name));
}
function duplicateNames(w){
  const seen=new Set(),dup=new Set();
  w.players.forEach(p=>{if(seen.has(p.name))dup.add(p.name);seen.add(p.name);});
  return [...dup];
}
const counts=p=>!!p&&!p.exempt&&(p.totalFights||0)>0;
const isFull=p=>counts(p)&&p.participated>=p.totalFights;

function clanWeek(w){
  const act=uniqueRows(w).filter(counts);
  const boss=hasBoss(w)?uniqueRows(w).filter(p=>!p.exempt):[];
  const avg=(a,f)=>a.length?a.reduce((s,p)=>s+(p[f]||0),0)/a.length:null;
  const done=act.reduce((s,p)=>s+p.participated,0),tot=act.reduce((s,p)=>s+p.totalFights,0);
  return {
    members:act.length,
    full:act.filter(isFull),
    part:act.filter(p=>p.participated>0&&!isFull(p)),
    none:act.filter(p=>!p.participated),
    pct:tot?done/tot*100:null,
    fullPct:act.length?act.filter(isFull).length/act.length*100:null,
    // Averages are over members who scored, matching the figures shown so far.
    avgClash:avg(act.filter(p=>p.total>0),'total'),
    avgBoss:avg(boss.filter(p=>p.boss>0),'boss'),
  };
}

function playerStats(name,list){
  const s={name,weeks:0,clash:0,boss:0,done:0,fights:0,full:0,clashWeeks:0,bossWeeks:0,bossPlayed:0};
  list.forEach(w=>{
    const p=rowOf(w,name);
    if(!p||p.exempt) return;
    s.weeks++;s.clash+=p.total||0;s.boss+=p.boss||0;
    if(counts(p)){s.clashWeeks++;s.done+=p.participated;s.fights+=p.totalFights;if(isFull(p))s.full++;}
    if(hasBoss(w)){s.bossWeeks++;if(p.boss>0)s.bossPlayed++;}
  });
  s.pct=s.fights?s.done/s.fights*100:null;
  s.avgClash=s.clashWeeks?s.clash/s.clashWeeks:null;
  s.avgBoss=s.bossWeeks?s.boss/s.bossWeeks:null;
  return s;
}

// Consecutive weeks with every clash round played. Exempt weeks and weeks
// without data are skipped: they neither extend nor break a streak.
function streaks(name,weeks){
  let best=0,run=0;
  for(let i=weeks.length-1;i>=0;i--){
    const p=rowOf(weeks[i],name);
    if(!counts(p)) continue;
    run=isFull(p)?run+1:0;
    best=Math.max(best,run);
  }
  return {now:run,best};
}

// Mean participation for the glory lottery. The oldest week a player appears
// in is a free pity week and does not count. `current` is the unsaved week
// being processed, if any; without history it is itself the pity week.
function gloryMean(name,weeks,current){
  let first=-1;
  for(let i=weeks.length-1;i>=0;i--) if(rowOf(weeks[i],name)){first=i;break;}
  if(first<0) return 0;
  let done=0,tot=0;
  const add=p=>{if(p&&!p.exempt){done+=p.participated||0;tot+=p.totalFights||0;}};
  weeks.forEach((w,i)=>{if(i!==first)add(rowOf(w,name));});
  add(current);
  return tot?done/tot:0;
}

function cellHtml(w,p){
  if(!p) return `<span class="cell c-na" title="${esc(w.label)}: not in this week">·</span>`;
  if(p.exempt) return `<span class="cell c-na" title="${esc(w.label)}: exempt">E</span>`;
  if(!p.totalFights) return `<span class="cell c-na" title="${esc(w.label)}: no clash data saved">–</span>`;
  const c=isFull(p)?'c-full':p.participated?'c-part':'c-none';
  return `<span class="cell ${c}" title="${esc(w.label)}: ${p.participated} of ${p.totalFights} clash rounds">${p.participated}</span>`;
}

// ── Line chart ───────────────────────────────────────────
// data: {labels:[full week label], series:[{name,color,values,muted}], unit, max}
// null values are gaps. Fits its container; hover, tap or arrow keys to read a week.
function lineChart(el,data){
  const n=data.labels.length;
  const vals=data.series.flatMap(s=>s.values).filter(v=>v!=null);
  if(!vals.length){el.innerHTML='<div class="empty">No data yet.</div>';return;}
  const W=Math.max(el.clientWidth,240),H=190,L=6,R=44,T=12,B=24;
  let step,top;
  if(data.max){top=data.max;step=top/4;}
  else{
    const raw=Math.max(...vals,1)*1.05/4,mag=10**Math.floor(Math.log10(raw)),k=raw/mag;
    step=(k<=1?1:k<=2?2:k<=2.5?2.5:k<=5?5:10)*mag;top=step*Math.ceil(Math.max(...vals,1)*1.02/step);
  }
  const x=i=>n===1?(W-R+L)/2:L+8+i*(W-L-R-16)/(n-1);
  const y=v=>T+(H-T-B)*(1-v/top);
  const unit=data.unit||'';
  const axis=v=>v>=1000?(+(v/1000).toFixed(1))+'k':fmt(v)+unit;
  let g='';
  for(let v=0;v<=top+1e-6;v+=step) g+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}"/><text x="${W-R+7}" y="${y(v)+4}">${axis(v)}</text>`;
  const every=Math.ceil(n/Math.max(1,Math.floor((W-R)/46)));
  data.labels.forEach((l,i)=>{if((n-1-i)%every===0) g+=`<text x="${x(i)}" y="${H-6}" text-anchor="middle">${esc(shortWeek(l))}</text>`;});
  [...data.series].sort((a,b)=>(b.muted?1:0)-(a.muted?1:0)).forEach(s=>{
    let d='',pen=false;
    s.values.forEach((v,i)=>{if(v==null){pen=false;return;}d+=(pen?'L':'M')+x(i).toFixed(1)+','+y(v).toFixed(1);pen=true;});
    g+=`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ${s.muted?'stroke-dasharray="3 5"':''}/>`;
    s.values.forEach((v,i)=>{
      if(v==null) return;
      const alone=s.values[i-1]==null&&s.values[i+1]==null;
      if(alone||(!s.muted&&(n<=14||i===n-1))) g+=`<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="var(--card)" stroke-width="2"/>`;
    });
  });
  el.innerHTML=`<svg viewBox="0 0 ${W} ${H}" height="${H}" tabindex="0" role="img" aria-label="${esc(data.label||'Line chart')}">${g}<line class="cross" y1="${T}" y2="${H-B}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
  const svg=el.querySelector('svg'),cross=el.querySelector('.cross'),tip=el.querySelector('.tip');
  let cur=n-1;
  const show=i=>{
    cur=Math.max(0,Math.min(n-1,i));
    cross.setAttribute('x1',x(cur));cross.setAttribute('x2',x(cur));cross.setAttribute('visibility','visible');
    tip.innerHTML=`<div class="muted">${esc(data.labels[cur])}</div>`+data.series.map(s=>`<div><i style="background:${s.color}"></i>${esc(s.name)} <b>${s.values[cur]==null?'no data':fmt(s.values[cur])+unit}</b></div>`).join('');
    tip.hidden=false;
    const w=tip.offsetWidth,px=x(cur)*el.clientWidth/W;
    tip.style.left=Math.max(0,px+12+w>el.clientWidth?px-w-12:px+12)+'px';
  };
  const hide=()=>{tip.hidden=true;cross.setAttribute('visibility','hidden');};
  const at=e=>{const r=svg.getBoundingClientRect();return n===1?0:Math.round(((e.clientX-r.left)*W/r.width-L-8)/((W-L-R-16)/(n-1)));};
  svg.addEventListener('pointermove',e=>show(at(e)));
  svg.addEventListener('pointerdown',e=>show(at(e)));
  svg.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch')hide();});
  svg.addEventListener('blur',hide);
  svg.addEventListener('keydown',e=>{const d={ArrowLeft:-1,ArrowRight:1}[e.key];if(d){e.preventDefault();show(tip.hidden?cur:cur+d);}});
}

function toast(msg,type='info'){
  const t=document.getElementById('toast');
  t.textContent=msg;t.className='show '+type;
  clearTimeout(t._t);t._t=setTimeout(()=>t.classList.remove('show'),type==='error'?6000:3200);
}
