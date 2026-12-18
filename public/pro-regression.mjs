const LIMIT=20_000, EDGE_LIMIT=80_000, RESULT_LIMIT=100;
const SHA=/^[\da-f]{40}$/i;
const validPath=p=>typeof p==='string'&&p.length>0&&p.length<=4096&&!/[\u0000-\u001f\u007f\\]/.test(p)&&p.split('/').every(x=>x&&x!=='.'&&x!=='..');
const metric=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const order=(a,b)=>a<b?-1:a>b?1:0;
const edgeKey=(a,b)=>JSON.stringify([a,b]);

export function parseBoundaryRules(rules=[]){
  if(!Array.isArray(rules)||rules.length>30)throw new TypeError('Use up to 30 folder boundary rules.');
  return rules.map((rule,index)=>{
    const folder=p=>typeof p==='string'?p.replace(/\/$/,''):p;
    const from=folder(rule?.from),to=folder(rule?.to);
    if(!validPath(from)||!validPath(to)||from.length>250||to.length>250)
      throw new TypeError('Boundary rules need valid from/to repository-relative paths.');
    return {id:index+1,from,to};
  });
}
function prepare(snapshot){
  const {sha,files,edges,coverage}=snapshot??{};
  if(typeof sha!=='string'||sha.length!==40||!SHA.test(sha)||!Array.isArray(files)||!Array.isArray(edges))
    throw new TypeError('Snapshots require a pinned SHA, a file array and an edge array.');
  const map=new Map(), links=new Map();
  let validFiles=true,validEdges=true;
  for(const f of files.slice(0,LIMIT)){
    if(!validPath(f?.path)||map.has(f.path)){validFiles=false;continue;}
    map.set(f.path,{bytes:metric(f.bytes),complexity:metric(f.complexity)});
  }
  for(const e of edges.slice(0,EDGE_LIMIT)){
    if(!validPath(e?.from)||!validPath(e?.to)||!map.has(e.from)||!map.has(e.to)){validEdges=false;continue;}
    links.set(edgeKey(e.from,e.to),{from:e.from,to:e.to});
  }
  const complete=validFiles&&files.length<=LIMIT&&coverage?.files===true;
  return {sha:sha.toLowerCase(),map,links,
    coverage:{files:complete,complexity:complete&&coverage?.complexity===true,
      edges:complete&&validEdges&&edges.length<=EDGE_LIMIT&&coverage?.edges===true}};
}
// Iterative SCC search, so deeply nested graphs do not overflow the JS stack.
function componentIndex({links}){
  const direct=new Map(),reverse=new Map();
  for(const {from,to} of links.values()){
    if(!direct.has(from)){direct.set(from,[]);reverse.set(from,[]);}
    if(!direct.has(to)){direct.set(to,[]);reverse.set(to,[]);}
    direct.get(from).push(to);reverse.get(to).push(from);
  }
  const seen=new Set(),finishing=[];
  for(const vertex of direct.keys()){
    if(seen.has(vertex))continue;
    const stack=[[vertex,0]];seen.add(vertex);
    while(stack.length){
      const frame=stack.at(-1),neighbors=direct.get(frame[0]);
      if(frame[1]===neighbors.length){finishing.push(frame[0]);stack.pop();continue;}
      const target=neighbors[frame[1]++];
      if(!seen.has(target)){stack.push([target,0]);seen.add(target);}
    }
  }
  const ids=new Map();
  for(let i=finishing.length-1;i>=0;i--){
    const v=finishing[i];
    if(ids.has(v))continue;
    const stack=[v];ids.set(v,i);
    while(stack.length)for(const n of reverse.get(stack.pop()))
      if(!ids.has(n)){ids.set(n,i);stack.push(n);}
  }
  return ids;
}
const group=(items,complete,sort)=>({
  complete,total:items.length,truncated:items.length>RESULT_LIMIT,items:items.sort(sort).slice(0,RESULT_LIMIT)
});
const isUnder=(path,prefix)=>path===prefix||path.startsWith(prefix+'/');
const edgeSort=(a,b)=>order(a.from,b.from)||order(a.to,b.to)||(a.rule??0)-(b.rule??0);
const growthSort=(a,b)=>b.delta-a.delta||order(a.path,b.path);

export function analyzeRegression({base,head,rules=[]}={}){
  const a=prepare(base),b=prepare(head),boundaryRules=parseBoundaryRules(rules);
  const grown=[],complexity=[],cycles=[],violations=[];
  const inventoryComplete=a.coverage.files&&b.coverage.files;
  let blobComplete=inventoryComplete,complexComplete=a.coverage.complexity&&b.coverage.complexity;
  for(const [path,current] of b.map){
    const previous=a.map.get(path);
    if(current.bytes===null||previous?.bytes===null||(!previous&&!a.coverage.files))blobComplete=false;
    else if(current.bytes>(previous?.bytes??0))grown.push({path,before:previous?.bytes??0,after:current.bytes,delta:current.bytes-(previous?.bytes??0),isNew:!previous});
    // Complexity deltas require comparable measured scores on both sides.
    if(previous&&previous.complexity!==null&&current.complexity!==null&&current.complexity>previous.complexity)
      complexity.push({path,before:previous.complexity,after:current.complexity,delta:current.complexity-previous.complexity});
    if(previous&&(previous.complexity===null||current.complexity===null))complexComplete=false;
  }
  const before=componentIndex(a),after=componentIndex(b);
  for(const [key,{from,to}] of b.links){
    if(after.get(from)===after.get(to)&&(!a.links.has(key)||before.get(from)!==before.get(to)))
      cycles.push({from,to,existedBefore:a.links.has(key)});
    if(!a.links.has(key))for(const rule of boundaryRules)
      if(isUnder(from,rule.from)&&isUnder(to,rule.to))violations.push({from,to,rule:rule.id});
  }
  const edgesComplete=a.coverage.edges&&b.coverage.edges;
  return {base:a.sha,head:b.sha,baselineCoverage:a.coverage,currentCoverage:b.coverage,
    trackedBlobGrowth:group(grown,blobComplete,growthSort),complexityIncreases:group(complexity,complexComplete,growthSort),
    newlyCyclicEdges:group(cycles,edgesComplete,edgeSort),
    boundaryViolations:group(violations,edgesComplete,edgeSort)};
}
