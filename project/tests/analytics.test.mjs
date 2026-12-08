'use strict';
// analytics.test.mjs — 방문 분석(Google Analytics 4)이 설정 한 곳의 측정 ID로, 정한 화면에만 들어가는지 본다.
// 동의 창의 동작은 site-account-e2e.test.mjs 가 브라우저에서 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { PAGES as COUNTED } from '../../backend-cloudflare-workers/lib/visits.js';

// 시험용 빌드는 한국어가 처음 보이는 배치라 /ko/ 아래의 화면이 없다
const PAGES = COUNTED.filter((path) => !path.startsWith('/ko/'));

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const id = /"GA_MEASUREMENT_ID"\s*:\s*"([^"]*)"/.exec(await read('backend-cloudflare-workers/wrangler.jsonc'))[1];
const WITHOUT = ['/account/', '/history/', '/admin/', '/shared/'];
const policy = (html) => /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)[1];

test('측정 ID는 GA4 형식이다', () => {
  assert.match(id, /^G-[A-Z0-9]{4,20}$/);
});

test('켠 빌드: 정한 화면에만 측정 ID와 동의 스크립트를 넣고 구글 주소만 더 연다', async () => {
  for (const path of [...PAGES, '/admin/']) {
    const html = await read(`dist/site-account${path}index.html`);
    const csp = policy(html);
    if (WITHOUT.includes(path.replace(/^\/en\//, '/'))) {
      assert.equal(html.includes('a11y-lens-ga'), false, path);
      assert.equal(html.includes('/lib/analytics.js'), false, path);
      assert.equal(/google/.test(csp), false, path);
      continue;
    }
    assert.ok(html.includes(`<meta name="a11y-lens-ga" content="${id}" />`), path);
    assert.ok(html.includes('<script type="module" src="/lib/analytics.js"></script>'), path);
    assert.match(csp, /script-src 'self' https:\/\/\*\.googletagmanager\.com;/, path);
    // 이 사이트의 서버로 가는 길은 원래 열려 있던 화면에서만 열려 있다
    const self = html.includes('name="a11y-lens-api"');
    assert.equal(/connect-src 'self' https:\/\/\*\.google-analytics\.com/.test(csp), self, path);
    assert.equal(/connect-src https:\/\/\*\.google-analytics\.com/.test(csp), !self, path);
    assert.equal(csp.includes("'unsafe-inline'"), false, path);
    // 구글 스크립트를 화면에 직접 적지 않는다. 동의한 뒤에 스크립트가 부른다
    assert.equal(/<script[^>]+googletagmanager/.test(html), false, path);
  }
});

test('검사 대상 문서를 여는 틀은 그대로 모든 연결을 막는다', async () => {
  const csp = policy(await read('dist/site-account/try/runner.html'));
  assert.equal(/google|connect-src/.test(csp), false);
  assert.match(csp, /default-src 'none'/);
});

test('끈 빌드에는 방문 분석이 없다', async () => {
  const root = new URL('../../dist/site/', import.meta.url);
  for (const file of await readdir(root, { recursive: true })) {
    if (!file.endsWith('.html')) continue;
    const html = await readFile(new URL(file, root), 'utf8');
    assert.equal(/a11y-lens-ga|analytics\.js|googletagmanager|google-analytics/.test(html), false, file);
  }
});

test('처리방침이 방문 분석의 범위와 거두는 방법을 적는다', async () => {
  const html = await read('dist/site-account/privacy/index.html');
  for (const phrase of ['Google Analytics 4', 'Google LLC', '방문 분석 설정', '_ga', '내 계정, 최근 작업, 운영 현황, 공유받은 결과']) assert.ok(html.includes(phrase), phrase);
  assert.equal(html.includes('방문 분석 도구도 쓰지 않습니다'), false);
  assert.match(html, /<h2 id="analytics">/);
});
