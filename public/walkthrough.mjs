// Walk the existing file list in display order, without mutating the snapshot.
export function walkthroughStep(files, previous, delta=0) {
  if(!files.length)return null;
  // Keep the same file on a timeline change if that path still exists.
  const found=previous ? files.indexOf(previous.path) : -1;
  const index=Math.max(0,Math.min(files.length-1,(found<0?(previous?.index??0):found)+delta));
  return {index,path:files[index]};
}
