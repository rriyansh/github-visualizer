/** Pure validation/merge and poll-delay policy for the public replay client. */
const SHA=/^[a-f0-9]{40}$/i;
const REPO=/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}$/i;
const PATH_CONTROLS=/[\u0000]/;
const MAX_DELAY=2_147_000_000;
const MAX_COMMITS=240, MAX_CHANGES=25_000, MAX_COMMIT_CHANGES=2_500;
const sha=value=>typeof value==='string'&&SHA.test(value)?value.toLowerCase():null;
const repo=value=>typeof value==='string'&&REPO.test(value)&&!/\/(?:\.|\.\.)$|\.git$/i.test(value)?value.toLowerCase():null;
const number=value=>Number.isSafeInteger(value)&&value>=0;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const textEncoder=new TextEncoder();
const path=value=>typeof value==='string'&&value.length>0&&value.length<=4096&&
  !PATH_CONTROLS.test(value)&&value.split('/').every(part=>part&&part!=='.'&&part!=='..')&&
  textEncoder.encode(value).length<=4096;
const commitDate=value=>typeof value==='string'&&value.length<=40&&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value));
const cleanChange=value=>{
  if(!plain(value)||!path(value.path)||!['A','D','M','T'].includes(value.status)||
    !number(value.added)||!number(value.deleted)||typeof value.binary!=='boolean')return null;
  return {path:value.path,status:value.status,added:value.added,deleted:value.deleted,binary:value.binary};
};
function cleanCommit(value){
  if(!plain(value)||!sha(value.sha)||!sha(value.parent)||!commitDate(value.date)||
    typeof value.author!=='string'||value.author.length>4096||
    (value.authorId!==null&&(typeof value.authorId!=='string'||! /^[a-f0-9]{64}$/i.test(value.authorId)))||
    !Array.isArray(value.changes)||value.changes.length>MAX_COMMIT_CHANGES)return null;
  const changes=[], seen=new Set();
  for(const raw of value.changes){
    const change=cleanChange(raw);
    if(!change||seen.has(change.path))return null;
    seen.add(change.path);changes.push(change);
  }
  return {sha:sha(value.sha),parent:sha(value.parent),date:value.date,author:value.author,authorId:value.authorId,changes};
}

/**
 * Merge a server-verified first-parent append. Unknown or lost ancestry and a
 * selected frame that would be evicted both require an explicit reload.
 */
export function mergeLiveDelta(snapshot,delta,{frameSha,maxCommits=MAX_COMMITS,allowTrim=false}={}){
  const tip=sha(snapshot?.meta?.head), currentRepo=repo(snapshot?.meta?.repo);
  const original=Array.isArray(snapshot?.commits)?snapshot.commits:null;
  const selected=frameSha===undefined?tip:sha(frameSha);
  const retained=reason=>({status:'retained',snapshot,frameSha:selected,added:0,reason});
  if(!tip||!currentRepo||!original?.length||original.length>MAX_COMMITS||!selected||
    !Number.isInteger(maxCommits)||maxCommits<1||maxCommits>MAX_COMMITS||sha(original.at(-1)?.sha)!==tip)
    return retained('snapshot-incomplete');
  const known=new Set();
  let changesInWindow=0;
  for(const c of original){
    const id=sha(c?.sha);
    if(!id||known.has(id)||!Array.isArray(c.changes)||c.changes.length>MAX_COMMIT_CHANGES)return retained('snapshot-incomplete');
    changesInWindow+=c.changes.length;
    if(changesInWindow>MAX_CHANGES)return retained('snapshot-incomplete');
    known.add(id);
  }
  if(!known.has(selected))return retained('frame-unavailable');
  if(!plain(delta)||delta.type!=='delta'||repo(delta.repo)!==currentRepo||
    !sha(delta.base)||!sha(delta.head)||!Array.isArray(delta.commits)||delta.commits.length>MAX_COMMITS||
    (delta.truncated!==undefined&&typeof delta.truncated!=='boolean'))return retained('invalid-delta');
  if(sha(delta.base)!==tip)return retained('base-mismatch');
  const nextTip=sha(delta.head);
  if(!delta.commits.length)return nextTip===tip?
    {status:'unchanged',snapshot,frameSha:selected,added:0}:retained('missing-commits');
  if(known.has(nextTip))return retained('non-fast-forward');
  const added=[];
  let parent=tip, newChanges=0;
  for(const row of delta.commits){
    const commit=cleanCommit(row);
    if(!commit)return retained('invalid-commit');
    if(commit.parent!==parent||known.has(commit.sha))return retained('non-fast-forward');
    newChanges+=commit.changes.length;
    if(newChanges>MAX_CHANGES)return retained('delta-too-large');
    const {parent:_,...native}=commit;
    added.push(native);parent=commit.sha;known.add(commit.sha);
  }
  if(parent!==nextTip)return retained('tip-mismatch');

  const all=original.concat(added);
  let overflow=changesInWindow+newChanges, start=0;
  while(all.length-start>maxCommits||overflow>MAX_CHANGES)overflow-=all[start++].changes.length;
  const commits=all.slice(start);
  if(selected!==tip&&!commits.some(c=>sha(c.sha)===selected))return retained('frame-would-be-lost');
  // Trimming drops old file introductions; only callers with a baseline may opt in.
  if(start>0&&!allowTrim)return retained('window-would-be-lost');
  return {status:'updated',snapshot:{type:'result',meta:{...snapshot.meta,head:nextTip},commits,
    truncated:start>0||snapshot.truncated===true||delta.truncated===true},
    frameSha:selected===tip?nextTip:selected,added:added.length};
}

/** Retry-After integer seconds or HTTP date, as an unjittered minimum. */
export function parseRetryAfter(header,now=Date.now()){
  if(typeof header!=='string'||header.length>128||!Number.isFinite(now))return 0;
  const value=header.trim();
  if(/^\d+$/.test(value)){const seconds=Number(value);return Math.min(MAX_DELAY,seconds*1000);}
  if(!/GMT$/.test(value))return 0;
  const stamp=Date.parse(value);
  return Number.isFinite(stamp)?Math.min(MAX_DELAY,Math.max(0,stamp-now)):0;
}

/**
 * Return advisory delays in milliseconds; caller owns a single timer and only
 * resumes on visibility/online events. A rate-limit deadline survives both.
 */
export function createLiveSchedule({now=Date.now,random=Math.random,baseMs=30_000,maxIdleMs=600_000,maxErrorMs=900_000}={}){
  if(!Number.isFinite(baseMs)||baseMs<=0||!Number.isFinite(maxIdleMs)||maxIdleMs<baseMs||
    !Number.isFinite(maxErrorMs)||maxErrorMs<baseMs)throw new RangeError('Invalid live polling interval.');
  let idle=0, failures=0, notBefore=0;
  return {next(outcome='idle',{retryAfterMs=0,hidden=false,online=true,now:sample}={}){
    const at=sample??now();
    if(!Number.isFinite(at))throw new RangeError('Invalid live polling timestamp.');
    if(Number.isFinite(retryAfterMs)&&retryAfterMs>0)notBefore=Math.max(notBefore,at+Math.min(retryAfterMs,MAX_DELAY));
    if(hidden||!online)return null;
    let delay;
    if(outcome==='success'){idle=failures=0;delay=baseMs;}
    else if(outcome==='idle'||outcome==='not-modified'){idle=Math.min(12,idle+1);failures=0;delay=Math.min(maxIdleMs,baseMs*1.6**idle);}
    else if(outcome==='error'||outcome==='rate-limited'){failures=Math.min(12,failures+1);delay=Math.min(maxErrorMs,baseMs*2**failures);}
    else if(outcome==='resume'){delay=0;}
    else if(outcome==='initial'){delay=baseMs;}
    else throw new RangeError('Unknown live polling outcome.');
    const draw=random(), jitter=Number.isFinite(draw)?Math.min(1,Math.max(0,draw)):0.5;
    return Math.min(MAX_DELAY,Math.ceil(Math.max(0,notBefore-at,delay*(0.85+0.3*jitter))));
  }};
}
