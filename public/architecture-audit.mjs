import {moduleOf} from './bus-factor.mjs';

const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const edgeOrder = (a,b) => compare(a.from,b.from) || compare(a.to,b.to);

function groupedStaticEdges(report) {
  const grouped = new Map(), seen = new Set();
  for (const edge of report?.edges ?? []) {
    if (edge?.static !== true) continue;
    const {from,to} = edge;
    const origin = moduleOf(from), target = moduleOf(to);
    if (origin === null || target === null || origin === target) continue;
    const evidence = JSON.stringify([from,to]);
    if (seen.has(evidence)) continue;
    seen.add(evidence);
    const key = JSON.stringify([origin,target]);
    let group = grouped.get(key);
    if (!group) grouped.set(key,group={from:origin,to:target,files:0,examples:[]});
    group.files++;
    group.examples.push({from,to});
    group.examples.sort(edgeOrder);
    if (group.examples.length>3) group.examples.pop();
  }
  return grouped;
}

const fullScan = report => report?.complete === true && !report.truncated && !report.skipped && !report.unresolved;

// Directional module links, not source file counts, define architecture drift.
// Observed runtime-only links do not belong in a reproducible source diff.
export function compareArchitecture(baseline,current) {
  const before=groupedStaticEdges(baseline), after=groupedStaticEdges(current);
  const added=[],removed=[],retained=[],changed=[];
  for (const [key,row] of after) {
    if (!before.has(key)) { added.push(row); continue; }
    retained.push(row);
    const previous=before.get(key).files;
    if (row.files!==previous) changed.push({...row,beforeFiles:previous});
  }
  for (const [key,row] of before) if (!after.has(key)) removed.push(row);
  for (const list of [added,removed,retained,changed]) list.sort(edgeOrder);
  return {added,removed,retained,changed,baselineCount:before.size,currentCount:after.size,
    complete:fullScan(baseline)&&fullScan(current)};
}

const ENTRY = /(?:^|\/)(?:index|main|app|server|cli|entry(?:point)?|start|bootstrap)\.(?:[cm]?[jt]s|[jt]sx)$/i;
const NON_PRODUCTION = /(?:^|\/)(?:__tests__|tests?|specs?|fixtures?|examples?|demos?|benchmarks?|scripts?|docs?|node_modules|vendor|dist|build|coverage|\.next)(?:\/|$)|(?:\.d\.[cm]?ts|[._](?:test|spec|story|stories|config)\.[cm]?[jt]sx?)$/i;

// Unreachable from known roots is a review candidate, never proof a file is unused.
// Dynamic loading, unresolved links and hidden entrypoints can all hide real use.
export function locateUnusedFiles(paths,graph,{entrypoints,complete=false}={}) {
  const universe=new Set((paths??[]).filter(path=>moduleOf(path)!==null));
  const covered=new Set((graph?.nodes??[]).filter(node=>node?.analyzed===true&&universe.has(node.path)).map(node=>node.path));
  const inferred=entrypoints===undefined;
  const roots=(inferred?[...covered].filter(path=>ENTRY.test(path)&&!NON_PRODUCTION.test(path)):Array.isArray(entrypoints)?entrypoints:[])
    .filter(path=>universe.has(path));
  const usedRoots=[...new Set(roots)].sort(compare);
  const forward=new Map(),incoming=new Map();
  function add(table,from,to) {
    if (!table.has(from)) table.set(from,new Set());
    table.get(from).add(to);
  }
  for (const edge of graph?.edges ?? []) {
    if (!(edge?.static===true||edge?.observed===true)) continue;
    if (!universe.has(edge.from)||!universe.has(edge.to)) continue;
    add(forward,edge.from,edge.to); add(incoming,edge.to,edge.from);
  }
  const reached=new Set(usedRoots), pending=usedRoots.slice();
  while (pending.length) {
    const current=pending.pop();
    for (const target of forward.get(current)??[]) {
      if (!reached.has(target)) { reached.add(target);pending.push(target); }
    }
  }
  const candidates=usedRoots.length?[...covered]
    .filter(path=>!reached.has(path)&&!NON_PRODUCTION.test(path))
    .map(path=>({path,incoming:incoming.get(path)?.size??0}))
    .sort((a,b)=>a.incoming-b.incoming||compare(a.path,b.path)):[];
  return {entrypoints:usedRoots,inferred,candidates,reachableCount:reached.size,examinedCount:covered.size,
    complete:fullScan({...graph,complete})};
}
