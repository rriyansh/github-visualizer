import test from 'node:test';
import assert from 'node:assert/strict';
import {readRepositoryDiff,readDiffEvidence} from '../diff-api.mjs';

const repo='owner/project', prefix='/repos/'+repo, a='a'.repeat(40), b='b'.repeat(40), c='c'.repeat(40);
const branchFixture=(target)=>target===prefix+'/branches/main'?{name:'main',commit:{sha:a}}
  :target===prefix+'/branches/patch%2Fone'?{name:'patch/one',commit:{sha:b}}:null;

test('pins revisions, projects changes, and omits patch content',async()=>{
  const lookup=async(target)=>branchFixture(target)??(
    target===prefix+'/compare/'+a+'...'+b+'?per_page=1'?{
      base_commit:{sha:a},merge_base_commit:{sha:c},files:[
        {filename:'old.js',status:'removed',patch:'not for clients'},
        {filename:'new.js',previous_filename:'prior.js',status:'renamed'},
        {filename:'../../bad.js',status:'added'},
      ],
    }:assert.fail(target));
  const result=await readRepositoryDiff(repo,{base:'main',head:'patch/one'},{lookup});
  assert.deepEqual(result,{base:a,head:b,mergeBase:c,publicHead:true,pullRequest:null,truncated:true,
    files:[{path:'old.js',status:'deleted'},{path:'new.js',status:'renamed',previousPath:'prior.js'}]});
});

test('rejects alternative origins, repository mismatches, trailing newline and invalid revisions before lookup',async()=>{
  const lookup=()=>assert.fail('invalid input made an upstream request');
  for(const pr of ['https://github.com.bad/owner/project/pull/2','https://github.com/other/project/pull/2',
    'https://github.com/owner/project/pull/2\n','https://github.com/owner/project/pull/2?x=1']){
    await assert.rejects(readRepositoryDiff(repo,{pr},{lookup}),{status:400});
  }
  for(const head of ['a..b','refs/../main','main\n',b+'\n','refs//main','x.lock']){
    await assert.rejects(readRepositoryDiff(repo,{base:'main',head},{lookup}),{status:400});
  }
});

test('public PR bounds reported filenames and does not assert unsupported dependency evidence',async()=>{
  const lookup=async(target)=>{
    if(target===prefix+'/pulls/12')return {base:{sha:a,repo:{full_name:repo}},
      head:{sha:b,repo:{private:false,visibility:'public'}},changed_files:150};
    if(target===prefix+'/pulls/12/files?per_page=100')return [{filename:'src/new.js',status:'added'}];
    assert.fail(target);
  };
  const comparison=await readRepositoryDiff(repo,{pr:'https://github.com/owner/project/pull/12'},{lookup});
  assert.deepEqual(comparison,{base:a,head:b,mergeBase:null,publicHead:true,pullRequest:12,truncated:true,
    files:[{path:'src/new.js',status:'added'}]});
  const evidence=await readDiffEvidence(repo,comparison,{lookup});
  assert.equal(evidence.complete,false);
  assert.equal(evidence.reason,'unverified-revisions');
});

test('edge evidence reads the verified merge base and head, and marks unread sources incomplete',async()=>{
  const paths=[];
  const lookup=async(target)=>{
    paths.push(target);
    const path='src/file name.js';
    if(!target.startsWith(prefix+'/contents/src/file%20name.js?ref='))return {type:'symlink'};
    const content=target.endsWith(c)?"import './before.js';":"import './after.js';";
    return {path,type:'file',encoding:'base64',size:Buffer.byteLength(content),content:Buffer.from(content).toString('base64')};
  };
  const result=await readDiffEvidence(repo,{base:a,head:b,mergeBase:c,
    files:[{path:'src/file name.js',status:'modified'},{path:'unread.js',status:'added'}]},{lookup});
  assert.deepEqual(paths,[prefix+'/contents/src/file%20name.js?ref='+c,
    prefix+'/contents/src/file%20name.js?ref='+b,prefix+'/contents/unread.js?ref='+b]);
  assert.deepEqual(result,{added:[{from:'src/file name.js',to:'./after.js'}],
    removed:[{from:'src/file name.js',to:'./before.js'}],complete:false,checkedFiles:1,candidateFiles:2,unavailableFiles:1});
});
