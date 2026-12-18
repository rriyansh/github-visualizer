import test from 'node:test';
import assert from 'node:assert/strict';
import {makeVisualExport,visualExportBlob,jpegToPdf} from '../public/visual-export.mjs';

test('architecture generates escaped stand-alone vector markup and folder edges',async()=>{
  const model=makeVisualExport({kind:'architecture',title:'<script>alert(1)</script>',paths:['src/a.js','src/"<img>.js','README.md']});
  assert.equal(model.total,3);assert.equal(model.shown,3);assert.equal(model.truncated,false);
  assert.match(model.svg,/&lt;script&gt;/);assert.match(model.svg,/&quot;&lt;img&gt;/);
  assert.doesNotMatch(model.svg,/<script|<img|\son\w+=|\shref=/i);
  assert.match(model.svg,/Folder/);assert.match(model.svg,/M 66 \d+ V \d+ H 83/);
  const blob=await visualExportBlob(model,'svg');assert.equal(blob.type,'image/svg+xml');assert.equal(await blob.text(),model.svg);
});
test('bounded architecture export keeps the chosen path visible and discloses omissions',()=>{
  const paths=Array.from({length:500},(_,i)=>'src/file-'+String(i).padStart(4,'0')+'.js');
  const model=makeVisualExport({kind:'architecture',paths,selected:paths[290]});
  assert.equal(model.total,500);assert(model.shown<500);assert.equal(model.truncated,true);
  assert.match(model.svg,/file-0290\.js/);assert.match(model.svg,/of 500 files \(bounded export\)/);
  assert(model.width*model.height*4<16_000_000);
});
test('exports real directed edges with observed/static evidence, and ranks heatmap colors',()=>{
  const graph=makeVisualExport({kind:'dependencies',edges:[{from:'a',to:'b',observed:true},{from:'c',to:'d',static:true},{from:'c',to:'d',observed:true}]});
  assert.equal(graph.total,2);assert.match(graph.svg,/a → b/);assert.match(graph.svg,/c → d/);
  assert.match(graph.svg,/stroke-dasharray/);assert.match(graph.svg,/Static \+ observed/);
  const heat=makeVisualExport({kind:'complexity',rows:[{path:'lighter',band:'low',score:1},{path:'hotter',band:'high',score:11,longestFunction:14,maxBranches:5}]});
  assert(heat.svg.indexOf('hotter')<heat.svg.indexOf('lighter'));
  assert.match(heat.svg,/#fbe4d8/);assert.match(heat.svg,/Longest 14 lines/);
});
test('PDF contains byte-accurate cross-reference offsets and a JPEG image stream',()=>{
  const pdf=Buffer.from(jpegToPdf(new Uint8Array([255,216,255,217]),2240,580,1120,290));
  assert.equal(pdf.toString('ascii',0,8),'%PDF-1.4');
  const tuple=/startxref\n(\d+)\n%%EOF/.exec(pdf.toString('latin1'));
  const table=pdf.toString('latin1',Number(tuple[1])).split('\n');
  assert.deepEqual(table.slice(0,2),['xref','0 6']);
  for(let i=1;i<=5;i++){
    const offset=Number(table[i+2].slice(0,10));
    assert.equal(pdf.toString('ascii',offset,offset+7),i+' 0 obj');
  }
  assert.match(pdf.toString('latin1'),/MediaBox \[0 0 1120 290\]/);
  assert(pdf.includes(Buffer.from([255,216,255,217])));
});
