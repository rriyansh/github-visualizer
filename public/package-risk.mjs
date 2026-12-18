const MAX_BYTES=262144, MAX_PACKAGES=15000, MAX_FILES=120;
const npmName=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const pyName=/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i;
const pyVersion=/^v?(?:\d+!)?\d+(?:\.\d+)*(?:[-_.]?(?:a|b|c|rc|alpha|beta|pre|preview)[-_.]?\d*)?(?:(?:-\d+)|(?:[-_.]?(?:post|rev|r)[-_.]?\d*))?(?:[-_.]?dev[-_.]?\d*)?(?:\+[a-z0-9]+(?:[-_.][a-z0-9]+)*)?$/i;
const semver=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const dependencies=['dependencies','devDependencies','optionalDependencies','peerDependencies'];
const contains=(o,k)=>Object.hasOwn(o,k);
const record=o=>o&&typeof o==='object'&&!Array.isArray(o);
const ordered=(a,b)=>a<b?-1:a>b?1:0;
const safePath=path=>typeof path==='string'&&path.length<=2048&&!/[\u0000-\u001f\u007f\\]/.test(path)&&
  path.split('/').every(p=>p&&p!=='.'&&p!=='..');
const directory=path=>path.split('/').slice(0,-1).join('/');
const modulePath=path=>directory(path)||'(root)';
function parseSemver(input){
  if(typeof input!=='string'||input.length>128)return null;
  const match=semver.exec(input);
  if(!match)return null;
  const pre=(match[4]??'').split('.').filter(Boolean);
  return pre.some(x=>/^0\d+$/.test(x))?null:{core:match.slice(1,4),pre};
}
function cmpInteger(a,b){return a.length-b.length||ordered(a,b);}
export function isNewerNpmVersion(current,latest){
  const x=parseSemver(current),y=parseSemver(latest);
  if(!x||!y)return null;
  for(let i=0;i<3;i++){const c=cmpInteger(y.core[i],x.core[i]);if(c)return c>0;}
  if(!x.pre.length||!y.pre.length)return x.pre.length>y.pre.length;
  for(let i=0;i<Math.min(x.pre.length,y.pre.length);i++){
    const a=x.pre[i],b=y.pre[i];if(a===b)continue;
    const num=/^\d+$/;if(num.test(a)&&num.test(b))return cmpInteger(b,a)>0;
    if(num.test(a)!==num.test(b))return num.test(a);
    return ordered(b,a)>0;
  }
  return y.pre.length>x.pre.length;
}
export function isPackageManifest(path){
  return safePath(path)&&!/(?:^|\/)(?:node_modules|vendor|\.git)(?:\/|$)/i.test(path)&&
    /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|requirements(?:[-_.][\w-]+)?\.txt)$/i.test(path);
}
function declared(pkg){
  const entries=new Map();
  for(const key of dependencies)if(record(pkg?.[key]))for(const [name,version] of Object.entries(pkg[key])){
    if(!entries.has(name))entries.set(name,version);
  }
  return entries;
}
function lockIdentity(name,row){
  if(!record(row)||row.link||typeof name!=='string'||name.length>214||!npmName.test(name)||!parseSemver(row.version))return null;
  if(row.name&&row.name!==name)return null; // An alias is not evidence for the requested package.
  if(row.resolved!==undefined){
    if(typeof row.resolved!=='string')return null;
    try{
      const resolved=new URL(row.resolved);
      if(resolved.origin!=='https://registry.npmjs.org'||resolved.username||resolved.password||
         !resolved.pathname.startsWith('/'+name+'/-/'))return null;
    }catch{return null;}
  }else if(row.inBundle)return null; // Bundled files may not have matching registry provenance.
  return row.version;
}
const slotName=slot=>slot.split('/node_modules/').at(-1).replace(/^node_modules\//,'');
const registrySelector=spec=>typeof spec==='string'&&spec.length<=200&&!/[:/@\\#]|^\s*\./.test(spec);
export function collectPackageVersions(sources,{limit=60}={}){
  const max=Number.isSafeInteger(limit)?Math.min(500,Math.max(0,limit)):60;
  const input=Array.isArray(sources)?sources:[], json=new Map(), requirements=[], paths=new Set();
  let invalidManifests=0, unresolved=0, truncated=input.length>MAX_FILES, n=0;
  for(const item of input.slice(0,MAX_FILES)){
    const {path,content}=item??{};
    if(!isPackageManifest(path)||paths.has(path))continue;
    paths.add(path);
    if(typeof content!=='string'||content.length>MAX_BYTES){invalidManifests++;continue;}
    if(/\.txt$/i.test(path)){requirements.push({path,content});continue;}
    try{const value=JSON.parse(content);if(!record(value))throw Error();json.set(path,value);}
    catch{invalidManifests++;}
  }
  const versions=new Map(), locks=[];
  function add(ecosystem,name,version,path,direct,owner=modulePath(path)){
    const key=JSON.stringify([ecosystem,name,version]);
    if(!versions.has(key)){
      if(versions.size>=MAX_PACKAGES){truncated=true;return;}
      versions.set(key,{ecosystem,name,version,manifests:new Set(),modules:new Set(),direct:false});
    }
    const row=versions.get(key);row.manifests.add(path);row.modules.add(owner);row.direct||=direct;
  }
  for(const [path,value] of json){
    if(!/(?:package-lock|npm-shrinkwrap)\.json$/i.test(path))continue;
    const slots=new Map(), roots=new Map(), blocked=new Set();
    if(record(value.packages)){
      for(const [raw,row] of Object.entries(value.packages)){
        if(n++>=MAX_PACKAGES){truncated=true;break;}
        if(raw&&!safePath(raw))continue;
        if(!/(?:^|\/)node_modules\//.test(raw)){if(record(row))roots.set(raw,row);continue;}
        const name=slotName(raw),version=lockIdentity(name,row);
        if(version)slots.set(raw,{name,version});
        else {blocked.add(raw);if(!row?.link)unresolved++;}
      }
    }else if(record(value.dependencies)){
      const stack=[[value.dependencies,'']];
      while(stack.length&&n<MAX_PACKAGES){
        const [children,parent]=stack.pop();
        for(const [name,row] of Object.entries(children)){
          if(n++>=MAX_PACKAGES){truncated=true;break;}
          const slot=(parent?parent+'/':'')+'node_modules/'+name;
          const version=lockIdentity(name,row);
          if(version)slots.set(slot,{name,version});else{blocked.add(slot);unresolved++;}
          if(record(row?.dependencies))stack.push([row.dependencies,slot]);
        }
      }
      if(stack.length)truncated=true;
    }else{invalidManifests++;continue;}
    const base=directory(path);
    locks.push({path,base,slots,roots,blocked});
    for(const [slot,{name,version}] of slots){
      const owner=slot.split(/(?:^|\/)node_modules\//)[0];
      add('npm',name,version,path,false,[base,owner].filter(Boolean).join('/')||'(root)');
    }
  }
  locks.sort((a,b)=>b.base.length-a.base.length||ordered(a.path,b.path));
  const seenConsumers=new Set();
  function consumer(dir,path,pkg){
    const entries=declared(pkg), id=dir;
    if(seenConsumers.has(id))return;
    seenConsumers.add(id);
    const lock=locks.find(l=>!l.base||l.base===dir||dir.startsWith(l.base+'/'));
    for(const [name,spec] of entries){
      if(!npmName.test(name)||name.length>214||!registrySelector(spec)){unresolved++;continue;}
      const owner=dir||'(root)';
      let installed, nonRegistry=false;
      if(lock){
        let relative=dir.slice(lock.base.length).replace(/^\//,'');
        while(true){
          const slot=(relative?relative+'/':'')+'node_modules/'+name;
          installed=lock.slots.get(slot);nonRegistry=lock.blocked.has(slot);
          if(installed||nonRegistry||!relative)break;
          relative=relative.includes('/')?directory(relative):'';
        }
      }
      if(installed){
        add('npm',name,installed.version,lock.path,true,owner);
        add('npm',name,installed.version,path,true,owner);
      }else if(!nonRegistry&&parseSemver(spec))add('npm',name,spec,path,true,owner);
      else unresolved++;
    }
  }
  for(const [path,pkg] of json)if(/(?:^|\/)package\.json$/i.test(path))consumer(directory(path),path,pkg);
  for(const lock of locks)for(const [rel,pkg] of lock.roots){
    const dir=[lock.base,rel].filter(Boolean).join('/');
    consumer(dir,lock.path,pkg);
  }
  for(const {path,content} of requirements){
    for(const line of content.split(/\r?\n/)){
      const spec=line.replace(/\s+#.*$/,'').trim();
      if(!spec||spec.startsWith('#'))continue;
      const parts=/^([a-z0-9._-]+)(?:\[[a-z0-9,._ -]+\])?\s*==\s*([^;\s]+)(?:\s*;[^\\]+)?$/i.exec(spec);
      if(!parts||parts[1].length>214||parts[2].length>128||!pyName.test(parts[1])||!pyVersion.test(parts[2])){unresolved++;continue;}
      add('PyPI',parts[1].toLowerCase().replace(/[-_.]+/g,'-'),parts[2],path,true);
    }
  }
  const all=[...versions.values()].sort((a,b)=>Number(b.direct)-Number(a.direct)||
    ordered(a.ecosystem,b.ecosystem)||ordered(a.name,b.name)||ordered(a.version,b.version));
  const packages=all.slice(0,max).map(row=>({...row,manifests:[...row.manifests].sort(ordered),modules:[...row.modules].sort(ordered)}));
  return {packages,unresolved,invalidManifests,truncated:truncated||all.length>max,totalVersions:all.length};
}
