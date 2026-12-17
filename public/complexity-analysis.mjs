const MAX_SOURCE = 256 * 1024;
const PAIRS = {'(':')','[':']','{':'}'};
const JS_BRANCH = new Set(['if','for','while','case','catch','?','&&','||','??']);
const PY_BRANCH = new Set(['if','elif','for','while','except','case','and','or']);
const REGEX_AFTER = new Set(['(','[','{',',',';',':','=','==','===','!','&&','||','??','?','return','throw','case','=>']);
const CONTROL_PAREN = new Set(['if','for','while','with','switch','catch']);
const NOT_METHOD = new Set(['if','for','while','catch','switch','with','function','new','return','await']);
const nextWord = /^[\p{ID_Start}$_][\p{ID_Continue}$]*/u;

function lex(source, py) {
  const tokens=[], stack=[];
  let pos=0,line=1,lastBreak=-1,complete=true;
  function advance(end) {
    while(pos<end){if(source[pos]==='\n'){line++;lastBreak=pos;}pos++;}
  }
  function emit(value,end,kind='punct') {
    const i=tokens.length, top=stack.at(-1)??-1;
    const token={value,kind,line,col:pos-lastBreak-1,parent:top,match:-1};
    tokens.push(token);
    if(kind==='punct'&&PAIRS[value])stack.push(i);
    else if(kind==='punct'&&/^[)\]}]$/.test(value)){
      if(top<0||PAIRS[tokens[top].value]!==value)return false;
      stack.pop(); tokens[top].match=i; token.match=top; token.parent=stack.at(-1)??-1;
    }
    advance(end);
    return true;
  }
  const word=new RegExp(nextWord.source.slice(1),'uy');
  while(pos<source.length){
    const c=source[pos], next=source[pos+1];
    if(/\s/.test(c)){advance(pos+1);continue;}
    if((!py&&c==='/'&&next==='/')||(py&&c==='#')||(pos===0&&c==='#'&&next==='!')){
      const end=source.indexOf('\n',pos+1);
      advance(end<0?source.length:end); continue;
    }
    if(!py&&c==='/'&&next==='*'){
      const end=source.indexOf('*/',pos+2); if(end<0)return null;
      advance(end+2);continue;
    }
    if(c==='"'||c==="'"||(!py&&c==='\x60')){
      const quote=py&&source.slice(pos,pos+3)===c.repeat(3)?c.repeat(3):c;
      let i=pos+quote.length;
      for(;i<source.length&&!source.startsWith(quote,i);i++){
        if(source[i]==='\\')i++;
        else if(quote.length===1&&c!=='\x60'&&source[i]==='\n')return null;
        else if(c==='\x60'&&source[i]==='$'&&source[i+1]==='{')complete=false;
      }
      if(i>=source.length)return null;
      if(!emit('literal',i+quote.length,'literal'))return null;
      continue;
    }
    const previous=tokens.at(-1);
    const afterControl=previous?.value===')'&&CONTROL_PAREN.has(tokens[previous.match-1]?.value);
    if(!py&&c==='/'&&next!=='='&&(!previous||REGEX_AFTER.has(previous.value)||afterControl)){
      let i=pos+1, charClass=false;
      for(;i<source.length&&source[i]!=='\n';i++){
        const q=source[i];
        if(q==='\\'){i++;continue;}
        if(q==='[')charClass=true;
        else if(q===']')charClass=false;
        else if(q==='/'&&!charClass)break;
      }
      if(source[i]==='/'){
        i++;
        while(/[a-z]/i.test(source[i]??''))i++;
        emit('literal',i,'literal');continue;
      }
    }
    if(!py&&c==='<'&&(next==='/'||(next==='>'&&tokens.at(-1)?.value==='=>')))return null; // JSX is not scanned as JavaScript.
    word.lastIndex=pos;const found=word.exec(source);
    if(found){emit(found[0],word.lastIndex,'word');continue;}
    const multi=py&&c==='-'&&next==='>'?'->':!py&&['=>','&&','||','??','?.','=='].includes(c+next)?c+next:c;
    if(!emit(multi,pos+multi.length))return null;
  }
  if(stack.length)return null;
  return {tokens,complete};
}

function jsFunctions(tokens,typed){
  const spans=new Map();let complete=true,expressionBudget=tokens.length*8;
  const value=i=>tokens[i]?.value;
  const add=(body,end,start)=>{if(end>=body&&(!spans.has(body)||spans.get(body).start>start))spans.set(body,{start,body,end});};
  function bodyAfter(i){
    if(value(i)==='{')return i;
    if(!typed||value(i)!==':')return -1;
    for(let j=i+1;j<tokens.length&&j<i+80;j++){
      if(value(j)==='{')return j;
      if([';','=','}',','].includes(value(j)))break;
      if(tokens[j].match>j)j=tokens[j].match;
    }
    return -1;
  }
  for(let i=0;i<tokens.length;i++){
    const tok=tokens[i];
    if(tok.value==='function'&&value(i-1)!=='.'&&value(i-1)!=='?.'&&value(i+1)!==':'){
      let at=i+1;
      for(;at<Math.min(tokens.length,i+30)&&value(at)!=='('&&![';','{','=','}'].includes(value(at));at++);
      if(value(at)==='('){
        const body=bodyAfter(tokens[at].match+1);
        if(body>=0)add(body,tokens[body].match,i);
        else complete=false;
      }else complete=false;
    }
    if(tok.value==='=>'){
      let prev=i-1;
      if(value(prev)===')')prev=tokens[prev].match;
      if(value(i+1)==='{')add(i+1,tokens[i+1].match,Math.max(0,prev));
      else {
        let end=i+1,j=i+1;
        for(;j<tokens.length&&j<i+4001&&expressionBudget>0;j++,expressionBudget--){
          const t=tokens[j];
          if([';',',',')','}',']'].includes(t.value)||
             (j>i+1&&t.line>tokens[j-1].line&&['return','let','const','function','class','export'].includes(t.value)))break;
          if(t.match>j)j=t.match;
          end=j;
        }
        if(j>=i+4001||expressionBudget<=0){complete=false;continue;}
        add(i+1,Math.min(end,tokens.length-1),Math.max(0,prev));
      }
    }
    if(tok.value==='('&&tokens[i-1]?.kind==='word'&&!NOT_METHOD.has(value(i-1))&&!['.','?.','function'].includes(value(i-2))){
      const body=bodyAfter(tok.match+1);
      // A body immediately after a parameter list distinguishes methods from ordinary calls.
      if(body>=0)add(body,tokens[body].match,i-1);
    }
  }
  return {spans:[...spans.values()],complete};
}
function pythonFunctions(tokens){
  const spans=[];let complete=true;
  const blocks=[];
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i];
    if(t.parent!==-1||(t.match>=0&&t.match<i)||tokens[i-1]?.line===t.line)continue;
    while(blocks.length&&t.col<=blocks.at(-1).col){
      const block=blocks.pop();block.end=i-1;
      if(block.body<=block.end)spans.push(block);else complete=false;
    }
    const def=t.value==='async'&&tokens[i+1]?.value==='def'?i+1:i;
    if(tokens[def]?.value!=='def')continue;
    let j=def+1;
    for(;j<tokens.length;j++){
      const x=tokens[j];
      if(x.value===':'&&x.parent===-1)break;
      if(j>def+1&&x.line>tokens[j-1].line&&x.parent===-1&&tokens[j-1].parent===-1&&x.value!=='->')break;
      if(x.match>j)j=x.match;
    }
    if(tokens[j]?.value===':')blocks.push({start:i,body:j+1,col:t.col});
    else complete=false;
  }
  for(const block of blocks){
    block.end=tokens.length-1;
    if(block.body<=block.end)spans.push(block);else complete=false;
  }
  return {spans,complete};
}
function blank(language,status){
  return {language,status,complete:false,functionCount:0,longestFunction:0,maxBranches:0,score:null,band:null,functions:[]};
}

// Heuristic, not cyclomatic complexity: each decision token or short-circuit operator adds
// one point, and each ten nonblank, noncomment token-bearing lines adds one point.
// A file inherits the highest function score: low <5, medium <10, high <20, very-high >=20.
export function analyzeComplexity(path,source){
  const language=/\.(?:py|pyw)$/i.test(path)?'Python':/\.(?:ts|mts|cts)$/i.test(path)?'TypeScript':/\.(?:js|mjs|cjs)$/i.test(path)?'JavaScript':null;
  if(!language)return blank(null,'unsupported');
  if(typeof source!=='string'||source.length>MAX_SOURCE)return blank(language,'unparsed');
  const py=language==='Python', parsed=lex(source.replace(/\r\n?/g,'\n'),py);
  if(!parsed)return blank(language,'unparsed');
  const {tokens}=parsed;
  const {spans,complete}=py?pythonFunctions(tokens):jsFunctions(tokens,language==='TypeScript');
  if(!spans.length&&(!complete||!parsed.complete))return blank(language,'unparsed');
  spans.sort((a,b)=>a.body-b.body||b.end-a.end);
  // Attribute decisions to the innermost active function. Function size is a line measure.
  const open=[], prefix=[0];
  let p=0;
  for(let i=0;i<tokens.length;i++){
    while(open.length&&open.at(-1).end<i)open.pop();
    while(spans[p]?.body===i){spans[p].branches=0;open.push(spans[p++]);}
    const t=tokens[i], prev=tokens[i-1];
    prefix.push(prefix[i]+Number(t.line!==prev?.line));
    if(!open.length||prev?.value==='.'||prev?.value==='?.')continue;
    const branch=(py?PY_BRANCH:JS_BRANCH).has(t.value);
    const contextual=py&&t.value==='case'&&(prev?.line===t.line||tokens[i+1]?.value==='=');
    const optional=!py&&t.value==='?'&&tokens[i+1]?.value===':';
    if(branch&&!contextual&&!optional)open.at(-1).branches++;
  }
  const functions=spans.map(s=>{
    const lines=prefix[s.end+1]-prefix[s.start]+Number(tokens[s.start]?.line===tokens[s.start-1]?.line);
    return {line:tokens[s.start].line,lines,branches:s.branches,score:s.branches+Math.floor(lines/10)};
  });
  const score=functions.reduce((n,f)=>Math.max(n,f.score),0);
  const band=score<5?'low':score<10?'medium':score<20?'high':'very-high';
  return {language,status:'analyzed',complete:complete&&parsed.complete,functionCount:functions.length,
    longestFunction:functions.reduce((n,f)=>Math.max(n,f.lines),0),
    maxBranches:functions.reduce((n,f)=>Math.max(n,f.branches),0),score,band,functions};
}
