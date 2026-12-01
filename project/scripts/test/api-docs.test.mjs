'use strict';
// api-docs.test.mjs — API 문서(frontend-vanilla-js/developers/openapi.json)와 서버(backend-cloudflare-workers/index.js)가 같은 말을 하는지 본다.
// 문서는 손으로 쓰므로 길을 더하거나 뺄 때 한쪽만 고치기 쉽다. 어긋나면 여기서 걸린다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { handle } from '../../../backend-cloudflare-workers/index.js';
import { groupsOf, renderApiIndex, renderApiReference, renderSchemas, slug } from '../lib/api-reference.mjs';
import { createWorld, ENV } from './fake-supabase.mjs';

const ORIGIN = 'https://lens.example.org';
const read = (path) => readFile(new URL(`../../../${path}`, import.meta.url), 'utf8');
const spec = JSON.parse(await read('frontend-vanilla-js/developers/openapi.json'));
const source = await read('backend-cloudflare-workers/index.js');

const operations = Object.entries(spec.paths).flatMap(([path, item]) => Object.keys(item).map((method) => ({ path, method, op: item[method] })));

// $ref 를 따라가 실제 정의를 찾는다. 가리키는 곳이 없으면 undefined 다
const resolve = (node) => {
  let current = node;
  while (current && typeof current.$ref === 'string') current = current.$ref.slice(2).split('/').reduce((at, key) => at?.[key], spec);
  return current;
};

const refsIn = (node, found = []) => {
  if (Array.isArray(node)) for (const item of node) refsIn(item, found);
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref') found.push(value);
      else refsIn(value, found);
    }
  }
  return found;
};

const call = (method, path, { cookie, body } = {}) => {
  const world = createWorld();
  const headers = { origin: ORIGIN };
  if (cookie) headers.cookie = cookie(world);
  if (body !== undefined) headers['content-type'] = 'application/json';
  return handle(new Request(ORIGIN + path, { method: method.toUpperCase(), headers, body, redirect: 'manual' }), ENV, { fetch: world.fetch });
};

test('문서의 길과 서버가 받는 길이 같다', () => {
  const served = new Set(source.match(/'\/api\/[a-z0-9/-]+'/g).map((quoted) => quoted.slice(1, -1)));
  assert.deepEqual([...served].sort(), Object.keys(spec.paths).sort());
});

test('문서의 모든 길과 메서드를 서버가 받는다', async () => {
  for (const { path, method } of operations) {
    // 운영 수치는 운영자가 아니면 일부러 없는 길처럼 답한다. 받는지는 project/scripts/test/visits.test.mjs 가 운영자 계정으로 본다
    if (path === '/api/admin/stats') continue;
    const response = await call(method, path, method === 'post' ? { body: '{}' } : {});
    const error = response.headers.get('content-type')?.startsWith('application/json') ? (await response.json()).error : null;
    assert.notEqual(error, 'not_found', `${method} ${path}`);
    assert.notEqual(error, 'method', `${method} ${path}`);
  }
});

test('문서에 없는 길과 메서드는 서버도 받지 않는다', async () => {
  assert.equal((await call('get', '/api/nothing')).status, 404);
  assert.equal((await call('post', '/api/nothing', { body: '{}' })).status, 404);
  assert.equal((await call('put', '/api/me')).status, 405);
  assert.equal((await call('delete', '/api/history')).status, 405);
});

test('로그인이 필요하다고 적은 길은 로그인 없이 401 로 답한다', async () => {
  // 주소로 여는 길(이동으로 답함)과 입력 확인이 먼저인 길은 아래에서 따로 본다
  const bodies = {
    '/api/consent': { version: (await (await call('get', '/api/me')).json()).consentVersion },
    '/api/account/delete': { confirm: 'delete' },
    '/api/scan-finish': { scan: '00000000-0000-4000-8000-000000000000', summary: {} },
    '/api/scan-url': { url: 'https://site.example.com/' },
    '/api/scan-asset': { scan: '00000000-0000-4000-8000-000000000000', url: 'https://site.example.com/a.css' },
    '/api/files/begin': { kind: 'html', name: 'a.html', bytes: 10 },
    '/api/files/seal': { id: '00000000-0000-4000-8000-000000000000' },
    '/api/files/delete': {},
    '/api/history/delete': {},
    '/api/sitemap': { url: 'https://site.example.com/' },
    '/api/shares/create': { report: { findings: [], scannedAt: '2026-11-30T00:00:00.000Z' }, days: 7 },
    '/api/keys/create': { name: '시험' },
    '/api/keys/revoke': { id: '00000000-0000-4000-8000-000000000000' },
    '/api/watches/add': { host: 'site.example.com', path: '/' },
  };
  const query = '?id=00000000-0000-4000-8000-000000000000&seq=0';
  for (const { path, method, op } of operations) {
    const needsLogin = (op.security ?? spec.security).length > 0;
    // 운영 수치는 운영자가 아닌 모든 요청에 404 로 답한다(project/scripts/test/visits.test.mjs 가 본다)
    if (path === '/api/auth/link' || path === '/api/admin/stats') continue;
    // 색을 먼저 확인하는 길은 바른 색을 준다
    const ask = path === '/api/v1/contrast' ? '?fg=%23000&bg=%23fff' : '';
    let response;
    if (path === '/api/files/chunk' && method === 'post') {
      response = await handle(new Request(ORIGIN + path + query, { method: 'POST', headers: { origin: ORIGIN }, body: 'QUJD' }), ENV, { fetch: createWorld().fetch });
    } else {
      response = await call(method, path + (path === '/api/files/chunk' ? query : ask), method === 'post' ? { body: JSON.stringify(bodies[path] ?? {}) } : {});
    }
    if (needsLogin) {
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.ok(op.responses['401'], `${method} ${path} 의 문서에 401 이 있어야 한다`);
    } else {
      assert.notEqual(response.status, 401, `${method} ${path}`);
    }
  }
});

test('POST 는 모두 다른 출처의 요청을 403 으로 거절한다고 적는다', async () => {
  for (const { path, method, op } of operations) {
    if (method !== 'post') continue;
    assert.ok(op.responses['403']?.['x-errors']?.includes('origin'), path);
    const response = await handle(new Request(ORIGIN + path, { method: 'POST', headers: { origin: 'https://evil.example.com', 'content-type': 'application/json' }, body: '{}' }), ENV, { fetch: createWorld().fetch });
    assert.equal(response.status, 403, path);
  }
});

test('문서에 적은 error 값은 서버 코드에 있고, 서버가 내는 error 값은 문서에 있다', () => {
  const documented = new Set(spec.components.schemas.Error.properties.error.enum);
  const emitted = new Set([...source.matchAll(/error: '([a-z_]+)'/g)].map((match) => match[1]));
  // 일부 값은 삼항식으로 고른다(로그인 여부에 따라 upstream 또는 login)
  for (const match of source.matchAll(/error: [^,}]*\? '([a-z_]+)' : '([a-z_]+)'/g)) emitted.add(match[1]).add(match[2]);
  assert.deepEqual([...documented].sort(), [...emitted].sort());
  for (const { path, method, op } of operations) {
    for (const [status, response] of Object.entries(op.responses)) {
      for (const code of response['x-errors'] ?? resolve(response)?.['x-errors'] ?? []) assert.ok(documented.has(code), `${method} ${path} ${status}: ${code}`);
    }
  }
});

test('문서 안의 참조는 모두 실제 정의를 가리킨다', () => {
  for (const ref of refsIn(spec)) {
    assert.match(ref, /^#\//);
    assert.ok(resolve({ $ref: ref }), ref);
  }
});

test('모든 길에 요약 · 설명 · 태그가 있고 태그는 목록에 있는 것만 쓴다', () => {
  const tags = new Set(spec.tags.map((tag) => tag.name));
  for (const { path, method, op } of operations) {
    assert.ok(op.summary && op.description, `${method} ${path}`);
    assert.equal(op.tags.length, 1, `${method} ${path}`);
    assert.ok(tags.has(op.tags[0]), `${method} ${path}`);
  }
});

test('문서가 적는 한도와 쿠키 이름은 서버의 값과 같다', async () => {
  const { LIMITS } = await import('../../../backend-cloudflare-workers/lib/plans.js');
  const { COOKIE } = await import('../../../backend-cloudflare-workers/lib/session.js');
  assert.equal(spec.paths['/api/scan-url'].post.requestBody.content['application/json'].schema.properties.url.maxLength, LIMITS.urlLength);
  assert.match(spec.paths['/api/scan-asset'].post.description, new RegExp(`검사당 ${LIMITS.stylesPerScan}장`));
  assert.equal(spec.components.securitySchemes.session.name, COOKIE.access);
  assert.ok(spec.components.securitySchemes.session.description.includes(COOKIE.refresh));
});

test('화면은 문서의 모든 길을 한 번씩, 겹치지 않는 id 로 싣는다', () => {
  const html = renderApiReference(spec) + renderSchemas(spec);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const { path, method } of operations) assert.ok(ids.includes(slug(method, path)), `${method} ${path}`);
  assert.equal(groupsOf(spec).reduce((sum, group) => sum + group.operations.length, 0), operations.length);
  for (const group of groupsOf(spec)) assert.ok(renderApiIndex(spec).includes(`href="#${group.id}"`));
  // 표의 칸은 문서의 글을 그대로 옮기되 태그로 해석되지 않게 한다
  assert.equal(/<script|onerror=/i.test(html), false);
});

test('켠 빌드에만 API 문서 화면이 있고, 채우지 못한 자리표시가 남지 않는다', async () => {
  const on = await read('dist/site-account/developers/index.html');
  assert.equal(/<!-- @/.test(on), false);
  assert.ok(on.includes(`문서 판 ${spec.info.version}`));
  for (const { path, method } of operations) assert.ok(on.includes(`id="${slug(method, path)}"`), `${method} ${path}`);
  await assert.rejects(read('dist/site/developers/index.html'));
  await assert.rejects(read('dist/site/developers/openapi.json'));
  // 만든 방식 화면은 두 빌드 모두에 있고, 끈 빌드는 서버 이야기를 하지 않는다
  const about = await read('dist/site/about/index.html');
  assert.equal(/<!-- @/.test(about), false);
  assert.equal(/Supabase|\/developers\/|\/pricing\//.test(about), false);
  assert.match(await read('dist/site-account/about/index.html'), /href="\/developers\/"/);
});
