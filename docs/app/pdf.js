/* CutPilot mini PDF writer (Manuel, 2026-12-11: PDFs should open in the browser, not the print screen).
   Vector only: rectangles, circles, lines and Helvetica text. Coordinates in points, origin top-left.
   new MiniPDF(792,612) = US Letter landscape. Build pages, then .bytes() -> Uint8Array. */
(function(root){
const HW=[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HB=[278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
// Unicode -> WinAnsi byte; anything else becomes a close ASCII stand-in
const MAP={'×':215,'Ø':216,'ø':248,'–':150,'—':151,'·':183,'°':176,'½':189,'¼':188,'¾':190,'é':233,'ü':252,'ö':246,'ä':228,'’':146,'‘':145,'“':147,'”':148,'•':149,'…':133,'″':34,'′':39,'≈':126,'−':45};
const XW={215:584,216:778,248:611,150:556,151:1000,183:278,176:400,189:834,188:834,190:834,233:556,252:556,246:556,228:556,146:222,145:222,147:333,148:333,149:350,133:1000};
function enc(s){const out=[];for(const ch of String(s)){const c=ch.codePointAt(0);if(c>=32&&c<127)out.push(c);else if(MAP[ch]!==undefined)out.push(MAP[ch]);else if(c>=160&&c<256)out.push(c);else out.push(63)}return out}
function col(c){if(!c)return null;if(Array.isArray(c))return c;const m=/^#?([0-9a-f]{6})$/i.exec(c);if(!m)return[0,0,0];const n=parseInt(m[1],16);return[(n>>16&255)/255,(n>>8&255)/255,(n&255)/255]}
const f=n=>(Math.round(n*100)/100).toString();
class MiniPDF{
  constructor(w=792,h=612){this.W=w;this.H=h;this.pages=[];this.c=null}
  page(){this.c=[];this.pages.push(this.c);return this}
  _paint(o){const fc=col(o.fill),sc=col(o.stroke===undefined?'#15181c':o.stroke);
    if(fc)this.c.push(`${fc.map(f).join(' ')} rg`);if(sc)this.c.push(`${sc.map(f).join(' ')} RG ${f(o.lw||0.6)} w`);
    if(o.dash)this.c.push(`[${o.dash.map(f).join(' ')}] 0 d`);
    this.c.push(fc&&sc?'B':fc?'f':sc?'S':'n');if(o.dash)this.c.push('[] 0 d')}
  rect(x,y,w,h,o={}){this.c.push(`${f(x)} ${f(this.H-y-h)} ${f(w)} ${f(h)} re`);this._paint(o);return this}
  circle(cx,cy,r,o={}){const k=0.5523*r,Y=this.H-cy;
    this.c.push(`${f(cx+r)} ${f(Y)} m ${f(cx+r)} ${f(Y+k)} ${f(cx+k)} ${f(Y+r)} ${f(cx)} ${f(Y+r)} c ${f(cx-k)} ${f(Y+r)} ${f(cx-r)} ${f(Y+k)} ${f(cx-r)} ${f(Y)} c ${f(cx-r)} ${f(Y-k)} ${f(cx-k)} ${f(Y-r)} ${f(cx)} ${f(Y-r)} c ${f(cx+k)} ${f(Y-r)} ${f(cx+r)} ${f(Y-k)} ${f(cx+r)} ${f(Y)} c h`);this._paint(o);return this}
  line(x1,y1,x2,y2,o={}){this.c.push(`${f(x1)} ${f(this.H-y1)} m ${f(x2)} ${f(this.H-y2)} l`);this._paint({...o,fill:null});return this}
  width(s,size=10,bold=false){const T=bold?HB:HW;return enc(s).reduce((t,b)=>t+(b>=32&&b<127?T[b-32]:XW[b]||556),0)*size/1000}
  // text: y is the baseline; align left|center|right; rot:-90 writes upward (for side labels)
  text(x,y,s,o={}){const size=o.size||10,b=enc(s),w=this.width(s,size,o.bold);
    let dx=o.align==='center'?-w/2:o.align==='right'?-w:0;const cc=col(o.color||'#15181c');
    const str=b.map(v=>v===40||v===41||v===92?'\\'+String.fromCharCode(v):v>=32&&v<127?String.fromCharCode(v):'\\'+v.toString(8).padStart(3,'0')).join('');
    const tm=o.rot===-90?`0 1 -1 0 ${f(x)} ${f(this.H-y)} Tm ${f(dx)} 0 Td`:`1 0 0 1 ${f(x+dx)} ${f(this.H-y)} Tm`;
    this.c.push(`BT ${cc.map(f).join(' ')} rg /${o.bold?'F2':'F1'} ${f(size)} Tf ${tm} (${str}) Tj ET`);return this}
  // cut text to fit a width
  fit(s,maxW,size=10,bold=false){s=String(s);if(this.width(s,size,bold)<=maxW)return s;while(s.length>1&&this.width(s+'…',size,bold)>maxW)s=s.slice(0,-1);return s+'…'}
  bytes(){const objs=[];const add=s=>{objs.push(s);return objs.length};
    const cat=add(''),pagesId=add(''),f1=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),f2=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids=[];for(const p of this.pages){const body=p.join('\n'),cs=add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${f(this.W)} ${f(this.H)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cs} 0 R >>`))}
    objs[cat-1]=`<< /Type /Catalog /Pages ${pagesId} 0 R >>`;objs[pagesId-1]=`<< /Type /Pages /Kids [${kids.map(k=>k+' 0 R').join(' ')}] /Count ${kids.length} >>`;
    let out='%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';const offs=[];
    objs.forEach((o,i)=>{offs.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`});
    const xref=out.length;out+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n`+offs.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('');
    out+=`trailer\n<< /Size ${objs.length+1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const u=new Uint8Array(out.length);for(let i=0;i<out.length;i++)u[i]=out.charCodeAt(i)&255;return u}
}
root.MiniPDF=MiniPDF;if(typeof module!=='undefined')module.exports=MiniPDF;
})(typeof window!=='undefined'?window:this);
