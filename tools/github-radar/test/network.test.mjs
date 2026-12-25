import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSystemProxy,networkError} from '../lib/network.mjs';
import {getText, enrich} from '../lib/trending.mjs';
test('system proxy parsing supports single and per-protocol settings',()=>{
  assert.equal(parseSystemProxy('localhost:8080'),'http://localhost:8080/');
  assert.equal(parseSystemProxy('http=localhost:8080;https=localhost:8081'),'http://localhost:8081/');
  assert.equal(parseSystemProxy('socks=localhost:8080'),null);
  assert.equal(parseSystemProxy('HTTP=localhost:8080; HTTPS=localhost:8081; '),'http://localhost:8081/');
});
test('rate-limit hints use reset times only for exhausted quotas and keep the response private', async () => {
  const original = globalThis.fetch;
  process.env.RADAR_NETWORK_MODE = 'direct';
  const reset = Math.floor(Date.now() / 1000) + 3600;
  try {
    globalThis.fetch = async () => new Response('private upstream body', { status: 403, headers: {
      'x-ratelimit-reset': String(reset), 'x-ratelimit-remaining': '0'
    } });
    await assert.rejects(getText('https://api.github.com/rate_limit'), error => {
      assert.equal(error.retryAt, new Date(reset * 1000).toISOString());
      assert.equal(error.code, 'HTTP_403');
      assert.doesNotMatch(error.message, /private upstream/);
      return true;
    });
    globalThis.fetch = async () => new Response('', { status: 403, headers: {
      'x-ratelimit-reset': String(reset), 'x-ratelimit-remaining': '20'
    } });
    await assert.rejects(getText('https://api.github.com/rate_limit'), error => !error.retryAt);
    globalThis.fetch = async () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
    await assert.rejects(getText('https://api.github.com/rate_limit'), error => Date.parse(error.retryAt) > Date.now() + 50000);
    assert.equal(networkError(new DOMException('test', 'TimeoutError'), 'github.com').code, 'TIMEOUT');
  } finally {
    globalThis.fetch = original;
  }
});
test('bad metadata never becomes a successful cache entry or leaks response text', async () => {
  process.env.RADAR_NETWORK_MODE = 'direct';
  const original = globalThis.fetch;
  try {
    for (const body of ['<html>private response</html>', '{}', '{"archived":false,"topics":"private response"}']) {
      globalThis.fetch = async () => new Response(body);
      await assert.rejects(enrich({ name: 'example/repo' }), error => {
        assert.match(error.message, /格式无效/);
        assert.doesNotMatch(error.message, /private response/);
        return true;
      });
    }
  } finally {
    globalThis.fetch = original;
  }
});

test('transient failure retries with backoff, permanent HTTP failure stops, error is actionable and redacted',async()=>{
  process.env.RADAR_NETWORK_MODE='direct';const saved=globalThis.fetch;let calls=0;
  try{
    globalThis.fetch=async()=>{if(++calls<3)throw Object.assign(new TypeError('fetch failed'),{cause:{code:'ECONNRESET'}});return new Response('ok');};
    const delays=[];
    assert.equal(await getText('https://github.com/trending',{}, {delay:async ms=>delays.push(ms)}),'ok');
    assert.equal(calls,3);assert.equal(delays.length,2);assert.ok(delays[1]>delays[0]);
    calls=0;globalThis.fetch=async()=>{calls++;return new Response('limited',{status:403});};
    await assert.rejects(getText('https://api.github.com/rate_limit'),/HTTP_403/);assert.equal(calls,1);
    const error=networkError({cause:{code:'ENOTFOUND'},message:'secret-password'},'github.com');
    assert.match(error.message,/DNS/);assert.ok(!error.message.includes('secret-password'));
  }finally{globalThis.fetch=saved;}
});
