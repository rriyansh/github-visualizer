import {analyzeDependencies} from './dependency-analysis.mjs';
import {analyzeComplexity} from './complexity-analysis.mjs';
import {planDiagram} from './responsive-diagram.mjs';
import {analyzeRegression} from './pro-regression.mjs';

const MAX_PATHS=20000, MAX_SOURCE_TEXT=8*1024*1024;
function inputs(value){
  const paths=Array.isArray(value?.paths)?value.paths:[];
  const sources=Array.isArray(value?.sources)?value.sources:[];
  if(paths.length>MAX_PATHS||sources.length>120)throw Error('Analysis input is too large.');
  let size=0;
  for(const file of sources){
    if(typeof file?.path!=='string'||typeof file.content!=='string'||file.content.length>262144||
       (size+=file.content.length)>MAX_SOURCE_TEXT)throw Error('Analysis source budget exceeded.');
  }
  return {paths,sources};
}
/** Accepts bounded snapshots and never evaluates imported content. */
export async function runWorkerJob(kind,value){
  if(kind==='layout'){
    const {paths}=inputs(value);
    if(typeof value.repo!=='string'||value.repo.length>150||!paths.every(p=>typeof p==='string'&&p.length<=4096&&p.split('/').length<=80)
        ||!Number.isFinite(value.width)||!Number.isFinite(value.height))throw Error('Diagram input is invalid.');
    return planDiagram(value.repo,paths,value.width,value.height);
  }
  if(kind==='regression')return analyzeRegression(value);
  if(kind==='problems'){
    const {paths,sources}=inputs(value);
    const {scanProblems}=await import('./pro-problems.mjs');
    const diagnostics=scanProblems(paths,sources);
    const graph=analyzeDependencies(paths,sources.filter(x=>!x.redacted));
    const notes=[],read=new Set(diagnostics.checked);
    const flagged=new Set();
    for(const group of graph.cycles)for(const path of group){
      if(!read.has(path)||flagged.has(path)||notes.length>=150)continue;
      flagged.add(path);notes.push({id:path+':cycle',path,line:null,column:null,code:'module.static-cycle',severity:'warning',
        message:'Part of a cycle in the statically resolved import graph.',fix:null});
    }
    const {analyzeCallGraph}=await import('./pro-ast.mjs');
    const sampled=analyzeCallGraph(paths,sources.filter(x=>!x.redacted));
    for(const fn of sampled.functions){
      if(!read.has(fn.path)||!fn.unusedParameters.length||notes.length>=150)continue;
      notes.push({id:fn.id+':unread',path:fn.path,line:fn.line,column:1,endLine:fn.line,endColumn:2,
        code:'js.unread-parameter',severity:'info',message:'Parameter not read in this function: '+fn.unusedParameters.join(', ')+'. Review before removing it.',fix:null});
    }
    return {...diagnostics,problems:[...diagnostics.problems,...notes],edges:graph.edges.filter(x=>x.static).slice(0,4000).map(({from,to})=>({from,to}))};
  }
  if(kind==='previewProblem'){
    const {previewProblemFix}=await import('./pro-problems.mjs');
    return previewProblemFix(value?.content,value?.problem);
  }
  if(kind==='ast'){
    const {paths,sources}=inputs(value);
    const {analyzeCallGraph}=await import('./pro-ast.mjs');
    return analyzeCallGraph(paths,sources);
  }
  if(kind==='risk'){
    const {sources}=inputs(value);
    const {buildRiskMatrix}=await import('./pro-risk-matrix.mjs');
    const {buildLicenseReport}=await import('./license-check.mjs');
    return buildRiskMatrix(sources,{packageRisks:value.packageRisks,licenseReport:buildLicenseReport(sources)});
  }
  if(kind==='dependencies'){
    const {paths,sources}=inputs(value);
    return analyzeDependencies(paths,sources,Array.isArray(value.observed)?value.observed.slice(0,1000):[]);
  }
  if(kind==='complexity'){
    const {sources}=inputs(value);
    return sources.map(({path,content})=>({path,...analyzeComplexity(path,content)}));
  }
  if(kind==='metrics'){
    const {paths,sources}=inputs(value);
    const graph=analyzeDependencies(paths,sources);
    const complexity=sources.map(({path,content})=>({path,...analyzeComplexity(path,content)}))
      .filter(row=>row.status==='analyzed');
    return {graph,complexity};
  }
  throw Error('Unknown analysis job.');
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.addEventListener('message',async({data:m})=>{
    if(!Number.isSafeInteger(m?.id))return;
    const started=performance.now();
    try{
      const value=await runWorkerJob(m.kind,m.value);
      self.postMessage({id:m.id,value,elapsed:performance.now()-started});
    }catch{
      self.postMessage({id:m.id,error:'This input could not be analyzed within the safety limits.'});
    }
  });
}
