// Public site: clan overview, personal stats, participation, leaderboard, history.
'use strict';

let weeks=[],leaders=DEFAULT_LEADERS;
const view=document.getElementById('view');
const store={
  get(k){try{return localStorage.getItem('club69.'+k);}catch(e){return null;}},
  set(k,v){try{v==null?localStorage.removeItem('club69.'+k):localStorage.setItem('club69.'+k,v);}catch(e){}}
};
const ui={range:12,lbPeriod:'4',lbSort:'clash',matrix:8,matrixSort:'low',histAll:false,search:'',compare:''};
let charts=[];   // [elementId, data] of the current page, redrawn on resize

const me=()=>store.get('me');
const current=()=>weeks.find(w=>w.players.length)||null;   // latest week with standings
const clashWeek=()=>weeks.find(hasClash)||null;
const members=()=>current()?uniqueRows(current()).map(p=>p.name):[];
const allNames=()=>[...new Set(weeks.flatMap(w=>w.players.map(p=>p.name)))];
const byName=(a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'});
const purl=n=>'#/player/'+encodeURIComponent(n);
const plink=n=>`<a class="plink" href="${esc(purl(n))}">${esc(n)}</a>`;
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
const chrono=n=>(n?weeks.slice(0,n):weeks).slice().reverse();
const seg=(key,opts)=>`<div class="seg" role="group">${opts.map(([v,l])=>`<button data-ui="${key}" data-v="${v}" aria-pressed="${String(ui[key])===String(v)}">${l}</button>`).join('')}</div>`;
const pctTxt=v=>v==null?'–':Math.round(v)+'%';
function change(now,ref){   // difference in percentage points
  if(now==null||ref==null) return '';
  const d=Math.round(now-ref);
  return d?`<span class="${d>0?'up':'down'}">${d>0?'▲ +':'▼ −'}${Math.abs(d)} pts</span>`:'<span>No change</span>';
}
// name -> clash position in that week
const ranks=w=>new Map(uniqueRows(w).filter(counts).sort((a,b)=>b.total-a.total).map((p,i)=>[p.name,i+1]));
function chart(id,data){charts.push([id,data]);return `<div class="chart" id="${id}"></div>`;}
const drawCharts=()=>charts.forEach(([id,d])=>{const el=document.getElementById(id);if(el)lineChart(el,d);});
const cellLegend=`<div class="legend" style="margin-top:14px"><span><i style="background:#1c6b40"></i>All rounds</span><span><i style="background:#7a5a10"></i>Some rounds</span><span><i style="background:#86332f"></i>None</span><span>E = exempt</span><span>– = no clash data</span><span>· = not in that week</span></div>`;

// ── Clan ─────────────────────────────────────────────────
function pageClan(){
  const cw=clashWeek(),latest=weeks[0];
  let h=`<div class="head"><h1>${esc(latest.label)}</h1><p>How the clan did this week, and where it is heading.</p></div>`;
  if(latest.gloryWinners.length) h+=`<h2 style="margin-bottom:12px">Glory members</h2><div class="winners">${latest.gloryWinners.map(g=>`<div class="winner"><a href="${esc(purl(g.name))}">${esc(g.name)}</a><span>${g.medals?fmt(g.medals)+' medals':'Random roll'}</span></div>`).join('')}</div>`;

  if(cw){
    const c=clanWeek(cw),i=weeks.indexOf(cw),pw=weeks.slice(i+1).find(hasClash),pc=pw&&clanWeek(pw);
    const missed=[...c.none,...c.part].sort((a,b)=>a.participated-b.participated||byName(a.name,b.name));
    h+=`<div class="section"><h2>Participation${cw!==latest?` · ${esc(cw.label)}`:''}</h2><div class="grid2">
      <div class="card">
        <h3>${c.full.length} of ${c.members} members played every clash round</h3>
        <p class="muted small">${pc?`${change(c.fullPct,pc.fullPct)} compared with ${esc(pw.label)} (${pc.full.length} of ${pc.members})`:''}</p>
        <div class="meter" aria-hidden="true">${[['full','b-full'],['part','b-part'],['none','b-none']].map(([k,b])=>c[k].length?`<i class="${b}" style="flex:${c[k].length}"></i>`:'').join('')}</div>
        <div class="legend"><span><i class="b-full"></i>All rounds <b>${c.full.length}</b></span><span><i class="b-part"></i>Some rounds <b>${c.part.length}</b></span><span><i class="b-none"></i>None <b>${c.none.length}</b></span></div>
      </div>
      <div class="card"><h3>Missed one or more rounds</h3>
        ${missed.length?`<div class="names" style="margin-top:12px">${missed.map(p=>`<a class="chip" href="${esc(purl(p.name))}">${esc(p.name)} <em>${p.participated}/${p.totalFights}</em></a>`).join('')}</div>`:'<p class="muted">Nobody. Every member played every round.</p>'}
      </div></div></div>`;

    // Progress of individuals by position: medal totals swing with the event
    // for the whole clan at once, so raw medals would say little.
    const before=weeks.slice(i+1).filter(hasClash).slice(0,8),now=ranks(cw),past=before.map(ranks);
    const movers=[...now].map(([name,pos])=>{
      const prev=past.map(m=>m.get(name)).filter(Boolean).slice(0,4);
      return prev.length>=2?{name,pos,ref:Math.round(mean(prev))}:null;
    }).filter(m=>m&&m.pos<m.ref).sort((a,b)=>(b.ref-b.pos)-(a.ref-a.pos)||a.pos-b.pos).slice(0,5);
    const live=members().map(n=>({name:n,...streaks(n,weeks)})).filter(s=>s.now>1).sort((a,b)=>b.now-a.now||byName(a.name,b.name)).slice(0,5);
    h+=`<div class="section grid2">
      <div class="card"><h3>Biggest climbers</h3><p class="muted small">Clash position against their own average of the 4 weeks before</p>
        ${movers.length?`<ul class="rows">${movers.map(m=>`<li><span class="grow">${plink(m.name)}</span><span class="muted small num">#${m.ref} to #${m.pos}</span><span class="up num">▲ ${m.ref-m.pos}</span></li>`).join('')}</ul>`:'<div class="empty">Nobody moved up this week.</div>'}</div>
      <div class="card"><h3>Longest active streaks</h3><p class="muted small">Weeks in a row with every clash round played</p>
        ${live.length?`<ul class="rows">${live.map(s=>`<li><span class="grow">${plink(s.name)}</span><b class="num">${s.now} weeks</b></li>`).join('')}</ul>`:'<div class="empty">No streaks yet.</div>'}</div></div>`;
  }

  const ws=chrono(+ui.range),cs=ws.map(clanWeek),labels=ws.map(w=>w.label);
  const box=(id,title,sub,color,key,extra)=>`<div class="card"><h3>${title}</h3><p class="muted small">${sub}</p>${chart(id,{label:title+' per week',labels,series:[{name:title,color,values:cs.map(c=>c[key])}],...extra})}</div>`;
  h+=`<div class="section"><div class="head-row" style="margin-bottom:12px"><h2>Clan progress</h2>${seg('range',[[12,'12 weeks'],[26,'26 weeks'],[0,'All']])}</div>
    ${box('c-part','Rounds played','Share of all clash rounds that members actually played','var(--good)','pct',{unit:'%',max:100})}
    <div class="grid2" style="margin-top:14px">${box('c-clash','Average clash medals','Per member who scored','var(--clash)','avgClash')}${box('c-boss','Average boss medals','Per member who scored','var(--boss)','avgBoss')}</div></div>`;
  return h;
}

// ── My stats / player ────────────────────────────────────
function pagePick(){
  const q=ui.search.trim().toLowerCase(),cur=new Set(members());
  const list=(q?allNames().filter(n=>n.toLowerCase().includes(q)):[...cur]).sort(byName);
  return `<div class="head"><h1>Who are you?</h1><p>Pick your player name once. This device remembers it and opens your own stats from then on.</p></div>
    <label class="field" style="max-width:380px;margin-bottom:18px"><span>Search</span><input class="input" id="search" type="search" autocomplete="off" placeholder="Player name" value="${esc(ui.search)}"></label>
    <div class="names" id="picks">${pickList(list,cur)}</div>`;
}
const pickList=(list,cur)=>list.map(n=>`<button class="chip" data-pick="${esc(n)}">${esc(n)}${cur.has(n)?'':' <em>former member</em>'}</button>`).join('')||'<p class="muted">No player with that name.</p>';

function pagePlayer(name){
  const mine=name===me();
  const played=weeks.filter(w=>rowOf(w,name));
  if(!played.length) return `<div class="head"><h1>${esc(name)}</h1><p>No saved weeks for this name. It may have been renamed.</p></div><button class="btn" data-act="switch">Pick another player</button>`;
  const active=members().includes(name),all=playerStats(name,weeks),st=streaks(name,weeks);
  const titles=weeks.filter(w=>w.gloryWinners.some(g=>g.name===name));
  let h=`<div class="phead"><div class="grow"><h1>${esc(name)}</h1><p class="muted">${active?'':'Former member · '}${plural(played.length,'week')} tracked · ${titles.length?`${titles.length}× glory member`:'No glory title yet'}</p></div>
    ${mine?'<button class="btn sm" data-act="switch">Not you? Switch player</button>':`<button class="btn sm" data-pick="${esc(name)}">This is me</button>`}</div>`;

  // Latest week with clash results for this player
  const li=weeks.findIndex(w=>counts(rowOf(w,name)));
  if(li>=0){
    const w=weeks[li],p=rowOf(w,name),missed=p.totalFights-p.participated,boss=hasBoss(w);
    const tick='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"/></svg>',cross='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>';
    const isLeader=leaders.some(l=>same(l,name));
    const lottery=isLeader?'Leaders are not in the glory lottery.':missed?'Playing every round is required for the glory lottery.':p.total>0?'You were in the glory lottery.':'';
    h+=`<div class="card"><div class="status">
      <div class="pips" role="img" aria-label="${p.participated} of ${p.totalFights} clash rounds played">${Array.from({length:p.totalFights},(_,i)=>`<span class="pip ${i<p.participated?'y':'n'}">${i<p.participated?tick:cross}</span>`).join('')}</div>
      <div class="txt"><h2>${missed?`${p.participated} of ${p.totalFights} clash rounds played`:`All ${p.totalFights} clash rounds played`}</h2>
      <p class="muted">${esc(w.label)}. ${mine||isLeader?lottery:missed?'Not eligible for the glory lottery.':p.total>0?'Eligible for the glory lottery.':''}${boss?` Boss phase ${p.boss>0?'played':'missed'}.`:''}</p></div></div></div>`;
  }

  const recent=playerStats(name,weeks.slice(0,8)),before=playerStats(name,weeks.slice(8,16));
  h+=`<div class="section"><h2>Participation</h2><div class="tiles">
      <div class="tile"><div class="k">Current streak</div><div class="v">${st.now} <small>${st.now===1?'week':'weeks'}</small></div><div class="d">Every round played. Best: ${st.best}</div></div>
      <div class="tile"><div class="k">Last 8 weeks</div><div class="v">${pctTxt(recent.pct)}</div><div class="d">${change(recent.pct,before.pct)||'of clash rounds'}${before.pct!=null&&recent.pct!=null?' vs 8 weeks before':''}</div></div>
      <div class="tile"><div class="k">All time</div><div class="v">${pctTxt(all.pct)}</div><div class="d">${all.done} of ${all.fights} rounds</div></div>
      <div class="tile"><div class="k">Boss phase</div><div class="v">${all.bossPlayed}<small> / ${all.bossWeeks}</small></div><div class="d">weeks played</div></div></div>
    <div class="card" style="margin-top:14px"><h3>Clash rounds per week</h3><div class="strip" style="margin-top:12px">${chrono().slice(weeks.length-1-weeks.indexOf(played[played.length-1])).map(w=>`<div>${cellHtml(w,rowOf(w,name))}<small>${esc(shortWeek(w.label))}</small></div>`).join('')}</div>${cellLegend}</div></div>`;

  // Progress
  const tile=(label,key,ok,ck)=>{
    // Share of the clan average, so a big or small event week does not read as progress or decline.
    const share=w=>{const a=clanWeek(w)[ck];return a?(rowOf(w,name)[key]||0)/a*100:null;};
    const idx=weeks.findIndex(w=>ok(w,rowOf(w,name)));
    if(idx<0) return `<div class="tile"><div class="k">${label}</div><div class="v">–</div></div>`;
    const v=rowOf(weeks[idx],name)[key]||0;
    const prev=weeks.slice(idx+1).filter(w=>ok(w,rowOf(w,name))).slice(0,4).map(share).filter(x=>x!=null),sh=share(weeks[idx]);
    return `<div class="tile"><div class="k">${label} · ${esc(shortWeek(weeks[idx].label))}</div><div class="v">${fmt(v)}</div><div class="d">${sh==null?'':`${Math.round(sh)}% of clan average${prev.length?`<br>${change(sh,mean(prev))} vs ${prev.length} weeks before`:''}`}</div></div>`;
  };
  const okC=(w,p)=>counts(p),okB=(w,p)=>!!p&&!p.exempt&&hasBoss(w);
  const cPlayed=weeks.filter(w=>okC(w,rowOf(w,name)));
  const best=cPlayed.reduce((b,w)=>rowOf(w,name).total>(b?rowOf(b,name).total:-1)?w:b,null);
  const rank=w=>{const m=ranks(w);return {r:m.get(name),n:m.size};};
  const r0=cPlayed[0]&&rank(cPlayed[0]),r1=cPlayed[1]&&rank(cPlayed[1]),dr=r0&&r1?r1.r-r0.r:0;
  const ws=chrono(+ui.range),labels=ws.map(w=>w.label);
  const line=(key,ck,ok,col)=>({label:`${name}: ${key==='boss'?'boss':'clash'} medals per week`,labels,series:[{name,color:col,values:ws.map(w=>{const p=rowOf(w,name);return ok(w,p)?p[key]||0:null;})},{name:'Clan average',color:'#9aa2c2',muted:true,values:ws.map(w=>clanWeek(w)[ck])}]});
  const leg=col=>`<div class="legend" style="margin-top:8px"><span><i class="line" style="background:${col}"></i>${esc(name)}</span><span><i class="line" style="background:#9aa2c2"></i>Clan average</span></div>`;
  h+=`<div class="section"><div class="head-row" style="margin-bottom:12px"><h2>Progress</h2>${seg('range',[[12,'12 weeks'],[26,'26 weeks'],[0,'All']])}</div><div class="tiles">
      ${tile('Clash medals','total',okC,'avgClash')}${tile('Boss medals','boss',okB,'avgBoss')}
      <div class="tile"><div class="k">Best clash week</div><div class="v">${best?fmt(rowOf(best,name).total):'–'}</div><div class="d">${best?esc(best.label):''}</div></div>
      <div class="tile"><div class="k">Clash rank${r0?' · '+esc(shortWeek(cPlayed[0].label)):''}</div><div class="v">${r0?`#${r0.r}<small> of ${r0.n}</small>`:'–'}</div><div class="d">${dr?`<span class="${dr>0?'up':'down'}">${dr>0?'▲':'▼'} ${plural(Math.abs(dr),'place')}</span> vs week before`:r1?'Same as week before':''}</div></div></div>
    <div class="grid2" style="margin-top:14px"><div class="card"><h3>Clash medals</h3>${leg('var(--clash)')}${chart('p-clash',line('total','avgClash',okC,'var(--clash)'))}</div>
      <div class="card"><h3>Boss medals</h3>${leg('var(--boss)')}${chart('p-boss',line('boss','avgBoss',okB,'var(--boss)'))}</div></div></div>`;

  // Glory
  const g=gloryMean(name,weeks);
  h+=`<div class="section grid2"><div class="card"><h3>Glory</h3>
      ${leaders.some(l=>same(l,name))?'<p class="muted">Leaders and vice leaders are left out of the weekly lottery.</p>':`<p>Lottery weight: medals × <b>${(1+g).toFixed(2)}</b></p><p class="muted small">The factor grows from 1 to 2 with long-term participation (${Math.round(g*100)}%; the first week is not counted). Missing one round means no ticket that week.</p>`}
      ${titles.length?`<div class="names" style="margin-top:12px">${titles.map(w=>`<span class="chip">${esc(w.label)}</span>`).join('')}</div>`:''}</div>
    <div class="card"><h3>Compare with</h3><select class="input" id="compare" aria-label="Compare with player" style="margin-top:10px"><option value="">Choose a player</option>${allNames().filter(n=>n!==name).sort(byName).map(n=>`<option ${n===ui.compare?'selected':''}>${esc(n)}</option>`).join('')}</select>${compareTable(name)}</div></div>`;

  h+=`<div class="section"><details class="card"><summary>All weeks in a table</summary><div class="tw" style="margin-top:12px"><table><thead><tr><th>Week</th><th class="r">Rounds</th><th class="r">Clash</th><th class="r">Boss</th></tr></thead><tbody>${played.map(w=>{const p=rowOf(w,name);return `<tr><td>${esc(w.label)}</td><td class="r">${p.exempt?'Exempt':p.totalFights?`${p.participated}/${p.totalFights}`:'–'}</td><td class="r">${p.totalFights?fmt(p.total):'–'}</td><td class="r">${hasBoss(w)?fmt(p.boss||0):'–'}</td></tr>`;}).join('')}</tbody></table></div></details></div>`;
  const dups=weeks.filter(w=>duplicateNames(w).includes(name)).length;
  if(dups) h+=`<div class="note warn">In ${plural(dups,'week')}, two results were saved under this name, probably from two different players. Only the highest one is shown, so older figures may be off until an admin corrects them.</div>`;
  return h;
}
function compareTable(name){
  if(!ui.compare||ui.compare===name) return '';
  const a=playerStats(name,weeks),b=playerStats(ui.compare,weeks);
  const row=(l,x,y,f)=>`<tr><td>${l}</td><td class="r">${x>y?`<b>${f(x)}</b>`:f(x)}</td><td class="r">${y>x?`<b>${f(y)}</b>`:f(y)}</td></tr>`;
  const n=v=>v==null?'–':fmt(v);
  return `<table style="margin-top:10px"><thead><tr><th></th><th class="r">${esc(name)}</th><th class="r">${esc(ui.compare)}</th></tr></thead><tbody>${row('Participation',a.pct,b.pct,pctTxt)}${row('Best streak',streaks(name,weeks).best,streaks(ui.compare,weeks).best,n)}${row('Clash per week',a.avgClash,b.avgClash,n)}${row('Boss per week',a.avgBoss,b.avgBoss,n)}${row('Weeks',a.weeks,b.weeks,n)}</tbody></table>`;
}

// ── Participation ────────────────────────────────────────
function pageParticipation(){
  const n=+ui.matrix||weeks.length,recent=weeks.slice(0,n),cols=recent.slice().reverse();
  const rows=members().map(name=>({name,s:playerStats(name,recent),st:streaks(name,weeks)}));
  const pct=r=>r.s.pct==null?-1:r.s.pct;
  rows.sort(ui.matrixSort==='name'?(a,b)=>byName(a.name,b.name):ui.matrixSort==='high'?(a,b)=>pct(b)-pct(a)||b.st.now-a.st.now||byName(a.name,b.name):(a,b)=>pct(a)-pct(b)||byName(a.name,b.name));
  return `<div class="head"><h1>Participation</h1><p>Clash rounds played per member, per week. The number in each square is the number of rounds.</p></div>
    <div class="filters">${seg('matrix',[[8,'8 weeks'],[16,'16 weeks'],[0,'All']])}${seg('matrixSort',[['low','Lowest first'],['high','Highest first'],['name','Name']])}</div>
    <div class="tw"><table class="matrix"><thead><tr><th>Member</th>${cols.map(w=>`<th title="${esc(w.label)}">${esc(shortWeek(w.label))}</th>`).join('')}<th class="r">Played</th><th class="r">Streak</th></tr></thead>
    <tbody>${rows.map(r=>`<tr class="${r.name===me()?'me':''}"><td>${plink(r.name)}</td>${cols.map(w=>`<td>${cellHtml(w,rowOf(w,r.name))}</td>`).join('')}<td class="r"><b>${pctTxt(r.s.pct)}</b></td><td class="r">${r.st.now}</td></tr>`).join('')}
    </tbody></table></div>${cellLegend}`;
}

// ── Leaderboard ──────────────────────────────────────────
function pageLeaderboard(){
  const cw=clashWeek(),src=ui.lbPeriod==='1'?(cw?[cw]:[]):ui.lbPeriod==='4'?weeks.slice(0,4):weeks;
  const cur=new Set(members()),key={clash:'clash',boss:'boss',part:'pct'}[ui.lbSort];
  const names=[...new Set(src.flatMap(w=>w.players.map(p=>p.name)))];
  const list=names.map(n=>playerStats(n,src)).filter(s=>s.weeks).sort((a,b)=>(b[key]??-1)-(a[key]??-1)||b.clash-a.clash);
  return `<div class="head"><h1>Leaderboard</h1><p>${ui.lbPeriod==='1'&&cw?esc(cw.label):ui.lbPeriod==='4'?`${esc(src[src.length-1].label)} to ${esc(src[0].label)}`:`All ${weeks.length} saved weeks, including former members`}. Tap a name for the full picture.</p></div>
    <div class="filters">${seg('lbPeriod',[['1','Latest week'],['4','4 weeks'],['all','All time']])}${seg('lbSort',[['clash','Clash'],['boss','Boss'],['part','Participation']])}</div>
    <div class="tw"><table><thead><tr><th>#</th><th>Player</th><th class="r">Clash</th><th class="r">Boss</th><th class="r hide-s">Clash per week</th><th class="r">Played</th></tr></thead><tbody>
    ${list.map((s,i)=>`<tr class="${s.name===me()?'me':''} ${cur.has(s.name)?'':'gone'}"><td class="num">${i+1}</td><td>${plink(s.name)}${cur.has(s.name)?'':' <span class="small">left</span>'}</td><td class="r">${fmt(s.clash)}</td><td class="r">${fmt(s.boss)}</td><td class="r hide-s">${s.avgClash==null?'–':fmt(s.avgClash)}</td><td class="r">${pctTxt(s.pct)}</td></tr>`).join('')}</tbody></table></div>`;
}

// ── History ──────────────────────────────────────────────
function pageHistory(){
  const cnt={};weeks.forEach(w=>w.gloryWinners.forEach(g=>cnt[g.name]=(cnt[g.name]||0)+1));
  const hof=Object.entries(cnt).sort((a,b)=>b[1]-a[1]||byName(a[0],b[0]));
  const list=ui.histAll?weeks:weeks.slice(0,6);
  return `<div class="head"><h1>History</h1><p>Every saved week and everyone who has been a glory member.</p></div>
    <h2 style="margin-bottom:12px">Glory titles</h2><div class="names">${hof.map(([n,c])=>`<a class="chip" href="${esc(purl(n))}">${esc(n)} <em>${c}×</em></a>`).join('')||'<p class="muted">No glory members yet.</p>'}</div>
    <div class="section"><h2>Weeks</h2><div class="grid2">${list.map(w=>{const c=clanWeek(w);return `<div class="card"><h3>${esc(w.label)}</h3><p class="muted small">${w.players.length?`${plural(uniqueRows(w).length,'member')}${c.members?` · ${c.full.length} played every round`:' · no clash data'}`:'No standings saved'}</p>
      <div class="names" style="margin:12px 0">${w.gloryWinners.map(g=>`<a class="chip" href="${esc(purl(g.name))}">${esc(g.name)}</a>`).join('')}</div>
      ${w.players.length?`<details data-week="${weeks.indexOf(w)}"><summary class="small">Standings</summary></details>`:''}</div>`;}).join('')}</div>
    ${!ui.histAll&&weeks.length>6?`<div style="text-align:center;margin-top:18px"><button class="btn" data-act="allweeks">Show all ${weeks.length} weeks</button></div>`:''}</div>`;
}
document.addEventListener('toggle',e=>{
  const d=e.target;if(!d.dataset||d.dataset.week==null||!d.open||d.dataset.done) return;
  d.dataset.done=1;const w=weeks[d.dataset.week];
  d.insertAdjacentHTML('beforeend',`<table><thead><tr><th>Player</th><th class="r">Rounds</th><th class="r">Clash</th><th class="r">Boss</th></tr></thead><tbody>${w.players.map(p=>`<tr><td>${plink(p.name)}</td><td class="r">${p.exempt?'Exempt':p.totalFights?`${p.participated}/${p.totalFights}`:'–'}</td><td class="r">${fmt(p.total)}</td><td class="r">${fmt(p.boss||0)}</td></tr>`).join('')}</tbody></table>`);
},true);

// ── Router ───────────────────────────────────────────────
function render(){
  charts=[];
  const [,page='clan',arg]=(location.hash||'#/clan').split('/');
  let name=null;
  if(page==='player'&&arg){try{name=decodeURIComponent(arg);}catch(e){name=arg;}}
  else if(page==='me') name=me();
  const tab=page==='player'?(name===me()?'me':''):page;
  document.querySelectorAll('#nav a').forEach(a=>{const on=a.getAttribute('href')==='#/'+tab;a.classList.toggle('on',on);on?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current');});
  if(!weeks.length){view.innerHTML='<div class="empty">No weeks saved yet. Stats appear here after the first upload.</div>';return;}
  view.innerHTML=name?pagePlayer(name):page==='me'?pagePick():page==='participation'?pageParticipation():page==='leaderboard'?pageLeaderboard():page==='history'?pageHistory():pageClan();
  drawCharts();
  const m=document.querySelector('.matrix');if(m)m.parentElement.scrollLeft=1e6;   // newest weeks first in view
}
window.addEventListener('hashchange',()=>{ui.search='';ui.compare='';render();window.scrollTo(0,0);});
let rz;window.addEventListener('resize',()=>{clearTimeout(rz);rz=setTimeout(drawCharts,150);});
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b) return;
  if(b.dataset.ui){
    ui[b.dataset.ui]=b.dataset.v;render();
    const again=document.querySelector(`[data-ui="${b.dataset.ui}"][data-v="${b.dataset.v}"]`);if(again)again.focus({preventScroll:true});
  }else if(b.dataset.pick){
    store.set('me',b.dataset.pick);
    if(location.hash==='#/me'){render();window.scrollTo(0,0);}else location.hash='#/me';
  }else if(b.dataset.act==='switch'){
    store.set('me',null);
    if(location.hash==='#/me')render();else location.hash='#/me';
  }else if(b.dataset.act==='allweeks'){ui.histAll=true;render();}
});
document.addEventListener('input',e=>{
  if(e.target.id!=='search') return;
  ui.search=e.target.value;
  const q=ui.search.trim().toLowerCase(),cur=new Set(members());
  document.getElementById('picks').innerHTML=pickList((q?allNames().filter(n=>n.toLowerCase().includes(q)):[...cur]).sort(byName),cur);
});
document.addEventListener('change',e=>{if(e.target.id==='compare'){ui.compare=e.target.value;const y=scrollY;render();scrollTo(0,y);}});

(async()=>{
  try{
    const db=openDb();
    const [w,v]=await Promise.all([
      db.collection('glory').doc('weeks').get(),
      db.collection('glory').doc('viceLeaders').get().catch(()=>null)
    ]);
    if(w.exists&&w.data().list) weeks=w.data().list;
    if(v&&v.exists&&Array.isArray(v.data().names)) leaders=v.data().names;
  }catch(e){
    console.error(e);
    view.innerHTML='<div class="empty">Could not load the stats. Check your connection and reload the page.</div>';
    return;
  }
  render();
})();
