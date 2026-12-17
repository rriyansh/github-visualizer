import {execFile,spawn} from 'node:child_process';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {promisify} from 'node:util';

const repository='https://github.com/rriyansh/github-visualizer.git';
const branch='refs/remotes/visualizer-watch/main';
const checkout=fileURLToPath(new URL('../',import.meta.url));
const temp=await mkdtemp(join(tmpdir(),'gh-visualizer-watch-'));
const port=process.env.PORT||'3000';
if(!/^\d{1,5}$/.test(port)||+port<1024||+port>65535){console.error('Choose PORT between 1024 and 65535.');await rm(temp,{recursive:true,force:true});process.exit(1);}
const url='http://127.0.0.1:'+port;
const execute=promisify(execFile);
const command=(program,args,cwd=checkout,timeout=30_000)=>execute(program,args,{cwd,timeout,maxBuffer:32*1024*1024,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
const git=async (...args)=>(await command('git',args)).stdout.trim();
const revision=/^[a-f\d]{40}$/i;
let current,server,stopping=false;
const interrupt=new AbortController();
function end(){stopping=true;interrupt.abort();if(server?.exitCode===null)server.kill('SIGTERM');}
process.once('SIGINT',end);process.once('SIGTERM',end);
async function gitRevision(ref){
  const sha=await git('rev-parse','--verify',ref+'^{commit}');
  if(!revision.test(sha))throw new Error('Could not identify a valid revision.');
  return sha;
}
async function snapshot(sha){
  const dir=join(temp,sha);await mkdir(dir,{recursive:true});
  const archive=join(temp,sha+'.tar');
  await command('git',['archive','--format=tar','-o',archive,sha]);
  await command('tar',['-xf',archive,'-C',dir]);
  await rm(archive,{force:true});
  try{await command(process.execPath,['--test'],dir,55_000);}
  catch(error){await rm(dir,{recursive:true,force:true});throw new Error('Tests failed for '+sha.slice(0,8)+': '+String(error.stderr||error.stdout||error.message).slice(-900));}
  return {sha,dir};
}
async function stopServer(){
  const child=server;server=undefined;
  if(!child||child.exitCode!==null||child.signalCode!==null)return;
  await new Promise(resolve=>{
    const timeout=setTimeout(()=>child.kill('SIGKILL'),3500);
    child.once('exit',()=>{clearTimeout(timeout);resolve();});
    child.kill('SIGTERM');
  });
}
async function launch(version){
  const child=spawn(process.execPath,['server.mjs'],{cwd:version.dir,stdio:'inherit',env:{...process.env,PORT:port,VISUALIZER_REVISION:version.sha}});
  child.once('error',error=>console.error(error.message));server=child;
  for(let i=0;i<28&&!stopping;i++){
    if(child.exitCode!==null||child.signalCode!==null)break;
    try{
      const res=await fetch(url+'/api/version',{signal:AbortSignal.timeout(350)});
      if(res.ok&&(await res.json()).revision===version.sha&&child.exitCode===null)return;
    }catch{}
    await sleep(160);
  }
  await stopServer();
  if(stopping)return;
  throw new Error('Updated server did not become ready on '+url+'.');
}
async function check(){
  await git('fetch','--no-tags','--no-recurse-submodules',repository,'refs/heads/main:'+branch);
  const latest=await gitRevision(branch);if(latest===current.sha||stopping)return;
  try{await command('git',['merge-base','--is-ancestor',current.sha,latest]);}
  catch{console.error('Remote main is not a fast-forward. Keeping '+current.sha.slice(0,8)+'.');return;}
  console.log('Testing update '+latest.slice(0,8)+'…');
  const next=await snapshot(latest);
  if(stopping)return;
  const previous=current;
  await stopServer();
  if(stopping)return;
  try{await launch(next);if(stopping)return;current=next;console.log('Updated to '+latest.slice(0,8)+'. Open browser tabs will reload.');await rm(previous.dir,{recursive:true,force:true});}
  catch(error){
    console.error(error.message+' Keeping '+previous.sha.slice(0,8)+'.');
    await rm(next.dir,{recursive:true,force:true});if(!stopping)await launch(previous);
  }
}
try{
  if(await git('remote','get-url','origin')!==repository)throw new Error('Auto-update is restricted to '+repository+'.');
  const sha=await gitRevision('refs/heads/main');
  current=await snapshot(sha);
  if(!stopping)await launch(current);
  if(!stopping)console.log('Watching the verified GitHub main branch every 25 seconds. Open '+url+' once. Ctrl+C stops updates.');
  while(!stopping){
    try{await check();}catch(error){if(!stopping)console.error('Update skipped: '+error.message);}
    await sleep(25_000,undefined,{signal:interrupt.signal}).catch(()=>{});
  }
}catch(error){if(!stopping){console.error(error.message);process.exitCode=1;}}
finally{await stopServer();await rm(temp,{recursive:true,force:true});}
