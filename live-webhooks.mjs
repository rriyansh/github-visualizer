import {createHmac,timingSafeEqual} from 'node:crypto';
import {parseRepositoryInput} from './public/repository-input.mjs';
import {HttpError} from './http-security.mjs';
const SHA=/^[a-f0-9]{40}$/;
const SIGNATURE=/^sha256=([a-f0-9]{64})$/;
const idOkay=s=>typeof s==='string'&&/^[a-f0-9-]{16,64}$/i.test(s);
const cap=128*1024;

async function boundedBody(request){
  const size=Number(request.headers['content-length']);
  if(Number.isFinite(size)&&size>cap)throw new HttpError(413,'Webhook body exceeds the safety limit.');
  const pieces=[];let bytes=0;
  for await(const chunk of request){
    if((bytes+=chunk.length)>cap)throw new HttpError(413,'Webhook body exceeds the safety limit.');
    pieces.push(chunk);
  }
  return Buffer.concat(pieces,bytes);
}

/** Hints never mutate replays or substitute for comparison of official Git objects. */
export function createPushHints(rawSecret,{now=Date.now}={}){
  const secret=typeof rawSecret==='string'&&rawSecret.length>=24&&rawSecret.length<=500?rawSecret:'';
  const connections=new Set(), deliveries=new Map();
  async function receive(req){
    if(!secret)throw new HttpError(404,'Webhook support is not enabled.');
    if(req.headers.origin)throw new HttpError(403,'Webhook requests must come directly from GitHub.');
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))throw new HttpError(415,'Send the webhook as JSON.');
    const data=await boundedBody(req),signature=SIGNATURE.exec(req.headers['x-hub-signature-256']??'');
    const actual=createHmac('sha256',secret).update(data).digest();
    if(!signature||!timingSafeEqual(actual,Buffer.from(signature[1],'hex')))throw new HttpError(403,'Webhook signature could not be verified.');
    const id=req.headers['x-github-delivery'];
    if(!idOkay(id))throw new HttpError(400,'Missing verified delivery identifier.');
    const prior=deliveries.get(id);
    if(prior!==undefined&&now()-prior<15*60000)return false;
    deliveries.set(id,now());if(deliveries.size>100)deliveries.delete(deliveries.keys().next().value);
    if(req.headers['x-github-event']!=='push')return false;
    let parsed;try{parsed=JSON.parse(data.toString('utf8'));}catch{throw new HttpError(400,'Invalid signed webhook body.');}
    const repo=parseRepositoryInput(parsed?.repository?.full_name)?.key,branch=parsed?.repository?.default_branch;
    if(!repo||parsed.repository.private!==false||typeof branch!=='string'||parsed.ref!=='refs/heads/'+branch||
      parsed.deleted||parsed.forced||!SHA.test(parsed.after??'')||/^0+$/.test(parsed.after))return false;
    for(const link of connections)if(link.repo===repo&&!link.res.destroyed&&!link.res.writableNeedDrain)
      link.res.write('event: head\ndata: '+JSON.stringify({sha:parsed.after})+'\n\n');
    return true;
  }
  function watch(repo,res){
    if(!secret)throw new HttpError(404,'Webhook support is not enabled.');
    if(connections.size>=8)throw new HttpError(429,'Live hint connections are busy.');
    const link={repo,res};connections.add(link);
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no','Cache-Control':'no-store'});
    res.write(': connected\n\n');
    const keep=setInterval(()=>{if(!res.destroyed&&!res.writableNeedDrain)res.write(': keep-alive\n\n');},25000);
    const end=setTimeout(()=>res.end(),150000);
    res.once('close',()=>{clearTimeout(end);clearInterval(keep);connections.delete(link);});
  }
  return {enabled:!!secret,receive,watch};
}
