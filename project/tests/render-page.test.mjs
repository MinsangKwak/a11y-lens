'use strict';
import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '../../backend-cloudflare-workers/lib/plans.js';
import { needsBrowser, renderPublicPage } from '../../backend-cloudflare-workers/lib/render-page.js';

const route = new URL('https://screen.example.com/reader#home');
const documentOf = (body, head = '') => '<!doctype html><html lang="ko"><head><title>안내</title>' + head + '</head><body>' + body + '</body></html>';
const content = documentOf('<main><h1>오늘의 화면</h1></main>', '<script type="module" src="/ui.js"></script>');
const success = (result, meta) => Response.json({ success: true, result, meta });
const run = (response) => renderPublicPage({ quickAction: () => response }, route);

test('실행할 코드와 초기 화면 구조를 기준으로 주소 검사의 브라우저 필요 여부를 고른다', () => {
  const plain = new URL('https://screen.example.com/');
  assert.equal(needsBrowser(documentOf('<h1>소식</h1>'), plain), false);
  assert.equal(needsBrowser(documentOf('<p>내용</p>', '<script type="application/ld+json">{"name":"앱"}</script>'), route), false);
  assert.equal(needsBrowser(documentOf('<!-- <script src="unused"></script> --><p>소개</p>'), route), false);
  assert.equal(needsBrowser(documentOf('<p>보도자료</p>', '<script defer src="/analytics.js"></script>'), plain), false);
  assert.equal(needsBrowser(documentOf('<div id="root"></div><noscript>자바스크립트 안내</noscript>', '<script src="/boot.js"></script>'), plain), true);
  assert.equal(needsBrowser(documentOf('<header>홈</header><main id="__next">불러오는 중</main>', '<script src="/boot.js"></script>'), plain), true);
  assert.equal(needsBrowser(documentOf('<main>목록</main>', '<script src="/reader.js"></script>'), route), true);
  assert.equal(needsBrowser(documentOf('<app-root></app-root>', '<script type=module src="/main.js"></script>'), plain), true);
});

test('해시를 포함한 URL을 같은 출처로 한정해 보내고, 실제 렌더링 본문만 UTF-8로 돌려준다', async () => {
  let calls = 0;
  const result = await renderPublicPage({ quickAction: async (action, params) => {
    calls++;
    assert.equal(action, 'content');
    assert.equal(params.url, route.href);
    assert.equal(params.cacheTTL, 0);
    assert.equal(params.cookies, undefined);
    assert.equal(params.setExtraHTTPHeaders, undefined);
    const allow = new RegExp(params.allowRequestPattern[0]);
    assert.ok(allow.test(route.origin + '/assets/ui.js'));
    assert.ok(!allow.test('https://images.example.com/ui.js'));
    assert.ok(!allow.test('https://screenXexample.com/ui.js'));
    assert.ok(!allow.test('https://screen.example.com.example.net/ui.js'));
    return success(content, { status: 200, finalUrl: route.href });
  } }, route);
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(new TextDecoder().decode(result.bytes), content);
  assert.equal(result.finalUrl, route.href);
});

test('초기 껍데기·로딩·숨겨진 본문·출처를 벗어난 페이지·차단 화면을 결과로 보내지 않는다', async () => {
  for (const markup of ['', '<div id="root"></div><noscript>켜 주세요</noscript>', '<div hidden><p>이전 화면</p><button>닫기</button></div>']) {
    assert.deepEqual(await run(success(documentOf(markup, '<script src="/app.js"></script>'))), { ok: false, reason: 'render-incomplete' });
  }
  assert.deepEqual(await run(success(documentOf('<p>불러오는 중…</p>'))), { ok: false, reason: 'render-incomplete' });
  for (const meta of [{ finalUrl: 'https://another.example.com/reader' }, { status: 404 }, { status: 403, headers: { 'cf-mitigated': 'challenge' } }]) {
    assert.deepEqual(await run(success(content, meta)), { ok: false, reason: 'render-incomplete' });
  }
  const chrome = '<header><a href="/home">홈</a></header><div id="root"><main>Loading…</main></div><footer>문의</footer>';
  assert.equal((await run(success(documentOf(chrome)))).reason, 'render-incomplete');
  assert.equal((await run(success(documentOf(chrome.replace('Loading…', '<button aria-label="지도 확대"><svg></svg></button>'))))).ok, true);
  const interstitial = '<html><head><title>Just a moment...</title></head><body><main id="challenge-stage">Please wait</main></body></html>';
  assert.equal((await run(success(interstitial))).reason, 'render-incomplete');
  assert.equal((await run(success(documentOf('<main><img alt="지도"></main>')))).ok, true);
});

test('호출 한도·느린 응답·서비스 중단·예상과 다른 응답을 구분한다', async () => {
  const expected = [[429, 'render-busy'], [408, 'render-timeout'], [504, 'render-timeout'], [503, 'render-unavailable']];
  for (const [status, reason] of expected) assert.deepEqual(await run(new Response('', { status })), { ok: false, reason });
  assert.equal((await run(Response.json({ success: false, errors: [{ message: 'Navigation timeout exceeded' }] }, { status: 422 }))).reason, 'render-timeout');
  assert.equal((await run(Response.json({ success: true, result: {} }))).reason, 'render-unavailable');
  assert.equal((await run(new Response(content, { headers: { 'content-type': 'text/html' } }))).reason, 'render-unavailable');
  assert.equal((await renderPublicPage(undefined, route)).reason, 'render-unavailable');
});

test('HTML 바이트 크기와 스트리밍 JSON 양 모두 제한하며, 초과하면 수신을 멈춘다', async () => {
  const large = documentOf('<p>' + '한'.repeat(Math.ceil(LIMITS.pageBytes / 3)) + '</p>');
  assert.equal((await run(success(large))).reason, 'size');
  let cancelled = false;
  const chunk = new Uint8Array(64 * 1024);
  const stream = new ReadableStream({
    pull: (controller) => controller.enqueue(chunk),
    cancel: () => { cancelled = true; },
  });
  assert.equal((await run(new Response(stream))).reason, 'size');
  assert.equal(cancelled, true);
});
