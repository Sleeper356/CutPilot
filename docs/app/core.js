// Cut Calc core: number parsing, bar cutting optimizer, sheet nesting. No DOM. All lengths in mm.
(function(root){
const MM_PER_IN=25.4;
// "1200", "12,5", "12 3/4", "3/8" -> number, or NaN
function parse(t){
  t=String(t??'').trim().replace(',','.');
  if(!t)return NaN;
  const m=t.match(/^(\d+(?:\.\d+)?)?\s*(?:(\d+)\/(\d+))?$/);
  if(!m||(!m[1]&&!m[2])||(m[3]&&+m[3]===0))return NaN;
  return (m[1]?+m[1]:0)+(m[2]?m[2]/m[3]:0);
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
  const C=drop>0?usable:usable+kerf; // no drop: last part may end at the bar end with no cut after it; with a drop, every part needs its cut
  let bars;
  if(o.inOrder){ // cut the parts in the order entered: A first, then B..., start a new bar when the next part doesn't fit
    bars=[];let cur=null,room=0;
    [...groups].sort((x,y)=>x.ord-y.ord).forEach(g=>{const gi=groups.indexOf(g);for(let q=0;q<g.qty;q++){
      if(!cur||g.w>room){cur=groups.map(()=>0);bars.push(cur);room=C}cur[gi]++;room-=g.w}});
  }else{
  const a=planBestFill(groups,C),b=planFFD(groups,C);
  const score=bars=>{const off=bars.map(p=>C-p.reduce((s,k,i)=>s+k*groups[i].w,0));return[bars.length,-off.reduce((s,o)=>s+o*o,0)]};
  const sa=score(a),sb=score(b);
  bars=(sb[0]<sa[0]||(sb[0]===sa[0]&&sb[1]<sa[1]))?b:a;}
  const pats=new Map();
  bars.forEach(p=>{const k=p.join(',');pats.has(k)?pats.get(k).n++:pats.set(k,{p,n:1})});
  const mm=v=>v/S;
  const G=groups.map(g=>({tag:g.tag,len:mm(g.len),qty:g.qty}));
  const list=[...pats.values()].map(({p,n})=>{
    const pcs=[],idx=groups.map((g,i)=>i);if(o.inOrder)idx.sort((x,y)=>groups[x].ord-groups[y].ord);
    idx.forEach(i=>{for(let j=0;j<p[i];j++)pcs.push(G[i])});
    const sum=p.reduce((s,k,i)=>s+k*groups[i].len,0),cnt=p.reduce((s,k)=>s+k,0);
    return{n,pcs,off:mm(Math.max(0,usable-sum-cnt*kerf))};
  });
  if(!o.inOrder)list.sort((x,y)=>x.off-y.off);
  const total=bars.length*stock,partsLen=groups.reduce((s,g)=>s+g.len*g.qty,0);
  return{errs,stock:mm(stock),kerf:mm(kerf),trim:mm(trim),drop:mm(drop),usable:mm(usable),groups:G,list,count:bars.length,total:mm(total),
    cuts:groups.reduce((s,g)=>s+g.qty,0),waste:1-partsLen/total};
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
const api={MM_PER_IN,parse,toFraction,parseInches,parseMm,optimizeBars,nest};
if(typeof module!=='undefined')module.exports=api;else root.CutCore=api;
})(this);
