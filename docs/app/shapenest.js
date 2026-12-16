/* CutPilot true-shape nester (Manuel, 2026-12-14: "get them up next to each other, flip the parts around so they fit better").
   Parts are real outlines (from DXF), rectangles or discs. Each part is turned 0/90/180/270° (only 0/180 when rotation is off,
   so grain still runs the same way) and slid to the leftmost, then topmost, free spot on a fine grid of the sheet.
   The grid is conservative: a cell is taken when the part, grown by half the gap, touches it, so parts never come closer than the gap.
   Small parts can drop into the holes of big ones. Several part orders are tried; fewest sheets, then shortest last sheet, wins.
   nestShapes({sheetL,sheetW,margin,gap,rotate,list:[{tag,qty,l,w,round,loops}],budget,cells}) -> like nestMulti:
   {count,sheets:[{parts:[{x,y,l,w,ang,rot,tag,c,round}],usage}],bad,usageTotal}. All sizes in mm. */
// named so the page can also start it inside a background worker (1.22.3)
function cutShapeLib(root){
const area=p=>{let a=0;for(let i=0;i<p.length;i+=2){const j=(i+2)%p.length;a+=p[i]*p[j+1]-p[j]*p[i+1]}return a/2};
// loops of a part (box l × w, y down) turned by ang degrees (0/90/180/270) inside its new box
function turn(loops,l,w,ang){const f=ang===90?(x,y)=>[y,l-x]:ang===180?(x,y)=>[l-x,w-y]:ang===270?(x,y)=>[w-y,x]:(x,y)=>[x,y];
  if(!ang)return loops;return loops.map(q=>{const p=[];for(let i=0;i<q.p.length;i+=2)p.push(...f(q.p[i],q.p[i+1]));return{c:q.c,p}})}
function shapeOf(it){
  if(it.round){const r=it.l/2,p=[];for(let i=0;i<48;i++){const a=i/48*Math.PI*2;p.push(r+r*Math.cos(a),r+r*Math.sin(a))}return[{c:true,p}]}
  const cl=(it.loops||[]).filter(q=>q.c&&q.p.length>=6);
  if(cl.length)return it.loops;
  return[{c:true,p:[0,0,it.l,0,it.l,it.w,0,it.w]}]}
// rasterize: cells whose center is inside (even-odd over closed loops) or within r of any edge
function raster(loops,l,w,cell,r){
  const nx=Math.ceil((l+2*r)/cell)+1,ny=Math.ceil((w+2*r)/cell)+1,g=new Uint8Array(nx*ny),ox=-r,oy=-r;
  const cl=loops.filter(q=>q.c);
  for(let j=0;j<ny;j++){const cy=oy+(j+.5)*cell,xs=[];
    for(const q of cl){const p=q.p,n=p.length;for(let i=0;i<n;i+=2){const x1=p[i],y1=p[i+1],x2=p[(i+2)%n],y2=p[(i+3)%n];
      if((y1>cy)!==(y2>cy))xs.push(x1+(cy-y1)*(x2-x1)/(y2-y1))}}
    xs.sort((a,b)=>a-b);
    for(let k=0;k+1<xs.length;k+=2){const a=Math.ceil((xs[k]-ox)/cell-.5),b=Math.floor((xs[k+1]-ox)/cell-.5);for(let i=Math.max(0,a);i<=Math.min(nx-1,b);i++)g[j*nx+i]=1}}
  const R=r+cell*0.7072;
  for(const q of loops){const p=q.p,n=p.length,m=q.c?n:n-2;
    for(let i=0;i<m;i+=2){const x1=p[i],y1=p[i+1],x2=p[(i+2)%n],y2=p[(i+3)%n],dx=x2-x1,dy=y2-y1,L2=dx*dx+dy*dy||1e-12;
      const i0=Math.max(0,Math.floor((Math.min(x1,x2)-R-ox)/cell)),i1=Math.min(nx-1,Math.ceil((Math.max(x1,x2)+R-ox)/cell));
      const j0=Math.max(0,Math.floor((Math.min(y1,y2)-R-oy)/cell)),j1=Math.min(ny-1,Math.ceil((Math.max(y1,y2)+R-oy)/cell));
      for(let j=j0;j<=j1;j++){const cy=oy+(j+.5)*cell;for(let i=i0;i<=i1;i++){const cx=ox+(i+.5)*cell;
        let t=((cx-x1)*dx+(cy-y1)*dy)/L2;t=t<0?0:t>1?1:t;const ex=x1+t*dx-cx,ey=y1+t*dy-cy;if(ex*ex+ey*ey<=R*R)g[j*nx+i]=1}}}}
  // trim empty border, keep offset of the part box inside the mask
  let a=nx,b=-1,c=ny,d=-1;for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)if(g[j*nx+i]){if(i<a)a=i;if(i>b)b=i;if(j<c)c=j;if(j>d)d=j}
  const rows=[];for(let j=c;j<=d;j++){const runs=[];let s=-1;for(let i=a;i<=b+1;i++){const on=i<=b&&g[j*nx+i];if(on&&s<0)s=i;if(!on&&s>=0){runs.push(s-a,i-1-a);s=-1}}rows.push(runs)}
  // check order: the widest rows first, they collide most often
  const order=rows.map((r,k)=>k).sort((p,q)=>rows[q].length-rows[p].length||(rows[q][1]-rows[q][0])-(rows[p][1]-rows[p][0]));
  return{rows,order,w:b-a+1,h:d-c+1,dx:ox+a*cell,dy:oy+c*cell}}

function Sheet(nx,ny){this.nx=nx;this.ny=ny;this.P=[];for(let j=0;j<ny;j++)this.P.push(new Int32Array(nx+1));this.parts=[];this.area=0;this.maxX=0;this.memo=new Map()}
Sheet.prototype.fits=function(m,x,y){const P=this.P;for(const k of m.order){const r=m.rows[k],row=P[y+k];for(let t=0;t<r.length;t+=2)if(row[x+r[t+1]+1]-row[x+r[t]]>0)return false}return true};
Sheet.prototype.put=function(m,x,y){for(let k=0;k<m.h;k++){const r=m.rows[k];if(!r.length)continue;const row=this.P[y+k],nx=this.nx;
  const occ=new Uint8Array(nx);for(let i=0;i<nx;i++)occ[i]=row[i+1]-row[i];for(let t=0;t<r.length;t+=2)for(let i=x+r[t];i<=x+r[t+1];i++)occ[i]=1;
  for(let i=0;i<nx;i++)row[i+1]=row[i]+occ[i]}
  this.maxX=Math.max(this.maxX,x+m.w)};
// leftmost, then topmost spot for this mask; limit: only look left of the best x found so far
// the sheet only fills up, so the first free spot for a mask never moves back: resume from the last one found
Sheet.prototype.find=function(m,limit){const X=Math.min(this.nx-m.w,limit),Y=this.ny-m.h;if(X<0||Y<0)return null;
  const s=this.memo.get(m)||{x:0,y:0};
  for(let x=s.x;x<=X;x++)for(let y=x===s.x?s.y:0;y<=Y;y++)if(this.fits(m,x,y)){this.memo.set(m,{x,y});return{x,y}}
  if(X===this.nx-m.w)this.memo.set(m,{x:X+1,y:0});else this.memo.set(m,{x:X+1,y:0});return null};

function nestShapes(o){
  const{sheetL,sheetW,rotate=true}=o,margin=+o.margin||0,gap=+o.gap||0;
  const L=sheetL-2*margin,W=sheetW-2*margin;
  if(!(L>0&&W>0&&gap>=0))return{count:0,sheets:[],bad:[]};
  const cells=o.cells||900,cell=Math.max(L+gap,W+gap)/cells,r=gap/2;
  const nx=Math.floor((L+gap)/cell),ny=Math.floor((W+gap)/cell);// usable area grown by half the gap on each side
  const kinds=[],bad=[];
  (o.list||[]).forEach((p,c)=>{if(!(p.l>0&&(p.round||p.w>0)&&p.qty>0))return;const w=p.round?p.l:p.w,loops=shapeOf({...p,w});
    const angs=p.round?[0]:rotate?(Math.abs(p.l-w)<1e-6&&!p.loops?[0]:[0,90,180,270]):[0,180];
    const masks=[];for(const a of angs){if(!p.loops&&!p.round&&a>=180)continue;const tl=turn(loops,p.l,w,a),bl=a%180?w:p.l,bw=a%180?p.l:w;
      const m=raster(tl,bl,bw,cell,r);m.ang=a;m.bl=bl;m.bw=bw;if(m.w<=nx&&m.h<=ny)masks.push(m)}
    if(!masks.length){bad.push(p.tag);return}
    const cl=loops.filter(q=>q.c).map(q=>Math.abs(area(q.p))).sort((a,b)=>b-a),ar=p.round?Math.PI*p.l*p.l/4:cl.length?Math.max(0,cl[0]-cl.slice(1).reduce((t,a)=>t+a,0)):p.l*w;
    kinds.push({c,tag:p.tag,qty:p.qty,round:!!p.round,l:p.l,w,masks,ar,box:p.l*w,loops,angs})});
  if(!kinds.length)return{count:0,sheets:[],bad};
  // Pairs (Manuel: "flip the parts around so they fit better"): two copies, one turned 180°, slid together as tight as
  // the gap allows (two triangles make a square). Used as one piece when the pair box wastes less than two single boxes.
  const mkMasks=(loops,l,w,angs)=>{const out=[];for(const a of angs){const tl=turn(loops,l,w,a),bl=a%180?w:l,bw=a%180?l:w;const m=raster(tl,bl,bw,cell,r);m.ang=a;m.bl=bl;m.bw=bw;if(m.w<=nx&&m.h<=ny)out.push(m)}return out};
  const pairs=[];
  for(const k of kinds){if(k.qty<2||k.round||!(k.loops.some(q=>q.c))||k.loops.length===1&&k.loops[0].p.length===8&&!(o.list[k.c].loops))continue;
    const pc=Math.max(k.l,k.w)/120,pr=gap/2,A=raster(k.loops,k.l,k.w,pc,pr),Bt=turn(k.loops,k.l,k.w,180),B=raster(Bt,k.l,k.w,pc,pr);
    const S=new Sheet(A.w+2*B.w+2,A.h+2*B.h+2),ax=B.w+1,ay=B.h+1;S.put(A,ax,ay);let best=null;
    for(let x=0;x<=S.nx-B.w;x++)for(let y=0;y<=S.ny-B.h;y++){if(!S.fits(B,x,y))continue;
      const x0=Math.min(ax*pc+A.dx-A.dx,0),bx=(x-ax)*pc+(B.dx-A.dx)*0,// offset of B's mask origin from A's mask origin, in mm
        ox=(x-ax)*pc-B.dx+A.dx,oy=(y-ay)*pc-B.dy+A.dy;// B part box origin relative to A part box origin
      const L0=Math.min(0,ox),T0=Math.min(0,oy),L1=Math.max(k.l,ox+k.l),T1=Math.max(k.w,oy+k.w),ar=(L1-L0)*(T1-T0);
      if(!best||ar<best.ar-1e-9)best={ar,ox,oy,L0,T0,L1,T1}}
    if(!best||best.ar>2*k.box*0.97)continue;
    const pl=best.L1-best.L0,pw=best.T1-best.T0,m1={x:-best.L0,y:-best.T0,ang:0},m2={x:best.ox-best.L0,y:best.oy-best.T0,ang:180};
    const loops=[...k.loops.map(q=>({c:q.c,p:q.p.map((v,i)=>v+(i%2?m1.y:m1.x))})),...Bt.map(q=>({c:q.c,p:q.p.map((v,i)=>v+(i%2?m2.y:m2.x))}))];
    const angs=rotate?[0,90]:[0];// a pair is the same turned 180°
    const masks=mkMasks(loops,pl,pw,angs);if(!masks.length)continue;
    pairs.push({base:k,pair:{c:k.c,tag:k.tag,qty:Math.floor(k.qty/2),round:false,l:pl,w:pw,masks,ar:2*k.ar,box:pl*pw,members:[m1,m2],ml:k.l,mw:k.w},rest:k.qty%2})}
  const run=order=>{const sheets=[];
    for(const k of order){let best=null;
      for(const S of sheets){for(const m of k.masks){const f=S.find(m,best&&best.S===S?best.x:Infinity);if(f&&(!best||best.S!==S||f.x<best.x||(f.x===best.x&&f.y<best.y)))best={S,m,...f}}if(best)break}
      if(!best){const S=new Sheet(nx,ny);sheets.push(S);for(const m of k.masks){const f=S.find(m,best?best.x:Infinity);if(f&&(!best||f.x<best.x||(f.x===best.x&&f.y<best.y)))best={S,m,...f}}}
      if(!best)return null;
      best.S.put(best.m,best.x,best.y);best.S.area+=k.ar;
      const m=best.m,X=margin-r+best.x*cell-m.dx,Y=margin-r+best.y*cell-m.dy;
      if(k.members)for(const mb of k.members){// member box corners turned with the pair, new top-left
        const q=turn([{c:true,p:[mb.x,mb.y,mb.x+(mb.ang%180?k.mw:k.ml),mb.y+(mb.ang%180?k.ml:k.mw)]}],k.l,k.w,m.ang)[0].p,a=(mb.ang+m.ang)%360;
        best.S.parts.push({x:X+Math.min(q[0],q[2]),y:Y+Math.min(q[1],q[3]),l:a%180?k.mw:k.ml,w:a%180?k.ml:k.mw,ang:a,rot:a%180!==0,tag:k.tag,c:k.c,round:false})}
      else best.S.parts.push({x:X,y:Y,l:m.bl,w:m.bw,ang:m.ang,rot:m.ang%180!==0,tag:k.tag,c:k.c,round:k.round})}
    return sheets};
  const one=[];for(const k of kinds)for(let i=0;i<k.qty;i++)one.push(k);
  const two=[];if(pairs.length){const P=new Map(pairs.map(p=>[p.base,p]));for(const k of kinds){const p=P.get(k);
    if(p){for(let i=0;i<p.pair.qty;i++)two.push(p.pair);for(let i=0;i<p.rest;i++)two.push(k)}else for(let i=0;i<k.qty;i++)two.push(k)}}
  const score=S=>S?S.length*1e9+S[S.length-1].maxX:Infinity;
  const sorts=[(a,b)=>b.ar-a.ar,(a,b)=>b.box-a.box,(a,b)=>Math.max(b.l,b.w)-Math.max(a.l,a.w),(a,b)=>a.c-b.c];
  const t0=Date.now(),budget=o.budget||600;let best=null,bs=Infinity,tries=0;
  const lists=two.length?[two,one]:[one];let bestList=one;
  for(const s of sorts)for(const li of lists){const S=run(li.slice().sort((a,b)=>s(a,b)||a.c-b.c));tries++;if(score(S)<bs){bs=score(S);best=S;bestList=li}if(Date.now()-t0>budget)break}
  // shuffle neighbours in the best order while time is left
  let rnd=12345;const rand=()=>(rnd=(rnd*1103515245+12345)&0x7fffffff)/0x7fffffff;
  while(Date.now()-t0<budget*0.9&&bestList.length>1){const ord=bestList.slice().sort(sorts[0]);for(let i=0;i<ord.length*0.15;i++){const a=Math.floor(rand()*ord.length),b=Math.min(ord.length-1,a+1+Math.floor(rand()*3));[ord[a],ord[b]]=[ord[b],ord[a]]}
    const S=run(ord);tries++;if(score(S)<bs){bs=score(S);best=S}}
  if(!best)return{count:0,sheets:[],bad};
  const sa=sheetL*sheetW,count=one.length;
  return{count,bad,tries,cell,sheets:best.map(S=>({parts:S.parts,usage:S.area/sa})),usageTotal:best.reduce((t,S)=>t+S.area,0)/(sa*best.length)}}

const api={nestShapes,turn};
if(typeof module!=='undefined')module.exports=api;else root.CutShape=api;
}
cutShapeLib(this);
