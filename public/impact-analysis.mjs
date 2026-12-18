const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const edgeCmp = (a,b) => cmp(a.from,b.from) || cmp(a.to,b.to);
const valid = path => typeof path === 'string' && path.length > 0;
const keyOf = (from,to) => JSON.stringify([from,to]);
const completeScan = graph => Boolean(graph) && graph.complete !== false &&
  !(graph.truncated || graph.skipped || graph.unresolved);

function edgesOf(graph, includeObserved){
  const seen = new Map();
  for(const edge of graph?.edges ?? []){
    if(!valid(edge?.from)||!valid(edge?.to)||!(edge.static===true||(includeObserved&&edge.observed===true)))continue;
    const key=keyOf(edge.from,edge.to);
    const record=seen.get(key)??{from:edge.from,to:edge.to,static:false,observed:false};
    record.static ||= edge.static===true;
    record.observed ||= edge.observed===true;
    seen.set(key,record);
  }
  return [...seen.values()].sort(edgeCmp);
}

// Graph edges point from importer to dependency. Travel them backwards for
// downstream impact; BFS reports the shortest dependency distance per file.
export function analyzeImpact(graph,pathOrPaths,{includeObserved=false}={}){
  const targets=[...new Set((Array.isArray(pathOrPaths)?pathOrPaths:[pathOrPaths]).filter(valid))].sort(cmp);
  const incoming=new Map();
  for(const edge of edgesOf(graph,includeObserved)){
    if(!incoming.has(edge.to))incoming.set(edge.to,[]);
    incoming.get(edge.to).push(edge.from);
  }
  const seen=new Set(targets);
  const pending=targets.map(path=>({path,distance:0,via:null}));
  const impacted=[];
  for(let i=0;i<pending.length;i++){
    const current=pending[i];
    for(const path of incoming.get(current.path)??[]){
      if(seen.has(path))continue;
      const row={path,distance:current.distance+1,via:current.path};
      seen.add(path);pending.push(row);impacted.push(row);
    }
  }
  impacted.sort((a,b)=>a.distance-b.distance||cmp(a.path,b.path));
  return {targets,direct:impacted.filter(x=>x.distance===1),transitive:impacted.filter(x=>x.distance>1),
    impacted,complete:completeScan(graph)};
}

function cyclicGroups(edges){
  const forward=new Map(),reverse=new Map(),all=new Set();
  for(const {from,to} of edges){
    all.add(from);all.add(to);
    if(!forward.has(from))forward.set(from,[]);
    if(!reverse.has(to))reverse.set(to,[]);
    forward.get(from).push(to);reverse.get(to).push(from);
  }
  // Iterative Kosaraju keeps deep dependency graphs off the call stack.
  const seen=new Set(),finished=[];
  for(const start of all){
    if(seen.has(start))continue;
    seen.add(start);
    const queue=[[start,0]];
    while(queue.length){
      const top=queue.at(-1),adjacent=forward.get(top[0])??[];
      if(top[1]===adjacent.length){finished.push(top[0]);queue.pop();continue;}
      const next=adjacent[top[1]++];
      if(!seen.has(next)){seen.add(next);queue.push([next,0]);}
    }
  }
  seen.clear();
  const groups=[],owner=new Map();
  for(let i=finished.length-1;i>=0;i--){
    const start=finished[i];if(seen.has(start))continue;
    seen.add(start);
    const queue=[start],paths=[];
    while(queue.length){
      const path=queue.pop();paths.push(path);
      for(const next of reverse.get(path)??[]){
        if(!seen.has(next)){seen.add(next);queue.push(next);}
      }
    }
    if(paths.length===1&&!(forward.get(start)??[]).includes(start))continue;
    paths.sort(cmp);
    const group={paths,edges:[]};
    groups.push(group);
    for(const path of paths)owner.set(path,group);
  }
  for(const edge of edges){
    const group=owner.get(edge.from);
    if(group&&owner.get(edge.to)===group)group.edges.push(edge);
  }
  return groups.sort((a,b)=>cmp(a.paths[0],b.paths[0]));
}

// An edge becoming part of a strongly connected component is a new cycle
// signal even if the import itself was pre-existing. Only static evidence is
// compared; runtime observations can be attached at different times.
export function compareImportCycles(before,after,{previousPaths,currentPaths}={}){
  const previous=cyclicGroups(edgesOf(before,false)),current=cyclicGroups(edgesOf(after,false));
  const inventorySet=(scan,inventory)=>Array.isArray(inventory)
    ?new Set(inventory)
    :Array.isArray(scan?.nodes)?new Set(scan.nodes.map(node=>node.path)):null;
  const scannedSet=scan=>Array.isArray(scan?.nodes)
    ?new Set(scan.nodes.filter(node=>node?.analyzed===true).map(node=>node.path)):null;
  const consistent=(scan,inventory,ownGroups,otherGroups)=>{
    const known=inventorySet(scan,inventory), analyzed=scannedSet(scan);
    if(known&&ownGroups.some(group=>group.paths.some(path=>!known.has(path))))return false;
    if(!analyzed)return true;
    // Existing paths on the other side must also have been read; an absent
    // path may be a genuine creation or deletion when the inventory is complete.
    return !ownGroups.some(group=>group.paths.some(path=>!analyzed.has(path))) &&
      !otherGroups.some(group=>group.paths.some(path=>known?.has(path)&&!analyzed.has(path)));
  };
  const complete=completeScan(before)&&completeScan(after)&&
    consistent(before,previousPaths,previous,current)&&consistent(after,currentPaths,current,previous);
  if(!complete)return {introduced:[],resolved:[],complete:false,suppressed:true};
  const change=(from,to)=>{
    const prior=new Set(from.flatMap(group=>group.edges.map(edge=>keyOf(edge.from,edge.to))));
    return to.map(group=>({
      paths:group.paths,
      edges:group.edges.filter(edge=>!prior.has(keyOf(edge.from,edge.to))),
    })).filter(group=>group.edges.length);
  };
  return {introduced:change(previous,current),resolved:change(current,previous),complete:true,suppressed:false};
}
