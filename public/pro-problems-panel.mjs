import {analyzeInWorker} from './pro-worker-client.mjs';
import {supportsProblemSource} from './pro-problems.mjs';

const order={error:0,warning:1,info:2};
const lineCount=(source)=>source===''?[]:source.replace(/\r\n/g,'\n').split('\n');
export function makeLocalPatch(path,base,changed){
  if(!supportsProblemSource(path)||typeof base!=='string'||typeof changed!=='string'||base===changed||/[\t\r\n]/.test(path))return '';
  const old=base.endsWith('\n'),safe=changed.endsWith('\n'),a=lineCount(base),b=lineCount(changed);
  if(old)a.pop();if(safe)b.pop();
  const oldRows=a.map(line=>line.endsWith('\r')?line.slice(0,-1):line),newRows=b.map(line=>line.endsWith('\r')?line.slice(0,-1):line);
  let leading=0,suffix=0;
  while(leading<oldRows.length&&leading<newRows.length&&oldRows[leading]===newRows[leading]&&
       !(leading===oldRows.length-1&&leading===newRows.length-1&&old!==safe))leading++;
  while(suffix<oldRows.length-leading&&suffix<newRows.length-leading&&oldRows.at(-1-suffix)===newRows.at(-1-suffix)&&!(suffix===0&&old!==safe))suffix++;
  const begin=Math.max(0,leading-3),beforeEnd=oldRows.length-Math.max(0,suffix-3),afterEnd=newRows.length-Math.max(0,suffix-3);
  const headerPath=path;
  const out=['--- a/'+headerPath,'+++ b/'+headerPath,'@@ -'+(beforeEnd===begin?begin:begin+1)+','+(beforeEnd-begin)+' +'+(afterEnd===begin?begin:begin+1)+','+(afterEnd-begin)+' @@'];
  const block=(mark,rows,first,last,eol)=>{
    for(let i=first;i<last;i++){
      out.push(mark+rows[i]);
      if(i===rows.length-1&&!eol)out.push('\\ No newline at end of file');
    }
  };
  block(' ',oldRows,begin,leading,old);
  block('-',oldRows,leading,oldRows.length-suffix,old);
  block('+',newRows,leading,newRows.length-suffix,safe);
  block(' ',oldRows,oldRows.length-suffix,beforeEnd,old);
  return out.join('\n')+'\n';
}

export async function inspectProblems(paths,sources){
  if(!sources.length)return {problems:[],scanned:0,eligible:0,skipped:0,checked:[]};
  const raw=await analyzeInWorker('problems',{paths,sources});
  const hidden=sources.filter(x=>x.redacted).map(file=>({
    id:file.path+':hidden',path:file.path,line:null,column:null,code:'credential.redacted',
    severity:'warning',message:'A possible credential was hidden. This file was not scanned for syntax.',fix:null
  }));
  return {...raw,problems:[...raw.problems,...hidden]};
}
export function renderProblems(page,c){
  const {element:e,button,dropdown,active,open,scan}=c;
  const shell=e('section','','pro-problems'),status=e('p','','pro-problem-status'),output=e('div','','analytics-output');
  status.setAttribute('role','status');
  let filter='all',report=c.current(),selection=0;
  const heading=e('div','','pro-problem-bar');
  const start=button('Scan this revision',async()=>{
    start.disabled=true;status.textContent='Reading authenticated revision evidence…';
    try{
      report=await scan((done,total)=>{if(active())status.textContent='Reading pinned files '+done+'/'+total+'…';});
      if(active())draw();
    }catch{if(active())status.textContent='Could not finish the bounded scan. Try again.';}
    finally{if(active())start.disabled=false;}
  });
  const chooser=dropdown('File health',[
    ['all','All findings'],['error','Errors'],['warning','Warnings'],['info','Info'],['healthy','Checked without findings']
  ],'all',value=>{filter=value;draw();});
  heading.append(start,chooser);shell.append(heading,status,output);page.append(shell);
  const detail=e('section','','pro-problem-detail');
  const text=t=>e('p',t);
  function copyString(value){
    return navigator.clipboard?.writeText?navigator.clipboard.writeText(value):Promise.reject(Error('Clipboard unavailable.'));
  }
  function download(value,name){
    const url=URL.createObjectURL(new Blob([value],{type:'text/x-diff;charset=utf-8'}));
    const node=e('a');node.href=url;node.download=name;document.body.append(node);node.click();node.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function showIssue(issue){
    selection++;
    detail.hidden=false;detail.replaceChildren(e('h4',issue.code),text(issue.message));
    const coordinate=issue.line?issue.path+':'+issue.line+':'+issue.column:issue.path;
    detail.append(text(coordinate),button(issue.line?'Open exact code location':'Open source',()=>open(issue)));
    if(!issue.fix){detail.append(text('No safe automatic fix is available for this finding.'));return;}
    const response=e('p');response.setAttribute('role','status');const clicked=selection;
    const preview=button('Apply preview',async()=>{
      preview.disabled=true;
      try{
        const file=await c.read(issue.path);
        if(!active()||selection!==clicked)return;
        if(file.redacted)throw Error();
        const result=await analyzeInWorker('previewProblem',{content:file.content,problem:issue});
        if(!active()||selection!==clicked)return;
        if(!result.ok)throw Error();
        const patch=makeLocalPatch(issue.path,file.content,result.content);
        if(!patch)throw Error();
        response.textContent='Validated: the changed file parses. No repository changes were made.';
        const code=e('pre',patch,'source pro-fix-patch');code.tabIndex=0;
        detail.append(code,button('Copy fixed code',()=>{void copyString(result.content).then(()=>{if(active())response.textContent='Copied the validated fixed code.';},()=>{if(active())response.textContent='Clipboard unavailable. Use Download patch.';});}),
          button('Download .patch file',()=>download(patch,'visualizer-fix.patch')));
      }catch{if(active()&&selection===clicked)response.textContent='This fix no longer applies or could not be validated.';}
    });
    detail.append(preview,response);
  }
  function draw(){
    output.replaceChildren();detail.hidden=true;selection++;
    if(!report){status.textContent='Scan supported JavaScript and JSON from the selected commit. Unchecked files are not marked clean.';return;}
    const counted=report.problems.length,pathCounts=new Set(report.problems.map(p=>p.path));
    const clean=report.checked.filter(path=>!pathCounts.has(path));
    status.textContent=counted+' findings · '+report.added+' new · '+report.resolved+' resolved · '+clean.length+' checked without findings · '+report.scanned+'/'+report.eligible+' supported files checked.'+
      (report.partial?' Partial evidence.':'');
    const list=e('ul','','rows pro-problem-list');output.append(list,detail);
    const issues=report.problems.filter(x=>filter==='all'||filter===x.severity).sort((a,b)=>(order[a.severity]??3)-(order[b.severity]??3)||a.path.localeCompare(b.path));
    const rows=filter==='healthy'?clean.map(path=>({path,severity:'healthy',message:'No finding from the supported checks'})):issues;
    if(!rows.length)list.append(e('li','No matching results.','pro-problem-empty'));
    let count=0;
    const more=button('Show more findings',append);
    function append(){
      for(const item of rows.slice(count,count+30)){
        const row=e('li'),action=button('',()=>item.severity==='healthy'?open(item):showIssue(item),'row pro-problem-row');
        const badge=e('small',item.severity,'pro-problem-badge');badge.dataset.severity=item.severity;
        action.append(badge,e('b',item.path+(item.line?':'+item.line+':'+item.column:'')),e('small',item.message));
        row.append(action);list.append(row);
      }
      count+=30;more.hidden=count>=rows.length;
    }
    output.append(more);append();
  }
  c.subscribe?.(next=>{if(active()){report=next;draw();}});
  draw();
}
