import {parse} from './acorn.mjs';

const JS=/\.(?:js|mjs|cjs)$/i, JSON_FILE=/\.json$/i;
const MAX_CHARS=150_000, MAX_TOTAL=2_000_000, MAX_FILES=60, MAX_REPORT=600;
const hex=/^[0-9a-f]{4}$/i;
const number=/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const whitespace=/[ \t\r\n]*/y;

export const supportsProblemSource=path=>typeof path==='string'&&path.length<=1024&&
  !/[\u0000-\u001f\\]/.test(path)&&path.split('/').every(part=>part&&part!=='.'&&part!=='..')&&
  (JS.test(path)||JSON_FILE.test(path));

function formatLocation(source){
  const starts=[0];
  for(let i=0;i<source.length;i++){
    const c=source.charCodeAt(i);
    if(c===13&&source.charCodeAt(i+1)===10){starts.push(i+2);i++;}
    else if(c===10||c===13||c===0x2028||c===0x2029)starts.push(i+1);
  }
  return off=>{
    let lo=0,hi=starts.length;
    while(lo+1<hi){const mid=(lo+hi)>>1;if(starts[mid]<=off)lo=mid;else hi=mid;}
    return {line:lo+1,column:off-starts[lo]+1};
  };
}

function jsonSource(source,report){
  let at=0, root=false, failed=false;
  const stack=[];
  const fail=(start,message='Invalid JSON syntax.')=>{report('json.syntax','error',start,start+1,message);failed=true;};
  function valueString(){
    const start=at++;
    for(;at<source.length;at++){
      const c=source.charCodeAt(at);
      if(c===34){at++;return {start,key:JSON.parse(source.slice(start,at))};}
      if(c<32){fail(at,'JSON strings cannot contain unescaped control characters.');return null;}
      if(c===92){
        at++;
        const escaped=source[at];
        if(escaped==='u'){
          if(!hex.test(source.slice(at+1,at+5))){fail(at,'Invalid Unicode escape in JSON string.');return null;}
          at+=4;
        }else if(!escaped||!'"\\/bfnrt'.includes(escaped)){
          fail(at,'Invalid escape in JSON string.');return null;
        }
      }
    }
    fail(at,'Unterminated JSON string.');return null;
  }
  function token(){
    whitespace.lastIndex=at;at+=whitespace.exec(source)[0].length;
    const start=at,c=source[at];
    if(!c)return {type:'eof',start};
    if('{}[],:'.includes(c)){at++;return {type:c,start};}
    if(c==='"'){const result=valueString();return result&&{type:'string',...result};}
    for(const keyword of ['true','false','null']){
      if(source.startsWith(keyword,at)){at+=keyword.length;return {type:'scalar',start};}
    }
    number.lastIndex=at;const match=number.exec(source);
    if(match){at+=match[0].length;return {type:'scalar',start};}
    fail(at,'Unexpected character in JSON.');return null;
  }
  function startValue(t){
    if(t.type==='{'||t.type==='['){
      if(stack.length>=512){report('json.depth','warning',t.start,t.start+1,'JSON nesting exceeds the scanner limit.');failed=true;return;}
      stack.push({type:t.type,state:t.type==='{'?'key':'value',keys:t.type==='{'?new Set():null,afterComma:-1,items:0});
    }else if(t.type!=='string'&&t.type!=='scalar'){fail(t.start,'Expected a JSON value.');}
  }
  while(!failed){
    const t=token();
    if(!t||failed)return;
    const f=stack.at(-1);
    if(!f){
      if(t.type==='eof'){
        if(!root)fail(t.start,'Expected a JSON value.');
        return;
      }
      if(root){fail(t.start,'Unexpected content after the JSON document.');return;}
      root=true;startValue(t);continue;
    }
    if(t.type==='eof'){fail(t.start,'Unexpected end of the JSON document.');return;}
    const closer=f.type==='{'?'}':']';
    if(t.type===closer&&(f.state==='comma'||(f.state===(f.type==='{'?'key':'value')&&(f.afterComma>=0||!f.items)))){
      if(f.afterComma>=0)report('json.trailing-comma','error',f.afterComma,f.afterComma+1,'JSON does not allow trailing commas.',
        {start:f.afterComma,end:f.afterComma+1,replacement:'',expected:','});
      stack.pop();continue;
    }
    if(f.state==='comma'){
      if(t.type!==','){fail(t.start,'Expected a comma or the end of the JSON container.');return;}
      f.state=f.type==='{'?'key':'value';f.afterComma=t.start;continue;
    }
    if(f.state==='key'){
      if(t.type!=='string'){fail(t.start,'Expected a quoted JSON object key.');return;}
      if(f.keys.has(t.key))report('json.duplicate-key','warning',t.start,at,'Duplicate JSON key. Parsers may disagree about which value to keep.');
      else f.keys.add(t.key);
      f.state='colon';f.afterComma=-1;continue;
    }
    if(f.state==='colon'){
      if(t.type!==':'){fail(t.start,'Expected a colon after the JSON object key.');return;}
      f.state='value';continue;
    }
    f.items++;f.state='comma';f.afterComma=-1;startValue(t);
  }
}

function jsKey(property){
  const {key,computed}=property;
  if(!computed&&key?.type==='Identifier')return key.name;
  if(key?.type==='Literal'&&['string','number','boolean','bigint'].includes(typeof key.value))return String(key.value);
  if(key?.type==='Literal'&&key.value===null)return 'null';
  return null;
}

const propertyNameForReview=node=>node.computed&&node.property?.type==='Literal'?node.property.value:!node.computed?node.property?.name:null;
function jsSource(source,path,report,known){
  let tree, mode=path.toLowerCase().endsWith('.cjs')?'commonjs':'module';
  try{
    const options={ecmaVersion:'latest',sourceType:mode};
    try{tree=parse(source,options);}
    catch(error){
      if(mode!=='module'||path.toLowerCase().endsWith('.mjs')||!(error instanceof SyntaxError))throw error;
      try{tree=parse(source,{...options,sourceType:'commonjs'});}
      catch{throw error;}
    }
  }catch(error){
    if(error instanceof SyntaxError&&Number.isInteger(error.pos))
      report('js.syntax','error',error.pos,error.pos+1,'JavaScript parser rejected this syntax.');
    else report('js.parser-limit','warning',0,0,'JavaScript exceeded the parser limits. No result is available.');
    return;
  }
  const todo=[tree], budget=95_000;
  for(let visited=0;todo.length;visited++){
    if(visited===budget){report('js.analysis-limit','warning',0,0,'JavaScript exceeds the structural scan limit.');return;}
    const node=todo.pop();
    if(node.type==='ObjectExpression'){
      const keys=new Map();
      for(const property of node.properties){
        if(property.type!=='Property')continue;
        const name=jsKey(property);
        if(name===null||(!property.computed&&!property.shorthand&&!property.method&&property.kind==='init'&&name==='__proto__'))continue;
        const mask=property.kind==='get'?1:property.kind==='set'?2:4, previous=keys.get(name)??0;
        if(previous&&(mask===4||(previous&4)!==0||(previous&mask)!==0))
          report('js.duplicate-key','warning',property.key.start,property.key.end,'A later object property replaces an earlier definition.');
        keys.set(name,mask===4?4:(previous&3)|mask);
      }
    }
    if((node.type==='ImportDeclaration'||node.type==='ExportNamedDeclaration'||node.type==='ExportAllDeclaration')&&
        typeof node.source?.value==='string'&&/^\.\.?\//.test(node.source.value)&&/\.[cm]?js$/i.test(node.source.value)){
      const target=path.split('/').slice(0,-1);
      let relative=true;
      for(const part of node.source.value.split('/')){
        if(!part||part==='.')continue;
        if(part==='..'){if(!target.length){relative=false;break;}target.pop();}
        else target.push(part);
      }
      if(!relative||!known.has(target.join('/')))
        report('js.local-import','warning',node.source.start,node.source.end,'Explicit relative module absent from the imported file list. Verify build-specific resolution.');
    }
    if(node.type==='MemberExpression'&&!node.optional&&node.object?.type==='Literal'&&node.object.value===null)
      report('js.literal-null-access','error',node.object.start,node.end,'Reading a property on literal null throws if this expression is reached.');
    if(node.type==='AssignmentExpression'&&node.left?.type==='MemberExpression'&&
      ['innerHTML','outerHTML'].includes(propertyNameForReview(node.left))&&node.right?.type!=='Literal')
      report('js.dynamic-html','info',node.left.start,node.left.end,'Dynamic HTML assignment. Verify the value is trusted or sanitized.');
    if(node.type==='CatchClause'&&node.body.body.length===0)
      report('js.empty-catch','info',node.start,node.body.end,'Empty catch block. Review whether the failure should be handled.');
    if(node.type==='WithStatement'||(node.type==='CallExpression'&&node.callee?.type==='Identifier'&&node.callee.name==='eval'))
      report('js.dynamic-scope','info',node.start,node.callee?.end??node.start+4,'Dynamic scope or code evaluation. Review this location; the scanner cannot verify runtime behavior.');
    for(const value of Object.values(node)){
      if(Array.isArray(value)){for(let i=value.length-1;i>=0;i--)if(value[i]?.type)todo.push(value[i]);}
      else if(value?.type)todo.push(value);
    }
  }
}

/** @param {string[]} paths @param {{path:string,content:string}[]} sources */
export function scanProblems(paths,sources){
  const known=new Set((Array.isArray(paths)?paths:[]).slice(0,25_000));
  const supported=new Set([...known].filter(supportsProblemSource));
  const seen=new Set(),problems=[];
  let scanned=0, chars=0, truncated=(paths?.length??0)>25_000;
  for(const file of (Array.isArray(sources)?sources:[]).slice(0,MAX_FILES*2)){
    if(!supported.has(file?.path)||seen.has(file.path)||typeof file.content!=='string'||file.content.length>MAX_CHARS||file.redacted)continue;
    if(scanned>=MAX_FILES||chars+file.content.length>MAX_TOTAL){truncated=true;break;}
    const {path,content}=file;
    scanned++;seen.add(path);chars+=content.length;
    const position=formatLocation(content);
    const report=(code,severity,start,end,message,fix=null)=>{
      if(problems.length>=MAX_REPORT){truncated=true;return;}
      const startPos=position(Math.min(content.length,start)), final=position(Math.min(content.length,end));
      problems.push({id:JSON.stringify([path,code,start]),path,...startPos,endLine:final.line,endColumn:final.column,code,severity,message,fix});
    };
    if(JSON_FILE.test(path)){
      if(content.charCodeAt(0)===0xfeff){
        report('json.bom','error',0,1,'Strict JSON does not allow a leading byte-order mark.',
          {start:0,end:1,replacement:'',expected:'\uFEFF'});
      }else jsonSource(content,report);
    }else jsSource(content,path,report,known);
  }
  problems.sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||a.column-b.column||a.code.localeCompare(b.code));
  return {problems,scanned,checked:truncated?[]:[...seen],eligible:supported.size,skipped:supported.size-scanned,truncated};
}

/** Pure patch preview for independently validated strict JSON edits. Never writes source or accepts arbitrary replacement text. */
export function previewProblemFix(content,problem){
  const no=reason=>({ok:false,content,reason});
  if(typeof content!=='string'||content.length>MAX_CHARS||!supportsProblemSource(problem?.path)||!JSON_FILE.test(problem.path))return no('A supported JSON source is required.');
  if(!['json.trailing-comma','json.bom'].includes(problem.code))return no('This finding has no automatic fix.');
  const match=scanProblems([problem.path],[{path:problem.path,content}]).problems.find(p=>p.id===problem.id&&p.code===problem.code);
  const fix=match?.fix;
  if(!fix||problem.fix?.start!==fix.start||problem.fix?.end!==fix.end||problem.fix?.expected!==fix.expected||
    typeof problem.fix?.replacement!=='string'||problem.fix.replacement!==fix.replacement||
    content.slice(fix.start,fix.end)!==fix.expected)return no('This finding is stale. Scan the current file again.');
  const next=content.slice(0,fix.start)+fix.replacement+content.slice(fix.end);
  try{JSON.parse(next);}catch{return no('Other syntax problems remain. No automatic patch was produced.');}
  return {ok:true,content:next};
}
