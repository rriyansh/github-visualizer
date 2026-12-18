import {moduleOf} from './bus-factor.mjs';

// Preserve only actually mapped directed edges; SCC membership alone does not
// imply that every pair imports each other.
export function cycleSubgraph(group, edges, limit=14){
  const nodes=[...new Set(group)].slice(0,limit), visible=new Set(nodes);
  const links=edges.filter(e=>visible.has(e.from)&&visible.has(e.to));
  return {nodes,links,omitted:Math.max(0,new Set(group).size-nodes.length)};
}
const rules = {
  complexity:{weight:3,label:'High estimated complexity'},
  cycle:{weight:3,label:'In a mapped dependency cycle'},
  churn:{weight:2,label:'Frequent recent changes'},
  coverage:{weight:2,label:'Below 60% measured line coverage'},
  ownership:{weight:1,label:'One contributor dominates this module'},
  unreachable:{weight:1,label:'Not reached from selected entry files'},
};

export function debtSignals(paths,{complexity=[],cycles=[],churn=[],coverage=[],bus=[],unused=[]}={}){
  const rows=new Map(), allowed=new Set(paths);
  const highlight=(path,key)=>{
    if(!allowed.has(path))return;
    if(!rows.has(path))rows.set(path,new Set());
    rows.get(path).add(key);
  };
  for(const row of complexity)if(row.band==='high'||row.band==='very-high')highlight(row.path,'complexity');
  for(const group of cycles)for(const path of group)highlight(path,'cycle');
  for(const row of churn)if(row.touches>=3)highlight(row.path,'churn');
  for(const row of coverage)if(row.total>0&&row.covered/row.total<0.6)highlight(row.path,'coverage');
  const hotspots=new Set(bus.filter(row=>row.factor===1&&row.touches>=5).map(row=>row.module));
  for(const path of paths)if(hotspots.has(moduleOf(path)))highlight(path,'ownership');
  for(const row of unused)highlight(row.path,'unreachable');
  return [...rows].map(([path,keys])=>{
    const signals=Object.keys(rules).filter(key=>keys.has(key)).map(key=>({key,...rules[key]}));
    return {path,signals,score:signals.reduce((n,s)=>n+s.weight,0)};
  }).sort((a,b)=>b.score-a.score||(a.path<b.path?-1:a.path>b.path?1:0));
}
