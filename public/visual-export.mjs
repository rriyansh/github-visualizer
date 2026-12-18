// Report graphics are generated from bounded, typed data rather than cloning live
// DOM, so source content, URLs, inline event handlers, and remote assets are not exported.
const COLORS={paper:'#fff',ink:'#202020',muted:'#526473',line:'#cedae2',cloud:'#f1f8fc',
  focus:'#21618c',focusFill:'#dfeff9',low:'#eaf4ed',medium:'#fff3d6',high:'#fbe4d8','very-high':'#f8dce3'};
const WIDTH=1120;
const LIMIT={architecture:90,dependencies:80,complexity:100};
const TITLE={architecture:'Repository architecture',dependencies:'Dependency graph',complexity:'Complexity heatmap'};
const escape=value=>String(value??'').toWellFormed().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/g,'')
  .replace(/[<>&"']/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[ch]));
const clip=(value,length)=>{const clean=String(value??'').slice(0,4096);return clean.length<=length?clean:'…'+clean.slice(-(length-1));};
const number=value=>Number.isFinite(value)?Math.max(0,Math.floor(value)):0;
const goodPath=value=>typeof value==='string'&&value.length>0&&value.length<=4096;
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const svgText=(x,y,value,{size=16,weight=400,fill=COLORS.ink,anchor='start'}={})=>
  '<text x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="'+weight+'" fill="'+fill+'" text-anchor="'+anchor+'">'+escape(value)+'</text>';
const title=(s)=>'<title>'+escape(s)+'</title>';
const box=(x,y,w,h,fill,stroke=COLORS.line,r=10)=>
  '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'" stroke="'+stroke+'"/>';

function architecture(paths,selected){
  // Build just the displayed group and a bounded prefix per path. Counting
  // snapshot files separately keeps omitted coverage visible without expanding
  // an untrusted repository into millions of intermediate folder objects.
  const inventory=[...new Set((paths??[]).filter(goodPath))].sort(cmp);
  const focus=inventory.indexOf(selected);
  const start=focus>=6?focus-4:0;
  const tree=new Map();
  let shown=0;
  for(let i=start;i<inventory.length;i++){
    const path=inventory[i],parts=path.split('/'),prefixes=[];
    let prefix='';
    for(let depth=0;depth<Math.min(11,parts.length-1);depth++){
      const name=parts[depth];prefix+=(depth?'/':'')+name;
      prefixes.push({path:prefix,name,depth,folder:true});
    }
    prefixes.push({path,name:parts.at(-1),depth:Math.min(11,parts.length-1),folder:false});
    if(tree.size+prefixes.filter(part=>!tree.has(part.path)).length>LIMIT.architecture)break;
    for(const part of prefixes)if(!tree.has(part.path))tree.set(part.path,part);
    shown++;
  }
  const rows=[...tree.values()];
  const emitted=new Map();
  const elem=[];
  for(const [index,row] of rows.entries()){
    const y=136+index*34,x=58+Math.min(row.depth,11)*25;
    const parent=row.path.lastIndexOf('/')<0?'':row.path.slice(0,row.path.lastIndexOf('/'));
    const parentPoint=emitted.get(parent);
    if(parentPoint){
      const [px,py]=parentPoint;
      elem.push('<path d="M '+(px+8)+' '+(py+27)+' V '+(y+13)+' H '+x+'" fill="none" stroke="'+COLORS.line+'"/>');
    }else if(row.depth===0){
      elem.push('<path d="M 44 '+(y+13)+' H '+x+'" fill="none" stroke="'+COLORS.line+'"/>');
    }
    elem.push('<g>'+title(row.path)+box(x,y,WIDTH-x-46,27,row.path===selected?COLORS.focusFill:row.folder?COLORS.cloud:COLORS.paper,
      row.path===selected?COLORS.focus:COLORS.line,7)+
      svgText(x+12,y+18,clip(parentPoint||!row.depth?row.name:row.path,Math.floor((WIDTH-x-74)/10)),{size:15,weight:row.folder?650:400})+
      svgText(WIDTH-57,y+18,row.folder?'Folder':'File',{size:12,fill:COLORS.muted,anchor:'end'})+'</g>');
    emitted.set(row.path,[x,y]);
  }
  return {shown,total:inventory.length,height:Math.max(224,164+rows.length*34),elements:elem.join('')};
}

function dependencies(edges,selected){
  const seen=new Map();
  for(const edge of edges??[]){
    if(!goodPath(edge?.from)||!goodPath(edge?.to)||!(edge.static||edge.observed))continue;
    const key=JSON.stringify([edge.from,edge.to]);
    const old=seen.get(key);
    if(old){old.static||=edge.static===true;old.observed||=edge.observed===true;}
    else seen.set(key,{from:edge.from,to:edge.to,static:edge.static===true,observed:edge.observed===true});
  }
  const rows=[...seen.values()].sort((a,b)=>Number(b.from===selected||b.to===selected)-Number(a.from===selected||a.to===selected)||
    cmp(a.from,b.from)||cmp(a.to,b.to));
  const visible=rows.slice(0,LIMIT.dependencies);
  const bits=[svgText(48,124,'IMPORTER',{size:12,weight:650,fill:COLORS.muted}),svgText(668,124,'DEPENDENCY',{size:12,weight:650,fill:COLORS.muted})];
  visible.forEach((edge,i)=>{
    const y=138+i*40, dash=edge.observed&&!edge.static?' stroke-dasharray="5 3"':'';
    bits.push('<g>'+title(edge.from+' → '+edge.to)+box(48,y,404,30,edge.from===selected?COLORS.focusFill:COLORS.cloud)+
      svgText(58,y+20,clip(edge.from,39),{size:15})+box(668,y,404,30,edge.to===selected?COLORS.focusFill:COLORS.cloud)+
      svgText(678,y+20,clip(edge.to,39),{size:15})+
      '<path d="M 463 '+(y+19)+' H 651 m -7 -4 l 8 4 -8 4" fill="none" stroke="'+COLORS.focus+'" stroke-width="1.75"'+dash+'/>'+
      svgText(560,y+13,edge.observed?(edge.static?'Static + observed':'Observed'):'Static',{size:11,fill:COLORS.muted,anchor:'middle'})+'</g>');
  });
  return {shown:visible.length,total:rows.length,height:Math.max(224,168+visible.length*40),elements:visible.length?bits.join(''):''};
}

function complexity(rows){
  const sorted=[...(rows??[])].filter(row=>goodPath(row?.path)).sort((a,b)=>number(b.score)-number(a.score)||cmp(a.path,b.path));
  const visible=sorted.slice(0,LIMIT.complexity);
  const bits=[];
  visible.forEach((row,i)=>{
    const band=['low','medium','high','very-high'].includes(row.band)?row.band:'unscored';
    const x=48+i%4*260,y=118+Math.floor(i/4)*91;
    bits.push('<g>'+title(row.path)+box(x,y,244,79,COLORS[band]??COLORS.cloud)+
      svgText(x+12,y+24,clip(row.path,28),{size:14,weight:650})+
      svgText(x+12,y+45,band==='unscored'?'Not scored':band.replace('-',' ')+' · score '+number(row.score),{size:13,fill:COLORS.muted})+
      svgText(x+12,y+65,'Longest '+number(row.longestFunction)+' lines · '+number(row.maxBranches)+' decisions',{size:12,fill:COLORS.muted})+'</g>');
  });
  return {shown:visible.length,total:sorted.length,height:Math.max(224,154+Math.ceil(visible.length/4)*91),elements:bits.join('')};
}

export function makeVisualExport({kind,title:heading,subtitle,paths,edges,rows,selected}={}){
  if(!Object.hasOwn(LIMIT,kind))throw new TypeError('Unknown visual export.');
  const model=kind==='architecture'?architecture(paths,selected):kind==='dependencies'?dependencies(edges,selected):complexity(rows);
  const {height,shown,total}=model,truncated=shown<total;
  const text=clip(heading||TITLE[kind],68);
  const description=clip(subtitle||'GitHub Visualizer',145);
  const unit=kind==='dependencies'?'mapped links':kind==='complexity'?'scored entries':'files';
  const note=truncated?'Showing '+shown+' of '+total+' '+unit+' (bounded export).':total+' '+unit+'.';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+WIDTH+'" height="'+height+'" viewBox="0 0 '+WIDTH+' '+height+'" role="img">'+
    title(text)+'<desc>'+escape(description+' '+note)+'</desc>'+
    '<rect width="100%" height="100%" fill="'+COLORS.paper+'"/><path d="M0 3h1120" stroke="'+COLORS.focus+'" stroke-width="6"/>'+
    '<g font-family="DM Sans, system-ui, sans-serif">'+svgText(48,52,text,{size:29,weight:750})+
    svgText(48,78,description,{size:15,fill:COLORS.muted})+
    '<path d="M48 96h1024" stroke="'+COLORS.line+'"/>'+
    (model.elements||svgText(48,146,'No data available for this view.',{fill:COLORS.muted}))+
    svgText(48,height-18,note+' Long labels may be shortened in the graphic.',{size:13,fill:COLORS.muted})+'</g></svg>';
  return {svg,width:WIDTH,height,shown,total,truncated};
}

// A valid single-page PDF without a network font or a third-party library. The
// source image is generated at 2× in the browser; the PDF embeds that image.
export function jpegToPdf(jpeg,width,height,pageWidth,pageHeight){
  if(!(jpeg instanceof Uint8Array)||jpeg[0]!==255||jpeg[1]!==216||
    ![width,height,pageWidth,pageHeight].every(n=>Number.isInteger(n)&&n>0&&n<=14400))
    throw new TypeError('Invalid image for PDF.');
  const encoder=new TextEncoder(), chunks=[], offsets=[0];let length=0;
  const emit=(chunk)=>{const bytes=typeof chunk==='string'?encoder.encode(chunk):chunk;chunks.push(bytes);length+=bytes.length;};
  const obj=(n,s)=>{offsets[n]=length;emit(n+' 0 obj\n'+s+'\nendobj\n');};
  emit('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pageWidth+' '+pageHeight+'] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  offsets[4]=length;
  emit('4 0 obj\n<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>\nstream\n');
  emit(jpeg);emit('\nendstream\nendobj\n');
  const commands='q\n'+pageWidth+' 0 0 '+pageHeight+' 0 0 cm\n/Im0 Do\nQ\n';
  obj(5,'<< /Length '+commands.length+' >>\nstream\n'+commands+'endstream');
  const crossref=length;
  emit('xref\n0 6\n0000000000 65535 f \n');
  for(const off of offsets.slice(1))emit(String(off).padStart(10,'0')+' 00000 n \n');
  emit('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+crossref+'\n%%EOF\n');
  const out=new Uint8Array(length);let start=0;
  for(const bytes of chunks){out.set(bytes,start);start+=bytes.length;}
  return out;
}

async function rasterize(model,type){
  const canvas=document.createElement('canvas');
  const targetWidth=model.width*2,targetHeight=model.height*2;
  canvas.width=targetWidth;canvas.height=targetHeight;
  const context=canvas.getContext('2d',{alpha:false});
  if(!context)throw new Error('Image export is unavailable in this browser.');
  const picture=new Image();
  await new Promise((resolve,reject)=>{
    picture.onload=resolve;picture.onerror=()=>reject(new Error('The export graphic could not be rendered.'));
    // This is our generated SVG, with escaped labels and no resource URLs.
    picture.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(model.svg);
  });
  context.drawImage(picture,0,0,targetWidth,targetHeight);
  return new Promise((resolve,reject)=>{
    canvas.toBlob(blob=>{
      canvas.width=canvas.height=1;
      if(!blob||blob.type!==type)reject(new Error('This export format is unavailable in the browser.'));
      else resolve(blob);
    },type,type==='image/jpeg'?0.96:undefined);
  });
}

export async function visualExportBlob(model,format){
  if(!['svg','png','pdf'].includes(format)||typeof model?.svg!=='string')throw new TypeError('Unknown visual export format.');
  if(format==='svg')return new Blob([model.svg],{type:'image/svg+xml'});
  if(format==='png')return rasterize(model,'image/png');
  const image=await rasterize(model,'image/jpeg');
  const jpg=new Uint8Array(await image.arrayBuffer());
  return new Blob([jpegToPdf(jpg,model.width*2,model.height*2,model.width,model.height)],{type:'application/pdf'});
}

export async function downloadVisualExport(model,format,{filename='github-visualizer'}={}){
  const blob=await visualExportBlob(model,format);
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement('a');
  anchor.href=url;
  const base=String(filename).trim().replace(/[^A-Za-z0-9._-]+/g,'-').replace(/^[.-]+|[.-]+$/g,'').slice(0,110)||'github-visualizer';
  anchor.download=base+'.'+format;
  document.body.append(anchor);
  try{anchor.click();}finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);}
  return {bytes:blob.size,shown:model.shown,total:model.total,truncated:model.truncated};
}
