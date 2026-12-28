// Cut Calc core: number parsing, bar cutting optimizer, sheet nesting. No DOM. All lengths in mm.
// named so the page can also start it inside a background worker (1.22.3)
function cutCoreLib(root){
const MM_PER_IN=25.4;
// "1200", "12,5", "12 3/4", "3/8" -> number, or NaN
function parse(t){
  t=String(t??'').trim().replace(',','.');
  if(!t)return NaN;
  // whole or decimal number (.12 and 1. too), a fraction, or both with a space or dash between: 15/16 must never read as 1 5/16 (1.23.0)
  const m=t.match(/^(?:(\d+\.?\d*|\.\d+)|(?:(\d+)(?:\s+|\s*-\s*))?(\d+)\/(\d+))$/);
  if(!m||(m[4]&&+m[4]===0))return NaN;
  return m[1]?+m[1]:(m[2]?+m[2]:0)+m[3]/m[4];
}
const gcd=(a,b)=>b?gcd(b,a%b):a;
function toFraction(inches,den){
  const neg=inches<0;inches=Math.abs(inches);
  const n=Math.round(inches*den),whole=Math.floor(n/den);let num=n-whole*den,d=den;
  if(num){const g=gcd(num,d);num/=g;d/=g}
  const s=num?(whole?`${whole} ${num}/${d}`:`${num}/${d}`):`${whole}`;
  return{text:(neg&&n?'−':'')+s+'"',value:(neg?-1:1)*n/den};
}
// 3.25 | 3 5/8 | 3-5/8 | 5/8 | 1' 2 1/2" | 1'2" | 2'
function parseInches(str){
  let s=String(str).trim().replace(/[″”]/g,'"').replace(/[′’]/g,"'").replace(/,/g,'.');
  if(!s)return null;
  let feet=0;const fm=s.match(/^(-?\d+(?:\.\d+)?)\s*(?:'|ft)\s*-?\s*(.*)$/i);
  if(fm){feet=parseFloat(fm[1]);s=fm[2]}
  s=s.replace(/"|in(ch(es)?)?$/i,'').trim();
  let inch=0;
  if(s){let m;
    if((m=s.match(/^(-?\d+)\s*[\s-]\s*(\d+)\s*\/\s*(\d+)$/))){if(+m[3]===0)return NaN;const w=parseInt(m[1],10),f=+m[2]/+m[3];inch=m[1].startsWith('-')?w-f:w+f}
    else if((m=s.match(/^(-?\d+)\s*\/\s*(\d+)$/))){if(+m[2]===0)return NaN;inch=+m[1]/+m[2]}
    else if(/^-?(\d+\.?\d*|\.\d+)$/.test(s))inch=parseFloat(s);
    else return NaN;}
  return feet*12+inch;
}
function parseMm(str){const s=String(str).trim().replace(/,/g,'.').replace(/\s*mm$/i,'');if(!s)return null;return /^-?(\d+\.?\d*|\.\d+)$/.test(s)?parseFloat(s):NaN}

/* ---- bar cutting ---- */
const S=1000; // work in integer micrometres
function bestFill(groups,C){
  const n=groups.length,suf=new Array(n+1).fill(0),pick=new Array(n).fill(0);
  for(let i=n-1;i>=0;i--)suf[i]=suf[i+1]+groups[i].w*groups[i].left;
  let best=-1,bp=null,nodes=0;const LIM=300000;
  (function go(i,sum){
    if(sum>best){best=sum;bp=pick.slice()}
    if(best===C||i===n||++nodes>LIM||sum+suf[i]<=best)return;
    const g=groups[i];
    for(let k=Math.min(g.left,Math.floor((C-sum)/g.w));k>=0;k--){pick[i]=k;go(i+1,sum+k*g.w);if(best===C||nodes>LIM)break}
    pick[i]=0;
  })(0,0);
  return bp;
}
function planBestFill(groups,C){
  const gs=groups.map(g=>({...g,left:g.qty})),bars=[];
  while(gs.some(g=>g.left>0)){const p=bestFill(gs,C);if(!p||p.every(k=>!k))break;bars.push(p.slice());p.forEach((k,i)=>gs[i].left-=k)}
  return bars;
}
function planFFD(groups,C){
  const bars=[];
  groups.forEach((g,gi)=>{for(let q=0;q<g.qty;q++){let b=bars.find(b=>b.free>=g.w);if(!b){b={free:C,p:new Array(groups.length).fill(0)};bars.push(b)}b.free-=g.w;b.p[gi]++}});
  return bars.map(b=>b.p);
}
// o: {stock,kerf,trim (mm), parts:[{tag,len(mm),qty}]}; fmt(mm)->text for messages
function optimizeBars(o,fmt=v=>String(v)){
  const I=v=>Math.round(v*S),errs=[];
  const stock=I(o.stock),kerf=I(o.kerf||0),trim=I(o.trim||0),drop=I(o.drop||0);
  if(!(stock>0))errs.push('Enter the bar length.');
  if(isNaN(kerf)||kerf<0)errs.push('Kerf must be 0 or more.');
  if(isNaN(trim)||trim<0)errs.push('Start trim must be 0 or more.');
  if(isNaN(drop)||drop<0)errs.push('End drop must be 0 or more.');
  const usable=stock-trim-drop,fit=drop>0?usable-kerf:usable,groups=[];
  (o.parts||[]).forEach((p,i)=>{
    const len=I(+p.len),qty=Math.round(parse(p.qty)),tag=p.tag||String.fromCharCode(65+i);
    if(!(len>0)||!(qty>0)){errs.push(`Part ${tag}: check length and quantity.`);return}
    if(stock>0&&len>fit)errs.push(`Part ${tag} (${fmt(len/S)}) is longer than the usable bar (${fmt(Math.max(0,fit)/S)}).`);
    else groups.push({tag,len,qty,w:len+kerf,ord:groups.length});
  });
  if(errs.length||!groups.length)return{errs,groups:[]};
  groups.sort((a,b)=>b.w-a.w);
  // Stock on hand first (shop inventory): o.onHand [{len(mm),qty,id}]. Shortest pieces first so drops get used up;
  // each piece is filled as full as it can be (best fill), with the same blade, start trim and end drop as a new bar.
  const fromStock=[];
  if(o.onHand&&o.onHand.length){
    const pieces=[];o.onHand.forEach(h=>{const L=I(+h.len),q=Math.min(400,Math.round(+h.qty||0));for(let k=0;k<q;k++)if(L>0)pieces.push({L,id:h.id})});
    pieces.sort((a,b)=>a.L-b.L);
    const gs=groups.map(g=>({...g,left:g.qty}));
    for(const pc of pieces){if(!gs.some(g=>g.left>0))break;
      const u=pc.L-trim-drop,Cp=drop>0?u:u+kerf;if(!(u>0))continue;
      const p=bestFill(gs,Cp);if(!p||p.every(k=>!k))continue;
      p.forEach((k,i)=>gs[i].left-=k);fromStock.push({L:pc.L,id:pc.id,p:p.slice(),usable:u})}
    gs.forEach((g,i)=>groups[i].qty=g.left);
  }
  const C=drop>0?usable:usable+kerf; // no drop: last part may end at the bar end with no cut after it; with a drop, every part needs its cut
  let bars;
  if(!groups.some(g=>g.qty>0))bars=[];
  else if(o.inOrder){ // cut the parts in the order entered: A first, then B..., start a new bar when the next part doesn't fit
    bars=[];let cur=null,room=0;
    [...groups].sort((x,y)=>x.ord-y.ord).forEach(g=>{const gi=groups.indexOf(g);for(let q=0;q<g.qty;q++){
      if(!cur||g.w>room){cur=groups.map(()=>0);bars.push(cur);room=C}cur[gi]++;room-=g.w}});
  }else{
  const a=planBestFill(groups,C),b=planFFD(groups,C);
  const score=bars=>{const off=bars.map(p=>C-p.reduce((s,k,i)=>s+k*groups[i].w,0));return[bars.length,-off.reduce((s,o)=>s+o*o,0)]};
  const sa=score(a),sb=score(b);
  bars=(sb[0]<sa[0]||(sb[0]===sa[0]&&sb[1]<sa[1]))?b:a;}
  const mm=v=>v/S;
  const newQty=groups.map(g=>g.qty);
  fromStock.forEach(b=>b.p.forEach((k,i)=>groups[i].qty+=k)); // back to whole-job totals
  const G=groups.map(g=>({tag:g.tag,len:mm(g.len),qty:g.qty}));
  const pcsOf=p=>{const pcs=[],idx=groups.map((g,i)=>i);if(o.inOrder)idx.sort((x,y)=>groups[x].ord-groups[y].ord);
    idx.forEach(i=>{for(let j=0;j<p[i];j++)pcs.push(G[i])});return pcs};
  const offOf=(p,u)=>{const sum=p.reduce((s,k,i)=>s+k*groups[i].len,0),cnt=p.reduce((s,k)=>s+k,0);return mm(Math.max(0,u-sum-cnt*kerf))};
  const pats=new Map();
  bars.forEach(p=>{const k=p.join(',');pats.has(k)?pats.get(k).n++:pats.set(k,{p,n:1})});
  const list=[...pats.values()].map(({p,n})=>({n,pcs:pcsOf(p),off:offOf(p,usable),stock:mm(stock)}));
  if(!o.inOrder)list.sort((x,y)=>x.off-y.off);
  // pieces taken from stock come first in the plan, one line per piece and pattern
  const sp=new Map();
  fromStock.forEach(b=>{const k=b.L+'|'+b.id+'|'+b.p.join(',');sp.has(k)?sp.get(k).n++:sp.set(k,{n:1,b})});
  const slist=[...sp.values()].map(({n,b})=>({n,pcs:pcsOf(b.p),off:offOf(b.p,b.usable),stock:mm(b.L),fromStock:true,id:b.id}));
  const stockLen=fromStock.reduce((t,b)=>t+b.L,0),total=bars.length*stock+stockLen,partsLen=groups.reduce((s,g)=>s+g.len*g.qty,0);
  return{errs,stock:mm(stock),kerf:mm(kerf),trim:mm(trim),drop:mm(drop),usable:mm(usable),groups:G,list:slist.concat(list),count:bars.length,total:mm(total),
    cuts:groups.reduce((s,g)=>s+g.qty,0),waste:total?1-partsLen/total:0,
    stockPieces:fromStock.length,stockTotal:mm(stockLen),newParts:groups.map((g,i)=>({tag:g.tag,len:mm(g.len),qty:newQty[i]})).filter(p=>p.qty>0)};
}

/* ---- sheet nesting: best two-block guillotine layout of identical rectangles ---- */
function fitCount(space,size,gap){if(size<=0||space+1e-9<size)return 0;return Math.floor((space+gap+1e-9)/(size+gap))}
function gridPlace(out,x0,y0,nx,ny,pl,pw,gap,rot){for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)out.push({x:x0+i*(pl+gap),y:y0+j*(pw+gap),l:pl,w:pw,rot})}

// Guillotine DP. Adding the gap to every part and to the space makes gaps exact (no gap after the last part).
function guillotine(L,W,pl,pw,gap,rotate,margin){
  const a=pl+gap,b=pw+gap,X=L+gap,Y=W+gap,E=1e-7;
  const pts=(S)=>{const set=new Set();for(let i=0;i*a<=S+E;i++)for(let j=0;i*a+j*b<=S+E;j++)set.add(+(i*a+j*b).toFixed(6));return[...set].sort((p,q)=>p-q)};
  const px=pts(X),py=pts(Y);
  if(px.length*py.length*(px.length+py.length)>4e7)return null; // too fine, keep the simple layout
  const nx=px.length,ny=py.length,val=new Int32Array(nx*ny),how=new Int32Array(nx*ny),blk=new Int32Array(nx*ny); // blk: number of grid blocks, fewer = simpler to cut
  const fl=(arr,v)=>{let lo=0,hi=arr.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(arr[m]<=v+E)lo=m;else hi=m-1}return lo};
  const subX=[],subY=[];// index of largest point <= px[i]-px[k]
  for(let i=0;i<nx;i++){subX[i]=new Int32Array(i+1);for(let k=0;k<=i;k++)subX[i][k]=fl(px,px[i]-px[k])}
  for(let j=0;j<ny;j++){subY[j]=new Int32Array(j+1);for(let k=0;k<=j;k++)subY[j][k]=fl(py,py[j]-py[k])}
  for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
    const x=px[i],y=py[j],A=Math.floor((x+E)/a)*Math.floor((y+E)/b),B=rotate?Math.floor((x+E)/b)*Math.floor((y+E)/a):0;
    let v=Math.max(A,B),h=A>=B?-1:-2,nb=1;
    for(let k=1;k<i&&px[k]<=x/2+E;k++){const r=subX[i][k]*ny+j,t=val[k*ny+j]+val[r],c=blk[k*ny+j]+blk[r];if(t>v||(t===v&&c<nb)){v=t;h=k;nb=c}}
    for(let k=1;k<j&&py[k]<=y/2+E;k++){const r=i*ny+subY[j][k],t=val[i*ny+k]+val[r],c=blk[i*ny+k]+blk[r];if(t>v||(t===v&&c<nb)){v=t;h=-(k+2);nb=c}}
    val[i*ny+j]=v;how[i*ny+j]=h;blk[i*ny+j]=v?nb:0;
  }
  const parts=[];
  (function build(i,j,x0,y0){
    const h=how[i*ny+j],x=px[i],y=py[j];
    if(h===-1)gridPlace(parts,x0,y0,Math.floor((x+E)/a),Math.floor((y+E)/b),pl,pw,gap,false);
    else if(h===-2)gridPlace(parts,x0,y0,Math.floor((x+E)/b),Math.floor((y+E)/a),pw,pl,gap,true);
    else if(h>=0){build(h,j,x0,y0);build(subX[i][h],j,x0+px[h],y0)}
    else{const k=-h-2;build(i,k,x0,y0);build(i,subY[j][k],x0,y0+py[k])}
  })(nx-1,ny-1,margin,margin);
  return{count:val[nx*ny-1],parts};
}
function nest(o){
  const{sheetL,sheetW,partL,partW,rotate=true}=o,margin=+o.margin||0,gap=+o.gap||0;
  const L=sheetL-2*margin,W=sheetW-2*margin;
  if(!(L>0&&W>0&&partL>0&&partW>0&&gap>=0))return{count:0,parts:[]};
  const A={l:partL,w:partW,rot:false},B={l:partW,w:partL,rot:true};
  const orients=rotate?[[A,B],[B,A]]:[[A,A]];
  let best={count:0,parts:[]};
  for(const[p,q]of orients){
    const maxC=fitCount(L,p.l,gap);
    for(let c=0;c<=maxC;c++){
      const usedL=c>0?c*(p.l+gap):0,n1y=fitCount(W,p.w,gap);
      const n2x=rotate?fitCount(L-usedL,q.l,gap):0,n2y=rotate?fitCount(W,q.w,gap):0,n=c*n1y+n2x*n2y;
      if(n>best.count){const parts=[];gridPlace(parts,margin,margin,c,n1y,p.l,p.w,gap,p.rot);if(rotate)gridPlace(parts,margin+usedL,margin,n2x,n2y,q.l,q.w,gap,q.rot);best={count:n,parts}}
    }
    const maxR=fitCount(W,p.w,gap);
    for(let r=0;r<=maxR;r++){
      const usedW=r>0?r*(p.w+gap):0,n1x=fitCount(L,p.l,gap);
      const n2x=rotate?fitCount(L,q.l,gap):0,n2y=rotate?fitCount(W-usedW,q.w,gap):0,n=r*n1x+n2x*n2y;
      if(n>best.count){const parts=[];gridPlace(parts,margin,margin,n1x,r,p.l,p.w,gap,p.rot);if(rotate)gridPlace(parts,margin,margin+usedW,n2x,n2y,q.l,q.w,gap,q.rot);best={count:n,parts}}
    }
  }
  // Deeper search: recursive guillotine cuts on normal positions, fills leftover corners.
  const g=guillotine(L,W,partL,partW,gap,rotate,margin);
  if(g&&g.count>best.count)best=g;
  const qty=Math.max(0,Math.floor(o.qty||0)),pa=partL*partW,sa=sheetL*sheetW;
  const r={count:best.count,parts:best.parts,usagePerSheet:best.count*pa/sa};
  if(qty>0&&best.count>0){r.sheets=Math.ceil(qty/best.count);r.lastSheet=qty-(r.sheets-1)*best.count;r.usageTotal=qty*pa/(r.sheets*sa);r.spare=r.sheets*best.count-qty}
  return r;
}

/* ---- several part sizes on sheets (Manuel, 2026-12-11): guillotine free-rectangle packing ----
   Each part takes (l+gap)x(w+gap) inside a usable area of (L+gap)x(W+gap), so gaps are exact.
   Tries several sort orders, fit rules and split rules, keeps the plan with the fewest sheets,
   then the fullest early sheets. Straight edge-to-edge cuts only. */
function packSheets(L,W,items,gap,rotate,margin){
  const X=L+gap,Y=W+gap,E=1e-7;
  const sorts=[(a,b)=>b.a-a.a,(a,b)=>Math.max(b.l,b.w)-Math.max(a.l,a.w),(a,b)=>(b.l+b.w)-(a.l+a.w),(a,b)=>b.w-a.w,(a,b)=>b.l-a.l];
  const fits=['short','area','long'],splits=['short','long','horiz','vert'];
  let best=null;
  for(const so of sorts)for(const fr of fits)for(const sp of splits){
    const list=items.slice().sort(so),sheets=[];
    for(const it of list){
      const a=it.l+gap,b=it.w+gap;let pick=null;
      for(let si=0;si<=sheets.length&&!pick;si++){
        if(si===sheets.length)sheets.push({free:[{x:0,y:0,w:X,h:Y}],parts:[],area:0});
        const S=sheets[si];let bs=Infinity;
        S.free.forEach((f,fi)=>{for(const[pa,pb,rot]of rotate&&Math.abs(a-b)>E?[[a,b,false],[b,a,true]]:[[a,b,false]]){
          if(pa<=f.w+E&&pb<=f.h+E){const dw=f.w-pa,dh=f.h-pb,sc=fr==='short'?Math.min(dw,dh):fr==='long'?Math.max(dw,dh):f.w*f.h-pa*pb;
            if(sc<bs-E){bs=sc;pick={si,fi,pa,pb,rot}}}}});
      }
      const S=sheets[pick.si],f=S.free[pick.fi];S.free.splice(pick.fi,1);
      S.parts.push({x:margin+f.x,y:margin+f.y,l:pick.pa-gap,w:pick.pb-gap,rot:pick.rot,tag:it.tag,c:it.c,round:!!it.round});S.area+=it.a;
      const dw=f.w-pick.pa,dh=f.h-pick.pb;
      const horiz=sp==='horiz'||(sp==='short'&&dw<dh)||(sp==='long'&&dw>=dh);// horiz: cut across full width under the part
      const r1=horiz?{x:f.x+pick.pa,y:f.y,w:dw,h:pick.pb}:{x:f.x+pick.pa,y:f.y,w:dw,h:f.h};
      const r2=horiz?{x:f.x,y:f.y+pick.pb,w:f.w,h:dh}:{x:f.x,y:f.y+pick.pb,w:pick.pa,h:dh};
      for(const r of[r1,r2])if(r.w>E&&r.h>E)S.free.push(r);
    }
    const score=[sheets.length,-sheets.reduce((t,S,i)=>t+S.area*Math.pow(0.5,i),0)];
    if(!best||score[0]<best.score[0]||(score[0]===best.score[0]&&score[1]<best.score[1]-E))best={score,sheets};
  }
  return best?best.sheets:[];
}
/* ---- tighter free packing (Manuel 2026-12-11: "so many gaps, make a better nest") ----
   MaxRects: every part is pushed into the free space left or down, so the parts sit together and the
   leftover is one clean strip. Many part orders and rules are tried within a time budget; the plan
   with the fewest sheets, then the smallest used strip on each sheet, wins. Cut by laser, plasma,
   waterjet or router; these layouts are not always edge-to-edge shear cuts. */
function maxRectsPack(L,W,items,gap,rotate,margin,rule){
  const X=L+gap,Y=W+gap,E=1e-7,sheets=[];
  for(const it of items){
    const a=it.l+gap,b=it.w+gap,ors=rotate&&Math.abs(a-b)>E?[[a,b,false],[b,a,true]]:[[a,b,false]];
    let pick=null;
    for(let si=0;si<=sheets.length&&!pick;si++){
      if(si===sheets.length)sheets.push({free:[{x:0,y:0,w:X,h:Y}],parts:[],area:0});
      let bs=Infinity,bt=Infinity;
      for(const f of sheets[si].free)for(const[pa,pb,rot]of ors){
        if(pa>f.w+E||pb>f.h+E)continue;
        let s1,s2;
        if(rule==='left'){s1=f.x+pa;s2=f.y}
        else if(rule==='down'){s1=f.y+pb;s2=f.x}
        else if(rule==='short'){s1=Math.min(f.w-pa,f.h-pb);s2=Math.max(f.w-pa,f.h-pb)}
        else{s1=f.w*f.h-pa*pb;s2=Math.min(f.w-pa,f.h-pb)}
        if(s1<bs-E||(Math.abs(s1-bs)<=E&&s2<bt-E)){bs=s1;bt=s2;pick={si,x:f.x,y:f.y,pa,pb,rot}}
      }
    }
    const S=sheets[pick.si],P={x:pick.x,y:pick.y,w:pick.pa,h:pick.pb};
    S.parts.push({x:margin+P.x,y:margin+P.y,l:P.w-gap,w:P.h-gap,rot:pick.rot,tag:it.tag,c:it.c,round:!!it.round});S.area+=it.a;
    const keep=[],add=[];
    for(const f of S.free){
      if(P.x>=f.x+f.w-E||P.x+P.w<=f.x+E||P.y>=f.y+f.h-E||P.y+P.h<=f.y+E){keep.push(f);continue}
      if(P.x>f.x+E)add.push({x:f.x,y:f.y,w:P.x-f.x,h:f.h});
      if(P.x+P.w<f.x+f.w-E)add.push({x:P.x+P.w,y:f.y,w:f.x+f.w-P.x-P.w,h:f.h});
      if(P.y>f.y+E)add.push({x:f.x,y:f.y,w:f.w,h:P.y-f.y});
      if(P.y+P.h<f.y+f.h-E)add.push({x:f.x,y:P.y+P.h,w:f.w,h:f.y+f.h-P.y-P.h});
    }
    const inside=(r,q)=>r.x>=q.x-E&&r.y>=q.y-E&&r.x+r.w<=q.x+q.w+E&&r.y+r.h<=q.y+q.h+E;
    const nadd=add.filter((r,i)=>!keep.some(q=>inside(r,q))&&!add.some((q,j)=>j!==i&&inside(r,q)&&(!inside(q,r)||j<i)));
    S.free=keep.filter(q=>!nadd.some(r=>inside(q,r))).concat(nadd);
  }
  return sheets;
}
/* ---- true-shape bottom-left nest (1.9.4, Manuel: "the nest could be better, it seems gappy") ----
   Discs are real circles (they tuck into each other and into corners), rectangles are rectangles.
   Each part starts at the leftmost free spot of a row and then slides left and down until it touches,
   so parts pile up from one end of the sheet. Gap is kept between all parts (true distance for discs). */
const BLMAX=250;
function blPack(L,W,items,gap,rotate,margin,rule){
  const E=1e-6,g=gap,sheets=[];
  // blocked open intervals of the moving coordinate (axis 0: x, 1: y) for shape s with the other coordinate fixed at v
  const ivs=(obs,s,v,ax)=>{const out=[];
    for(const q of obs){
      const qx=ax?q.y:q.x,qy=ax?q.x:q.y;
      if(s.k==='r'){const a=ax?s.b:s.a,b=ax?s.a:s.b;
        if(q.k==='r'){const ql=ax?q.w:q.l,qw=ax?q.l:q.w;if(v<qy+qw+g-E&&v+b+g>qy+E)out.push([qx-a-g,qx+ql+g])}
        else{const D=q.r+g,dy=Math.max(v-qy,0,qy-(v+b));if(dy<D-E){const h=Math.sqrt(D*D-dy*dy);out.push([qx-h-a,qx+h])}}}
      else{const D=q.k==='r'?s.r+g:s.r+q.r+g;let dy;
        if(q.k==='r'){const ql=ax?q.w:q.l,qw=ax?q.l:q.w;dy=Math.max(qy-v,0,v-(qy+qw));if(dy<D-E){const h=Math.sqrt(D*D-dy*dy);out.push([qx-h,qx+ql+h])}}
        else{dy=Math.abs(v-qy);if(dy<D-E){const h=Math.sqrt(D*D-dy*dy);out.push([qx-h,qx+h])}}}}
    return out};
  const bounds=(s,ax)=>s.k==='r'?[0,(ax?W:L)-(ax?s.b:s.a)]:[s.r,(ax?W:L)-s.r];
  const leftmost=(obs,s,v,ax)=>{const[lo,hi]=bounds(s,ax);let cur=lo;const iv=ivs(obs,s,v,ax).sort((p,q)=>p[0]-q[0]);
    for(const[a,b]of iv){if(a>=cur-E)break;if(b>cur)cur=b}
    // an interval that starts later may still cover cur
    for(let k=0;k<iv.length;k++){const[a,b]=iv[k];if(a<cur-E&&b>cur+E){cur=b;k=-1}}
    return cur<=hi+E?cur:null};
  const slide=(obs,s,v,cur,ax)=>{const[lo]=bounds(s,ax);let m=lo;for(const[a,b]of ivs(obs,s,v,ax))if(b<=cur+E&&b>m)m=b;return Math.min(m,cur)};
  const place=(S,s)=>{const obs=S.obs,ys=new Set();const[ylo,yhi]=bounds(s,1);if(yhi<ylo-E)return null;
    const bb=s.k==='r'?s.b:0,rr=s.k==='c'?s.r:0;ys.add(ylo);ys.add(yhi);
    for(const q of obs){const top=q.k==='r'?q.y+q.w:q.y+q.r,bot=q.k==='r'?q.y:q.y-q.r;
      ys.add(top+g+rr);ys.add(bot-g-bb-rr);if(q.k==='c'&&s.k==='c'){ys.add(q.y)}}
    let best=null;
    for(let y of ys){if(y<ylo-E||y>yhi+E)continue;y=Math.min(Math.max(y,ylo),yhi);
      let x=leftmost(obs,s,y,0);if(x===null)continue;
      for(let it=0;it<40;it++){const ny=slide(obs,s,x,y,1),nx=slide(obs,s,ny,x,0);const moved=Math.abs(ny-y)+Math.abs(nx-x);y=ny;x=nx;if(moved<1e-5)break}
      const lx=s.k==='r'?x:x-s.r,right=s.k==='r'?x+s.a:x+s.r,low=s.k==='r'?y:y-s.r;
      // rule 'fill': any spot that keeps inside the used length, leftmost first; otherwise the smallest new length
      const key=rule==='fill'?(right<=S.ext+E?lx-1e6:right):rule==='lx'?lx:right;
      if(!best||key<best.key-1e-6||(key<best.key+1e-6&&low<best.low-1e-6))best={x,y,right,low,key}}
    return best};
  for(const it of items){
    const shapes=it.round?[{k:'c',r:it.l/2,rot:false}]:(rotate&&Math.abs(it.l-it.w)>E?[{k:'r',a:it.l,b:it.w,rot:false},{k:'r',a:it.w,b:it.l,rot:true}]:[{k:'r',a:it.l,b:it.w,rot:false}]);
    let done=false;
    for(let si=0;si<=sheets.length&&!done;si++){
      if(si===sheets.length)sheets.push({obs:[],parts:[],area:0,ext:0,fail:new Set()});
      const S=sheets[si],key=it.round?'c'+it.l:it.l+'x'+it.w;if(S.fail.has(key))continue;
      let pick=null,ps=null;
      for(const s of shapes){const p=place(S,s);if(p&&(!pick||p.key<pick.key-1e-6||(p.key<pick.key+1e-6&&p.low<pick.low)))pick=p,ps=s}
      if(!pick){if(S.parts.length)S.fail.add(key);else{sheets.pop();return null}continue}
      if(ps.k==='r'){S.obs.push({k:'r',x:pick.x,y:pick.y,l:ps.a,w:ps.b});S.parts.push({x:margin+pick.x,y:margin+pick.y,l:ps.a,w:ps.b,rot:ps.rot,tag:it.tag,c:it.c,round:false})}
      else{S.obs.push({k:'c',x:pick.x,y:pick.y,r:ps.r});S.parts.push({x:margin+pick.x-ps.r,y:margin+pick.y-ps.r,l:2*ps.r,w:2*ps.r,rot:false,tag:it.tag,c:it.c,round:true})}
      S.area+=it.a;S.ext=Math.max(S.ext,pick.right);done=true}
  }
  return sheets.map(S=>({parts:S.parts,area:S.area}));
}
// used strip of a sheet: the parts' extent along the length or the width, whichever leaves the bigger clean offcut
function sheetSpread(S,L,W,margin){let mx=0,my=0;for(const p of S.parts){mx=Math.max(mx,p.x+p.l-margin);my=Math.max(my,p.y+p.w-margin)}return Math.min(mx*W,my*L)}
function planScore(sheets,L,W,margin){return[sheets.length,sheets.reduce((t,S)=>t+sheetSpread(S,L,W,margin),0)]}
function bestPlan(L,W,items,gap,rotate,margin,budget){
  const t0=Date.now(),sorts=[(a,b)=>b.a-a.a,(a,b)=>Math.max(b.l,b.w)-Math.max(a.l,a.w),(a,b)=>(b.l+b.w)-(a.l+a.w),(a,b)=>b.w-a.w||b.l-a.l,(a,b)=>b.l-a.l||b.w-a.w,(a,b)=>Math.min(b.l,b.w)-Math.min(a.l,a.w)];
  const rules=['left','down','short','area'];
  let best={sheets:packSheets(L,W,items,gap,rotate,margin)};best.score=planScore(best.sheets,L,W,margin);
  const better=sc=>sc[0]<best.score[0]||(sc[0]===best.score[0]&&sc[1]<best.score[1]-1e-6);
  const tryList=list=>{for(const r of rules){const sh=maxRectsPack(L,W,list,gap,rotate,margin,r),sc=planScore(sh,L,W,margin);if(better(sc))best={sheets:sh,score:sc};if(Date.now()-t0>budget)return false}return true};
  // true-shape nest first (discs as circles), then MaxRects variants
  if(items.length<=BLMAX)for(const so of sorts)for(const ru of['right','lx']){const sh=blPack(L,W,items.slice().sort(so),gap,rotate,margin,ru);if(sh){const sc=planScore(sh,L,W,margin);if(better(sc))best={sheets:sh,score:sc}}if(Date.now()-t0>budget)return best.sheets}
  for(const so of sorts)if(!tryList(items.slice().sort(so)))return best.sheets;
  // random restarts: shuffle groups of the same tag while time is left
  let seed=12345;const rnd=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
  while(Date.now()-t0<budget){const k=items.map(i=>({i,k:i.a*(0.6+0.8*rnd())}));k.sort((a,b)=>b.k-a.k);if(!tryList(k.map(x=>x.i)))break}
  return best.sheets;
}
// Squeeze one sheet's parts into the shortest length of sheet that still holds them all.
function compactSheet(S,L,W,gap,rotate,margin,budget){
  const t0=Date.now(),items=S.parts.map(p=>({l:p.rot?p.w:p.l,w:p.rot?p.l:p.w,tag:p.tag,c:p.c,round:p.round,a:p.round?Math.PI*p.l*p.l/4:p.l*p.w}));
  const sorts=[(a,b)=>b.a-a.a,(a,b)=>Math.max(b.l,b.w)-Math.max(a.l,a.w),(a,b)=>b.w-a.w||b.l-a.l,(a,b)=>b.l-a.l||b.w-a.w,(a,b)=>(b.l+b.w)-(a.l+a.w)];
  let seed=7;const rnd=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
  const fitIn=(l,w,ms)=>{const t1=Date.now();const run=list=>{const bl=items.length<=BLMAX&&blPack(l,w,list,gap,rotate,margin);if(bl&&bl.length===1)return bl[0];for(const r of['left','down','short','area']){const sh=maxRectsPack(l,w,list,gap,rotate,margin,r);if(sh.length===1)return sh[0]}return null};
    for(const so of sorts){const r=run(items.slice().sort(so));if(r)return r}
    while(Date.now()-t1<ms&&Date.now()-t0<budget){const o=items.map(i=>({i,k:i.a*(0.3+1.4*rnd())}));o.sort((a,b)=>b.k-a.k);const r=run(o.map(x=>x.i));if(r)return r}
    return null};
  // Manuel 2026-12-11: pack toward one END of the sheet, so one end cut leaves one usable piece (shortest used length wins)
  const ext=T=>T.parts.reduce((m,p)=>Math.max(m,p.x+p.l-margin),0);
  let best=S,bestL=ext(S);
  const tryBL=(list,rule)=>{if(items.length>BLMAX)return;const bl=blPack(L,W,list,gap,rotate,margin,rule);if(bl&&bl.length===1){const e=ext(bl[0]);if(e<bestL-1e-6){best=bl[0];bestL=e}}};
  for(const so of sorts)for(const ru of['right','lx'])tryBL(items.slice().sort(so),ru);
  const sq=items.reduce((t,i)=>t+(i.l+gap)*(i.w+gap),0);
  let lo=Math.max(Math.max(...items.map(i=>rotate?Math.min(i.l,i.w):i.l)),sq/(W+gap)-gap),hi=bestL;
  for(let k=0;k<9&&hi-lo>.005*L;k++){const left=budget*.5-(Date.now()-t0);if(left<=5)break;const mid=(lo+hi)/2,r=fitIn(mid,W,left/3);
    if(r){const e=ext(r);if(e<bestL-1e-6){best=r;bestL=e}hi=Math.min(mid,e)}else lo=mid}
  // rest of the time: true-shape nest in shuffled orders (biggest parts roughly first)
  for(let n=0;items.length<=BLMAX&&Date.now()-t0<budget;n++){const o=items.map(i=>({i,k:i.a*(0.3+1.4*rnd())}));o.sort((a,b)=>b.k-a.k);tryBL(o.map(x=>x.i),n%2?'lx':'right')}
  return best;
}
function nestMulti(o){
  const{sheetL,sheetW,rotate=true}=o,margin=+o.margin||0,gap=+o.gap||0;
  const L=sheetL-2*margin,W=sheetW-2*margin;
  if(!(L>0&&W>0&&gap>=0))return{count:0,sheets:[],bad:[]};
  const items=[],bad=[];
  (o.list||[]).forEach((p,c)=>{if(p.round)p={...p,w:p.l};if(!(p.l>0&&p.w>0&&p.qty>0))return;
    const fitsA=p.l<=L+1e-7&&p.w<=W+1e-7,fitsB=rotate&&p.w<=L+1e-7&&p.l<=W+1e-7;
    if(!fitsA&&!fitsB){bad.push(p.tag);return}
    const l=fitsA?p.l:p.w,w=fitsA?p.w:p.l;
    const a=p.round?Math.PI*l*l/4:l*w;
    for(let i=0;i<p.qty;i++)items.push({l,w,a,tag:p.tag,c,round:!!p.round,rotSwap:!fitsA})});
  if(!items.length)return{count:0,sheets:[],bad};
  const budget=o.budget||300;let sheets=bestPlan(L,W,items,gap,rotate,margin,budget*.25);const sa=sheetL*sheetW;
  if(sheets.length)sheets[sheets.length-1]=compactSheet(sheets[sheets.length-1],L,W,gap,rotate,margin,budget*.75);
  // Sheets that hold only one round size get staggered rows instead of square boxes, when that saves sheets.
  const tags=[...new Set(items.filter(i=>i.round).map(i=>i.tag))];
  for(const t of tags){
    const pure=sheets.filter(S=>S.parts.length&&S.parts.every(p=>p.round&&p.tag===t));if(!pure.length)continue;
    const n=pure.reduce((k,S)=>k+S.parts.length,0),P=pure[0].parts[0],it=items.find(i=>i.tag===t);
    const R=nestRound({sheetL,sheetW,margin,gap,dia:P.l});if(!(R.count>0)||Math.ceil(n/R.count)>=pure.length)continue;
    const rest=sheets.filter(S=>!pure.includes(S));
    for(let left=n;left>0;left-=R.count){const k=Math.min(left,R.count);
      const pick=k<R.count?R.parts.slice().sort((a,b)=>(a.x+a.l)-(b.x+b.l)||a.y-b.y).slice(0,k):R.parts;// partial sheet: parts at one end
      rest.push({parts:pick.map(p=>({...p,tag:t,c:P.c})),area:k*it.a})}
    sheets=rest;
  }
  const used=items.reduce((t,i)=>t+i.a,0);
  return{count:items.length,sheets:sheets.map(S=>({parts:S.parts,usage:S.area/sa})),bad,usageTotal:used/(sheets.length*sa),usageFirst:sheets.length?sheets[0].area/sa:0};
}
/* ---- round parts (discs), Manuel 2026-12-11 ----
   One size: best of a square grid and staggered (hex) rows, rows run along the length or the width.
   Gap is kept between neighbours (centre distance >= d+gap). In mixed jobs a disc takes a d x d square. */
function nestRound(o){
  const{sheetL,sheetW}=o,margin=+o.margin||0,gap=+o.gap||0,d=+o.dia,E=1e-7;
  const L=sheetL-2*margin,W=sheetW-2*margin;
  if(!(L>0&&W>0&&d>0&&gap>=0))return{count:0,parts:[]};
  const p=d+gap,v=p*Math.sqrt(3)/2;let best={count:0,parts:[]};
  for(const along of[0,1]){
    const A=along?W:L,B=along?L:W;if(A<d-E||B<d-E)continue;
    const nA=Math.floor((A-d)/p+E)+1,nB=Math.floor((B-d)/p+E)+1;
    const plans=[{n0:nA,n1:nA,step:p,off:0}];
    const n1=A>=d+p/2-E?Math.floor((A-d-p/2)/p+E)+1:0;
    if(B>=d+v-E)plans.push({n0:nA,n1,step:v,off:p/2});
    for(const P of plans){
      const rows=Math.floor((B-d)/P.step+E)+1,c=[];
      for(let r=0;r<rows;r++){const n=r%2?P.n1:P.n0,sh=r%2?P.off:0;for(let i=0;i<n;i++)c.push([sh+i*p,r*P.step])}
      if(c.length>best.count)best={count:c.length,stagger:P.off>0,parts:c.map(([a,b])=>({x:margin+(along?b:a),y:margin+(along?a:b),l:d,w:d,rot:false,round:true}))};
    }
  }
  const qty=Math.max(0,Math.floor(o.qty||0)),pa=Math.PI*d*d/4,sa=sheetL*sheetW;
  const r={count:best.count,parts:best.parts,stagger:!!best.stagger,usagePerSheet:best.count*pa/sa};
  if(qty>0&&best.count>0){r.sheets=Math.ceil(qty/best.count);r.lastSheet=qty-(r.sheets-1)*best.count;r.usageTotal=qty*pa/(r.sheets*sa);r.spare=r.sheets*best.count-qty}
  return r;
}
const api={MM_PER_IN,parse,toFraction,parseInches,parseMm,optimizeBars,nest,nestMulti,nestRound,maxRectsPack,blPack};
if(typeof module!=='undefined')module.exports=api;else root.CutCore=api;
}
cutCoreLib(this);
