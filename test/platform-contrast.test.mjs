import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const contrast=(a,b)=>{
 const light=hex=>{
  const components=Array.from(hex.match(/../g),x=>parseInt(x,16)/255)
   .map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);
  return components[0]*.2126+components[1]*.7152+components[2]*.0722;
 };
 const intensities=[light(a),light(b)].sort((x,y)=>y-x);
 return (intensities[0]+.05)/(intensities[1]+.05);
};
test('new palette states and size labels meet 4.5:1 text contrast',async()=>{
 const css=await readFile(new URL('../public/style.css',import.meta.url),'utf8');
 const panel=await readFile(new URL('../public/platform-panels.mjs',import.meta.url),'utf8');
 const option=/\.command-palette-option\[aria-selected=true\]\{background:#([\da-f]{6});color:#([\da-f]{6})/i.exec(css);
 assert(option);assert(contrast(option[1],option[2])>=4.5);
 const text=/\.size-map-label\{fill:#([\da-f]{6})/i.exec(css)?.[1];
 const swatches=/const colors=\[(.*?)\];/.exec(panel)?.[1].match(/[\da-f]{6}/g);
 assert(text&&swatches.length===6);
 for(const swatch of swatches)assert(contrast(text,swatch)>=4.5);
});
