import {collectPackageVersions,isPackageManifest} from './package-risk.mjs';

const MAX_SOURCES=120, MAX_SOURCE=262144, MAX_EVIDENCE=15000;
const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const ordered=(a,b)=>a<b?-1:a>b?1:0;
const directory=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
const owner=path=>directory(path)||'(root)';
const npmName=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const pyName=/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i;
const pyKey=name=>name.toLowerCase().replace(/[-_.]+/g,'-');
const safePath=p=>typeof p==='string'&&p.length<2049&&!/[\u0000-\u001f\u007f\\]/.test(p)&&
  p.split('/').every(x=>x&&x!=='.'&&x!=='..')&&!/(?:^|\/)(?:node_modules|vendor|\.git)(?:\/|$)/i.test(p);
const common=new Set(['MIT','Apache-2.0','BSD-2-Clause','BSD-3-Clause','ISC','0BSD','Unlicense','CC0-1.0',
  'Zlib','BSL-1.0','Python-2.0','PSF-2.0','Unicode-3.0','WTFPL']);
const copyleft=/^(?:A?GPL|LGPL|MPL|EPL|CDDL|EUPL|OSL|RPL|CPL|Sleepycat|CC-BY-SA|BUSL|SSPL|Elastic)(?:-|$)/i;
const trove=new Map([
  ['License :: OSI Approved :: MIT License','MIT'],
  ['License :: OSI Approved :: Apache Software License','Apache-2.0'],
  ['License :: OSI Approved :: ISC License (ISCL)','ISC'],
  ['License :: OSI Approved :: Python Software Foundation License','PSF-2.0'],
]);

export function isLicenseManifest(path){
  return isPackageManifest(path)||(safePath(path)&&/(?:^|\/)pyproject\.toml$/i.test(path));
}

function declaration(value){
  if(record(value))value=value.type;
  if(typeof value!=='string')return '';
  const text=value.trim();
  return text.length>180||/[\u0000-\u001f\u007f]/.test(text)?'Non-standard declaration':text;
}

// Only accept a conservative subset of SPDX expressions for a non-review result.
// A recognized declaration is evidence, not a license grant or compatibility decision.
function classify(input){
  if(!input.length)return {license:null,status:'unknown',reason:'No dependency license evidence in scanned manifests.'};
  const license=input.join(' / ');
  if(input.length>1)return {license,status:'review',reason:'Different license declarations were found; verify the correct terms.'};
  if(/^UNLICENSED$|^NONE$/i.test(license))return {license,status:'missing',reason:'Manifest explicitly declares no license grant.'};
  if(/^NOASSERTION$|^UNKNOWN$/i.test(license))return {license,status:'unknown',reason:'Manifest does not assert a license.'};
  if(/^SEE LICENSE IN\b|^LicenseRef-|^DocumentRef-|^See project license file$/i.test(license))
    return {license,status:'review',reason:'Review the referenced or custom license terms.'};
  if(license.split(/[\s()]+/).some(id=>copyleft.test(id)))
    return {license,status:'review',reason:'Copyleft or nonstandard restrictions may apply; review distribution and use.'};
  const tokens=license.match(/[A-Za-z0-9.+-]+|[()]/g)??[];
  let depth=0,wantLicense=true,valid=tokens.join('')===license.replace(/\s/g,'');
  for(const token of tokens){
    if(token==='('&&wantLicense){depth++;continue;}
    if(token===')'&&!wantLicense&&depth>0){depth--;continue;}
    if(wantLicense&&common.has(token)){wantLicense=false;continue;}
    if(!wantLicense&&(token==='AND'||token==='OR')){wantLicense=true;continue;}
    valid=false;
  }
  if(valid&&!wantLicense&&depth===0)return {license,status:'declared',reason:'Recognized manifest license declaration.'};
  return {license,status:'review',reason:'Unrecognized expression, custom terms or license exception; verify manually.'};
}
// A custom download for an identical name/version is not registry evidence.
function registryLicense(name,entry){
  if(!record(entry)||entry.link||entry.inBundle||(entry.name&&entry.name!==name)||
     typeof entry.version!=='string'||entry.version.length>128)return false;
  if(entry.resolved===undefined)return true;
  if(typeof entry.resolved!=='string')return false;
  try{
    const url=new URL(entry.resolved);
    return url.origin==='https://registry.npmjs.org'&&!url.username&&!url.password&&
      url.pathname.startsWith('/'+name+'/-/');
  }catch{return false;}
}

function annotatedPyproject(content){
  const block=content.split(/^\s*\[[^\]\n]+\]\s*(?:#.*)?$/m);
  const headers=[...content.matchAll(/^\s*\[([^\]\n]+)\]\s*(?:#.*)?$/gm)];
  const index=headers.findIndex(x=>x[1].trim()==='project');
  if(index<0)return null;
  // Match one bounded [project] section only. This is not a general TOML parser.
  const project=block[index+1]??'';
  const field=name=>new RegExp('^\\s*'+name+'\\s*=\\s*(["\x27])([^\\r\\n]{1,180}?)\\1\\s*(?:#.*)?$','m').exec(project)?.[2]??'';
  const name=field('name'), version=field('version');
  if(!pyName.test(name))return null;
  let license=declaration(field('license'));
  if(!license){
    const file=/^\s*license\s*=\s*\{\s*file\s*=\s*["']([^"'\r\n]{1,120})["']\s*\}/m.exec(project)?.[1];
    if(file)license='SEE LICENSE IN '+file;
  }
  if(!license){
    const values=/^\s*classifiers\s*=\s*\[([^\]]{0,10000})\]/m.exec(project)?.[1]??'';
    const classifiers=[...values.matchAll(/["'](License\s*::[^"'\r\n]{1,120})["']/g)].map(x=>x[1]);
    return {name:pyKey(name),version,licenses:[...new Set(classifiers.map(v=>trove.get(v)||v))]};
  }
  return {name:pyKey(name),version,licenses:[license]};
}

export function buildLicenseReport(sources,{limit=200,paths=[]}={}){
  const input=Array.isArray(sources)?sources:[], max=Number.isSafeInteger(limit)?Math.min(500,Math.max(0,limit)):200;
  let invalidManifests=0,truncated=input.length>MAX_SOURCES,work=0;
  const candidates=[], manifests=new Map(), evidence=new Map(), rows=new Map();
  const knownLicenseFiles=new Set((Array.isArray(paths)?paths:[]).filter(p=>safePath(p)&&/(?:^|\/)(?:COPYING|LICENSE|LICENCE)(?:\.[A-Za-z0-9]+)?$/i.test(p)).map(owner));
  const key=(ecosystem,name,version)=>JSON.stringify([ecosystem,name,version??null]);
  function found(ecosystem,name,version,path,value){
    if(!value||!name||!version)return;
    const id=key(ecosystem,name,version);
    if(!evidence.has(id))evidence.set(id,new Map());
    evidence.get(id).set(value,path);
  }
  function add(ecosystem,name,version,path,{project=false,direct=false,modules=[owner(path)],licenses=[]}={}){
    const id=key(ecosystem,name,version)+(project?'@'+owner(path):'');
    if(!rows.has(id)){
      if(rows.size>=MAX_EVIDENCE){truncated=true;return;}
      rows.set(id,{ecosystem,name,version:version||null,project,direct:false,manifests:new Set(),modules:new Set(),licenses:new Set()});
    }
    const row=rows.get(id);
    row.direct||=direct;row.manifests.add(path);
    for(const module of modules)row.modules.add(module);
    for(const license of licenses)if(license)row.licenses.add(license);
    return row;
  }
  for(const {path,content} of input.slice(0,MAX_SOURCES).filter(row=>row&&typeof row==='object')){
    if(!isLicenseManifest(path)||manifests.has(path))continue;
    if(typeof content!=='string'||content.length>MAX_SOURCE){invalidManifests++;continue;}
    if(/(?:^|\/)pyproject\.toml$/i.test(path)){
      manifests.set(path,{});
      const data=annotatedPyproject(content);
      if(data){
        add('PyPI',data.name,data.version,path,{project:true,direct:true,licenses:data.licenses});
        for(const lic of data.licenses)found('PyPI',data.name,data.version,path,lic);
      }
      continue;
    }
    if(/\.txt$/i.test(path)){
      manifests.set(path,{content});candidates.push({path,content});continue;
    }
    try{
      const parsed=JSON.parse(content);if(!record(parsed))throw Error();
      manifests.set(path,parsed);candidates.push({path,content});
      if(/(?:^|\/)package\.json$/i.test(path)){
        const name=typeof parsed.name==='string'&&npmName.test(parsed.name)&&parsed.name.length<=214?parsed.name:'(workspace package)';
        const version=typeof parsed.version==='string'&&/^[0-9A-Za-z.+-]{1,128}$/.test(parsed.version)?parsed.version:null;
        const licenses=[declaration(parsed.license),...(Array.isArray(parsed.licenses)?parsed.licenses.slice(0,8).map(declaration):[])];
        add('npm',name,version,path,{project:true,direct:true,licenses});
      }else if(record(parsed.packages)){
        for(const [slot,value] of Object.entries(parsed.packages)){
          if(++work>MAX_EVIDENCE){truncated=true;break;}
          if(!record(value)||value.link||!/(?:^|\/)node_modules\//.test(slot))continue;
          const name=slot.split('/node_modules/').at(-1).replace(/^node_modules\//,'');
          if(name.length<=214&&npmName.test(name)&&registryLicense(name,value))
            found('npm',name,typeof value.version==='string'?value.version:null,path,declaration(value.license));
        }
        const root=parsed.packages[''];
        if(record(root)&&root.license){
          const rootManifest=path.replace(/[^/]+$/,'package.json');
          if(!input.some(x=>x?.path===rootManifest)){
            const name=typeof root.name==='string'&&npmName.test(root.name)?root.name:'(workspace package)';
            add('npm',name,typeof root.version==='string'?root.version:null,path,{project:true,direct:true,licenses:[declaration(root.license)]});
          }
        }
      }else if(record(parsed.dependencies)){
        const stack=[parsed.dependencies];
        while(stack.length&&work<MAX_EVIDENCE)for(const [name,entry] of Object.entries(stack.pop())){
          if(++work>MAX_EVIDENCE){truncated=true;break;}
          if(!record(entry)||name.length>214||!npmName.test(name))continue;
          if(registryLicense(name,entry))found('npm',name,entry.version,path,declaration(entry.license));
          if(record(entry.dependencies))stack.push(entry.dependencies);
        }
        if(stack.length)truncated=true;
      }
    }catch{invalidManifests++;}
  }
  const resolved=collectPackageVersions(candidates,{limit:500});
  const present=new Set();
  const consumerKey=(ecosystem,name,mod)=>JSON.stringify([ecosystem,name,mod]);
  for(const {ecosystem,name,version,manifests:files,modules,direct} of resolved.packages){
    const matches=evidence.get(key(ecosystem,name,version));
    const item=add(ecosystem,name,version,files[0],{direct,modules,licenses:[...(matches?.keys()??[])]});
    if(item)for(const path of [...files,...(matches?.values()??[])])item.manifests.add(path);
    for(const mod of modules)present.add(consumerKey(ecosystem,name,mod));
  }
  // Keep unresolved declarations visible, but do not infer terms from names or ranges.
  for(const [path,pkg] of manifests){
    const mod=owner(path);
    if(/\.txt$/i.test(path)){
      for(const line of pkg.content.split(/\r?\n/)){
        if(++work>MAX_EVIDENCE){truncated=true;break;}
        const name=/^\s*([a-z0-9._-]+)(?=\s*(?:\[|[<>=!~;]|(?:#.*)?$))/i.exec(line)?.[1];
        if(name&&name.length<=214&&pyName.test(name)&&!present.has(consumerKey('PyPI',pyKey(name),mod)))
          add('PyPI',pyKey(name),null,path,{direct:true});
      }
    }else if(/(?:^|\/)package\.json$/i.test(path)){
      for(const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies']){
        if(!record(pkg[field]))continue;
        for(const [name,selector] of Object.entries(pkg[field])){
          if(++work>MAX_EVIDENCE){truncated=true;break;}
          if(name.length<=214&&npmName.test(name)&&typeof selector==='string'&&
            !present.has(consumerKey('npm',name,mod)))add('npm',name,null,path,{direct:true});
        }
      }
    }
  }
  const counts={declared:0,review:0,missing:0,unknown:0};
  const workspaceTerms=new Map();
  for(const row of rows.values()){
    if(!row.project||row.licenses.size!==1)continue;
    const verdict=classify([...row.licenses]);
    if(verdict.status==='declared')for(const mod of row.modules)workspaceTerms.set(mod,verdict.license);
  }
  let potentialConflicts=0;
  const all=[...rows.values()].map(row=>{
    if(row.project&&!row.licenses.size&&[...row.modules].some(p=>knownLicenseFiles.has(p)))
      row.licenses.add('See project license file');
    let verdict=classify([...row.licenses].sort(ordered));
    if(row.project&&!row.licenses.size)verdict={license:null,status:'missing',reason:'No license declaration found for this workspace manifest.'};
    const projectLicenses=row.project?[]:[...new Set([...row.modules]
      .map(mod=>workspaceTerms.get(mod)||workspaceTerms.get('(root)')).filter(Boolean))].sort(ordered);
    const potentialConflict=projectLicenses.length>0&&[...row.licenses]
      .some(license=>license.split(/[\s()]+/).some(id=>copyleft.test(id)));
    if(potentialConflict)potentialConflicts++;
    if(potentialConflict&&verdict.reason)verdict.reason+=' Compare against the workspace declaration: '+projectLicenses.join(', ')+'.';
    counts[verdict.status]++;
    return {...row,...verdict,potentialConflict,projectLicenses,manifests:[...row.manifests].sort(ordered),modules:[...row.modules].sort(ordered),licenses:[...row.licenses].sort(ordered)};
  });
  const rank={review:0,missing:1,unknown:2,declared:3};
  all.sort((a,b)=>rank[a.status]-rank[b.status]||Number(b.project)-Number(a.project)||
    Number(b.direct)-Number(a.direct)||ordered(a.name,b.name)||ordered(a.version??'',b.version??''));
  return {packages:all.slice(0,max),counts,potentialConflicts,invalidManifests:Math.max(invalidManifests,resolved.invalidManifests),
    truncated:truncated||resolved.truncated||all.length>max,totalPackages:all.length};
}
