'use strict';
// site-account-e2e.test.mjs — 로그인이 켜진 빌드(dist/site-account)를 Worker 와 함께 띄워 주소 검사를 끝까지 따라간다.
// Supabase · DNS · 검사 대상 사이트는 가짜다. 실제 Supabase 와 붙는 자리는 여기서 확인하지 못한다(project/docs/DEPLOY.md 의 한계)
// 꺼진 빌드(dist/site)에는 이 기능의 화면도 문구도 없어야 한다는 것도 함께 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
import { createWorld, ENV, SUPABASE, html } from './fake-supabase.mjs';
import { makeZip } from './make-zip.mjs';
import { launchBrowser } from './browser.mjs';

const dist = (name) => fileURLToPath(new URL(`../../dist/${name}/`, import.meta.url));
for (const name of ['site', 'site-account']) {
  if (!(await stat(dist(name) + 'index.html').catch(() => null))) throw new Error(`dist/${name} 가 없습니다. pnpm site:test 로 실행하세요.`);
}

const world = createWorld();
// 글자색을 바깥 스타일시트가 정하는 화면. 스타일시트를 받아 끼우지 못하면 미달이 잡히지 않는다
world.pages.set('https://site.example.com/notice?from=mail', html(`<!doctype html><html lang="ko"><head><title>공지</title>
<link rel="stylesheet" href="/css/main.css"><link rel="stylesheet" href="/css/gone.css"><link rel="stylesheet" media="print" href="/css/print.css">
<style>h1{color:#111}</style><script src="/app.js"></script></head><body><main><h1>공지</h1><p class="note">흐린 안내 문구입니다</p></main></body></html>`));
world.pages.set('https://site.example.com/css/main.css', html('body{background:#fff;color:#222}.note{color:#999}', 'text/css'));

const on = await serve({ root: dist('site-account'), env: ENV, fetch: world.fetch });
const off = await serve({ root: dist('site'), env: { SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' }, fetch: world.fetch });

const browser = await launchBrowser();

test.after(async () => {
  await browser.close();
  on.server.close();
  off.server.close();
});

const open = async (base, path, context) => {
  const page = await (context ?? browser).newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + path);
  return { page, errors };
};

// 사용량은 상단 메뉴의 "사용량" 을 펼쳐야 보인다. 사람이 누르는 길 그대로 연 뒤에 읽는다
const usage = async (page) => {
  const box = page.locator('details.account-usage');
  if (!(await box.evaluate((node) => node.open))) await box.locator('summary').click();
  return page.locator('.plan-usage');
};

// 로그인 제공자 화면은 띄울 수 없다. 제공자로 넘어가기 직전까지 가서 검증값 쿠키를 받고,
// 제공자가 "로그인 성공" 으로 돌려보낸 것처럼 돌아오는 주소를 직접 연다
const signIn = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const { page, errors } = await open(on.base, '/account/', context);
  await page.waitForSelector('#signed-out:not([hidden])');
  const href = await page.locator('#providers a').first().getAttribute('href');
  const away = await context.request.get(on.base + href, { maxRedirects: 0 });
  assert.equal(new URL(away.headers().location).origin, SUPABASE);
  await page.goto(on.base + '/api/auth/callback?code=good');
  await page.waitForSelector('#signed-in:not([hidden])');
  return { context, page, errors };
};

test('꺼진 빌드: 주소 검사의 화면 · 문구 · 서버 연결이 없다', async () => {
  const { page, errors } = await open(off.base, '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  assert.equal(await page.locator('#url-form').count(), 0);
  assert.equal(await page.locator('.plan-usage').count(), 0);
  assert.match(await page.locator('main').innerText(), /주소 검사는 준비 중입니다/);
  assert.match(await page.locator('meta[http-equiv]').getAttribute('content'), /connect-src 'none'/);
  assert.equal((await page.goto(off.base + '/pricing/')).status(), 404);
  assert.equal((await page.goto(off.base + '/account/')).status(), 404);
  // 수집하는 것이 없는 빌드에는 처리방침 · 약관 화면도 그 링크도 없다
  assert.equal((await page.goto(off.base + '/privacy/')).status(), 404);
  assert.equal((await page.goto(off.base + '/terms/')).status(), 404);
  await page.goto(off.base + '/guide/');
  assert.equal(await page.locator('a[href="/privacy/"], a[href="/terms/"]').count(), 0);
  assert.deepEqual(errors.filter((e) => !e.includes('404')), []);
  await page.close();
});

test('검사 화면이 하나의 계정 응답으로 주소·파일 검사와 사용량을 준비한다', async () => {
  const page = await browser.newPage();
  let meCalls = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/me') meCalls += 1;
  });
  try {
    await page.goto(on.base + '/try/');
    await page.click('#to-source');
    await page.check('input[name="kind"][value="zip"]');
    await page.locator('#zip-gate').waitFor({ state: 'visible' });
    await usage(page);
    await page.waitForLoadState('networkidle');
    assert.equal(meCalls, 1);
  } finally {
    await page.close();
  }
});

test('로그인 전: 주소 검사 대신 로그인 길을 보여 주고 요금제는 지금 한도를 적는다', async () => {
  const { page, errors } = await open(on.base, '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  assert.equal(await page.locator('#url-form').isHidden(), true);
  assert.equal(await page.locator('#url-gate').isVisible(), true);
  assert.match(await (await usage(page)).innerText(), /로그인하면/);
  await page.goto(on.base + '/pricing/');
  assert.match(await page.locator('.plan-terms').last().innerText(), /주소 검사\s+하루 5회/);
  assert.doesNotMatch(await page.locator('table.plans').innerText(), /무료/, '준비 중인 플랜의 표는 지금 쓰는 조건과 따로 둔다');
  assert.match(await page.locator('main').innerText(), /결제할 수 있는 요금제는 아직 없습니다/);
  await page.goto(on.base + '/account/');
  await page.waitForSelector('#signed-out:not([hidden])');
  assert.match(await page.locator('#providers').innerText(), /GitHub로 로그인/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('켜진 빌드: 처리방침 · 약관이 열리고 푸터와 로그인 화면에서 닿는다', async () => {
  const { page, errors } = await open(on.base, '/');
  await page.click('.site-footer a[href="/privacy/"]');
  await page.waitForURL('**/privacy/');
  assert.equal(await page.locator('h1').innerText(), '개인정보 처리방침');
  // 목차의 모든 항목이 본문의 제목으로 이어진다
  for (const href of await page.locator('.guide-index a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))) {
    assert.equal(await page.locator(`h2${href}`).count(), 1, href);
  }
  assert.match(await page.locator('meta[http-equiv]').getAttribute('content'), /connect-src https:\/\/\*\.google-analytics\.com [^;']*$/);
  await page.click('.site-footer a[href="/terms/"]');
  await page.waitForURL('**/terms/');
  assert.equal(await page.locator('h1').innerText(), '이용약관');
  for (const href of await page.locator('.guide-index a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))) {
    assert.equal(await page.locator(`h2${href}`).count(), 1, href);
  }
  await page.goto(on.base + '/account/');
  await page.waitForSelector('#signed-out:not([hidden])');
  assert.equal(await page.locator('#signed-out a[href="/terms/"]').isVisible(), true);
  assert.equal(await page.locator('#signed-out a[href="/privacy/"]').isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('파일을 고르는 페이지는 로그인이 켜져도 서버와 통신하지 않는다', async () => {
  const { page, errors } = await open(on.base, '/reference/');
  const before = world.calls.length;
  assert.match(await page.locator('meta[http-equiv]').getAttribute('content'), /connect-src https:\/\/\*\.google-analytics\.com [^;']*$/);
  assert.equal(await (await usage(page)).isVisible(), true, '사용량은 남겨 둔 값으로 그린다');
  await page.waitForTimeout(300);
  assert.equal(world.calls.length, before);
  assert.deepEqual(errors, []);
  await page.close();
});

test('주소 검사: 동의를 거절하면 보내지 않고, 동의하면 바깥 스타일까지 받아 잰 뒤 수치만 남긴다', async () => {
  const { context, page, errors } = await signIn();
  assert.equal(page.url(), on.base + '/account/', '로그인을 시작한 화면으로 돌아온다');
  assert.match(await page.locator('#who').innerText(), /tester@example\.com · 무료 플랜/);
  assert.equal(await page.evaluate(() => document.cookie), '', '토큰은 스크립트가 읽을 수 없는 쿠키에 있다');
  const linked = await page.locator('#linked').innerText();
  assert.match(linked, /GitHub\s*연결됨/);
  assert.match(linked, /Google 연결하기/, '아직 잇지 않은 로그인은 이 계정에 잇는 길을 보여 준다');

  await page.goto(on.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  await page.waitForSelector('#url-form:not([hidden])');
  await page.fill('#url', 'https://site.example.com/notice?from=mail');
  await page.click('#run-url');
  await page.waitForSelector('dialog#consent[open]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'consent-title', '동의 창은 제목부터 읽는다');
  assert.match(await page.locator('#consent').innerText(), /최근 30건까지, 30일 동안/);
  await page.click('#consent-no');
  assert.match(await page.locator('#url-status').innerText(), /동의하지 않아/);
  assert.deepEqual(world.sent('site.example.com'), [], '거절하면 대상 사이트에 요청하지 않는다');

  await page.click('#run-url');
  await page.click('#consent-yes');
  await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('마쳤'), null, { timeout: 30000 });
  const contrast = await page.locator('#contrast').innerText();
  assert.match(contrast, /흐린 안내 문구입니다/);
  assert.match(contrast, /2\.85 : 1/, '바깥 스타일시트의 #999 가 흰 바탕에서 2.85 : 1 로 잡힌다');
  const notes = await page.locator('#source-notes').innerText();
  assert.match(notes, /스타일시트 2개 중 1개를 반영하지 못했습니다/, '인쇄용은 세지 않고, 받지 못한 한 장은 경고한다');
  assert.match(notes, /스크립트 1개는 실행하지 않았습니다/);
  assert.match(await (await usage(page)).innerText(), /오늘 남은 주소 검사 4회 \/ 5회/);

  // 서버에 남은 것은 호스트 · 경로 · 수치뿐이다
  await page.goto(on.base + '/account/?tab=records');
  await page.waitForSelector('#history tr');
  const row = await page.locator('#history tr').first().innerText();
  assert.match(row, /site\.example\.com\/notice/);
  assert.match(row, /명암비 미달 1/);
  assert.match(row, /스타일 1개 미반영/);
  const stored = JSON.stringify(world.scans());
  for (const secret of ['from=mail', '흐린 안내', '.note', '#999']) assert.equal(stored.includes(secret), false, `${secret} 는 서버에 남지 않는다`);

  // 지우기 확인은 취소에 초점을 두고, Esc 로 물리면 아무것도 지우지 않는다
  await page.click('#clear');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'clear-cancel');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#clear-confirm').isHidden(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'clear');
  assert.ok(world.scans().length > 0, '취소하면 기록이 남는다');
  await page.click('#clear');
  // 두 번 눌러도 요청은 한 번만 나간다
  const deletes = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/history/delete') deletes.push(request.url()); });
  await page.locator('#clear-confirm').dblclick();
  await page.waitForSelector('#history-empty:not([hidden])');
  assert.equal(deletes.length, 1);
  assert.equal(world.scans().length, 0);
  assert.match(await page.locator('#m-used').innerText(), /4회 남음 · 하루 5회/, '기록을 지워도 쓴 횟수는 그대로다');

  await page.click('#logout');
  await page.waitForSelector('#signed-out:not([hidden])');
  // 받지 못한 스타일시트 한 장의 422 는 브라우저가 콘솔에 적는다. 그 밖의 오류는 없어야 한다
  assert.deepEqual(errors.filter((e) => !e.includes('422')), []);
  await context.close();
});

test('한도를 다 쓰면 대상 사이트에 요청하지 않고 언제 다시 되는지 알린다', async () => {
  const { context, page } = await signIn();
  world.user('tester@example.com').used = 5;
  await page.goto(on.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  await page.waitForSelector('#url-form:not([hidden])');
  const before = world.sent('site.example.com').length;
  await page.fill('#url', 'https://site.example.com/notice');
  await page.press('#url', 'Enter');
  await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('자정'));
  assert.equal(world.sent('site.example.com').length, before);
  assert.match(await (await usage(page)).innerText(), /오늘 횟수를 모두 썼습니다/);
  // 걸러지는 주소는 이유를 말한다
  await page.fill('#url', 'http://192.168.0.1/admin');
  await page.press('#url', 'Enter');
  await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('숫자로 된 주소'));
  await context.close();
});

test('파일 저장: 켜지 않거나 동의하지 않으면 서버로 가지 않고, 동의하면 요약과 원본이 남아 내려받고 지울 수 있다', async () => {
  const { context, page, errors } = await signIn();
  const user = world.user('tester@example.com');
  const source = '<!doctype html><html lang="ko"><head><title>저장</title><style>p{color:#999;background:#fff}</style></head><body><main><h1>저장</h1><p>흐린 저장 문구입니다</p></main></body></html>';
  const scan = async () => {
    await page.goto(on.base + '/try/');
    await page.click('#to-source');
    await page.check('input[name="kind"][value="html"]');
    await page.waitForSelector('#save-choice:not([hidden])');
    await page.fill('#html', source);
  };
  const done = () => page.waitForFunction(() => document.getElementById('contrast').textContent.includes('흐린 저장 문구'), null, { timeout: 30000 });

  // 기본은 꺼짐이다. 켜지 않은 검사는 올라가지 않는다
  await scan();
  assert.equal(await page.isChecked('#save-on'), false);
  await page.click('#run');
  await done();
  assert.equal(user.files.length, 0);
  assert.equal(await page.locator('#save-status').innerText(), '');

  // 동의를 거절하면 저장이 꺼진 채로 브라우저 안에서만 검사한다
  await scan();
  await page.click('#save-on');
  await page.waitForSelector('dialog#save-consent[open]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'save-consent-title', '동의 창은 제목부터 읽는다');
  assert.match(await page.locator('#save-consent').innerText(), /5MB[\s\S]*20MB[\s\S]*최근 30건까지, 30일 동안/);
  await page.click('#save-consent-no');
  assert.equal(await page.isChecked('#save-on'), false);
  assert.match(await page.locator('#save-note').innerText(), /동의하지 않아/);
  await page.click('#run');
  await done();
  assert.equal(user.files.length, 0, '거절하면 아무것도 올라가지 않는다');

  // 동의하고 켠 검사는 요약과 원본이 남는다
  await scan();
  await page.click('#save-on');
  await page.click('#save-consent-yes');
  await page.waitForFunction(() => document.getElementById('save-note').textContent.includes('저장합니다'));
  await page.click('#run');
  await page.waitForFunction(() => document.getElementById('save-status').textContent.includes('저장했습니다'), null, { timeout: 30000 });
  assert.equal(user.files.length, 1);
  const [file] = user.files;
  assert.deepEqual([file.kind, file.sealed, file.source.toString('utf8')], ['html', true, source], '원본은 넣은 그대로 남는다');
  assert.deepEqual([file.summary.fail, file.pages], [1, 1]);
  assert.equal(JSON.stringify(file.summary).includes('흐린 저장'), false, '요약에는 수치만 있다');

  // 내 계정에서 보고, 받은 원본이 넣은 것과 같고, 지우면 원본도 사라진다
  await page.goto(on.base + '/account/?tab=records');
  await page.waitForSelector('#files tr');
  assert.match(await page.locator('#files tr').first().innerText(), /명암비 미달 1[\s\S]*내려받기/);
  assert.notEqual(await page.locator('#m-storage').innerText(), '–');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#files button:has-text("내려받기")')]);
  const stream = await download.createReadStream();
  const parts = [];
  for await (const part of stream) parts.push(part);
  assert.equal(Buffer.concat(parts).toString('utf8'), source);
  await page.click('#fclear');
  await page.click('#fclear-confirm');
  await page.waitForSelector('#files-empty:not([hidden])');
  assert.equal(user.files.length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('파일 저장: 로그인하지 않으면 저장 대신 로그인 길만 보이고 검사는 그대로 된다', async () => {
  const { page, errors } = await open(on.base, '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="html"]');
  await page.waitForSelector('#save-gate:not([hidden])');
  assert.equal(await page.locator('#save-choice').isVisible(), false);
  await page.check('input[name="kind"][value="sample"]');
  assert.equal(await page.locator('#save-area').isVisible(), false, '예제 화면에는 저장을 권하지 않는다');
  assert.deepEqual(errors, []);
  await page.close();
});

test('ZIP 검사는 회원만: 비회원이 넣으면 가입을 권하는 창을 띄우고, 회원은 그대로 검사한다', async () => {
  const zip = { name: 'site.zip', mimeType: 'application/zip', buffer: Buffer.from(makeZip([{ path: 'index.html', content: '<!doctype html><html lang="ko"><head><title>가</title><style>p{color:#999;background:#fff}</style></head><body><main><h1>가</h1><p>흐린 ZIP 문구입니다</p></main></body></html>' }])) };
  const guest = await open(on.base, '/try/');
  await guest.page.click('#to-source');
  // 로그인 없이 쓰는 예제가 먼저 골라져 있고, ZIP 을 고르면 파일을 넣기 전에 조건을 알린다
  assert.equal(await guest.page.isChecked('input[name="kind"][value="sample"]'), true);
  await guest.page.check('input[name="kind"][value="zip"]');
  await guest.page.locator('#zip-gate').waitFor({ state: 'visible' });
  assert.equal(await guest.page.locator('#drop-zip').isHidden(), true);
  assert.match(await guest.page.locator('#zip-login').getAttribute('href'), /^\/(account\/|api\/auth\/login\?provider=)/);
  // 숨긴 자리로 파일이 들어와도 받아들이지 않고 가입을 권한다
  await guest.page.setInputFiles('#pick-zip', zip);
  await guest.page.waitForSelector('dialog#member-gate[open]');
  assert.equal(await guest.page.evaluate(() => document.activeElement.id), 'member-gate-title', '창은 제목부터 읽는다');
  assert.match(await guest.page.locator('#member-gate').innerText(), /회원가입 후 사용할 수 있습니다[\s\S]*회원가입하시겠어요\?/);
  assert.match(await guest.page.locator('#member-gate-yes').getAttribute('href'), /^\/(account\/|api\/auth\/login\?provider=)/);
  await guest.page.click('#member-gate-no');
  assert.equal(await guest.page.locator('#zip-picked').isVisible(), false, 'ZIP 을 받아들이지 않는다');
  assert.match(await guest.page.locator('#source-status').innerText(), /회원가입 후/);
  // ZIP 없이 검사하기를 눌러도 같은 창이 뜬다
  await guest.page.click('#run');
  await guest.page.waitForSelector('dialog#member-gate[open]');
  await guest.page.keyboard.press('Escape');
  // 가입 없이 쓰는 길은 그대로다
  await guest.page.check('input[name="kind"][value="sample"]');
  await guest.page.click('#run');
  await guest.page.waitForSelector('#step-result:not([hidden])');
  assert.deepEqual(guest.errors, []);
  await guest.page.close();

  const { context, page, errors } = await signIn();
  await page.goto(on.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="zip"]');
  await page.locator('#drop-zip').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#zip-gate').isHidden(), true);
  await page.setInputFiles('#pick-zip', zip);
  await page.waitForSelector('#zip-picked:not([hidden])');
  await page.click('#run');
  await page.waitForFunction(() => document.getElementById('contrast').textContent.includes('흐린 ZIP 문구'), null, { timeout: 30000 });
  assert.equal(await page.locator('#member-gate').evaluate((d) => d.open), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('운영 현황: 운영자에게만 수치를 보여 주고, 화면을 연 횟수가 유입 표시별로 잡힌다', async () => {
  // 로그인하지 않았거나 운영자가 아닌 계정에는 안내만 보인다. 서버의 404 는 예정된 답이다
  const guest = await open(on.base, '/admin/');
  await guest.page.locator('#denied').waitFor({ state: 'visible' });
  // 로그인 전과 권한 없음은 다른 안내를 낸다
  assert.equal(await guest.page.locator('#denied-signin').isVisible(), true);
  assert.equal(await guest.page.locator('#denied-role').isVisible(), false);
  assert.equal(await guest.page.locator('#board').isVisible(), false);
  assert.equal(await guest.page.locator('meta[name="robots"]').getAttribute('content'), 'noindex, nofollow');
  // 메뉴와 본문 어디에도 운영 현황으로 가는 길이 없다. 언어 전환은 지금 화면의 주소를 가리키므로 뺀다
  assert.equal(await guest.page.locator('a[href="/admin/"]:not([hreflang])').count(), 0);
  await guest.page.close();

  const before = world.visits.reduce((sum, visit) => sum + visit.hits, 0);
  const { context, page, errors } = await signIn();
  await page.goto(on.base + '/admin/');
  await page.locator('#denied').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#denied-role').isVisible(), true);
  assert.equal(await page.locator('#denied-signin').isVisible(), false);

  world.user('tester@example.com').admin = true;
  // 시험용 브라우저는 스스로를 자동화 도구라고 밝혀 집계에서 빠진다. 사람의 브라우저처럼 보이게 한 뒤에 센다
  assert.equal(world.visits.length, 0);
  await page.setExtraHTTPHeaders({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
  await page.goto(on.base + '/about/?from=resume');
  await page.click('.site-footer a[href="/guide/"]');
  await page.waitForURL('**/guide/');
  await page.goto(on.base + '/admin/');
  await page.locator('#board').waitFor({ state: 'visible' });
  assert.match(await page.locator('#state').innerText(), /기준 · 한국 시간\. 누계는 최근 91일\(13주\)입니다/);
  // 오늘 요약, 기간 누계, 지금 보관 중을 따로 적는다
  assert.equal(await page.locator('#today dt').count(), 4);
  assert.equal(await page.locator('#summary dt').count(), 5);
  assert.equal(await page.locator('#kept dt').count(), 4);
  assert.equal(await page.locator('#job-alert').isHidden(), true);
  // 오늘 탭 밖의 표는 그 탭을 골라야 보인다
  assert.equal(await page.locator('#weeks').isVisible(), false);
  await page.click('#admin-tabs [data-show="visits"]');
  assert.equal(await page.locator('#admin-tabs [data-show="visits"]').getAttribute('aria-pressed'), 'true');
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'visits');
  assert.equal(await page.locator('#today').isVisible(), false);
  assert.equal(await page.locator('#weeks tr').count(), 2);
  // 이 서버는 시행일을 두지 않아 방문자를 세지 않는다. 방문자 칸은 0 이다
  assert.match(await page.locator('#weeks tr').first().innerText(), /11\. 30\. 주\s+0\s+1\s+2\s/);
  assert.equal(await page.locator('#visitors dt').count(), 8);
  assert.match(await page.locator('#visitors-note').innerText(), /방문자는 2026-11-30부터 셉니다/);
  await page.click('#admin-tabs [data-show="robots"]');
  assert.match(await page.locator('#bots').innerText(), /로봇이 온 기록이 없습니다/);
  await page.click('#admin-tabs [data-show="features"]');
  assert.match(await page.locator('#providers').innerText(), /github\s+\d/);
  assert.equal(await page.locator('#features tr').count(), 5);
  await page.click('#admin-tabs [data-show="sources"]');
  const sources = await page.locator('#sources').innerText();
  assert.match(sources, /from=resume\s+1/);
  assert.match(await page.locator('#paths').innerText(), /\/about\/\s+1/);
  await page.click('#admin-tabs [data-show="jobs"]');
  assert.match(await page.locator('#jobs').innerText(), /web-retention\s+성공/);
  // 운영 화면 자신은 세지 않는다. 사이트 안 이동은 유입에서 빠진다
  assert.equal(world.visits.some((visit) => visit.path === '/admin/'), false);
  assert.ok(world.visits.some((visit) => visit.path === '/guide/' && visit.source === 'internal'));
  assert.ok(world.visits.reduce((sum, visit) => sum + visit.hits, 0) > before);
  // 화면에는 집계만 나온다
  assert.equal((await page.locator('main').innerText()).includes('tester@example.com'), false);
  // 키보드로 표의 가로 넘김 영역까지 갈 수 있다
  assert.equal(await page.locator('#board [role="region"][tabindex="0"]').count(), 2);
  assert.deepEqual(errors.filter((e) => !e.includes('404')), []);
  await context.close();
});

test('만든 사람: 이름 없이 GitHub 주소만 서비스 설계와 한계과 푸터에 나온다', async () => {
  const author = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../../frontend-vanilla-js/author.json', import.meta.url), 'utf8'));
  for (const base of [on.base, off.base]) {
    for (const path of ['/', '/about/']) {
      const { page, errors } = await open(base, path);
      assert.equal(await page.locator(`.site-footer a[href="${author.github}"]`).count(), 1);
      // 틀린 부분을 알릴 문의 링크는 화면마다 푸터에 있다
      assert.equal(await page.locator(`.site-footer a.lens_footer__report[href="mailto:${author.email}"]`).count(), 1);
      // 이름은 화면 글자에도, 검색 엔진용 자료에도 싣지 않는다
      assert.equal((await page.content()).includes(author.name), false);
      assert.equal(/\{[a-z]+\}|<!-- @/.test(await page.content()), false);
      assert.deepEqual(errors.filter((e) => !e.includes('404')), []);
      await page.close();
    }
    const { page } = await open(base, '/about/');
    const section = page.locator('section[aria-labelledby="author"]');
    assert.equal(await section.locator(`a[href="${author.github}"]`).count(), 1);
    assert.equal(await section.locator('a').count(), 1);
    await page.close();
  }
  const { page } = await open(on.base, '/privacy/');
  assert.equal(await page.locator(`#contact-line a[href="mailto:${author.email}"]`).count(), 1);
  assert.equal((await page.goto(on.base + '/author.json')).status(), 404);
  await page.close();
});

test('머리: 화면을 옮겨도 로고와 메뉴가 같은 자리에 있다', async () => {
  // 본문 폭이 다른 화면(/try/ 는 넓다)과 현재 메뉴가 굵게 바뀌는 화면을 넓은 창에서 견준다
  // 글꼴을 다 받은 뒤의 자리를 잰다
  const spots = (page) => page.evaluate(async () => { await document.fonts.ready; return [document.querySelector('.masthead-inner'), document.querySelector('.masthead-brand'), ...document.querySelectorAll('.masthead-links > li > a, .masthead-links > li > details > summary, .masthead-account > summary')].map((el) => Math.round(el.getBoundingClientRect().left * 100) / 100); });
  for (const width of [1852, 1100]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(on.base + '/about/');
    const expected = await spots(page);
    assert.equal(expected.length, 8);
    for (const path of ['/', '/try/', '/contrast/', '/history/', '/guide/', '/pricing/', '/account/', '/developers/', '/admin/']) {
      await page.goto(on.base + path);
      assert.deepEqual(await spots(page), expected, `${width}px ${path}`);
    }
    // 꼬리도 머리와 같은 폭을 쓴다
    assert.equal(await page.evaluate(() => Math.round(document.querySelector('.site-footer-inner').getBoundingClientRect().left * 100) / 100), expected[0]);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter), 'stable');
    await page.close();
  }
});

test('방문 분석: 동의하기 전에는 구글을 부르지 않고, 동의한 뒤에만 부르며 푸터에서 거둘 수 있다', async () => {
  const context = await browser.newContext();
  const asked = [];
  await context.route(/google(tagmanager|-analytics)\.com/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  const { page, errors } = await open(on.base, '/try/?kind=sample#secret', context);
  const banner = page.locator('#analytics-consent');
  await banner.waitFor();
  assert.equal(asked.length, 0, '묻는 동안에는 부르지 않는다');
  // 초점을 빼앗지 않고, 건너뛰기 링크 다음에 닿는다
  assert.equal(await page.evaluate(() => document.activeElement.closest('#analytics-consent')), null);
  await page.focus('.kms-skip');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.closest('#analytics-consent') !== null), true);
  // 화면 아래에 뜨는 알림이라 본문 배치를 밀지 않는다. 본문 끝과 초점 자리를 가리지 않게 그 높이만큼 아래를 비운다
  assert.deepEqual(await page.evaluate(() => {
    const toast = document.getElementById('analytics-consent');
    return [getComputedStyle(toast).position, toast.closest('main'), parseFloat(document.body.style.paddingBottom) >= toast.offsetHeight, document.documentElement.style.scrollPaddingBottom === document.body.style.paddingBottom];
  }), ['fixed', null, true, true]);
  await banner.getByRole('button', { name: '동의하지 않기' }).click();
  assert.equal(await banner.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  await page.goto(on.base + '/guide/');
  await page.locator('#analytics-toggle').waitFor();
  assert.equal(await banner.count(), 0, '거절은 기억한다');
  assert.equal(asked.length, 0);

  // 푸터에서 다시 열어 동의한다
  await page.click('#analytics-toggle');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'analytics-title');
  assert.match(await banner.innerText(), /지금은 동의하지 않은 상태입니다/);
  await banner.getByRole('button', { name: '동의하기', exact: true }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'analytics-toggle');
  await page.waitForFunction(() => document.querySelector('script[src*="googletagmanager.com/gtag/js"]'));
  assert.match(asked[0], /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-[A-Z0-9]+$/);
  // 주소의 물음표 · 샵 뒤는 떼고 알린다
  await page.evaluate(() => { history.replaceState(null, '', '/guide/?from=mail#data'); location.assign('/try/?kind=sample#secret'); });
  await page.waitForURL('**/try/**');
  await page.waitForFunction(() => window.dataLayer);
  const config = await page.evaluate(() => [...window.dataLayer].map((entry) => [...entry]).find((entry) => entry[0] === 'config')[2]);
  assert.equal(config.page_location, on.base + '/try/');
  assert.equal(config.page_referrer, on.base + '/guide/');
  assert.equal(config.allow_google_signals, false);

  // 동의를 거두면 쿠키를 지우고 다음 화면부터 부르지 않는다
  await page.evaluate(() => { document.cookie = '_ga=GA1.1.1.1; path=/'; document.cookie = '_ga_TEST=GS1.1; path=/'; });
  await page.click('#analytics-toggle');
  await banner.getByRole('button', { name: '동의하지 않기' }).click();
  assert.equal(await page.evaluate(() => document.cookie.includes('_ga')), false);
  const before = asked.length;
  await page.goto(on.base + '/contrast/');
  await page.locator('#analytics-toggle').waitFor();
  assert.equal(asked.length, before);

  // 본인 기록 화면에는 코드가 없어 설정 단추도 나오지 않는다
  await page.goto(on.base + '/history/');
  assert.equal(await page.locator('meta[name="a11y-lens-ga"]').count(), 0);
  assert.equal(await page.locator('#analytics-toggle').isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('방문 분석: 작은 화면에서도 동의 창이 가로로 넘치지 않고, 추적 거부 신호가 있으면 묻지 않는다', async () => {
  const small = await browser.newContext({ viewport: { width: 360, height: 700 } });
  const page = await small.newPage();
  await page.goto(on.base + '/');
  await page.locator('#analytics-consent').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // 가장 작은 화면에서도 알림이 화면의 절반을 넘지 않고, 초점을 받은 입력란과 버튼이 알림에 가리지 않는다
  await page.setViewportSize({ width: 320, height: 568 });
  assert.equal(await page.evaluate(() => document.getElementById('analytics-consent').offsetHeight <= innerHeight / 2 + 16), true);
  for (const id of ['quick-url', 'resume-work']) {
    await page.focus(`#${id}`);
    assert.equal(await page.evaluate((name) => {
      const box = document.getElementById(name).getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return top !== null && top.closest('#analytics-consent') === null;
    }, id), true, id);
  }
  await small.close();
  const quiet = await browser.newContext();
  await quiet.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true }));
  const calm = await quiet.newPage();
  await calm.goto(on.base + '/');
  await calm.locator('#analytics-toggle').waitFor();
  assert.equal(await calm.locator('#analytics-consent').count(), 0);
  await quiet.close();
});
