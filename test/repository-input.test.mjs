import assert from 'node:assert/strict';
import test from 'node:test';
import {parseRepositoryInput} from '../public/repository-input.mjs';

test('normalizes only recognized GitHub repository forms', () => {
  const expected = {owner:'Octo',repo:'Hello.World',key:'octo/hello.world',url:'https://github.com/octo/hello.world'};
  for (const value of ['Octo/Hello.World','Octo/Hello.World.git/','HTTPS://GITHUB.COM/Octo/Hello.World.GIT/','https://www.github.com/Octo/Hello.World']) {
    assert.deepEqual(parseRepositoryInput(value), expected, value);
  }
  assert.equal(parseRepositoryInput('owner/.github').repo, '.github');
  assert.equal(parseRepositoryInput('a'.repeat(39)+'/'+'r'.repeat(100)+'.git').repo.length, 100);
});

test('rejects whitespace, traversal, alternate origins and injected syntax', () => {
  for (const value of [
    null, {}, 2, '', 'a'.repeat(40)+'/r','owner/'+'r'.repeat(101),
    ' owner/repo','owner/repo ','owner/repo\n','owner/repo\r\n','owner/repo\u0000',
    'owner/répo','owner/../repo','owner/.','owner/..','owner/...git','owner/.git','owner/repo.git.git',
    'owner/repo//','owner/%2e%2e','owner/repo%2fextra','owner/repo?x','owner/repo#x',
    'owner/<x>','owner/repo;echo','owner/repo\\x','owner/repo@evil','owner/repo:443',
    'https://github.com.evil.test/owner/repo','https://github.com@evil.test/owner/repo',
    'https://u:p@github.com/owner/repo','https://github.com:443/owner/repo',
    'https://github.com./owner/repo','https://api.github.com/owner/repo','https://github.com//owner/repo',
    'http://github.com/owner/repo','//github.com/owner/repo','git@github.com:owner/repo',
    'https:\\github.com/owner/repo','https://github.com/owner/repo/tree/main'
  ]) assert.equal(parseRepositoryInput(value), null, String(value));
});
