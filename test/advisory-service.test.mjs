import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePackages,queryPackageRisk} from '../advisory-service.mjs';
const npm={ecosystem:'npm',name:'@scope/lib',version:'1.2.3'};
const py={ecosystem:'PyPI',name:'sample',version:'2.3.4'};
test('limits and deduplicates safe registry version tuples',()=>{
  assert.deepEqual(validatePackages([npm,{...npm,path:'private/example'},py]),[npm,py]);
  for(const row of [{...npm,name:'../bad'},{...npm,version:'^1.2.3'},{...py,name:'https://example.test/foo'},{...npm,ecosystem:'unknown'}])
    assert.throws(()=>validatePackages([row]),{status:400});
});
test('sends only package identity and keeps advisories separate from latest',async()=>{
  const result=await queryPackageRisk([npm,py],{latest:true,fetcher:async (url,opts)=>{
    assert.equal(opts.redirect,'error');
    if(url.includes('registry.npmjs.org')){
      assert.match(url,/%40scope%2Flib\/latest$/);
      return Response.json({name:npm.name,version:'2.1.0'});
    }
    assert.equal(url,'https://api.osv.dev/v1/querybatch');
    assert.deepEqual(JSON.parse(opts.body),{queries:[npm,py].map(({ecosystem,name,version})=>({package:{ecosystem,name},version}))});
    return Response.json({results:[{vulns:[{id:'GHSA-aaaa-bbbb-cccc'}],next_page_token:'more'},{}]});
  }});
  assert.deepEqual(result.packages[0],{...npm,advisories:['GHSA-aaaa-bbbb-cccc'],partial:true,latest:'2.1.0'});
  assert.deepEqual(result.packages[1],{...py,advisories:[],partial:false,latest:null});
});
test('a missing or oversized response leaves status unknown',async()=>{
  const result=await queryPackageRisk([npm],{fetcher:async()=>new Response('x'.repeat(1024*1024+1))});
  assert.equal(result.advisoryAvailable,false);assert.equal(result.packages[0].advisories,null);
  const mismatch=await queryPackageRisk([npm],{fetcher:async()=>Response.json({results:[]})});
  assert.equal(mismatch.packages[0].advisories,null);
});
