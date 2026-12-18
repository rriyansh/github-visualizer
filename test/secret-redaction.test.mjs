import {test} from 'node:test';
import assert from 'node:assert/strict';
import {redactSecrets,isSensitiveSourcePath} from '../public/secret-redaction.mjs';
test('redacts supported credential patterns without changing line numbers',()=>{
  const contents=[
    'const pat = "ghp_'+'S'.repeat(36)+'";',
    'const jwt = "eyJ'+'abcde.payload.signature";',
    'const key = "AK'+'IA'+'A'.repeat(16)+'";',
    'const password = "fictional unfinished work";',
    '-----BEGIN PRIVATE KEY-----','never a real key','-----END PRIVATE KEY-----',
    'const token = process.env.PUBLIC_TOKEN;'
  ].join('\n');
  const safe=redactSecrets(contents);
  assert.equal(safe.redactions,5);
  assert.equal(safe.text.split('\n').length,contents.split('\n').length);
  assert.ok(safe.text.endsWith('const token = process.env.PUBLIC_TOKEN;'));
  assert.equal(redactSecrets(safe.text).text,safe.text);
});
test('filters credential paths but leaves normal source and reference expressions usable',()=>{
  for(const path of ['config/.env','config/.env.development.local','keys/server.key','.npmrc','id_ed25519'])assert.ok(isSensitiveSourcePath(path));
  for(const path of ['src/env.mjs','tokenizer.mjs','README.md'])assert.equal(isSensitiveSourcePath(path),false);
  assert.equal(redactSecrets('export const token = process.env.TOKEN;').redactions,0);
});
