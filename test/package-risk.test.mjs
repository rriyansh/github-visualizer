import test from 'node:test';
import assert from 'node:assert/strict';
import {collectPackageVersions,isNewerNpmVersion,isPackageManifest} from '../public/package-risk.mjs';
const json=(path,value)=>({path,content:JSON.stringify(value)});
const pkg=(name,version)=>({version,resolved:'https://registry.npmjs.org/'+name+'/-/'+name.split('/').at(-1)+'-'+version+'.tgz'});

test('matches workspace direct dependencies to hoisted and nearer resolved npm versions',()=>{
  const report=collectPackageVersions([
    json('package.json',{dependencies:{tool:'^1'}}),
    json('apps/ui/package.json',{dependencies:{tool:'^2','@scope/core':'~1.0'}}),
    json('package-lock.json',{packages:{'':{},'apps/ui':{},'node_modules/tool':pkg('tool','1.0.4'),
      'apps/ui/node_modules/tool':pkg('tool','2.1.2'),'node_modules/@scope/core':pkg('@scope/core','1.0.1'),
      'node_modules/transitive':pkg('transitive','3.0.0')}})
  ]);
  assert.equal(report.unresolved,0);
  assert.deepEqual(report.packages.find(x=>x.name==='tool'&&x.version==='2.1.2').modules,['apps/ui']);
  assert.deepEqual(report.packages.find(x=>x.name==='@scope/core').manifests,['apps/ui/package.json','package-lock.json']);
  assert.equal(report.packages.find(x=>x.name==='transitive').direct,false);
  assert.equal(report.packages[0].direct,true);
});

test('only sends exact registrable versions: local, alias, unresolved and malformed evidence are excluded',()=>{
  const report=collectPackageVersions([
    json('module/package.json',{dependencies:{bad:'1.2.3',missing:'^2.0.0',alias:'npm:legit@1.2.3',exact:'3.0.0'}}),
    json('module/package-lock.json',{packages:{'node_modules/bad':{version:'1.2.3',resolved:'file:../other'},
      'node_modules/alias':{name:'legit',version:'1.2.3'},'node_modules/foreign':{version:'1.0.0',resolved:'https://example.test/foreign.tgz'}}}),
    {path:'apps/requirements.txt',content:'requests==2.31.0\nFoo_Bar[extra]==1.0rc1; python_version > "3.9"\nbad>=3\nlocal @ file://thing\n# ignored'},
    {path:'broken/package.json',content:'['},
  ]);
  assert.deepEqual(report.packages.map(({ecosystem,name,version})=>[ecosystem,name,version]),[
    ['PyPI','foo-bar','1.0rc1'],['PyPI','requests','2.31.0'],['npm','exact','3.0.0'],
  ]);
  assert.equal(report.invalidManifests,1);
  assert.ok(report.unresolved>=6);
  assert.equal(isPackageManifest('node_modules/risk/package.json'),false);
  assert.equal(isPackageManifest('../package.json'),false);
});

test('deduplicates legacy lock entries by exact version and reports capped query coverage',()=>{
  const entries=json('package-lock.json',{dependencies:{first:{...pkg('first','1.0.0'),dependencies:{second:pkg('second','2.0.0')}},second:pkg('second','2.0.0')}});
  const report=collectPackageVersions([entries],{limit:1});
  assert.equal(report.totalVersions,2);
  assert.equal(report.packages.length,1);
  assert.equal(report.truncated,true);
  assert.deepEqual(collectPackageVersions([entries]).packages[1].modules,['(root)']);
});

test('compares conservative npm semver with prerelease ordering without classifying age as a vulnerability',()=>{
  assert.equal(isNewerNpmVersion('1.3.2','1.20.0'),true);
  assert.equal(isNewerNpmVersion('2.0.0','1.20.0'),false);
  assert.equal(isNewerNpmVersion('1.0.0-rc.2','1.0.0-rc.10'),true);
  assert.equal(isNewerNpmVersion('1.0.0-rc.2','1.0.0'),true);
  assert.equal(isNewerNpmVersion('1.0.0+old','1.0.0+new'),false);
  assert.equal(isNewerNpmVersion('^1.0.0','2.0.0'),null);
  assert.equal(isNewerNpmVersion('1.0.0-01','2.0.0'),null);
});
