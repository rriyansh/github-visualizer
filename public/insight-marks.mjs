const levels={
  'problem-error':[10,'Verified source error'],'problem-warning':[9,'Source warning'],'problem-info':[4,'Source note'],'problem-healthy':[1,'No findings in supported source checks'],
  annotation:[2,'Local file annotation'],rule:[7,'Architecture rule violation'],regression:[7,'Architecture regression evidence'],
  outdated:[1,'Newer release available'], config:[2,'Configuration reference'],
  modified:[3,'Changed in this commit'], added:[4,'Added in this commit'],
  impacted:[5,'Downstream impact'], target:[6,'Selected analysis target'],
  advisory:[7,'Listed advisory or circular dependency'],
  license:[7,'License evidence needs review'], removed:[8,'Deleted in comparison']
};

// Ancestors inherit the strongest signal so collapsed folders stay informative.
export function collectMarks(rows){
  const out=new Map();
  for(const {path,kind} of rows){
    if(typeof path!=='string'||!Object.hasOwn(levels,kind))continue;
    let current=path;
    const put=name=>{
      if((levels[out.get(name)]?.[0]??0)<levels[kind][0])out.set(name,kind);
    };
    put(current);
    if(kind==='problem-healthy')continue;
    for(let at=current.lastIndexOf('/');at>=0;at=current.lastIndexOf('/')){
      current=current.slice(0,at);put(current);
    }
  }
  return out;
}
export function decorateInsight(element,kind){
  if(kind&&Object.hasOwn(levels,kind)){
    element.dataset.insight=kind;element.setAttribute('aria-description',levels[kind][1]);
  }else{
    delete element.dataset.insight;element.removeAttribute('aria-description');
  }
}
export function commitMarks(commit){
  return collectMarks((commit?.changes??[]).filter(change=>change.status!=='D').map(change=>({
    path:change.path,kind:change.status==='A'?'added':'modified'
  })));
}
