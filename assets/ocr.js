// Screenshot reading for the admin area: roster name matching, the Tesseract
// worker, image crops and line parsing. Uses the global `roster` from admin.js.
'use strict';

// ════════════════════════════════
//  FUZZY NAME MATCHING
//  Levenshtein distance + OCR-aware substitutions
// ════════════════════════════════
function levenshtein(a,b){
  a=a.toLowerCase();b=b.toLowerCase();
  const m=a.length,n=b.length;
  const dp=Array.from({length:m+1},(_,i)=>Array.from({length:n+1},(_,j)=>i===0?j:j===0?i:0));
  for(let i=1;i<=m;i++)for(let j=1;j<=n;j++)
    dp[i][j]=a[i-1]===b[j-1]?dp[i-1][j-1]:1+Math.min(dp[i-1][j],dp[i][j-1],dp[i-1][j-1]);
  return dp[m][n];
}

// OCR-normalized comparison — fold the character shapes Tesseract routinely
// confuses so they cost nothing when two names are compared.
// Every rule below must be written in lower case: the string is lower-cased
// first, so the old I/O/S/Z rules matched nothing and silently did nothing.
function ocrNormalize(s){
  return String(s==null?'':s).toLowerCase()
    // Multi-character shapes first — "rn" reads back as "m", "vv" as "w".
    // These have to run before the single-character folds, or the l → i rule
    // below breaks them apart.
    .replace(/rn/g,'m')
    .replace(/vv/g,'w')
    // Single-character shapes.
    .replace(/[1l|!]/g,'i')
    .replace(/0/g,'o')
    .replace(/5/g,'s')
    .replace(/2/g,'z')
    .replace(/8/g,'b')
    .replace(/9/g,'g')
    // Spacing and punctuation inside a name is pure OCR noise, and a wrapped
    // name gets re-joined without its space.
    .replace(/[^a-z0-9]/g,'');
}

// Resolve an OCR'd name against the roster.
// Returns {name, matched, ambiguous}:
//   matched   — the name is a roster member (exact, or close enough to be sure)
//   ambiguous — two members were equally close, so we deliberately pick
//               neither. Guessing here merges two players onto one row, which
//               makes a member disappear from the standings entirely.
function matchRoster(rawName){
  const name=String(rawName==null?'':rawName).trim();
  if(!name || !roster.length) return {name,matched:false,ambiguous:false};

  const exact=roster.find(r=>r.toLowerCase()===name.toLowerCase());
  if(exact) return {name:exact,matched:true,ambiguous:false};

  const normRaw=ocrNormalize(name);
  if(!normRaw) return {name,matched:false,ambiguous:false};

  let best=null,bestDist=Infinity,secondDist=Infinity;
  for(const r of roster){
    const normR=ocrNormalize(r);
    if(!normR) continue;
    if(normR===normRaw) return {name:r,matched:true,ambiguous:false};

    let d=levenshtein(normRaw,normR);
    // The name column is a fixed-width crop, so a long name can be clipped and
    // read back as a prefix of itself. Score those against the part that was
    // actually visible instead of charging for the tail the crop never saw.
    if(normRaw.length>=5 && normR.length>normRaw.length)
      d=Math.min(d, levenshtein(normRaw, normR.slice(0,normRaw.length)));

    // Budget from the longer of the two names. Sizing it off the OCR read
    // alone shrank the budget exactly when a clipped or garbled read needed it
    // to be widest, which is how long names failed to match themselves.
    const allow=Math.max(2, Math.floor(Math.max(normRaw.length,normR.length)*0.34));
    if(d>allow) continue;

    if(d<bestDist){secondDist=bestDist;bestDist=d;best=r;}
    else if(d<secondDist){secondDist=d;}
  }

  if(best===null) return {name,matched:false,ambiguous:false};
  if(bestDist===secondDist) return {name,matched:false,ambiguous:true};
  return {name:best,matched:true,ambiguous:false};
}

function fuzzyMatch(rawName){
  return matchRoster(rawName).name;
}

// ════════════════════════════════
//  OCR — Tesseract.js (100% free, runs in browser)
// ════════════════════════════════
let _tesseractLoading=null;

// Lazy-load the Tesseract library (~ several hundred KB) only when needed.
function loadTesseractLib(){
  if(window.Tesseract) return Promise.resolve();
  if(_tesseractLoading) return _tesseractLoading;
  _tesseractLoading=new Promise((resolve,reject)=>{
    const s=document.createElement('script');
    s.src='https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.0.4/tesseract.min.js';
    s.onload=()=>resolve();
    s.onerror=()=>{_tesseractLoading=null;reject(new Error('Tesseract failed to load'));};
    document.head.appendChild(s);
  });
  return _tesseractLoading;
}

let _workerInit=null;
// One shared start-up, so a scan during the idle-time warm-up waits for the
// same worker instead of downloading and starting a second one.
function getWorker(){
  if(_workerInit) return _workerInit;
  _workerInit=(async()=>{
    await loadTesseractLib();
    const w=await Tesseract.createWorker('eng',1,{logger:()=>{}});
    await w.setParameters({
      tessedit_char_whitelist:'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_#<>@. ',
      preserve_interword_spaces:'1',
    });
    return w;
  })();
  _workerInit.catch(()=>{_workerInit=null;});
  return _workerInit;
}

// ── Image preprocessing for better OCR accuracy ──────────
//  The Survivor.io Member Result popup has:
//  - Dark grey row backgrounds (~RGB 45-60)
//  - White/light player names and numbers
//  We create TWO separate crops to avoid the medal icon (which OCR misreads):
//    1) Name crop:   left 29% → right 63%  (stops under the 'S' of "Member Result")
//    2) Number crop:  left 74% → right 88%  (just the medal count digits)
//  Both share the same vertical range (top 16%, bottom 83.5%).
//  Each is upscaled and contrast-enhanced so Tesseract sees dark text on white.
function _cropAndEnhance(img,xPct,yPct,wPct,hPct,scale){
  const W=img.naturalWidth,H=img.naturalHeight;
  const x=Math.round(W*xPct),y=Math.round(H*yPct);
  const w=Math.round(W*wPct),h=Math.round(H*hPct);
  const c=document.createElement('canvas');
  c.width=w*scale;c.height=h*scale;
  const ctx=c.getContext('2d');
  ctx.drawImage(img,x,y,w,h,0,0,c.width,c.height);
  const id=ctx.getImageData(0,0,c.width,c.height);
  const d=id.data;
  for(let j=0;j<d.length;j+=4){
    const lum=0.299*d[j]+0.587*d[j+1]+0.114*d[j+2];
    const out=lum>130?0:255;
    d[j]=d[j+1]=d[j+2]=out;
  }
  ctx.putImageData(id,0,0);
  return c.toDataURL('image/png');
}
async function preprocessImg(dataUrl){
  return new Promise((res,rej)=>{
    const img=new Image();
    img.onerror=()=>rej(new Error('Not a readable image'));
    img.onload=()=>{try{
      const SC=2.4;
      // Vertical: top 16%, height 67% (content rows only, skips header + round buttons)
      const yPct=0.16, hPct=0.67;
      // Name crop: 27% → 63% width (avatar to just under the 'S' of "Member Result")
      const nameImg=_cropAndEnhance(img, 0.27, yPct, 0.36, hPct, SC);
      // Number crop: 74% → 88% width (digits only, skips medal icon)
      const numImg=_cropAndEnhance(img, 0.74, yPct, 0.14, hPct, SC);
      res({nameImg, numImg});
    }catch(e){rej(e);}};
    img.src=dataUrl;
  });
}


// ── Parse OCR output from two separate crops (names + numbers) ────────────
// UI chrome that can leak into the name crop. The \b matters: without it this
// was a bare prefix test, so a member called e.g. "Mineral" or "Bestie" was
// thrown away before anything else got to see the row.
const JUNK_LINE=/^(round|member|result|phase|phases|boss|clash|time|left|only|best|current|ally|lineup|turf|lunar|mine|expedition|attack)\b/i;

// Is this line a known member in its own right — allowing only for OCR
// character confusion, not for missing or extra characters?
function isFullName(n){
  const norm=ocrNormalize(n);
  if(!norm) return false;
  return roster.some(r=>ocrNormalize(r)===norm);
}

// Is this line a known member at all, fuzzy matching included?
function isKnownName(n){
  return roster.length>0 && matchRoster(n).matched;
}

function parseLines(nameRaw, numRaw){
  const out=[];

  // Extract clean names
  let names=[];
  for(const line of nameRaw.split('\n')){
    const name=line.replace(/^[^a-zA-Z0-9]+/,'')   // leading junk
                   .replace(/[^\x20-\x7E]/g,'')     // non-ASCII glyphs
                   .replace(/\s+/g,' ')
                   .trim();
    if(!name || !/[a-zA-Z]/.test(name)) continue;
    if(JUNK_LINE.test(name) && !isFullName(name)) continue;
    names.push(name);
  }

  // Extract clean numbers
  const nums=[];
  for(const line of numRaw.split('\n')){
    const m=line.trim().match(/(\d+)/);
    if(!m)continue;
    const val=parseInt(m[1],10);
    if(val<0||val>99999)continue;
    nums.push(val);
  }

  // ── Re-join names the game UI wrapped onto two lines ──
  // Ask the roster which lines are continuations rather than assuming the
  // shortest line is one. The shortest line is very often a different, short
  // member; gluing it to its neighbour destroyed two rows at once — one member
  // vanished from the standings and another came back with a mangled name.
  // Only join when the result is a member name outright and the first half is
  // not already one on its own. A wrapped first half ("Broman") normally still
  // fuzzy-matches its own full name, so the test here has to be the strict
  // isFullName rather than isKnownName or the join never fires.
  for(let i=names.length-1;i>0;i--){
    if(isFullName(names[i])) continue;               // stands on its own
    const joined=names[i-1]+names[i];
    if(joined.length<=30 && isFullName(joined) && !isFullName(names[i-1])){
      names[i-1]=joined;
      names.splice(i,1);
    }
  }

  // Drop leftover single-character fragments, but only after the join above
  // has had its chance to consume them. Doing it first (as before) let stray
  // specks of noise count as rows and skew the merge below.
  names=names.filter(n=>n.length>=2);

  // Fallback for names the roster does not know yet: while there are still
  // more name lines than medal counts, merge the shortest *unrecognised* line
  // into the line above it. A recognised member is never merged away.
  while(names.length>nums.length && names.length>1){
    let minLen=Infinity, minIdx=-1;
    for(let i=1;i<names.length;i++){  // skip index 0
      if(isKnownName(names[i])) continue;
      if(names[i].length<minLen){minLen=names[i].length;minIdx=i;}
    }
    if(minIdx<1) break;
    names[minIdx-1]+=names[minIdx];
    names.splice(minIdx,1);
  }

  // Keep every remaining row. An over-long line is clamped rather than thrown
  // away — discarding it silently lost a member from the scan.
  const cleanNames=names.filter(n=>/[a-zA-Z]/.test(n)).map(n=>n.length>30?n.slice(0,30):n);

  // Match names to numbers by row position
  const count=Math.min(cleanNames.length,nums.length);
  for(let i=0;i<count;i++){
    out.push({name:cleanNames[i], medals:nums[i]});
  }

  // If we still have more names than numbers, include with 0 medals
  for(let i=count;i<cleanNames.length;i++){
    out.push({name:cleanNames[i], medals:0});
  }

  return out;
}
