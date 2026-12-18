// Parse Git's NUL-delimited tree listing; this reads sizes, not file bodies.
export function parseTreeSizes(buffer,{limit=6000}={}){
  if(!Buffer.isBuffer(buffer)||!Number.isSafeInteger(limit)||limit<1||limit>25000)throw new TypeError('Invalid size listing.');
  const rows=[];let totalBytes=0,totalFiles=0,unavailable=0,start=0;
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  for(let end=buffer.indexOf(0,start);end>=0;end=buffer.indexOf(0,start)){
    const raw=buffer.subarray(start,end);start=end+1;
    const tab=raw.indexOf(9);if(tab<0){unavailable++;continue;}
    const metadata=raw.subarray(0,tab).toString('latin1');
    if(!/^100(?:644|755) blob /.test(metadata))continue; // Symlinks, trees, and submodules are excluded.
    const match=/^100(?:644|755) blob [a-f0-9]{40}(?:[a-f0-9]{24})? +([0-9]+)$/.exec(metadata);
    if(!match){unavailable++;continue;}
    let path;
    try{path=decoder.decode(raw.subarray(tab+1));}catch{unavailable++;continue;}
    const bytes=Number(match[1]);
    if(!path||!Number.isSafeInteger(bytes)||bytes<0||!Number.isSafeInteger(totalBytes+bytes)){unavailable++;continue;}
    totalBytes+=bytes;totalFiles++;rows.push({path,bytes});
  }
  if(start!==buffer.length)unavailable++;
  rows.sort((a,b)=>b.bytes-a.bytes||(a.path<b.path?-1:a.path>b.path?1:0));
  return {files:rows.slice(0,limit),totalBytes,totalFiles,truncated:rows.length>limit,unavailable};
}
