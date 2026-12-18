import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTreeSizes} from '../repo-sizes.mjs';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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

test('ranks blobs from a real SHA-256 repository',t=>{
  const directory=mkdtempSync(join(tmpdir(),'viz-sha256-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:directory});
  git('init','-q','--object-format=sha256');
  writeFileSync(join(directory,'sample.txt'),'sample');
  git('add','sample.txt');
  const tree=git('write-tree').toString().trim();
  assert.deepEqual(parseTreeSizes(git('ls-tree','--full-tree','-r','-l','-z',tree)),{
    files:[{path:'sample.txt',bytes:6}],totalBytes:6,totalFiles:1,truncated:false,unavailable:0,
  });
});
test('regular blobs with unavailable sizes visibly count as missing',()=>{
  const bytes=Buffer.from('100644 blob '+'a'.repeat(40)+'       -\tmissing\0');
  assert.equal(parseTreeSizes(bytes).unavailable,1);
});
