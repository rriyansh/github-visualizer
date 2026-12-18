import {parse} from './acorn.mjs';

const JS = /\.(?:cjs|mjs|js)$/i;
const FN = new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);
const NEST = new Set(['IfStatement','ForStatement','ForInStatement','ForOfStatement','WhileStatement','DoWhileStatement','SwitchStatement','TryStatement','CatchClause','ConditionalExpression']);
const BLOCK = new Set(['BlockStatement','ForStatement','ForInStatement','ForOfStatement','SwitchStatement','CatchClause','StaticBlock']);
const MAX_FILES=60, MAX_FILE=160_000, MAX_TOTAL=2_400_000, MAX_NODES=180_000, MAX_OUTPUT=4500;

/** @param {unknown} p */
export const supportsCallGraphSource=p=>typeof p==='string'&&JS.test(p)&&p.length<=1024&&
  !/[\u0000-\u001f\\]/.test(p)&&p.split('/').every(s=>s&&s!=='.'&&s!=='..');

/** Return binding IDs only; computed pattern keys/default expressions are references instead. */
function names(pattern) {
  const ids=[], work=[pattern];
  while(work.length) {
    const n=work.pop(); if(!n)continue;
    if(n.type==='Identifier')ids.push(n);
    else if(n.type==='RestElement')work.push(n.argument);
    else if(n.type==='AssignmentPattern')work.push(n.left);
    else if(n.type==='ArrayPattern')work.push(...n.elements.slice().reverse());
    else if(n.type==='ObjectPattern')for(let i=n.properties.length-1;i>=0;i--){
      const prop=n.properties[i];work.push(prop.type==='RestElement'?prop.argument:prop.value);
    }
  }
  return ids;
}
function children(node) {
  const out=[];
  for(const key of Object.keys(node)) {
    const value=node[key];
    if(Array.isArray(value))for(const x of value)if(typeof x?.type==='string')out.push([x,key]);
    if(typeof value?.type==='string')out.push([value,key]);
  }
  return out;
}
function scope(up=null, fn=false){return {up,fn,bindings:new Map()};}
function lookup(frame,name){for(let at=frame;at;at=at.up)if(at.bindings.has(name))return at.bindings.get(name);return null;}
function functionScope(frame){while(frame.up&&!frame.fn)frame=frame.up;return frame;}
function propertyName(n){return n?.type==='Identifier'?n.name:n?.type==='Literal'&&typeof n.value==='string'?n.value:null;}
function relative(path,specifier,files){
  if(!/^\.\.?\//.test(specifier)||specifier.length>1024||/[?#\\]/.test(specifier))return null;
  const parts=path.split('/').slice(0,-1);
  for(const p of specifier.split('/')){
    if(!p||p==='.')continue;
    if(p==='..'){if(!parts.length)return null;parts.pop();}
    else parts.push(p);
  }
  const stem=parts.join('/');
  if(files.has(stem))return stem;
  const found=['.js','.mjs','.cjs','/index.js','/index.mjs','/index.cjs'].map(ext=>stem+ext).filter(p=>files.has(p));
  return found.length===1?found[0]:null;
}

function parseSource(source,path){
  const options={ecmaVersion:'latest',locations:true,sourceType:path.endsWith('.cjs')?'commonjs':'module'};
  try{return parse(source,options);}
  catch(error){
    if(options.sourceType!=='module'||path.endsWith('.mjs')||!(error instanceof SyntaxError))throw error;
    return parse(source,{...options,sourceType:'commonjs'});
  }
}
function inspect(tree,path,budget){
  const root=scope(null,true), bindings=new WeakSet(), refs=[], writes=[], calls=[], exports=new Map(), functions=[];
  const records=new WeakMap(), exportDecl=[];
  let dynamic=false, truncated=false;
  const todo=[{n:tree,frame:root,owner:null,depth:0,parent:null,key:''}];
  function bind(frame,node,extra={}){
    if(!node)return;
    bindings.add(node);
    const name=node.name,prev=frame.bindings.get(name);
    if(prev){
      // Duplicate var/declaration/parameter aliases may be reassigned at runtime;
      // don't invent a corresponding lexical callee.
      prev.dynamic=true;
      return prev;
    }
    const b={name,used:false,dynamic:false,...extra};frame.bindings.set(name,b);return b;
  }
  const visitName=({parent,key,n,frame})=>{
    if(bindings.has(n)||!parent)return;
    if((key==='key'&&!parent.computed)||((parent.type==='MemberExpression'||parent.type==='OptionalMemberExpression')&&key==='property'&&!parent.computed)||
      key==='label'||parent.type==='MetaProperty'||(parent.type.startsWith('Import')&&parent.type!=='ImportExpression')||
      ((parent.type==='ExportSpecifier')&&(key!=='local')))return;
    refs.push([frame,n.name]);
  };
  while(todo.length){
    if(budget.remaining--<=0){truncated=true;break;}
    const item=todo.pop(), {n,parent,key}=item;
    let {frame,owner,depth}=item;
    const type=n.type;
    if(type==='WithStatement'||(type==='CallExpression'&&n.callee?.type==='Identifier'&&n.callee.name==='eval'))dynamic=true;
    if(FN.has(type)){
      const name=n.id?.name??(parent?.type==='VariableDeclarator'&&parent.id?.type==='Identifier'?parent.id.name:null)??
        (['Property','MethodDefinition','PropertyDefinition'].includes(parent?.type)&&!parent.computed?propertyName(parent.key):null)??
        (parent?.type==='ExportDefaultDeclaration'?'default':'(anonymous)');
      const row={id:path+':'+n.start,path,name,line:n.loc.start.line,endLine:n.loc.end.line,maxNesting:0,unusedParameters:[],nodes:[]};
      const info={row,params:[]};
      functions.push(info);records.set(n,info);
      if(type==='FunctionDeclaration'&&n.id)bind(frame,n.id,{target:info});
      if(parent?.type==='ExportDefaultDeclaration')exports.set('default',n.id?{binding:lookup(frame,n.id.name)}:{target:info});
      frame=scope(frame,true);owner=info;depth=0;
      if(type==='FunctionExpression'&&n.id)bind(frame,n.id,{target:info});
      for(const param of n.params)for(const id of names(param))info.params.push(bind(frame,id));
      // Function bodies do not need an extra frame to resolve parameter shadowing.
    } else if(BLOCK.has(type)&&!(type==='BlockStatement'&&FN.has(parent?.type))) {
      frame=scope(frame);
      if(type==='CatchClause')for(const id of names(n.param))bind(frame,id);
    } else if(['ClassDeclaration','ClassExpression'].includes(type)) {
      if(type==='ClassDeclaration'&&n.id)bind(frame,n.id);
      frame=scope(frame);
      if(type==='ClassExpression'&&n.id)bind(frame,n.id);
    }
    if(type==='VariableDeclaration'){
      const targetScope=n.kind==='var'?functionScope(frame):frame;
      for(const decl of n.declarations)for(const id of names(decl.id)){
        const initializer=n.kind==='const'&&decl.id===id&&FN.has(decl.init?.type)?decl.init:null;
        bind(targetScope,id,{initializer});
      }
    }
    if(type==='ImportDeclaration')for(const spec of n.specifiers){
      const remote=spec.type==='ImportDefaultSpecifier'?'default':spec.type==='ImportNamespaceSpecifier'?'*':propertyName(spec.imported);
      bind(root,spec.local,{imported:{path:n.source.value,name:remote}});
    }
    if(type==='ExportNamedDeclaration'&&!n.source){
      if(n.declaration?.type==='FunctionDeclaration')exportDecl.push([n.declaration.id.name,n.declaration.id.name]);
      if(n.declaration?.type==='VariableDeclaration')for(const d of n.declaration.declarations)
        for(const id of names(d.id))exportDecl.push([id.name,id.name]);
      for(const spec of n.specifiers)exportDecl.push([propertyName(spec.exported),propertyName(spec.local)]);
    }
    if(type==='ExportDefaultDeclaration'&&n.declaration?.type==='Identifier')exportDecl.push(['default',n.declaration.name]);
    if(type==='Identifier'){
      visitName({...item,frame});
      continue;
    }
    if(type==='AssignmentExpression'||type==='UpdateExpression'||((type==='ForInStatement'||type==='ForOfStatement')&&n.left.type!=='VariableDeclaration'))
      for(const id of names(n.left??n.argument))writes.push([frame,id.name]);
    if(owner) {
      if(NEST.has(type))depth++;
      owner.row.maxNesting=Math.max(owner.row.maxNesting,depth);
      if(owner.row.nodes.length<96&&functions.length<=80)owner.row.nodes.push({type,line:n.loc.start.line,depth});
      if(type==='CallExpression'||type==='NewExpression')calls.push({owner,callee:n.callee,frame,line:n.loc.start.line,column:n.loc.start.column+1});
    }
    const next=children(n);
    for(let i=next.length-1;i>=0;i--){const [x,k]=next[i];todo.push({n:x,key:k,parent:n,frame,owner,depth});}
  }
  if(truncated)return {functions:[],calls:[],exports:new Map(),truncated:true};
  for(const [frame,name] of writes){const b=lookup(frame,name);if(b)b.dynamic=true;}
  for(const [frame,name] of refs){const b=lookup(frame,name);if(b)b.used=true;}
  for(const info of functions)if(!dynamic)info.row.unusedParameters=[...new Set(info.params.filter(p=>p&&!p.used&&!p.dynamic).map(p=>p.name))];
  for(const [out,local] of exportDecl)if(out&&local)exports.set(out,{binding:lookup(root,local)});
  return {functions,calls,exports,records,dynamic,truncated};
}

/**
 * Analyze syntactically resolved JavaScript calls without evaluating repository code.
 * Dynamic dispatch, JSX/TS, package imports, and unsupported or unsampled files are not guessed.
 * @param {string[]} paths
 * @param {{path:string, content:string}[]} sources
 */
export function analyzeCallGraph(paths,sources){
  const files=new Set((Array.isArray(paths)?paths:[]).slice(0,25_000).filter(supportsCallGraphSource));
  const units=new Map(), errors=[], unsupported=new Set(), attempted=new Set(), budget={remaining:MAX_NODES};
  let consumed=0, limited=false;
  for(const row of (Array.isArray(sources)?sources:[]).slice(0,MAX_FILES*2)){
    const {path,content}=row??{};
    if(!supportsCallGraphSource(path)||!files.has(path)||attempted.has(path))continue;
    attempted.add(path);
    if(typeof content!=='string'||content.length>MAX_FILE){unsupported.add(path);continue;}
    if(consumed+content.length>MAX_TOTAL||units.size>=MAX_FILES||budget.remaining<=0){limited=true;break;}
    consumed+=content.length;
    try{
      const unit=inspect(parseSource(content,path),path,budget);
      if(unit.truncated){limited=true;break;}
      units.set(path,unit);
    }catch(err){
      // Do not include source snippets or exception text in diagnostics.
      errors.push({path,line:Number.isSafeInteger(err?.loc?.line)?err.loc.line:null});
    }
  }
  const direct=(unit,binding)=>binding&&!binding.dynamic?(binding.target??(binding.initializer?unit.records.get(binding.initializer):null)):null;
  const exported=(path,imported,property=imported.name)=>{
    const remote=relative(path,imported.path,files), unit=remote&&units.get(remote);
    if(!unit||unit.dynamic)return null;
    const e=unit.exports.get(property);
    return e?.target??direct(unit,e?.binding);
  };
  const functions=[],calls=[],seen=new Set();
  let unresolved=0, scannedFunctions=0;
  for(const [path,unit] of units){
    scannedFunctions+=unit.functions.length;
    for(const {row} of unit.functions)if(functions.length<MAX_OUTPUT)functions.push(row);
    for(const {owner,callee,frame,line,column} of unit.calls){
      let target=null;
      if(!unit.dynamic&&callee.type==='Identifier'){
        const binding=lookup(frame,callee.name);
        if(binding?.imported?.name!=='*')target=direct(unit,binding)??(binding?.imported&&!binding.dynamic?exported(path,binding.imported):null);
      }
      if(!unit.dynamic&&callee.type==='MemberExpression'&&callee.object.type==='Identifier'){
        const binding=lookup(frame,callee.object.name);
        const member=callee.computed?(callee.property.type==='Literal'?propertyName(callee.property):null):propertyName(callee.property);
        if(member&&binding?.imported?.name==='*'&&!binding.dynamic)target=exported(path,binding.imported,member);
      }
      if(!target){unresolved++;continue;}
      const key=JSON.stringify([owner.row.id,target.row.id,line,column]);
      if(seen.has(key))continue;
      if(calls.length>=MAX_OUTPUT){limited=true;continue;}
      seen.add(key);calls.push({from:owner.row.id,to:target.row.id,line,column});
    }
  }
  const ids=new Set(functions.map(row=>row.id));
  return {functions,calls:calls.filter(e=>ids.has(e.from)&&ids.has(e.to)),scanned:units.size,eligible:files.size,
    skipped:Math.max(0,files.size-units.size-errors.length),parseErrors:errors,unresolved,
    truncated:limited||scannedFunctions>functions.length||(paths?.length??0)>25_000};
}
