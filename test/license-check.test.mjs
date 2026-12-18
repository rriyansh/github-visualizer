import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLicenseReport,isLicenseManifest} from '../public/license-check.mjs';
const json=(path,data)=>({path,content:JSON.stringify(data)});
test('keeps project declarations, locked versions, and unknown dependency evidence separate',()=>{
  const result=buildLicenseReport([
    json('package.json',{name:'workspace-root',license:'MIT',dependencies:{tool:'^1',blind:'^2',pending:'^3'}}),
    json('package-lock.json',{packages:{'node_modules/tool':{version:'1.1.0',license:'GPL-3.0-only'},
      'node_modules/blind':{version:'2.1.0'}}}),
    json('apps/app/package.json',{name:'app',dependencies:{tool:'^1'}}),
  ]);
  const tool=result.packages.find(x=>x.name==='tool'), blind=result.packages.find(x=>x.name==='blind');
  assert.equal(tool.status,'review');assert.equal(tool.version,'1.1.0');
  assert.equal(tool.potentialConflict,true);assert.deepEqual(tool.projectLicenses,['MIT']);
  assert.deepEqual(tool.modules,['(root)','apps/app']);
  assert.deepEqual(tool.manifests,['apps/app/package.json','package-lock.json','package.json']);
  assert.equal(blind.status,'unknown');assert.equal(blind.license,null);
  assert.equal(result.packages.find(x=>x.name==='pending').version,null);
  assert.equal(result.packages.find(x=>x.name==='app').status,'missing');
  assert.equal(result.packages.find(x=>x.name==='workspace-root').status,'declared');
});
test('Python requirements do not imply license terms; project SPDX/classifiers are actual evidence',()=>{
  const result=buildLicenseReport([
    {path:'pyproject.toml',content:'[project]\nname = "name_thing"\nversion = "1.0"\nclassifiers = [\n "License :: OSI Approved :: MIT License",\n]\n[tool.other]\nlicense = "GPL-3.0-only"'},
    {path:'requirements-dev.txt',content:'name-thing==1.0\nunknown>=2\nexample==4.2\n'},
  ]);
  const same=result.packages.filter(x=>x.name==='name-thing');
  assert.equal(same.length,2);
  assert(same.every(x=>x.license==='MIT'&&x.status==='declared'));
  assert(result.packages.filter(x=>['unknown','example'].includes(x.name)).every(x=>x.status==='unknown'));
});
test('explicit absence, custom licenses, manifest conflicts, and approved subset differ',()=>{
  const result=buildLicenseReport([
    json('a/package.json',{name:'a',license:'UNLICENSED'}),
    json('b/package.json',{name:'b',license:'MIT OR (Apache-2.0 AND BSD-3-Clause)'}),
    json('c/package.json',{name:'c',license:'MIT MIT'}),
    json('d/package.json',{name:'d'}),
    json('a/package-lock.json',{packages:{'node_modules/shared':{version:'1.0.0',license:'ISC'}}}),
    json('b/package-lock.json',{packages:{'node_modules/shared':{version:'1.0.0',license:'MIT'}}}),
  ],{paths:['d/LICENSE.md']});
  const status=Object.fromEntries(result.packages.map(x=>[x.name,x.status]));
  assert.deepEqual(status,{c:'review',d:'review',shared:'review',a:'missing',b:'declared'});
  assert.match(result.packages.find(x=>x.name==='shared').reason,/Different/);
});
test('bounds reports, skips unsupported paths and counts broken manifests',()=>{
  assert.equal(isLicenseManifest('../package.json'),false);
  assert.equal(isLicenseManifest('node_modules/foo/package.json'),false);
  assert.equal(isLicenseManifest('docs/README.md'),false);
  const report=buildLicenseReport([{path:'bad/package.json',content:'nope'},json('package.json',{name:'root',license:'MIT',dependencies:{a:'*'}})],{limit:1});
  assert.equal(report.packages.length,1);assert.equal(report.totalPackages,2);
  assert.equal(report.truncated,true);assert.equal(report.invalidManifests,1);
});

test('foreign tarball license does not override evidence for the same registry name/version',()=>{
  const data=buildLicenseReport([
    json('a/package-lock.json',{packages:{'node_modules/lib':{version:'1.0.0',license:'MIT',resolved:'https://registry.npmjs.org/lib/-/lib-1.0.0.tgz'}}}),
    json('b/package-lock.json',{packages:{'node_modules/lib':{version:'1.0.0',license:'ISC',resolved:'https://downloads.example/lib-1.0.0.tgz'}}}),
  ]);
  assert.deepEqual(data.packages.find(x=>x.name==='lib').licenses,['MIT']);
});
