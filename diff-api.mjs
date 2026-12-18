import {HttpError} from './http-security.mjs';
import {parseRepositoryInput} from './public/repository-input.mjs';
import {findModuleSpecifiers,supportsDependencySource} from './public/dependency-analysis.mjs';

const SHA=/^[a-f0-9]{40}$(?![\s\S])/i;
const PR=/^https:\/\/(?:www\.)?github\.com\/([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})\/?$(?![\s\S])/i;
const MAX_FILES=100, EVIDENCE_FILES=12, MAX_SOURCE=64*1024;
const error=(status,message)=>new HttpError(status,message);
const safePath=path=>typeof path==='string'&&path.length<=4096&&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/.test(path)&&
  path.split('/').every(segment=>segment&&segment!=='.'&&segment!=='..');
const encodePath=path=>path.split('/').map(encodeURIComponent).join('/');
const isBranch=ref=>typeof ref==='string'&&ref.length<=120&&/^[a-z0-9_][a-z0-9._/-]*$(?![\s\S])/i.test(ref)&&!ref.includes('..')&&
  ref.split('/').every(part=>part&&!part.startsWith('.')&&!part.endsWith('.')&&!part.endsWith('.lock'));
const tagName=ref=>typeof ref==='string'&&ref.startsWith('refs/tags/')?ref.slice(10):ref;
const safeRef=ref=>typeof ref==='string'&&(SHA.test(ref)||isBranch(tagName(ref)));

async function resolveTag(path,name,lookup,signal){
  const ref=await lookup(path+'/git/ref/tags/'+encodeURIComponent(name),signal);
  if(ref?.ref!=='refs/tags/'+name)throw error(502,'GitHub did not verify the tag.');
  let obj=ref.object;
  const seen=new Set();
  for(let depth=0;depth<5;depth++){
    if(!SHA.test(obj?.sha??'')||seen.has(obj.sha))break;
    if(obj.type==='commit')return obj.sha.toLowerCase();
    if(obj.type!=='tag')break;
    seen.add(obj.sha);
    const data=await lookup(path+'/git/tags/'+obj.sha,signal);
    if(data?.sha!==obj.sha)break;
    obj=data.object;
  }
  throw error(502,'GitHub did not verify the tagged commit.');
}

async function resolveRef(path,ref,lookup,signal){
  if(!safeRef(ref))throw error(400,'Use a branch, tag, or full commit SHA.');
  if(ref.startsWith('refs/tags/'))return resolveTag(path,tagName(ref),lookup,signal);
  if(SHA.test(ref)){
    const result=await lookup(path+'/git/commits/'+ref,signal);
    if(!SHA.test(result?.sha??'')||result.sha.toLowerCase()!==ref.toLowerCase())throw error(502,'GitHub did not verify the revision.');
    return result.sha.toLowerCase();
  }
  let result;
  try{result=await lookup(path+'/branches/'+encodeURIComponent(ref),signal);}
  catch(cause){if(cause?.status===404)return resolveTag(path,ref,lookup,signal);throw cause;}
  if(result?.name!==ref||!SHA.test(result?.commit?.sha??''))throw error(502,'GitHub did not verify the branch.');
  return result.commit.sha.toLowerCase();
}

function filesFrom(rows,expected){
  if(!Array.isArray(rows))throw error(502,'GitHub did not provide changed files.');
  const statuses={added:'added',modified:'modified',removed:'deleted',renamed:'renamed',copied:'added',changed:'modified'};
  const files=[], seen=new Set();
  for(const raw of rows.slice(0,MAX_FILES)){
    const path=raw?.filename,status=Object.hasOwn(statuses,raw?.status)?statuses[raw.status]:null;
    if(!safePath(path)||!status||seen.has(path))continue;
    if(status==='renamed'&&!safePath(raw.previous_filename))continue;
    files.push({path,status,...(status==='renamed'?{previousPath:raw.previous_filename}:{})});
    seen.add(path);
  }
  return {files,truncated:rows.length>MAX_FILES||files.length<rows.length||
    (Number.isSafeInteger(expected)?expected>files.length:rows.length>=MAX_FILES)};
}

// Caller must supply the fixed-origin GitHub client, preferably public-only,
// and gate the route on an already imported public repository.
export async function readRepositoryDiff(repo,payload,{lookup,signal}={}){
  const key=parseRepositoryInput(repo)?.key;
  if(!key||typeof lookup!=='function')throw error(400,'Use an imported GitHub repository.');
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw error(400,'Use a pull request URL or two revisions.');
  const prefix='/repos/'+key, pr=payload.pr??payload.pullRequest??payload.prUrl;
  if(pr!==undefined&&pr!==''){
    const match=typeof pr==='string'&&pr.length<=200?PR.exec(pr):null;
    if(!match||parseRepositoryInput(match[1])?.key!==key||/\.git$/i.test(match[1]))
      throw error(400,'Use an HTTPS GitHub pull request URL for the imported repository.');
    if(payload.base||payload.head)throw error(400,'Choose a pull request or two revisions, not both.');
    const number=Number(match[2]);
    const result=await lookup(prefix+'/pulls/'+number,signal);
    const base=result?.base?.sha,head=result?.head?.sha;
    if(parseRepositoryInput(result?.base?.repo?.full_name)?.key!==key||!SHA.test(base??'')||!SHA.test(head??''))
      throw error(502,'GitHub did not verify the pull request revisions.');
    const rows=await lookup(prefix+'/pulls/'+number+'/files?per_page='+MAX_FILES,signal);
    return {base:base.toLowerCase(),head:head.toLowerCase(),...filesFrom(rows,result.changed_files),
      pullRequest:number,mergeBase:null,
      publicHead:result.head.repo?.private===false&&(!result.head.repo.visibility||result.head.repo.visibility==='public')};
  }
  if(!safeRef(payload.base)||!safeRef(payload.head))throw error(400,'Use branch names, tags, or full commit SHAs.');
  const [base,head]=await Promise.all([resolveRef(prefix,payload.base,lookup,signal),resolveRef(prefix,payload.head,lookup,signal)]);
  if(base===head)return {base,head,files:[],truncated:false,pullRequest:null,mergeBase:base,publicHead:true};
  const result=await lookup(prefix+'/compare/'+base+'...'+head+'?per_page=1',signal);
  if(result?.base_commit?.sha?.toLowerCase()!==base||!SHA.test(result.merge_base_commit?.sha??''))
    throw error(502,'GitHub did not verify the comparison.');
  const projected=filesFrom(result.files);
  return {base,head,...projected,truncated:projected.truncated||result.files.length>=300,
    pullRequest:null,mergeBase:result.merge_base_commit.sha.toLowerCase(),publicHead:true};
}

async function sourceFrom(prefix,ref,path,lookup,signal){
  const result=await lookup(prefix+'/contents/'+encodePath(path)+'?ref='+ref,signal,128*1024);
  if(result?.type!=='file'||result.path!==path||!Number.isSafeInteger(result.size)||
    result.size<0||result.size>MAX_SOURCE||result.encoding!=='base64'||typeof result.content!=='string'||
    result.content.length>96*1024||!/^[a-z0-9+/=\r\n]*$/i.test(result.content))return null;
  const bytes=Buffer.from(result.content,'base64');
  if(bytes.length!==result.size)return null;
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{return null;}
}

// This is evidence for sampled changed files, not a complete or resolved
// dependency graph. Never inspect source files on an unverified PR head.
export async function readDiffEvidence(repo,comparison,{lookup,signal}={}){
  const key=parseRepositoryInput(repo)?.key, {head,mergeBase,base,files,truncated,pullRequest,publicHead}=comparison??{};
  const baseline=mergeBase??(pullRequest?null:base);
  if(!key||typeof lookup!=='function'||!SHA.test(head??'')||!Array.isArray(files))throw error(400,'Use a verified comparison.');
  const candidates=files.filter(item=>supportsDependencySource(item.path)||supportsDependencySource(item.previousPath));
  if(!SHA.test(baseline??'')||publicHead===false)return {added:[],removed:[],complete:false,
    checkedFiles:0,candidateFiles:candidates.length,unavailableFiles:candidates.length,reason:'unverified-revisions'};
  const prefix='/repos/'+key, added=[],removed=[];
  let checkedFiles=0, unavailableFiles=0;
  for(const {path,status,previousPath} of candidates.slice(0,EVIDENCE_FILES)){
    if(signal?.aborted)break;
    const old=previousPath??path;
    if(!safePath(path)||!safePath(old)){unavailableFiles++;continue;}
    try{
      const read=async(ref,p,needed)=>{
        if(!needed||!supportsDependencySource(p))return [];
        const value=await sourceFrom(prefix,ref,p,lookup,signal);
        return value===null?null:findModuleSpecifiers(value,{typescript:/\.(?:[cm]?ts|tsx)$/i.test(p)});
      };
      const [before,after]=await Promise.all([read(baseline,old,status!=='added'),read(head,path,status!=='deleted')]);
      if(before===null||after===null){unavailableFiles++;continue;}
      const oldSet=new Set(before),newSet=new Set(after);
      for(const to of before)if(old!==path||!newSet.has(to))removed.push({from:old,to});
      for(const to of after)if(old!==path||!oldSet.has(to))added.push({from:path,to});
      checkedFiles++;
    }catch(cause){
      if(cause?.status===429){unavailableFiles=candidates.length-checkedFiles;break;}
      unavailableFiles++;
    }
  }
  return {added,removed,complete:!truncated&&checkedFiles===candidates.length,
    checkedFiles,candidateFiles:candidates.length,unavailableFiles};
}
