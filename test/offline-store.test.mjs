import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareOfflineReplay,loadOfflineReplay} from '../public/offline-store.mjs';

const SHA='a'.repeat(40);
const makeChange=(path,status='A')=>({path,status,added:1,deleted:0,arbitrary:'discard'});
const fixture=()=>({meta:{repo:'Example/Project',head:SHA,defaultBranch:'main',
  owner:{login:'Example',url:'https://example.invalid/account',avatarUrl:'https://example.invalid/photo'}},
  commits:[{sha:SHA,date:'2026-01-04T18:32:00Z',author:'Dev',authorId:'id',changes:[
    makeChange('src/index.js'),makeChange('README.md'),makeChange('.env.production'),
    makeChange('config/credentials.json'),makeChange('../escape.js'),makeChange('illegal.js','R')
  ]}], history:new Map(), unrelated:'discard'});

test('offline replay preserves safe history without persisting application-only state',()=>{
  const record=prepareOfflineReplay(fixture(),{now:1});
  assert.equal(record.repo,'example/project');assert.equal(record.savedAt,1);
  assert.equal(record.snapshot.meta.owner.avatarUrl,'');assert.equal(record.snapshot.meta.owner.url,'https://github.com/Example');
  assert.equal(record.snapshot.meta.head,SHA);
  assert.deepEqual(record.snapshot.commits[0].changes,[{path:'src/index.js',status:'A',added:1,deleted:0,binary:false},
    {path:'README.md',status:'A',added:1,deleted:0,binary:false}]);
  assert(!('history' in record.snapshot));assert(!('unrelated' in record.snapshot));
});

test('offline documents are exact, commit-pinned, secret-filtered, deduplicated and byte-bounded',()=>{
  const index={sha:SHA,path:'src/index.js',content:'export const x = 1;\r\n'};
  const record=prepareOfflineReplay(fixture(),{files:[
    index,{...index,content:'not the first'},{...index,sha:'b'.repeat(40)},
    {...index,path:'.env'},{...index,path:'nested/private-key.txt'},
    {...index,path:'demo.js',content:'const token = "test_fixture_secret";'},
    {...index,path:'binary.js',content:'\0'}, {...index,path:'huge.js',content:'é'.repeat(160000)},
    ...Array.from({length:30},(_,i)=>({...index,path:'src/'+i+'.js'}))
  ]});
  assert.deepEqual(record.files[0],index);
  assert.equal(record.files.length,24);assert.deepEqual(record.files[1],{...index,path:'src/0.js'});
});

test('malformed repository identity, history and head are rejected',()=>{
  const badRepo=fixture();badRepo.meta.repo='https://github.com.example.invalid/example/project';
  assert.throws(()=>prepareOfflineReplay(badRepo),/cannot be saved/);
  const badHead=fixture();badHead.meta.head='c'.repeat(40);
  assert.throws(()=>prepareOfflineReplay(badHead),/invalid head/);
  const badTime=fixture();badTime.commits[0].date='yesterday';
  assert.throws(()=>prepareOfflineReplay(badTime),/cannot be saved/);
});

test('missing IndexedDB yields an actionable error',async()=>{
  await assert.rejects(loadOfflineReplay('example/project'),/not available in this browser/);
});
