import assert from 'node:assert/strict';
import test from 'node:test';
import {HttpError,httpSecurityHeaders,publicError} from '../http-security.mjs';

test('never reflects unexpected error messages, stacks, or untyped status values', () => {
  const internal=Object.assign(new Error('secret token /srv/x'),{status:403});
  assert.deepEqual(publicError(internal),{status:500,body:{error:'Unexpected server error.'}});
  assert.deepEqual(publicError(new HttpError(500,'token exposed')),{status:500,body:{error:'Unexpected server error.'}});
  assert.deepEqual(publicError(new HttpError(429,'Try later.',{code:'github_rate_limit',retryAfter:19})),
    {status:429,body:{error:'Try later.',code:'github_rate_limit'},retryAfter:19});
});

test('restricts scripts and allows only a valid hash for JSON-LD', () => {
  const digest='A'.repeat(43)+'=';
  const local=httpSecurityHeaders({structuredDataHash:"'; script-src *"});
  assert.equal(local['Strict-Transport-Security'],undefined);
  assert.match(local['Content-Security-Policy'],/script-src 'self'; script-src-attr 'none'/);
  assert.doesNotMatch(local['Content-Security-Policy'],/script-src[^;]*unsafe-inline|script-src \*/);
  const tls=httpSecurityHeaders({structuredDataHash:digest,publicHttps:true});
  assert.ok(tls['Content-Security-Policy'].includes("'sha256-"+digest+"'"));
  assert.equal(tls['X-Frame-Options'],'DENY');
  assert.equal(tls['X-Content-Type-Options'],'nosniff');
  assert.ok(['no-referrer','strict-origin-when-cross-origin'].includes(tls['Referrer-Policy']));
  assert.equal(tls['Strict-Transport-Security'],'max-age=31536000');
});
