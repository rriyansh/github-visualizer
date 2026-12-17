// Material Symbols Outlined arrow_downward, Google, Apache-2.0.
const ARROW='M440-800v487L216-537l-56 57 320 320 320-320-56-57-224 224v-487h-80Z';
const SVG='http://www.w3.org/2000/svg';

export function connectorPath(fromX,fromY,toX,toY,radius=8) {
  const dx=toX-fromX,dy=toY-fromY;
  if(!dx||dy<=0)return 'M'+fromX+','+fromY+' L'+toX+','+toY;
  const sign=Math.sign(dx), bend=Math.min(radius,Math.abs(dx)/2,dy/4), mid=(fromY+toY)/2;
  return 'M'+fromX+','+fromY+' V'+(mid-bend)
    +' Q'+fromX+','+mid+' '+(fromX+sign*bend)+','+mid
    +' H'+(toX-sign*bend)+' Q'+toX+','+mid+' '+toX+','+(mid+bend)
    +' V'+toY;
}

export function arrowGlyph(doc,{x,y,width=18,height=26,horizontal=false}={}){
  const glyph=doc.createElementNS(SVG,'svg');
  glyph.setAttribute('class',horizontal?'material-edge-arrow is-horizontal':'material-edge-arrow');
  glyph.setAttribute('viewBox','0 -960 960 960');
  glyph.setAttribute('preserveAspectRatio','none');
  glyph.setAttribute('aria-hidden','true');
  glyph.setAttribute('focusable','false');
  glyph.setAttribute('width',String(width));
  glyph.setAttribute('height',String(height));
  if(Number.isFinite(x))glyph.setAttribute('x',String(x-width/2));
  if(Number.isFinite(y))glyph.setAttribute('y',String(y-height*5/6));
  const path=doc.createElementNS(SVG,'path');
  path.setAttribute('d',ARROW);path.setAttribute('fill','currentColor');
  glyph.append(path);return glyph;
}
