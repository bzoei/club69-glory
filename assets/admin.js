// Admin area: login, weekly upload flow, roster and saved weeks.
'use strict';

const $=id=>document.getElementById(id);
const FIGHTS=[
  {id:'boss',  label:'Boss phase',   type:'boss'},
  {id:'clash1',label:'Clash round 1',type:'clash'},
  {id:'clash2',label:'Clash round 2',type:'clash'},
  {id:'clash3',label:'Clash round 3',type:'clash'},
];
const GLORY_COUNT=6;   // glory members awarded per week

let db=null,loaded=false;
let weeks=[],roster=[],leaders=DEFAULT_LEADERS.slice();
// The week being processed
let fdata,merged,winners,winnersRandom,manual,edits,exempt,saved,scanning;
let asksNew=[],asksLeft=[];
let openWeek=null;

function resetWeek(){
  fdata={};FIGHTS.forEach(f=>fdata[f.id]={shots:[],rows:[]});
  merged=[];winners=[];winnersRandom=false;manual=[];edits=new Map();exempt=new Set();saved=false;scanning='';
  $('week-label').value=weekLabel(new Date());
}
function weekLabel(d){   // ISO week: belongs to the year of its Thursday
  const t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));
  t.setUTCDate(t.getUTCDate()+4-(t.getUTCDay()||7));
  return `Week ${Math.ceil(((t-Date.UTC(t.getUTCFullYear(),0,1))/864e5+1)/7)} - ${t.getUTCFullYear()}`;
}

// ── Login ────────────────────────────────────────────────
// One shared password, checked in the browser. The username only gives
// password managers something to file the login under; it is not verified.
const PW_HASH='5b446309875e2e48876ff97c2e33bfc0291e40f9d311a09ac96c21fc951b1445';
const SESSION=PW_HASH.slice(0,16);
async function sha256(s){
  const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function session(){try{return sessionStorage.getItem('gls')||localStorage.getItem('gls');}catch(e){return null;}}
$('login-form').addEventListener('submit',async e=>{
  e.preventDefault();
  $('login-err').textContent='';$('login-btn').disabled=true;
  try{
    if(await sha256($('password').value)===PW_HASH){
      try{($('remember').checked?localStorage:sessionStorage).setItem('gls',SESSION);}catch(err){}
      $('password').value='';
      enter();
    }else{$('login-err').textContent='That password is not correct.';$('password').select();}
  }finally{$('login-btn').disabled=false;}
});
function logout(){
  if(dirty()&&!confirm('This week is not saved yet. Log out anyway?')) return;
  try{sessionStorage.removeItem('gls');localStorage.removeItem('gls');}catch(e){}
  resetWeek();
  $('app').hidden=true;$('login').hidden=false;
}
async function enter(){
  $('login').hidden=true;$('app').hidden=false;
  resetWeek();showTab('week');
  await load();
  (window.requestIdleCallback||(f=>setTimeout(f,1500)))(()=>getWorker().catch(()=>{}),{timeout:3000});
}

// ── Storage ──────────────────────────────────────────────
const doc=id=>db.collection('glory').doc(id);
async function load(){
  try{
    db=openDb();
    if(!firebase.auth().currentUser) await firebase.auth().signInAnonymously();
    const [w,r,v]=await Promise.all(['weeks','roster','viceLeaders'].map(id=>doc(id).get({source:'server'})));
    weeks=w.exists&&w.data().list||[];
    roster=r.exists&&r.data().names||[];
    if(v.exists&&Array.isArray(v.data().names)) leaders=v.data().names;
    loaded=true;$('load-err').hidden=true;
  }catch(e){
    // Never save on top of data that could not be read: each document is
    // written whole, so that would wipe the history.
    console.error(e);loaded=false;
    $('load-err').hidden=false;
    $('load-err').innerHTML='The clan data could not be loaded, so saving is switched off. <button class="btn sm" data-act="reload">Try again</button>';
  }
  refresh();renderRoster();renderSaved();
}
async function put(id,data){
  if(!loaded){toast('Not saved: the clan data is not loaded.','error');return false;}
  try{await doc(id).set(data);return true;}
  catch(e){console.error(e);toast('Not saved. Check your connection and try again.','error');return false;}
}
// Edits run on the latest stored copy, so two admins (or an old open tab)
// cannot overwrite each other's weeks. `change` returns false to cancel.
async function updateWeeks(change){
  if(!loaded){toast('Not saved: the clan data is not loaded.','error');return false;}
  try{
    const s=await doc('weeks').get({source:'server'});
    const list=s.exists&&s.data().list||[];
    if(change(list)===false) return false;
    await doc('weeks').set({list});
    weeks=list;return true;
  }catch(e){console.error(e);toast('Not saved. Check your connection and try again.','error');return false;}
}
async function setRoster(names){
  if(!await put('roster',{names})) return false;
  roster=names;renderRoster();return true;
}
const onRoster=n=>roster.some(r=>same(r,n));

// ── Step 1: screenshots ──────────────────────────────────
// The file inputs are built once and stay put: replacing one while the file
// picker is open would lose the selection.
function buildFights(){
  $('fights').innerHTML=FIGHTS.map(f=>`<div class="card fight ${f.type}" data-fight="${f.id}">
      <div><h3>${f.label}</h3><p class="muted small" id="fs-${f.id}"></p></div>
      <label class="drop"><span id="fl-${f.id}"></span><input type="file" multiple accept="image/*" data-files="${f.id}" aria-label="Screenshots for ${f.label}"></label>
      <div class="thumbs" id="ft-${f.id}"></div>
      <p class="small down" id="fe-${f.id}" hidden>A screenshot could not be read. Scan again or replace it.</p>
    </div>`).join('');
}
function renderFights(){
  FIGHTS.forEach(f=>{
    const d=fdata[f.id],unread=d.shots.some(s=>s.status!=='ok');
    $('fs-'+f.id).textContent=d.rows.length&&!unread?`${plural(d.rows.length,'player')} found`:d.shots.length?plural(d.shots.length,'screenshot'):'No screenshots yet';
    $('fl-'+f.id).textContent=d.shots.length?'Add more':'Choose or drop images';
    $('fights').querySelector(`[data-files=${f.id}]`).disabled=!!scanning;
    $('ft-'+f.id).innerHTML=d.shots.map((s,i)=>`<div class="thumb ${s.status}"><button class="open" data-act="zoom" data-f="${f.id}" data-i="${i}" aria-label="View screenshot ${i+1}"><img src="${s.url}" alt=""></button>${scanning?'':`<button class="x" data-act="rmshot" data-f="${f.id}" data-i="${i}" aria-label="Remove screenshot ${i+1}">×</button>`}</div>`).join('');
    $('ft-'+f.id).hidden=!d.shots.length;
    $('fe-'+f.id).hidden=!d.shots.some(s=>s.status==='err');
  });
}
function addShots(files,fid){
  if(scanning) return;
  const imgs=[...files].filter(f=>f.type.startsWith('image/'));
  Promise.all(imgs.map(f=>new Promise(res=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=()=>res(null);r.readAsDataURL(f);})))
    .then(urls=>{urls.filter(Boolean).forEach(url=>fdata[fid].shots.push({url,status:'new'}));saved=false;refresh();});
}
const toScan=()=>FIGHTS.filter(f=>fdata[f.id].shots.some(s=>s.status!=='ok'));
async function scanAll(){
  const todo=toScan();if(!todo.length||scanning) return;
  scanning='Starting the text reader…';refresh();
  let worker;
  try{worker=await getWorker();}
  catch(e){scanning='';refresh();toast('The text reader could not be loaded. Check your connection.','error');return;}
  const total=todo.reduce((s,f)=>s+fdata[f.id].shots.length,0);let done=0;
  const collided=new Set();
  for(const f of todo){
    const fd=fdata[f.id];
    // Object.create(null): a member called "constructor" must not look present.
    const found=Object.create(null);
    for(const shot of fd.shots){
      scanning=`${f.label}: screenshot ${done+1} of ${total}`;shot.status='scan';
      renderFights();renderBar(done/total);
      try{
        const {nameImg,numImg}=await preprocessImg(shot.url);
        const names=await worker.recognize(nameImg),nums=await worker.recognize(numImg);
        parseLines(names.data.text,nums.data.text).forEach(({name,medals})=>{
          const raw=name.trim(),fixed=fuzzyMatch(raw),k=fixed.toLowerCase();
          // Two different rows resolving to one member: keep the better read
          // but say so, or the member count silently comes up short.
          if(found[k]&&levenshtein(ocrNormalize(found[k].raw),ocrNormalize(raw))>2) collided.add(fixed);
          if(!found[k]||medals>found[k].medals) found[k]={name:fixed,medals,raw};
        });
        shot.status='ok';
      }catch(e){console.error(e);shot.status='err';}
      done++;
    }
    fd.rows=Object.values(found).sort((a,b)=>b.medals-a.medals);
  }
  scanning='';winners=[];refresh();
  if(collided.size) toast(`Two rows were read as ${[...collided].join(', ')}. Check the names in step 2.`,'error');
  $(asksNew.length+asksLeft.length?'s2':'s3').scrollIntoView({behavior:'smooth'});
}

// ── Combine fights into standings ────────────────────────
function resolvePlayerName(name){
  const exact=roster.find(r=>same(r,name));
  return exact||(roster.length?fuzzyMatch(name):name);
}
function dedupe(rows){
  const seen=Object.create(null);
  return rows.filter(p=>{
    const k=p.name.toLowerCase();
    if(seen[k]){seen[k].medals=Math.max(seen[k].medals,p.medals);return false;}
    seen[k]=p;return true;
  });
}
const scanned=()=>FIGHTS.filter(f=>fdata[f.id].rows.length);
function mergeAll(){
  const map=Object.create(null),rounds=scanned().filter(f=>f.type==='clash').length;
  const get=name=>map[name.toLowerCase()]||(map[name.toLowerCase()]={name,total:0,boss:0,clash:0,participated:0,totalFights:rounds,played:new Set()});
  FIGHTS.forEach(f=>fdata[f.id].rows.forEach(r=>{
    const p=get(resolvePlayerName(r.name));
    p[f.type]+=r.medals;
    // Boss is tracked separately; only clash rounds count for glory.
    if(r.medals>0&&f.type==='clash') p.played.add(f.id);
  }));
  manual.forEach(get);
  merged=Object.values(map).map(({played,...p})=>{
    const k=p.name.toLowerCase();
    return {...p,participated:played.size,total:edits.has(k)?edits.get(k):p.clash,exempt:exempt.has(k)};
  }).sort((a,b)=>b.total-a.total);
  const known=new Set(roster.map(r=>r.toLowerCase())),here=new Set(merged.map(p=>p.name.toLowerCase()));
  asksNew=merged.length?merged.map(p=>p.name).filter(n=>!known.has(n.toLowerCase())):[];
  asksLeft=merged.length?roster.filter(r=>!here.has(r.toLowerCase())):[];
}
function renameScanned(from,to){
  FIGHTS.forEach(f=>{
    fdata[f.id].rows.forEach(p=>{if(same(resolvePlayerName(p.name),from))p.name=to;});
    fdata[f.id].rows=dedupe(fdata[f.id].rows);
  });
}
function removeFromWeek(name){
  FIGHTS.forEach(f=>fdata[f.id].rows=fdata[f.id].rows.filter(p=>!same(resolvePlayerName(p.name),name)));
  manual=manual.filter(n=>!same(n,name));
}

// ── Step 2: names ────────────────────────────────────────
function renderNames(){
  if(!merged.length){$('names').innerHTML='<p class="muted">Appears after scanning.</p>';return;}
  const near=n=>asksLeft.slice().sort((a,b)=>levenshtein(ocrNormalize(n),ocrNormalize(a))-levenshtein(ocrNormalize(n),ocrNormalize(b)));
  let h='';
  if(asksNew.length+asksLeft.length) h+=`<div class="card">${asksNew.length>1?`<button class="btn sm" data-act="allnew" style="float:right">All ${asksNew.length} are new</button>`:''}<h3>${plural(asksNew.length+asksLeft.length,'question')}</h3><ul class="rows" style="clear:both">
    ${asksNew.map((n,i)=>`<li class="q"><span class="grow">Is <b>${esc(n)}</b> a new player?</span><button class="btn sm" data-act="isnew" data-i="${i}">Yes, add to roster</button>
      <select class="input small" data-notnew="${i}" aria-label="No, ${esc(n)} is someone else"><option value="">No, it is…</option>${near(n).map(o=>`<option value="n:${esc(o)}">${esc(o)}</option>`).join('')}<option value="x">Not a player, remove</option></select></li>`).join('')}
    ${asksLeft.map((n,i)=>`<li class="q"><span class="grow">Has <b>${esc(n)}</b> left the clan?</span><button class="btn sm" data-act="left" data-i="${i}">Yes, remove from roster</button><button class="btn sm" data-act="stayed" data-i="${i}">No, add with 0 medals</button></li>`).join('')}</ul></div>`;
  else h+='<p class="muted">All names match the roster.</p>';
  const open=new Set([...document.querySelectorAll('#names details[open]')].map(d=>d.dataset.k));
  h+=`<details class="card" style="margin-top:14px" data-k="all" ${open.has('all')?'open':''}><summary>See what was read per fight</summary><div class="fights">${scanned().map(f=>`<div><h3>${f.label}</h3><div class="read">${fdata[f.id].rows.map((p,i)=>`<div><input value="${esc(p.name)}" data-read="${f.id}" data-i="${i}" aria-label="Name"><span class="num small">${fmt(p.medals)}</span><button class="icon" data-act="rmread" data-f="${f.id}" data-i="${i}" aria-label="Remove ${esc(p.name)}">×</button></div>`).join('')}</div></div>`).join('')}</div></details>`;
  $('names').innerHTML=h;
}

// ── Step 3: standings ────────────────────────────────────
function renderStandings(){
  if(!merged.length){$('standings').innerHTML='<p class="muted">Appears after scanning.</p>';return;}
  const rounds=merged[0].totalFights,zero=merged.filter(p=>rounds&&!p.total).length;
  $('standings').innerHTML=`<p style="margin-bottom:10px">${plural(merged.length,'member')}, ${rounds} of 3 clash rounds${fdata.boss.rows.length?' and the boss phase':', no boss phase'} scanned${zero?`, <span class="down">${zero} without clash medals</span>`:''}.</p>
    ${rounds<3?`<div class="note warn" style="margin:0 0 12px">Participation will be counted over ${plural(rounds,'round')}. Add the missing screenshots in step 1 if more rounds were played.</div>`:''}
    <div class="tw"><table><thead><tr><th>#</th><th>Player</th><th class="r">Clash medals</th><th class="r">Boss</th><th class="r">Rounds</th><th>Exempt</th><th></th></tr></thead><tbody>
    ${merged.map((p,i)=>`<tr><td class="num">${i+1}</td><td><b>${esc(p.name)}</b></td><td class="r"><input class="minput" type="number" min="0" inputmode="numeric" value="${p.total}" data-total="${esc(p.name)}" aria-label="Clash medals of ${esc(p.name)}"></td><td class="r">${fmt(p.boss)}</td><td class="r"><span class="${p.participated<rounds?'down':'up'}">${p.participated}/${rounds}</span></td><td><input type="checkbox" style="width:20px;height:20px;accent-color:var(--gold)" data-exempt="${esc(p.name)}" ${p.exempt?'checked':''} aria-label="Exempt ${esc(p.name)}"></td><td><button class="icon" data-act="rmrow" data-name="${esc(p.name)}" aria-label="Remove ${esc(p.name)} from this week">×</button></td></tr>`).join('')}</tbody></table></div>`;
}

// ── Step 4: glory ────────────────────────────────────────
function isLeader(name){
  return leaders.some(l=>same(l,name)||levenshtein(name,l)<=2);
}
const gloryPool=()=>merged.filter(p=>p.total>0&&!isLeader(p.name)&&p.totalFights>0&&p.participated===p.totalFights);
const randomPool=()=>roster.filter(n=>!isLeader(n));
const weight=p=>p.total*(1+gloryMean(p.name,weeks,p));
function draw(random,slot){
  const taken=slot==null?[]:winners.filter((_,i)=>i!==slot).map(w=>w.name);
  const all=random?randomPool().map(name=>({name,total:0,w:1})):gloryPool().map(p=>({name:p.name,total:p.total,w:weight(p)}));
  const pool=all.filter(p=>!taken.some(t=>same(t,p.name))),sum=all.reduce((s,p)=>s+p.w,0);
  const need=slot==null?GLORY_COUNT:1;
  if(pool.length<need){toast(slot==null?`At least ${GLORY_COUNT} eligible members are needed.`:'No other eligible members.','error');return;}
  const picks=[];
  while(picks.length<need){
    let r=Math.random()*pool.reduce((s,p)=>s+p.w,0),i=0;
    while(i<pool.length-1&&(r-=pool[i].w)>0) i++;
    const [p]=pool.splice(i,1);
    picks.push({name:p.name,total:p.total,prob:random?null:Math.round(p.w/sum*1000)/10});
  }
  if(slot==null) winners=picks;else winners[slot]=picks[0];
  winnersRandom=random;saved=false;
  renderGlory();renderBar();
  if(slot==null) $('s4').scrollIntoView({behavior:'smooth'});
}
function renderGlory(){
  const n=gloryPool().length,ok=n>=GLORY_COUNT&&!scanning;
  let h='';
  if(winners.length) h+=`<div class="winners">${winners.map((w,i)=>`<div class="winner"><b>${esc(w.name)}</b><span>${winnersRandom?'Random roll':`${fmt(w.total)} medals<br>${w.prob}% per draw`}</span>${saved?'':`<br><button class="icon" data-act="redraw" data-i="${i}">Redraw</button>`}</div>`).join('')}</div>`;
  if(!saved) h+=`<div class="names" style="margin-top:14px"><button class="btn" data-act="draw" ${ok?'':'disabled'}>${winners.length&&!winnersRandom?`Redraw all ${GLORY_COUNT}`:`Pick ${GLORY_COUNT} glory members`}</button><button class="btn" data-act="random" ${loaded&&!scanning?'':'disabled'}>Random roll without medals</button></div>
    <p class="muted small" style="margin-top:10px">${merged.length?`${plural(n,'member')} eligible for the medal lottery. `:''}Random roll gives everyone on the roster the same chance, for weeks without screenshots.</p>`;
  $('glory').innerHTML=h;
}

// ── Next-step bar ────────────────────────────────────────
function nextStep(){
  const shots=toScan().reduce((s,f)=>s+fdata[f.id].shots.filter(x=>x.status!=='ok').length,0),asks=asksNew.length+asksLeft.length;
  if(scanning) return {at:1,t:'Reading screenshots',s:scanning,b:'<span class="spin"></span> Scanning'};
  if(saved) return {at:5,t:`${$('week-label').value} is saved`,s:'The clan can see it now.',b:'Start another week',go:()=>{resetWeek();refresh();scrollTo({top:0,behavior:'smooth'});}};
  if(shots) return {at:1,t:`${plural(shots,'screenshot')} to scan`,s:'Add all fights first, or scan what you have.',b:`Scan ${plural(shots,'screenshot')}`,go:scanAll};
  if(winners.length) return {at:4,t:'Glory members are picked',s:asks?`${plural(asks,'name question')} still open in step 2.`:'Redraw if needed, then save.',b:'Save week',go:saveWeek,off:!loaded};
  if(!merged.length) return {at:1,t:'Add screenshots to begin',s:'No screenshots this week? Use the random roll in step 4.',b:'Scan'};
  if(asks) return {at:2,t:`${plural(asks,'name question')} to answer`,s:'New, left or misread players.',b:'Answer questions',go:()=>$('s2').scrollIntoView({behavior:'smooth'})};
  const n=gloryPool().length;
  return {at:3,t:'Standings are ready',s:n<GLORY_COUNT?`Only ${n} members are eligible; ${GLORY_COUNT} are needed.`:'Check them, then pick the glory members.',b:'Pick glory members',go:()=>draw(false),off:n<GLORY_COUNT};
}
function renderBar(progress){
  const s=nextStep();
  $('bar-txt').innerHTML=`<b>${esc(s.t)}</b><span>${esc(s.s)}</span>`;
  $('bar-btn').innerHTML=s.b;$('bar-btn').disabled=!s.go||!!s.off;
  $('prog').style.width=progress!=null?progress*100+'%':'0';
  [1,2,3,4].forEach(i=>{$('s'+i).classList.toggle('done',i<s.at);$('s'+i).classList.toggle('now',i===s.at);});
}
function refresh(){mergeAll();renderFights();renderNames();renderStandings();renderGlory();renderBar();}
// Standings changed: winners drawn from the old standings no longer hold.
function changed(){if(!winnersRandom)winners=[];saved=false;refresh();}
const dirty=()=>!!fdata&&!saved&&(FIGHTS.some(f=>fdata[f.id].shots.length)||winners.length>0);
window.addEventListener('beforeunload',e=>{if(dirty())e.preventDefault();});

let saving=false;
async function saveWeek(){
  if(saving) return;
  const label=$('week-label').value.trim()||weekLabel(new Date());
  saving=true;$('bar-btn').disabled=true;
  const ok=await updateWeeks(list=>{
    const dup=list.find(w=>same(w.label.trim(),label));
    if(dup&&!confirm(`"${dup.label}" was already saved on ${dup.date}.\n\nSaving again adds it a second time and counts its medals twice. Cancel to change the week name in step 1.`)){
      $('week-label').focus();$('week-label').select();return false;
    }
    list.unshift({
      id:Date.now(),label,date:new Date().toLocaleDateString(),
      players:merged.map(p=>({name:p.name,total:p.total,boss:p.boss,clash:p.clash,participated:p.participated,totalFights:p.totalFights,exempt:p.exempt})),
      gloryWinners:winners.map(w=>({name:w.name,medals:w.total}))
    });
  });
  saving=false;
  if(ok){saved=true;$('week-label').value=label;toast(`${label} saved`,'success');renderSaved();}
  renderGlory();renderBar();
}

// ── Roster tab ───────────────────────────────────────────
const sorted=a=>a.slice().sort((x,y)=>x.localeCompare(y,undefined,{sensitivity:'base'}));
function renderRoster(){
  $('roster-n').textContent=plural(roster.length,'member');
  $('roster').innerHTML=sorted(roster).map(n=>`<span class="chip"><button class="nm" data-act="rename" data-name="${esc(n)}" title="Rename">${esc(n)}</button><button class="icon" data-act="rmroster" data-name="${esc(n)}" aria-label="Remove ${esc(n)}">×</button></span>`).join('')||'<p class="muted">No members yet.</p>';
  $('leaders').innerHTML=sorted(leaders).map(n=>`<span class="chip">${esc(n)}<button class="icon" data-act="rmleader" data-name="${esc(n)}" aria-label="Remove ${esc(n)}">×</button></span>`).join('')||'<p class="muted">No leaders set. Everyone can be drawn.</p>';
  $('roster-list').innerHTML=sorted(roster).map(n=>`<option value="${esc(n)}">`).join('');
}
async function renamePlayer(from){
  const to=(prompt(`New name for ${from}. Saved weeks are updated too.`,from)||'').trim();
  if(!to||to===from) return;
  if(!same(to,from)&&(onRoster(to)||weeks.some(w=>w.players.some(p=>same(p.name,to))))){toast(`${to} is already used by another player.`,'error');return;}
  const ok=await updateWeeks(list=>list.forEach(w=>{
    [...w.players,...w.gloryWinners].forEach(p=>{if(same(p.name,from))p.name=to;});
  }));
  if(!ok||!await setRoster(roster.map(r=>r===from?to:r))) return;
  if(leaders.some(l=>same(l,from))){const l=leaders.map(x=>same(x,from)?to:x);if(await put('viceLeaders',{names:l}))leaders=l;}
  renameScanned(from,to);manual=manual.map(n=>same(n,from)?to:n);
  winners.forEach(w=>{if(same(w.name,from))w.name=to;});
  for(const [k,s] of [[from.toLowerCase(),to.toLowerCase()]]){
    if(edits.has(k)){edits.set(s,edits.get(k));if(s!==k)edits.delete(k);}
    if(exempt.has(k)){exempt.add(s);if(s!==k)exempt.delete(k);}
  }
  renderRoster();renderSaved();refresh();toast(`${from} is now ${to}`,'success');
}
document.addEventListener('submit',async e=>{
  const kind=e.target.dataset.form;if(!kind) return;
  e.preventDefault();
  const f=e.target;
  if(kind==='leader'){
    const n=f.elements.name.value.trim();if(!n||leaders.some(l=>same(l,n))) return;
    if(await put('viceLeaders',{names:[...leaders,n]})){leaders=[...leaders,n];f.reset();renderRoster();refresh();}
    return;
  }
  const names=[];
  (kind==='bulk'?f.elements.names.value.split(/[\n,]/):[f.elements.name.value]).map(n=>n.trim()).filter(Boolean)
    .forEach(n=>{if(!onRoster(n)&&!names.some(x=>same(x,n)))names.push(n);});
  if(!names.length){toast('Already on the roster.');return;}
  if(await setRoster([...roster,...names])){f.reset();refresh();toast(`${names.length===1?names[0]:plural(names.length,'player')} added`,'success');}
});

// ── Saved weeks tab ──────────────────────────────────────
function renderSaved(){
  if(!weeks.length){$('saved').innerHTML='<div class="empty">No weeks saved yet.</div>';return;}
  const dup=weeks.filter(w=>duplicateNames(w).length),dn=[...new Set(dup.flatMap(duplicateNames))];
  $('saved').innerHTML=`${dup.length?`<div class="note warn" style="margin:0 0 16px"><b>${plural(dup.length,'week')} with two rows under one name</b> (${dn.map(esc).join(', ')}). Two players probably ended up under the same name. Open a marked week and change the name of the wrong row. Until then only the highest row counts in the stats.</div>`:''}
    ${weeks.map(w=>{const d=duplicateNames(w),open=w.id===openWeek;return `<div class="card" style="margin-bottom:10px"><div class="q"><div class="grow" style="flex:1;min-width:180px"><h3>${esc(w.label)}</h3><p class="muted small">Saved ${esc(w.date)} · ${plural(w.players.length,'row')}${d.length?` · <span class="down">double: ${d.map(esc).join(', ')}</span>`:''}</p></div>
      <button class="btn sm" data-act="openweek" data-id="${w.id}" aria-expanded="${open}">${open?'Close':'Edit names'}</button><button class="btn sm" data-act="relabel" data-id="${w.id}">Rename</button><button class="btn sm danger" data-act="delweek" data-id="${w.id}">Delete</button></div>
      ${open?`<h3 style="margin-top:16px">Glory members</h3><div class="names" style="margin-top:8px">${w.gloryWinners.map((g,i)=>`<input class="minput name" value="${esc(g.name)}" list="roster-list" data-winner="${i}" data-id="${w.id}" aria-label="Glory member ${i+1}">`).join('')}</div>
      <div style="overflow-x:auto;margin-top:14px"><table><thead><tr><th>Player</th><th class="r">Clash</th><th class="r">Boss</th><th class="r">Rounds</th></tr></thead><tbody>${w.players.map((p,i)=>`<tr><td><input class="minput name" value="${esc(p.name)}" data-player="${i}" data-id="${w.id}" aria-label="Player name" ${d.includes(p.name)?'style="border-color:var(--bad)"':''}></td><td class="r">${fmt(p.total)}</td><td class="r">${fmt(p.boss||0)}</td><td class="r">${p.totalFights?`${p.participated}/${p.totalFights}`:'–'}</td></tr>`).join('')}</tbody></table></div>`:''}</div>`;}).join('')}`;
}
const editWeek=(id,change)=>updateWeeks(list=>{
  const w=list.find(x=>x.id===id);
  if(!w){toast('This week no longer exists.','error');return false;}
  return change(w,list);
}).then(ok=>{renderSaved();if(ok)refresh();return ok;});

// ── Events ───────────────────────────────────────────────
function showTab(t){
  ['week','roster','saved'].forEach(x=>$('tab-'+x).hidden=x!==t);
  document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab===t));
  scrollTo(0,0);
}
const acts={
  logout,reload:load,
  next:()=>{const s=nextStep();if(s.go&&!s.off)s.go();},
  zoom:b=>{const d=document.createElement('button');d.className='lightbox';d.setAttribute('aria-label','Close screenshot');d.innerHTML=`<img src="${fdata[b.dataset.f].shots[b.dataset.i].url}" alt="Screenshot">`;d.onclick=()=>{d.remove();b.isConnected&&b.focus();};d.onkeydown=e=>{if(e.key==='Escape')d.click();};document.body.append(d);d.focus();},
  rmshot:b=>{
    const d=fdata[b.dataset.f];d.shots.splice(b.dataset.i,1);
    // Rows are read per fight, so what is left has to be scanned again.
    d.rows=[];d.shots.forEach(s=>s.status='new');changed();
  },
  allnew:async()=>{if(await setRoster([...roster,...asksNew]))refresh();},
  isnew:async b=>{if(await setRoster([...roster,asksNew[b.dataset.i]]))refresh();},
  left:async b=>{const n=asksLeft[b.dataset.i];if(await setRoster(roster.filter(r=>r!==n))){refresh();toast(`${n} removed from the roster`);}},
  stayed:b=>{manual.push(asksLeft[b.dataset.i]);refresh();},
  rmread:b=>{fdata[b.dataset.f].rows.splice(b.dataset.i,1);changed();},
  rmrow:b=>{removeFromWeek(b.dataset.name);changed();},
  draw:()=>draw(false),random:()=>draw(true),redraw:b=>draw(winnersRandom,+b.dataset.i),
  rename:b=>renamePlayer(b.dataset.name),
  rmroster:async b=>{
    const n=b.dataset.name;if(!confirm(`Remove ${n} from the roster? Saved weeks are kept.`)) return;
    if(!await setRoster(roster.filter(r=>r!==n))) return;
    if(merged.length&&!saved){removeFromWeek(n);changed();}
  },
  rmleader:async b=>{const l=leaders.filter(x=>x!==b.dataset.name);if(await put('viceLeaders',{names:l})){leaders=l;renderRoster();refresh();}},
  openweek:b=>{const id=+b.dataset.id;openWeek=openWeek===id?null:id;renderSaved();},
  relabel:b=>{
    const w=weeks.find(x=>x.id===+b.dataset.id),v=(prompt('Week name',w.label)||'').trim();
    if(!v||v===w.label) return;
    if(weeks.some(x=>x!==w&&same(x.label.trim(),v))&&!confirm(`Another week is already called "${v}". Use this name anyway?`)) return;
    editWeek(w.id,x=>{x.label=v;});
  },
  delweek:b=>{
    const w=weeks.find(x=>x.id===+b.dataset.id);
    if(confirm(`Delete ${w.label}? This cannot be undone.`)) editWeek(w.id,(x,list)=>{list.splice(list.indexOf(x),1);});
  }
};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b) return;
  if(b.dataset.tab) showTab(b.dataset.tab);
  else if(acts[b.dataset.act]) acts[b.dataset.act](b);
});
document.addEventListener('change',e=>{
  const t=e.target,d=t.dataset;
  if(d.files){addShots(t.files,d.files);t.value='';}
  else if(d.notnew!=null){
    const n=asksNew[d.notnew];if(!t.value) return;
    if(t.value==='x')removeFromWeek(n);else renameScanned(n,t.value.slice(2));
    changed();
  }else if(d.read){
    const v=t.value.trim(),rows=fdata[d.read].rows;
    if(v){rows[d.i].name=v;fdata[d.read].rows=dedupe(rows);}
    changed();
  }else if(d.total!=null){edits.set(d.total.toLowerCase(),Math.max(0,parseInt(t.value,10)||0));changed();}
  else if(d.exempt!=null){const k=d.exempt.toLowerCase();t.checked?exempt.add(k):exempt.delete(k);changed();}
  else if(d.winner!=null){
    const v=t.value.trim();
    editWeek(+d.id,w=>{
      const g=w.gloryWinners[d.winner];if(!v||!g||v===g.name) return false;
      g.name=v;const p=w.players.find(x=>same(x.name,v));if(p)g.medals=p.total;
    }).then(ok=>ok&&toast('Glory member updated','success'));
  }else if(d.player!=null){
    const v=t.value.trim(),old=weeks.find(w=>w.id===+d.id).players[d.player];
    editWeek(+d.id,w=>{
      const p=w.players[d.player];
      if(!v||!p||p.name!==old.name||v===p.name) return false;
      p.name=v;
    }).then(ok=>ok&&toast('Name updated','success'));
  }else if(t.id==='week-label') renderBar();
});
['dragover','dragleave','drop'].forEach(ev=>document.addEventListener(ev,e=>{
  const z=e.target.closest&&e.target.closest('[data-fight]');
  if(ev!=='dragleave') e.preventDefault();   // a missed drop must not navigate away
  if(!z) return;
  z.querySelector('.drop').classList.toggle('over',ev==='dragover');
  if(ev==='drop') addShots(e.dataTransfer.files,z.dataset.fight);
}));

buildFights();
if(session()===SESSION) enter();else $('login').hidden=false;
