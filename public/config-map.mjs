const JS = /\.(?:[cm]?[jt]s|[jt]sx)$/i, PY = /\.pyw?$/i;
const IGNORE = /(?:^|\/)(?:node_modules|vendor|dist|build|target|coverage|\.next|\.venv|venv|examples?|samples?|fixtures?|docs?)(?:\/|$)/i;
const ENV_PATH = /(?:^|\/)(?:\.env(?:[.-].*)?|.*\.env(?:[.-].*)?)$/i;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_SOURCE = 262144, MAX_TOTAL = 3960000, MAX_PATHS = 25000;
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;

export function supportsConfigSource(path) {
  return typeof path === 'string' && (JS.test(path) || PY.test(path)) &&
    !ENV_PATH.test(path) && !IGNORE.test(path) && !/\.d\.[cm]?ts$/i.test(path) &&
    !/(?:^|\/)(?:example|sample|fixture)[.-]/i.test(path);
}

const safePath = path => typeof path === 'string' && path.length <= 1024 &&
  !/[\u0000-\u001f\u007f\\]/.test(path) && path.split('/').every(x=>x && x!=='.' && x!=='..');

function kind(path) {
  if (IGNORE.test(path)) return null;
  if (ENV_PATH.test(path)) return 'Environment file';
  const base = path.split('/').at(-1);
  if (/^(?:package\.json|pyproject\.toml|Cargo\.toml|go\.(?:mod|work)|Gemfile|composer\.json|requirements[^/]*\.txt|pnpm-workspace\.yaml)$/i.test(base)) return 'Project manifest';
  if (/^(?:Dockerfile(?:\..+)?|(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml)$/i.test(base) || /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(path)) return 'Infrastructure';
  if (/^(?:\.?[\w-]+rc(?:\.[a-z]+)?|[\w.-]+\.config\.[a-z]+|(?:ts|js)config(?:\.[\w-]+)?\.json|(?:config|settings|application)(?:[.-][\w-]+)*\.(?:json|jsonc|ya?ml|toml|ini|cfg|properties|[cm]?[jt]s|py))$/i.test(base) ||
      /(?:^|\/)(?:config|settings)\/[^/]+\.(?:json|jsonc|ya?ml|toml|ini|cfg|properties|[cm]?[jt]s|py)$/i.test(path)) return 'Configuration';
  return null;
}

function tokenize(text, py) {
  const out=[]; let i=0, line=1;
  const word=/[A-Za-z_$][A-Za-z0-9_$]*/y;
  while(i<text.length) {
    const c=text[i], next=text[i+1];
    if(c==='\n'){line++;i++;continue;}
    if(/\s/.test(c)){i++;continue;}
    if((py&&c==='#')||(!py&&c==='/'&&next==='/')||(i===0&&c==='#'&&next==='!')){
      while(i<text.length&&text[i]!=='\n')i++;
      continue;
    }
    if(!py&&c==='/'&&next==='*'){
      const end=text.indexOf('*/',i+2);
      const piece=text.slice(i,end<0?text.length:end+2);
      line+=(piece.match(/\n/g)??[]).length;
      i=end<0?text.length:end+2;continue;
    }
    if(c==='"'||c==="'"||(!py&&c.charCodeAt(0)===96)){
      const startLine=line, triple=py&&text.startsWith(c.repeat(3),i), q=triple?c.repeat(3):c;
      const start=i+q.length;
      let j=start, escaped=false, interpolation=false;
      while(j<text.length&&!text.startsWith(q,j)){
        if(text[j]==='\\'){escaped=true;if(text[j+1]==='\n')line++;j+=2;continue;}
        if(text[j]==='\n')line++;
        if(c.charCodeAt(0)===96&&text.startsWith('\${',j))interpolation=true;
        j++;
      }
      if(interpolation)break; // Nested JS template expressions are outside this scanner.
      out.push({type:!escaped&&!triple&&j<text.length&&line===startLine?'string':'opaque',value:!escaped&&!triple&&j<text.length&&line===startLine?text.slice(start,j):'',line:startLine});
      i=j+q.length;continue;
    }
    if(!py&&c==='/'&&(!out.length||/^(?:[=(:,;!?{}]|return|throw|case|=>|&&|\|\|)$/.test(out.at(-1).value))){
      let j=i+1,inClass=false;
      for(;j<text.length&&text[j]!=='\n';j++){
        if(text[j]==='\\'){j++;continue;}
        if(text[j]==='[')inClass=true;
        else if(text[j]===']')inClass=false;
        else if(text[j]==='/'&&!inClass)break;
      }
      if(j<text.length&&text[j]==='/'){
        do{j++;}while(/[a-z]/i.test(text[j]??''));
        out.push({type:'opaque',value:'',line});i=j;continue;
      }
    }
    word.lastIndex=i;
    const match=word.exec(text);
    if(match){out.push({type:'word',value:match[0],line});i=word.lastIndex;continue;}
    const two=text.slice(i,i+2);
    const value=['?.','=>','&&','||'].includes(two)?two:c;
    out.push({type:'symbol',value,line});i+=value.length;
  }
  return {tokens:out,partial:i<text.length};
}
function inspect(source, path) {
  const py=PY.test(path), {tokens,partial}=tokenize(source,py);
  const vars=new Set(),resources=new Set();
  const v=i=>tokens[i]?.value, t=i=>tokens[i]?.type;
  const member=i=>['.','?.'].includes(v(i));
  const plain=i=>t(i)==='word'&&!member(i-1);
  const literal=i=>t(i)==='string'?v(i):null;
  const add=name=>{if(typeof name==='string'&&ENV_NAME.test(name))vars.add(name);};
  const getter=i=>{if(v(i)==='('&&[',',')'].includes(v(i+2)))add(literal(i+1));};
  function property(i){
    if(member(i)&&t(i+1)==='word')add(v(i+1));
    else if(v(i)==='['&&v(i+2)===']')add(literal(i+1));
    else if(v(i)==='?.'&&v(i+1)==='['&&v(i+3)===']')add(literal(i+2));
  }
  const pythonOs=new Set(['os']),pythonGet=new Set(),pythonEnviron=new Set();
  if(py)for(let i=0;i<tokens.length;i++){
    if(plain(i)&&v(i)==='import'&&v(i-1)!=='os'&&v(i+1)==='os'&&v(i+2)==='as'&&t(i+3)==='word')pythonOs.add(v(i+3));
    if(plain(i)&&v(i)==='from'&&v(i+1)==='os'&&v(i+2)==='import'){
      let j=i+3, grouped=v(j)==='(';
      if(grouped)j++;
      for(;j<Math.min(tokens.length,i+50);j++){
        if(!grouped&&tokens[j].line!==tokens[i].line)break;
        if([';',')'].includes(v(j)))break;
        if(['getenv','environ'].includes(v(j))){
          const key=v(j), alias=v(j+1)==='as'&&t(j+2)==='word'?v(j+2):key;
          (key==='getenv'?pythonGet:pythonEnviron).add(alias);
          if(alias!==key)j+=2;
        }
      }
    }
  }
  for(let i=0;i<tokens.length;i++){
    const token=v(i);
    if(plain(i)){
      if(!py){
        if(['process','Bun'].includes(token)&&member(i+1)&&v(i+2)==='env')property(i+3);
        if(token==='import'&&v(i+1)==='.'&&v(i+2)==='meta'&&member(i+3)&&v(i+4)==='env')property(i+5);
        if(token==='Deno'&&member(i+1)&&v(i+2)==='env'&&member(i+3)&&v(i+4)==='get')getter(i+5);
      }else{
        if(pythonOs.has(token)&&member(i+1)&&v(i+2)==='getenv')getter(i+3);
        if(pythonGet.has(token))getter(i+1);
        const env=pythonOs.has(token)&&member(i+1)&&v(i+2)==='environ'?i+3:pythonEnviron.has(token)?i+1:-1;
        if(env>=0){
          if(member(env)&&['get','setdefault','pop'].includes(v(env+1)))getter(env+2);
          else if(v(env)==='['&&v(env+2)===']')add(literal(env+1));
        }
      }
    }
    const resourceCall=py?['open','Path','load_dotenv','read_text','read_bytes'].includes(token):
      ['readFile','readFileSync','open','openSync','file','URL'].includes(token);
    if(t(i)==='word'&&resourceCall&&v(i+1)==='('&&literal(i+2)&&[',',')'].includes(v(i+3))){
      if(token==='URL'&&(v(i-1)!=='new'||v(i+3)!==','||v(i+4)!=='import'||v(i+5)!=='.'||v(i+6)!=='meta'||v(i+7)!=='.'||v(i+8)!=='url'))continue;
      resources.add(literal(i+2));
    }
  }
  return {vars,resources,partial};
}
function resolveLiteral(ref,from,files) {
  if(typeof ref!=='string'||!ref||ref.length>1024||/[\\?#\u0000-\u001f]/.test(ref)||
    ref.startsWith('/')||/^[a-z]+:/i.test(ref))return null;
  const relative=ref.startsWith('./')||ref.startsWith('../');
  const segments=relative?from.split('/').slice(0,-1):[];
  for(const part of ref.split('/')){
    if(part==='.')continue;
    if(!part)return null;
    if(part==='..'){if(!segments.length)return null;segments.pop();}
    else segments.push(part);
  }
  const path=segments.join('/');
  return files.has(path)?path:null;
}

// Uses path names and sampled source syntax only. Config files and values are
// never read by this model. Dynamic expressions and aliases may be missed.
export function buildConfigMap(paths, sources, edges=[]) {
  const all=new Set();
  let partial=false;
  for(const path of paths??[]){
    if(all.size>=MAX_PATHS){partial=true;break;}
    if(safePath(path))all.add(path);
  }
  const files=new Map(), vars=new Map(), known=new Set();
  let eligible=0, total=0;
  for(const path of all){
    if(supportsConfigSource(path))eligible++;
    const type=kind(path);if(type)files.set(path,{path,kind:type,modules:new Set()});
  }
  const add=(target,key,path)=>{if(!target.has(key))target.set(key,new Set());target.get(key).add(path);};
  for(const row of sources??[]){
    if(!all.has(row?.path)||!supportsConfigSource(row.path)||known.has(row.path))continue;
    if(typeof row.content!=='string'||row.content.length>MAX_SOURCE||total+row.content.length>MAX_TOTAL){partial=true;continue;}
    known.add(row.path);total+=row.content.length;
    const findings=inspect(row.content,row.path);
    partial||=findings.partial;
    for(const name of findings.vars)add(vars,name,row.path);
    for(const path of findings.resources){
      const found=resolveLiteral(path,row.path,files);
      if(found)files.get(found).modules.add(row.path);
    }
  }
  for(const edge of edges??[]){
    if(edge?.static!==true||!known.has(edge.from)||!files.has(edge.to)||edge.from===edge.to)continue;
    files.get(edge.to).modules.add(edge.from);
  }
  return {
    variables:[...vars].sort(([a],[b])=>cmp(a,b)).map(([name,modules])=>({name,modules:[...modules].sort(cmp)})),
    files:[...files.values()].sort((a,b)=>cmp(a.path,b.path)).map(row=>({...row,modules:[...row.modules].sort(cmp)})),
    examined:known.size,eligible,partial:partial||known.size<eligible
  };
}
