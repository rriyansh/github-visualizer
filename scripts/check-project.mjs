import {createHash} from 'node:crypto';
import {readFile,readdir,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const root=fileURLToPath(new URL('../',import.meta.url));
const binary=process.argv[2];
const content=path=>readFile(resolve(root,path));
const publicFiles=(await readdir(resolve(root,'public'))).sort();
let checked=0;
if(binary==='lint'){
  for(const name of ['', 'public','scripts','test']){
    for(const file of await readdir(resolve(root,name))){
      if(!/\.(?:mjs|js)$/.test(file))continue;
      const path=resolve(root,name,file),status=spawnSync(process.execPath,['--check',path],{stdio:'inherit'});
      assert.equal(status.status,0,'Syntax check failed for '+name+'/'+file);checked++;
    }
  }
  for(const name of publicFiles.filter(x=>x.endsWith('.mjs')&&x!=='acorn.mjs')){
    const file=(await content('public/'+name)).toString('utf8');
    for(const entry of file.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.\/[^'"]+)['"]/g)){
      const candidate=resolve(root,'public',entry[1]);
      assert.ok(candidate.startsWith(resolve(root,'public')+'/')&&(await stat(candidate)).isFile(),'Missing or unsafely scoped module from '+name);
    }
  }
  console.log('Syntax and browser module references checked: '+checked+' JavaScript files.');
}else if(binary==='build'){
  const index=(await content('public/index.html')).toString('utf8');
  const matches=[...index.matchAll(/(?:src|href)="\/([A-Za-z0-9_.-]+\.(?:css|mjs))" integrity="((?:sha384-[A-Za-z0-9+/]{64})(?: sha384-[A-Za-z0-9+/]{64})?)"/g)];
  const expectedEntries=['app.mjs','style.css','liquid-glass.css','cloud-photo.css','fonts.css'];
  if(index.includes('href="/pro-live.css"'))expectedEntries.push('pro-live.css');
  assert.deepEqual(matches.map(match=>match[1]).sort(),expectedEntries.sort(),'All application entry assets must have integrity metadata.');
  for(const [,file,expected] of matches){
    const hash=createHash('sha384').update(await content('public/'+file)).digest('base64');
    assert.ok(expected.split(' ').includes('sha384-'+hash),'Integrity does not match public/'+file);
  }
  const acorn=createHash('sha256').update(await content('public/acorn.mjs')).digest('hex');
  assert.equal(acorn,'76254fc76529713b4dfd2532972d17a991ffd9aafeebb1f977445b5506b9fb0b','Vendored parser does not match its reviewed distribution.');
  const shell=(await content('public/sw.js')).toString('utf8');
  for(const [,asset] of shell.matchAll(/'\/([a-z0-9_.-]+\.[a-z0-9]+)'/g))assert.ok((await stat(resolve(root,'public',asset))).isFile(),'Missing offline shell asset '+asset);
  for(const font of publicFiles.filter(x=>x.endsWith('.woff2')))assert.equal((await content('public/'+font)).subarray(0,4).toString(),'wOF2');
  await import(new URL('../server.mjs',import.meta.url));
  console.log('Verified the native ESM release, asset integrity, and complete offline shell. No bundler required.');
}else throw Error('Use lint or build.');
