/* CutPilot DXF part reader (Manuel, 2026-12-14: drag and drop part files onto Sheets).
   readDXF(text, fallbackUnit) -> {l, w, loops, unit, unitGuessed} with sizes in mm.
   loops: [{c:closed, p:[x,y,x,y,...]}] in mm, origin top-left of the part box, y down (like the sheet drawing).
   Reads LINE, ARC, CIRCLE, LWPOLYLINE, POLYLINE, SPLINE, ELLIPSE and INSERT (blocks). Text and dimensions are skipped. */
(function(root){
const UNIT_MM={1:25.4,2:304.8,4:1,5:10,6:1000,8:0.0000254,9:0.0254,10:914.4};
const SKIP=new Set(['TEXT','MTEXT','DIMENSION','HATCH','POINT','ATTDEF','ATTRIB','LEADER','MLEADER','VIEWPORT','SOLID','3DFACE','IMAGE','WIPEOUT','ACAD_TABLE','TOLERANCE']);
const TAU=Math.PI*2;

function pairs(text){const L=text.split(/\r\n|\r|\n/),out=[];for(let i=0;i+1<L.length;i+=2)out.push([parseInt(L[i].trim(),10),L[i+1].trim()]);return out}

// split the flat code list into entity records {type, g:[[code,value]...]}
function records(P,from,to){const out=[];let cur=null;for(let i=from;i<to;i++){const[c,v]=P[i];if(c===0){cur={type:v,g:[]};out.push(cur)}else if(cur)cur.g.push([c,v])}return out}
const num=(g,c,d=0)=>{for(const[k,v]of g)if(k===c)return+v;return d};
const str=(g,c,d='')=>{for(const[k,v]of g)if(k===c)return v;return d};
const all=(g,c)=>g.filter(([k])=>k===c).map(([,v])=>+v);

function arcPts(cx,cy,r,a0,a1){// angles in radians, counter clockwise from a0 to a1
  while(a1<=a0)a1+=TAU;const n=Math.max(4,Math.ceil((a1-a0)/(TAU/72))),out=[];
  for(let i=0;i<=n;i++){const a=a0+(a1-a0)*i/n;out.push(cx+r*Math.cos(a),cy+r*Math.sin(a))}return out}
function bulgePts(x1,y1,x2,y2,b){// polyline arc segment between two vertices
  if(!b)return[x2,y2];const d=Math.hypot(x2-x1,y2-y1);if(d<1e-12)return[x2,y2];
  const th=4*Math.atan(b),r=d*(1+b*b)/(4*Math.abs(b)),off=d*(1-b*b)/(4*b),mx=(x1+x2)/2,my=(y1+y2)/2;
  const cx=mx-(y2-y1)/d*off,cy=my+(x2-x1)/d*off,a0=Math.atan2(y1-cy,x1-cx);
  const n=Math.max(2,Math.ceil(Math.abs(th)/(TAU/72))),out=[];for(let i=1;i<=n;i++){const a=a0+th*i/n;out.push(cx+r*Math.cos(a),cy+r*Math.sin(a))}
  out[out.length-2]=x2;out[out.length-1]=y2;return out}
function splinePts(g){
  const deg=num(g,71,3),kn=all(g,40),wt=all(g,41),xs=all(g,10),ys=all(g,20),fx=all(g,11),fy=all(g,21),closed=(num(g,70)&1)===1;
  if(xs.length<2||kn.length!==xs.length+deg+1){const P=[];(fx.length?fx:xs).forEach((x,i)=>P.push(x,(fx.length?fy:ys)[i]));return{p:P,closed}}
  const n=xs.length,W=wt.length===n?wt:xs.map(()=>1),t0=kn[deg],t1=kn[n],steps=Math.max(24,n*8),out=[];
  for(let s=0;s<=steps;s++){const t=Math.min(t1-1e-10,t0+(t1-t0)*s/steps);let k=deg;while(k<n-1&&t>=kn[k+1])k++;
    const d=[];for(let j=0;j<=deg;j++){const i=k-deg+j,w=W[i];d.push([xs[i]*w,ys[i]*w,w])}
    for(let r=1;r<=deg;r++)for(let j=deg;j>=r;j--){const i=k-deg+j,a=(t-kn[i])/((kn[i+deg-r+1]-kn[i])||1);d[j]=d[j].map((v,q)=>(1-a)*d[j-1][q]+a*v)}
    out.push(d[deg][0]/d[deg][2],d[deg][1]/d[deg][2])}
  return{p:out,closed}}

// entity -> list of {p:[...], c:closed} in drawing units
function geom(e,blocks,depth){const g=e.g,m=num(g,230,1)<0?-1:1,X=x=>x*m;// mirrored entity (extrusion 0,0,-1)
  switch(e.type){
    case'LINE':return[{p:[num(g,10),num(g,20),num(g,11),num(g,21)],c:false}];
    case'CIRCLE':return[{p:arcPts(X(num(g,10)),num(g,20),num(g,40),0,TAU).slice(0,-2),c:true}];
    case'ARC':{const r=num(g,40);let a0=num(g,50)*Math.PI/180,a1=num(g,51)*Math.PI/180,p=arcPts(num(g,10),num(g,20),r,a0,a1);if(m<0)for(let i=0;i<p.length;i+=2)p[i]=-p[i];return[{p,c:false}]}
    case'ELLIPSE':{const cx=num(g,10),cy=num(g,20),mx=num(g,11),my=num(g,21),ra=num(g,40,1);let t0=num(g,41,0),t1=num(g,42,TAU);while(t1<=t0)t1+=TAU;
      const n=Math.max(8,Math.ceil((t1-t0)/(TAU/72))),p=[];for(let i=0;i<=n;i++){const t=t0+(t1-t0)*i/n,c=Math.cos(t),s=Math.sin(t)*ra;p.push(X(cx+mx*c-my*s),cy+my*c+mx*s)}
      const full=Math.abs(t1-t0-TAU)<1e-6;if(full)p.length-=2;return[{p,c:full}]}
    case'LWPOLYLINE':{const xs=all(g,10),ys=all(g,20),closed=(num(g,70)&1)===1,b=[];let vi=-1;for(const[k,v]of g){if(k===10){vi++;b[vi]=0}else if(k===42&&vi>=0)b[vi]=+v}
      return[poly(xs.map(X),ys,b.map(v=>v*m),closed)]}
    case'SPLINE':{const s=splinePts(g);if(m<0)for(let i=0;i<s.p.length;i+=2)s.p[i]=-s.p[i];return[{p:s.p,c:s.closed}]}
    case'INSERT':{const B=blocks[str(g,2)];if(!B||depth>8)return[];const ix=num(g,10),iy=num(g,20),sx=num(g,41,1),sy=num(g,42,1),rot=num(g,50)*Math.PI/180,co=Math.cos(rot),si=Math.sin(rot);
      const out=[];for(const sub of B.ents)for(const q of geom(sub,blocks,depth+1)){const p=[];for(let i=0;i<q.p.length;i+=2){const x=(q.p[i]-B.bx)*sx,y=(q.p[i+1]-B.by)*sy;p.push(X(ix+x*co-y*si),iy+x*si+y*co)}out.push({p,c:q.c})}
      return out}
  }return[]}
function poly(xs,ys,b,closed){const n=xs.length;if(!n)return{p:[],c:false};const p=[xs[0],ys[0]];
  for(let i=0;i<n-1;i++)p.push(...bulgePts(xs[i],ys[i],xs[i+1],ys[i+1],b[i]||0));
  if(closed&&n>1&&b[n-1])p.push(...bulgePts(xs[n-1],ys[n-1],xs[0],ys[0],b[n-1]).slice(0,-2));
  return{p,c:closed}}

// join open pieces end to end into loops
function chain(pieces,tol){const closed=pieces.filter(q=>q.c&&q.p.length>=6),open=pieces.filter(q=>!q.c&&q.p.length>=4).map(q=>q.p.slice());
  const out=closed.map(q=>({c:true,p:q.p})),near=(a,b,i,j)=>Math.abs(a[i]-b[j])<=tol&&Math.abs(a[i+1]-b[j+1])<=tol;
  const rev=p=>{const r=[];for(let i=p.length-2;i>=0;i-=2)r.push(p[i],p[i+1]);return r};
  const used=new Array(open.length).fill(false);
  for(let s=0;s<open.length;s++){if(used[s])continue;used[s]=true;let cur=open[s],grew=true;
    while(grew){grew=false;const e=cur.length-2;
      if(near(cur,cur,0,e)&&cur.length>4)break;
      for(let j=0;j<open.length;j++){if(used[j])continue;const q=open[j],qe=q.length-2;
        if(near(cur,q,e,0)){cur=cur.concat(q.slice(2));used[j]=grew=true;break}
        if(near(cur,q,e,qe)){cur=cur.concat(rev(q).slice(2));used[j]=grew=true;break}
        if(near(cur,q,0,qe)){cur=q.concat(cur.slice(2));used[j]=grew=true;break}
        if(near(cur,q,0,0)){cur=rev(q).concat(cur.slice(2));used[j]=grew=true;break}}}
    const e=cur.length-2,isC=cur.length>6&&near(cur,cur,0,e);out.push({c:isC,p:isC?cur.slice(0,-2):cur})}
  return out}

const area=p=>{let a=0;for(let i=0;i<p.length;i+=2){const j=(i+2)%p.length;a+=p[i]*p[j+1]-p[j]*p[i+1]}return a/2};

function readDXF(text,fallbackUnit){
  if(!/\bSECTION\b/.test(text)||!/\bENTITIES\b/.test(text))throw new Error('This file is not a text DXF. Save it as an ASCII DXF and try again.');
  const P=pairs(text);let ins=0,meas=-1;
  for(let i=0;i<P.length-1;i++){if(P[i][0]===9&&P[i][1]==='$INSUNITS')ins=parseInt(P[i+1][1],10)||0;if(P[i][0]===9&&P[i][1]==='$MEASUREMENT')meas=parseInt(P[i+1][1],10)}
  // section ranges
  const sec={};for(let i=0;i<P.length-1;i++)if(P[i][0]===0&&P[i][1]==='SECTION'&&P[i+1][0]===2){let j=i+2;while(j<P.length&&!(P[j][0]===0&&P[j][1]==='ENDSEC'))j++;sec[P[i+1][1]]=[i+2,j];i=j}
  const blocks={};if(sec.BLOCKS){let B=null;for(const r of records(P,...sec.BLOCKS)){if(r.type==='BLOCK'){B={bx:num(r.g,10),by:num(r.g,20),ents:[],flags:num(r.g,70)};blocks[str(r.g,2)]=B}else if(r.type==='ENDBLK')B=null;else if(B)B.ents.push(r)}}
  const ents=[];let poly3=null;
  for(const r of records(P,...sec.ENTITIES)){
    if(r.type==='POLYLINE'){poly3={g:r.g,v:[]};continue}
    if(r.type==='VERTEX'&&poly3){poly3.v.push(r.g);continue}
    if(r.type==='SEQEND'&&poly3){const m=num(poly3.g,230,1)<0?-1:1;ents.push({type:'_P',q:poly(poly3.v.map(g=>num(g,10)*m),poly3.v.map(g=>num(g,20)),poly3.v.map(g=>num(g,42)*m),(num(poly3.g,70)&1)===1)});poly3=null;continue}
    if(SKIP.has(r.type))continue;ents.push(r)}
  let pieces=[];for(const e of ents)pieces=pieces.concat(e.type==='_P'?[e.q]:geom(e,blocks,0));
  pieces=pieces.filter(q=>q.p.length>=4&&q.p.every(Number.isFinite));
  if(!pieces.length)throw new Error('No part lines were found in this DXF.');
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const q of pieces)for(let i=0;i<q.p.length;i+=2){x0=Math.min(x0,q.p[i]);x1=Math.max(x1,q.p[i]);y0=Math.min(y0,q.p[i+1]);y1=Math.max(y1,q.p[i+1])}
  let unit,guess=false;if(UNIT_MM[ins])unit=ins===1?'in':ins===4?'mm':'other';else{guess=true;unit=meas===0?'in':meas===1?'mm':fallbackUnit==='in'?'in':'mm'}
  const k=UNIT_MM[ins]||(unit==='in'?25.4:1);
  const loops=chain(pieces,Math.max(x1-x0,y1-y0)*1e-4+1e-9).map(q=>{const p=[];for(let i=0;i<q.p.length;i+=2)p.push(+((q.p[i]-x0)*k).toFixed(3),+((y1-q.p[i+1])*k).toFixed(3));return{c:q.c,p}});
  // true part area: biggest closed outline minus the holes inside it
  const cl=loops.filter(q=>q.c).map(q=>Math.abs(area(q.p))).sort((a,b)=>b-a);
  const netArea=cl.length?Math.max(0,cl[0]-cl.slice(1).reduce((t,a)=>t+a,0)):0;
  return{l:(x1-x0)*k,w:(y1-y0)*k,loops,unit:unit==='other'?'mm':unit,unitGuessed:guess,area:netArea}}

// change the unit a dropped part was read in (in <-> mm), when the file had no unit
function rescale(part,f){return{...part,l:part.l*f,w:part.w*f,area:(part.area||0)*f*f,loops:part.loops.map(q=>({c:q.c,p:q.p.map(v=>+(v*f).toFixed(3))}))}}
// loops of a part placed in a box: rotated 90° when rot (box l = part w)
function placeLoops(loops,partL,rot){if(!rot)return loops;return loops.map(q=>{const p=[];for(let i=0;i<q.p.length;i+=2)p.push(q.p[i+1],partL-q.p[i]);return{c:q.c,p}})}

const api={readDXF,rescale,placeLoops};
if(typeof module!=='undefined')module.exports=api;else root.CutDXF=api;
})(this);
