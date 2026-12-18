import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTreeSizes} from '../repo-sizes.mjs';
test('ranks exact regular Git blobs, preserves paths, and counts omitted tail bytes',()=>{
  const hash='a'.repeat(40);
  const result=parseTreeSizes(Buffer.from('100644 blob '+hash+'      7\ta\tb\0'+
    '100755 blob '+hash+'     99\tbig\0'+'120000 blob '+hash+'     12\tlink\0'),{limit:1});
  assert.deepEqual(result,{files:[{path:'big',bytes:99}],totalBytes:106,totalFiles:2,truncated:true,unavailable:0});
});
test('invalid UTF-8 is reported rather than guessed',()=>{
  const prefix=Buffer.from('100644 blob '+'a'.repeat(40)+' 12\t');
  const r=parseTreeSizes(Buffer.concat([prefix,Buffer.from([0xff,0])]));
  assert.equal(r.unavailable,1);assert.equal(r.totalFiles,0);
});
