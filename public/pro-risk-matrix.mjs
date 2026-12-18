import {collectPackageVersions} from './package-risk.mjs';
const NAME=/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION=/^(0|[1-9]\d{0,14})\.(0|[1-9]\d{0,14})\.(0|[1-9]\d{0,14})(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\w-]+(?:\.[\w-]+)*)?$/;
const LOCK=/(?:^|\/)(?:package-lock|npm-shrinkwrap)\.json$/;
const FIELDS=['dependencies','optionalDependencies','peerDependencies','devDependencies'];
const SAFE=path=>typeof path==='string'&&path.length<2048&&!/[\\\u0000-\u001f\u007f]/.test(path)&&path.split('/').every(part=>part&&part!=='.'&&part!=='..');
const record=value=>value&&typeof value==='object'&&!Array.isArray(value);
const dir=path=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
const scope=(base,slot)=>[base,slot].filter(Boolean).join('/')||'(root)';
const order=(a,b)=>a<b?-1:a>b?1:0;
const identity=(ecosystem,name,version)=>JSON.stringify([ecosystem,name,version]);
const matchVersion=value=>typeof value==='string'&&value.length<=128?VERSION.exec(value):null;
const sanitize=value=>typeof value==='string'&&value.length<512&&!/[\u0000-\u001f\u007f]/.test(value)?value:null;
function resolvedRegistry(name,row){
  if(row.resolved===undefined)return !row.inBundle;
  try{
    const url=new URL(row.resolved);
    return url.origin==='https://registry.npmjs.org'&&!url.username&&!url.password&&url.pathname.startsWith('/'+name+'/-/');
  }catch{return false;}
}
function declarations(row,fields=FIELDS){
  const out=new Map();
  for(const key of fields)if(record(row?.[key]))for(const [name,spec] of Object.entries(row[key])){
    if(typeof spec==='string'&&NAME.test(name)&&name.length<=214&&!out.has(name))out.set(name,key);
  }
  return out;
}
function choose(slots,from,name){
  for(let path=from;;path=dir(path)){
    if(path.split('/').at(-1)!=='node_modules'){
      const slot=[path,'node_modules',name].filter(Boolean).join('/');
      if(slots.has(slot))return slot;
    }
    if(!path)return null;
  }
}
function fallbackLicense(row){
  const license=sanitize(row.license);
  let status='unknown';
  if(license)status=/^(?:UNLICENSED|NONE)$/i.test(license)?'missing':
    /^(?:NOASSERTION|UNKNOWN)$/i.test(license)?'unknown':'review';
  return {license,status,reason:license?'Lockfile declaration; verify terms and applicability.':'No matching license evidence in scanned files.'};
}
/** Read-only metadata, never invokes package scripts, registry calls or source code. */
export function buildRiskMatrix(sources,{packageRisks=[],licenseReport=null,limit=500}={}){
  const max=Number.isSafeInteger(limit)?Math.min(5000,Math.max(0,limit)):500;
  const risks=new Map(), licenses=new Map(), locks=new Map(), manifests=new Map();
  const input=Array.isArray(sources)?sources:[];
  const riskRows=Array.isArray(packageRisks)?packageRisks:packageRisks?.packages;
  let truncated=input.length>120, invalidManifests=0, unresolvedEdges=0, scannedSlots=0;
  for(const row of (Array.isArray(riskRows)?riskRows:[]).slice(0,5000)){
    if(row?.ecosystem&&row.name&&row.version)risks.set(identity(row.ecosystem,row.name,row.version),row);
  }
  for(const row of (Array.isArray(licenseReport?.packages)?licenseReport.packages:[]).slice(0,5000)){
    if(!row?.project&&row?.ecosystem&&row.name&&row.version)licenses.set(identity(row.ecosystem,row.name,row.version),row);
  }
  for(const item of input.slice(0,120)){
    const {path,content}=item??{};
    if(!SAFE(path)||/(?:^|\/)(?:node_modules|\.git)(?:\/|$)/.test(path)||!(LOCK.test(path)||/(?:^|\/)package\.json$/.test(path)))continue;
    if(typeof content!=='string'||content.length>2097152){invalidManifests++;continue;}
    try{
      const data=JSON.parse(content);
      if(!record(data))throw Error();
      if(LOCK.test(path)){
        if(!record(data.packages)&&!record(data.dependencies))throw Error();
        const existing=locks.get(dir(path));
        if(!existing||path.endsWith('npm-shrinkwrap.json'))locks.set(dir(path),{path,data});
      }else manifests.set(dir(path),data);
    }catch{invalidManifests++;}
  }
  const packages=[], edges=[], counts={advisory:0,review:0,unknown:0,ok:0};
  const edgeLimit=60000;
  for(const [base,{path,data}] of locks){
    const slots=new Map(), roots=new Map(), rows=new Map(), rootId=name=>JSON.stringify([path,name]);
    if(record(data.packages)){
      for(const [slot,row] of Object.entries(data.packages)){
        if(scannedSlots++>=25000){truncated=true;break;}
        if((slot&&!SAFE(slot))||!record(row))continue;
        if(/(?:^|\/)node_modules\//.test(slot))slots.set(slot,row);
        else roots.set(slot,row);
      }
    }else{
      const pending=[[data.dependencies,'']];
      while(pending.length&&scannedSlots<25000){
        const [deps,parent]=pending.pop();
        for(const [name,row] of Object.entries(deps)){
          if(scannedSlots++>=25000){truncated=true;break;}
          if(!NAME.test(name)||name.length>214||!record(row))continue;
          const slot=[parent,'node_modules',name].filter(Boolean).join('/');
          if(!SAFE(slot)){truncated=true;continue;}
          slots.set(slot,row);
          if(record(row.dependencies))pending.push([row.dependencies,slot]);
        }
      }
      if(pending.length)truncated=true;
    }
    if(!roots.has(''))roots.set('',manifests.get(base)??{});
    for(const [slot,row] of slots){
      const installed=slot.split(/(?:^|\/)node_modules\//).at(-1);
      const name=typeof row.name==='string'&&NAME.test(row.name)?row.name:installed;
      if(!name||!NAME.test(name)||name.length>214)continue;
      const version=sanitize(row.version), semver=matchVersion(version), registry=!!semver&&!row.link&&resolvedRegistry(name,row);
      const key=identity('npm',name,version);
      const risk=registry?risks.get(key):null;
      const license=(registry?licenses.get(key):null)??fallbackLicense(row);
      const tagged=risk?.latest??null, latestVersion=matchVersion(tagged), latest=latestVersion?tagged:null;
      const majorBehind=latestVersion&&semver?Math.max(0,Number(latestVersion[1])-Number(semver[1])):null;
      const advisories=Array.isArray(risk?.advisories)?[...new Set(risk.advisories.map(sanitize).filter(Boolean))].slice(0,25):null;
      const findings=[];
      if(advisories?.length)findings.push('advisory-listed');
      if(risk?.partial)findings.push('partial-advisory-check');
      if(majorBehind>0)findings.push('latest-major-ahead');
      if(license.potentialConflict)findings.push('license-conflict-review');
      if(license.status==='review'||license.status==='missing')findings.push('license-'+license.status);
      const severity=advisories?.length?'advisory':majorBehind>0||license.potentialConflict||['review','missing'].includes(license.status)?'review':
        (advisories===null||risk?.partial||license.status==='unknown')?'unknown':'ok';
      const result={id:rootId(slot),slot,name,installedAs:installed,ecosystem:'npm',version,latest,majorBehind,manifest:path,
        direct:false,dev:!!row.dev,optional:!!row.optional,workspaceLink:!!row.link,registryEvidence:registry,
        modules:[],license:license.license??null,licenseStatus:license.status,licenseReason:license.reason??null,
        projectLicenses:license.projectLicenses??[],potentialConflict:!!license.potentialConflict,advisories,
        partial:!!risk?.partial,severity,findings};
      rows.set(slot,{result,moduleSet:new Set()});
    }
    function link(from,slot,field,owner){
      const target=rows.get(slot);
      if(!target){unresolvedEdges++;return;}
      if(owner){target.result.direct=true;target.moduleSet.add(owner);}
      if(edges.length<edgeLimit)edges.push({from:rootId(from),to:target.result.id,kind:field,module:owner??null});else truncated=true;
    }
    for(const [root,pkg] of roots){
      const metadata=manifests.get(root?(base?base+'/'+root:root):base)??pkg;
      for(const [name,key] of declarations(metadata))link(root,choose(slots,root,name),key,scope(base,root));
    }
    for(const [slot,{result,moduleSet}] of rows){
      const row=slots.get(slot);
      const deps=record(data.packages)?declarations(row,['dependencies','optionalDependencies','peerDependencies']):
        declarations({dependencies:row.requires},['dependencies']);
      for(const [name,key] of deps)link(slot,choose(slots,slot,name),key,null);
      if(!moduleSet.size)moduleSet.add(scope(base,slot.split(/(?:^|\/)node_modules\//)[0]));
      result.modules=[...moduleSet].sort(order);
      packages.push(result);
      counts[result.severity]++;
    }
  }
  const pythonSpecs=input.filter(item=>typeof item?.path==='string'&&/requirements(?:[-_.][\\w-]+)?\\.txt$/i.test(item.path));
  const pins=collectPackageVersions(pythonSpecs,{limit:200});
  for(const py of pins.packages.filter(x=>x.ecosystem==='PyPI')){
    const key=identity('PyPI',py.name,py.version), risk=risks.get(key), license=licenses.get(key);
    const advisories=Array.isArray(risk?.advisories)?risk.advisories.slice(0,25):null;
    const licenseStatus=license?.status??'unknown';
    const severity=advisories?.length?'advisory':['review','missing'].includes(licenseStatus)?'review':
      advisories===null||risk?.partial||licenseStatus==='unknown'?'unknown':'ok';
    packages.push({id:key,name:py.name,version:py.version,ecosystem:'PyPI',direct:true,registryEvidence:true,
      declarationOnly:true,manifest:py.manifests[0],modules:py.modules,license:license?.license??null,licenseStatus,
      licenseReason:license?.reason??'A requirements pin does not establish a package license or transitive dependency tree.',
      severity,advisories,findings:['pinned-requirement']});
    counts[severity]++;
  }
  invalidManifests+=pins.invalidManifests;
  truncated||=pins.truncated;
  const severity={advisory:0,review:1,unknown:2,ok:3};
  packages.sort((a,b)=>severity[a.severity]-severity[b.severity]||Number(b.direct)-Number(a.direct)||order(a.name,b.name)||order(a.id,b.id));
  const visible=packages.slice(0,max), visibleIds=new Set(visible.map(pkg=>pkg.id));
  const warnings=[];
  if(!locks.size)warnings.push('No supported npm lockfile was available; manifest ranges do not establish a transitive tree.');
  if(pythonSpecs.length)warnings.push('Exact Python requirements are declarations, not a resolved transitive tree.');
  if(invalidManifests)warnings.push('Some manifests were malformed or exceeded the input limit.');
  if(unresolvedEdges)warnings.push('Some optional, peer, workspace or unresolved dependency references have no scanned lockfile slot.');
  return {packages:visible,edges:edges.filter(edge=>visibleIds.has(edge.to)&&(edge.module!==null||visibleIds.has(edge.from))),
    counts,warnings,truncated:truncated||packages.length>max,totalPackages:packages.length,invalidManifests,unresolvedEdges};
}
