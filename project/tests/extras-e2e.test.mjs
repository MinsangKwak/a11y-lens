'use strict';
// extras-e2e.test.mjs — 새 기능을 실제 브라우저로 끝까지 따라간다. 점수 · KWCAG 표 · 수정 예시 · 검토 도구 ·
// 제출용 보고서 · 개선 보드 · 데모 · 변경 기록은 끈 빌드에서, 공유 링크 · API 키 · 재검사 목록 · 사이트맵은 켠 빌드에서 본다.
// Supabase · DNS · 검사 대상 사이트는 가짜다(fake-supabase.mjs)

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
import { createWorld, ENV, SUPABASE, html } from './fake-supabase.mjs';
import { launchBrowser } from './browser.mjs';

const dist = (name) => fileURLToPath(new URL(`../../dist/${name}/`, import.meta.url));
for (const name of ['site', 'site-account']) {
  if (!(await stat(dist(name) + 'index.html').catch(() => null))) throw new Error(`dist/${name} 가 없습니다. pnpm site:test 로 실행하세요.`);
}

const world = createWorld();
const pageOf = (title, color) => html(`<!doctype html><html lang="ko"><head><title>${title}</title><style>body{background:#fff;color:#222}.note{color:${color}}</style></head><body><main><h1>${title}</h1><p class="note">안내 문구입니다</p></main></body></html>`);
world.pages.set('https://site.example.com/', pageOf('첫 화면', '#999'));
world.pages.set('https://site.example.com/about', pageOf('소개', '#222'));
world.pages.set('https://site.example.com/sitemap.xml', html('<urlset><url><loc>https://site.example.com/</loc></url><url><loc>https://site.example.com/about</loc></url><url><loc>https://other.example.com/x</loc></url></urlset>', 'application/xml'));

const on = await serve({ root: dist('site-account'), env: ENV, fetch: world.fetch });
const off = await serve({ root: dist('site'), env: { SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' }, fetch: world.fetch });
const browser = await launchBrowser();

test.after(async () => {
  await browser.close();
  on.server.close();
  off.server.close();
});

const open = async (base, path, context, viewport = { width: 1280, height: 900 }) => {
  const page = await (context ?? browser).newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + path);
  return { page, errors };
};

const finished = (page) => page.waitForFunction(() => document.getElementById('status').textContent.includes('마쳤'), null, { timeout: 30000 });
const runSample = async (page, key) => {
  await page.click('#to-source');
  await page.check('input[name="kind"][value="sample"]');
  await page.selectOption('#sample', key);
  await page.click('#run');
  await finished(page);
};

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

const scanUrl = async (page, url) => {
  await page.goto(on.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  await page.waitForSelector('#url-form:not([hidden])');
  await page.fill('#url', url);
  await page.click('#run-url');
  const consent = page.locator('dialog#consent[open]');
  if (await consent.waitFor({ timeout: 1500 }).then(() => true, () => false)) await page.click('#consent-yes');
  await page.waitForFunction(() => document.getElementById('url-status').textContent.includes('마쳤'), null, { timeout: 30000 });
};

// 보고서 파일 형식은 내보내기 묶음 안에 있다. 닫혀 있으면 펼친 뒤 고른다
const openExport = async (page) => {
  if ((await page.locator('#export-menu').getAttribute('open')) === null) await page.click('#export-menu > summary');
};

test('검사 결과: 점수와 KWCAG 항목별 표, 수정 예시가 나오고 자동 검사의 범위를 함께 밝힌다', async () => {
  const { page, errors } = await open(off.base, '/try/');
  await runSample(page, 'before');
  assert.match(await page.locator('#summary').innerText(), /자동 검사 점수 \d+점/);
  await page.locator('#kwcag > summary').click();
  assert.equal(await page.locator('#kwcag-rows tr').count(), 33);
  assert.match(await page.locator('#kwcag-note').innerText(), /인증 심사의 판정이 아닙니다/);
  const rows = await page.locator('#kwcag-rows').innerText();
  assert.match(rows, /5\.4\.3\s+.*명도 대비\s+.*기준 미달 \d+건/);
  assert.match(rows, /사람이 확인/);
  const fix = page.locator('#issues .fix').first();
  await fix.waitFor({ state: 'attached' });
  assert.match(await page.locator('#issues').innerText(), /바꿔 주세요|넣으세요|적으세요/);

  // 배지는 서버 없이 내려받는다
  await openExport(page);
  const [badge] = await Promise.all([page.waitForEvent('download'), page.click('#download-badge')]);
  assert.equal(badge.suggestedFilename(), 'a11y-lens-badge.svg');
  assert.match(await page.locator('#status').innerText(), /통과율이며 준수 인증이 아닙니다/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('검토 도구: 읽기 순서 · 대체 텍스트 품질 · 44px 터치 대상을 모으고, 번호 표시와 색각 보기는 미리보기에만 입힌다', async () => {
  const { page, errors } = await open(off.base, '/try/');
  await runSample(page, 'before');
  const failBefore = await page.locator('#summary').innerText();
  await page.locator('#document-review > summary').click();
  for (const [kind, title] of [['reading', /읽기 순서/], ['alt-quality', /대체 텍스트 검토 대상/], ['touch', /44px/]]) {
    await page.selectOption('#review-kind', kind);
    await page.waitForFunction((want) => new RegExp(want).test(document.getElementById('review-status').textContent), title.source);
    assert.ok((await page.locator('#review-help').innerText()).length > 20, `${kind} 의 설명이 있다`);
    // 형식만 고르는 도구는 내용 판단이 사람 몫임을 밝힌다
    if (kind === 'alt-quality') assert.match(await page.locator('#review-help').innerText(), /사람이 확인합니다/);
  }
  await page.selectOption('#review-kind', 'focus');
  await page.waitForFunction(() => document.querySelectorAll('#review-items li').length > 0);
  const marks = page.locator('#review-marks');
  await marks.waitFor();
  await marks.click();
  await page.waitForFunction(() => /번호 \d+개를 표시했습니다/.test(document.getElementById('review-location').textContent));
  assert.equal(await marks.getAttribute('aria-pressed'), 'true');
  await marks.click();
  assert.equal(await marks.getAttribute('aria-pressed'), 'false');
  assert.match(await page.locator('#review-location').innerText(), /번호를 지웠습니다/);

  await page.selectOption('#vision', 'deutan');
  assert.match(await page.locator('#preview iframe, iframe#frame, iframe').first().evaluate((node) => node.style.filter), /vision-deutan/);
  assert.equal(await page.locator('#summary').innerText(), failBefore, '색각 보기는 검사 수치를 바꾸지 않는다');
  await page.selectOption('#vision', '');
  assert.equal(await page.locator('iframe').first().evaluate((node) => node.style.filter), '');
  assert.deepEqual(errors, []);
  await page.close();
});

test('제출용 보고서: 같은 탭의 결과로 표지와 본문을 그리고, 적은 내용만 표지에 싣고, 결과가 없으면 그렇게 알린다', async () => {
  const empty = await open(off.base, '/report/');
  await empty.page.waitForSelector('#report-empty:not([hidden])');
  assert.equal(await empty.page.locator('#paper').isHidden(), true);
  assert.deepEqual(empty.errors, []);
  await empty.page.close();

  const { page, errors } = await open(off.base, '/try/?kind=sample&view=compare');
  await page.waitForFunction(() => !document.getElementById('compare').hidden && document.getElementById('status').textContent.includes('마쳤'), null, { timeout: 60000 });
  await openExport(page);
  await page.click('#open-report');
  await page.waitForURL(/\/report\/$/);
  await page.waitForSelector('#paper:not([hidden])');
  assert.match(await page.locator('#cover-summary').innerText(), /자동 검사 점수 \d+점/);
  assert.match(await page.locator('.cover-scope').innerText(), /인증 심사의 판정이 아닙니다/);
  const body = await page.locator('#report-body').innerText();
  for (const section of ['명암비', '접근성 규칙', 'KWCAG 2.2 항목별 결과', '재검사 비교']) assert.ok(body.includes(section), section);
  assert.match(body, /미달 해소/, '수정 전후 대조가 보고서에 실린다');
  assert.equal(await page.locator('#row-by').isHidden(), true, '비운 칸은 표지에서 뺀다');
  // 제출처 · 작성자 · 문서 번호는 접어 둔 묶음 안에 있다
  await page.click('.cover-more > summary');
  await page.fill('#in-by', '김검수');
  await page.fill('#in-title', '납품 검수 보고서');
  assert.equal(await page.locator('#cover-by').innerText(), '김검수');
  assert.equal(await page.locator('#cover-title').innerText(), '납품 검수 보고서');
  assert.match(await page.title(), /^납품 검수 보고서 · /);
  // 인쇄하면 메뉴와 입력 칸이 빠지고 표지와 본문만 남는다
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('#cover-form').isVisible(), false);
  assert.equal(await page.locator('#site-header').isVisible(), false);
  assert.equal(await page.locator('#cover-title').isVisible(), true);
  await page.emulateMedia({ media: 'screen' });
  // 인쇄 창은 띄우지 않고 버튼이 인쇄를 부르는지만 본다
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = 'yes'; }; });
  await page.click('#print');
  assert.equal(await page.evaluate(() => document.body.dataset.printed), 'yes');
  assert.equal(await page.evaluate(() => JSON.stringify(Object.entries(localStorage)).includes('김검수')), false, '표지 내용은 저장하지 않는다');
  assert.deepEqual(errors, []);
  await page.close();
});

test('개선 보드: 걸린 항목을 옮기고 담당자와 상태가 새로고침 뒤에도 남으며, 다시 보내도 겹치지 않고, 확인 뒤에 비운다', async () => {
  const { page, errors } = await open(off.base, '/try/');
  await runSample(page, 'before');
  // 추린 목록이 기본 범위다. 규칙 하나로 찾으면 그 1건만 보낸다
  const total = Number(await page.locator('#result-filters [data-count="fail"]').innerText());
  await page.fill('#result-query', 'button-name');
  assert.equal(await page.locator('#to-board').innerText(), '보드에 1건 추가');
  assert.equal(await page.isChecked('input[name="board-scope"][value="visible"]'), true);
  await page.click('#to-board');
  assert.match(await page.locator('#board-sent').innerText(), /보드에 1건을 추가했습니다/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('a11y-lens:board.v1')).length), 1, '숨긴 항목은 보드에 들어가지 않는다');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'board-open');
  // 이어서 전체 결과를 고르면 이미 있는 1건을 빼고 나머지만 더한다
  await page.check('input[name="board-scope"][value="all"]');
  assert.match(await page.locator('#board-plan').innerText(), /이미 추가한 항목 1건/);
  assert.equal(await page.locator('#to-board').innerText(), `보드에 ${total - 1}건 추가`);
  await page.click('#to-board');
  assert.match(await page.locator('#board-sent').innerText(), new RegExp(`이미 추가한 항목 1건 · 보드에 ${total - 1}건을 추가했습니다`));
  // 직접 확인 항목만 보이면 보낼 것이 없고 수동 점검표로 잇는다
  await page.fill('#result-query', '');
  await page.click('#result-filters [data-filter="undeterminable"]');
  assert.equal(await page.isDisabled('#to-board'), true);
  assert.equal(await page.locator('#board-manual').isVisible(), true);
  await page.click('#board-open');
  await page.waitForURL(/\/board\/$/);
  const count = await page.locator('#board-rows tr').count();
  assert.equal(count, total);
  const first = page.locator('#board-rows tr').first();
  await first.locator('input').fill('김담당');
  await first.locator('input').blur();
  await first.locator('select').selectOption('doing');
  assert.match(await page.locator('#board-status').innerText(), /진행 중/);
  assert.equal(await page.evaluate(() => /text|html|고객/.test(Object.keys(JSON.parse(localStorage.getItem('a11y-lens:board.v1'))[0]).join())), false, '보드에는 글귀와 마크업 칸이 없다');

  await page.goto(off.base + '/board/?import=1');
  await page.waitForFunction(() => /새로 더할 항목이 없습니다/.test(document.getElementById('board-status').textContent));
  assert.equal(await page.locator('#board-rows tr').count(), count, '다시 보내도 겹치지 않는다');
  assert.equal(await page.locator('#board-rows tr').first().locator('input').inputValue(), '김담당');
  assert.equal(await page.locator('#board-rows tr').first().locator('select').inputValue(), 'doing');

  await page.selectOption('#board-filter', 'doing');
  assert.equal(await page.locator('#board-rows tr').count(), 1);
  // 추린 동안에는 내보낼 범위를 고른다. 처음 값은 지금 보이는 줄이다
  assert.match(await page.locator('#board-scope').innerText(), new RegExp(`전체 ${count}건 중 1건`));
  const lines = async (button) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
    return (await readFile(await file.path(), 'utf8')).trim().split('\n').length - 1;
  };
  assert.match(await page.locator('#board-scope').innerText(), /1건을 내보냅니다/);
  assert.equal(await lines('#board-csv'), 1, '보이는 줄만 나간다');
  await page.selectOption('#board-range', 'all');
  assert.equal(await lines('#board-csv'), count, '범위를 전체로 바꾸면 조건과 상관없이 모두 내보낸다');
  await page.selectOption('#board-filter', 'done');
  await page.waitForSelector('#board-empty:not([hidden])');
  assert.match(await page.locator('#board-empty-title').innerText(), /조건에 맞는 항목이 없습니다/);
  await page.selectOption('#board-filter', 'all');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#board-csv')]);
  assert.equal(csv.suggestedFilename(), 'a11y-lens-board.csv');

  await page.click('#board-clear');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'board-clear-no', '되돌릴 수 없는 일이라 취소에 먼저 초점이 간다');
  await page.click('#board-clear-no');
  assert.equal(await page.locator('#board-rows tr').count(), count, '취소하면 그대로다');
  await page.click('#board-clear');
  await page.click('#board-clear-yes');
  assert.match(await page.locator('#board-status').innerText(), /보드를 비웠습니다/);
  assert.equal(await page.locator('#board-manage').isHidden(), true, '비운 보드에는 내보내기와 기록 관리를 두지 않는다');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'board-start');
  assert.deepEqual(errors, []);
  await page.close();
});

test('데모 · 변경 기록 · 보드 · 보고서는 작은 화면에서 옆으로 넘치지 않고, 끈 빌드에는 공유 화면과 서버 기능의 문구가 없다', async () => {
  for (const path of ['/demo/', '/changelog/', '/board/', '/report/']) {
    const { page, errors } = await open(off.base, path, undefined, { width: 360, height: 740 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${path} 가 옆으로 넘치지 않는다`);
    assert.equal(await page.locator('h1').count(), 1, path);
    assert.deepEqual(errors, [], path);
    await page.close();
  }
  const demo = await open(off.base, '/demo/');
  assert.equal(/로그인|공유 링크|API 키/.test(await demo.page.locator('main').innerText()), false, '끈 빌드의 데모는 서버 기능을 말하지 않는다');
  assert.equal(await demo.page.locator('a[href="/try/?kind=sample&view=compare"]').count(), 1);
  await demo.page.close();
  const log = await open(off.base, '/changelog/');
  assert.match(await log.page.locator('.tool-heading').innerText(), /현재 검사 엔진 버전은 \d+\.\d+\.\d+/);
  assert.ok(await log.page.locator('.release-note').count() >= 2);
  await log.page.close();
  assert.equal((await fetch(off.base + '/shared/')).status, 404);
  const tryPage = await open(off.base, '/try/');
  assert.equal(await tryPage.page.locator('#share-open, #sitemap, #share-consent').count(), 0, '끈 빌드의 검사 화면에는 공유와 사이트맵이 없다');
  await tryPage.page.close();
  const home = await open(off.base, '/');
  assert.equal(await home.page.locator('a[href="/demo/"]').count() >= 1, true, '홈에서 데모에 닿는다');
  await home.page.close();
});

test('업데이트 노트: 날짜별과 분야별이 같은 변경을 담고, 분야와 검색으로 추리며, 예전 주소가 그 배포를 연다', async () => {
  const changes = JSON.parse(await readFile(new URL('../../frontend-vanilla-js/changelog/changes.json', import.meta.url), 'utf8'));
  const total = changes.reduce((sum, entry) => sum + entry.items.length, 0);
  const score = changes.filter((entry) => entry.items.some((item) => item.area === 'score'));
  const scoreItems = changes.flatMap((entry) => entry.items).filter((item) => item.area === 'score').length;
  const { page, errors } = await open(off.base, '/changelog/');
  assert.equal(await page.locator('#note-dates .note-items > li').count(), total);
  // 분야별 보기는 같은 변경을 분야 아래에 다시 묶는다. 하나도 빠지거나 겹치지 않는다
  await page.click('.note-view[data-view="topic"]');
  assert.equal(await page.locator('#note-topics .note-items > li').count(), total);
  assert.equal(await page.locator('#note-topics .note-month').count(), 6);
  await page.selectOption('#note-area', 'score');
  assert.match(page.url(), /view=topic&area=score/);
  assert.equal(await page.locator('#note-topics .release-note').count(), score.length);
  assert.equal(await page.locator('#note-topics .note-items > li').count(), scoreItems);
  // 주소만으로 같은 화면이 열린다
  const shared = await open(off.base, '/changelog/?view=topic&area=score');
  assert.equal(await shared.page.locator('#note-topics .note-items > li').count(), scoreItems);
  assert.equal(await shared.page.locator('.note-view[data-view="topic"]').getAttribute('aria-pressed'), 'true');
  await shared.page.close();
  // 맞는 것이 없으면 그렇게 알리고, 조건을 지우면 전부 돌아온다
  await page.fill('#note-query', '없는낱말없는낱말');
  await page.waitForSelector('#note-empty:not([hidden])');
  await page.click('#note-reset');
  assert.equal(await page.locator('#note-empty').isHidden(), true);
  assert.equal(await page.inputValue('#note-query'), '');
  assert.equal(await page.locator('#note-topics .note-items > li').count(), total);
  await page.close();
  // 예전 변경 기록의 주소(#v-버전)는 접혀 있던 배포도 펼쳐 보인다
  const last = changes.at(-1);
  const anchor = `v-${last.version.replaceAll('.', '-')}`;
  const old = await open(off.base, `/changelog/#${anchor}`);
  await old.page.waitForFunction((id) => document.activeElement?.closest('.release-note')?.id === id, anchor);
  assert.equal(await old.page.locator(`#${anchor}`).isVisible(), true);
  assert.equal(await old.page.locator(`#${anchor} details`).evaluate((box) => box.open), true);
  assert.deepEqual([...errors, ...old.errors], []);
  await old.page.close();
});

test('공유 링크: 동의를 거절하면 만들지 않고, 만든 링크는 로그인 없이 열리며, 지우면 바로 열리지 않는다', async () => {
  const { context, page, errors } = await signIn();
  await scanUrl(page, 'https://site.example.com/');
  await openExport(page);
  await page.waitForSelector('#share-open:not([hidden]):not([disabled])');
  await page.click('#share-open');
  await page.waitForSelector('dialog#share-consent[open]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'share-consent-title', '동의 창은 제목부터 읽는다');
  assert.match(await page.locator('#share-consent').innerText(), /선택자/);
  await page.click('#share-no');
  assert.match(await page.locator('#share-status').innerText(), /만들지 않았습니다/);
  assert.equal(world.user('tester@example.com').shares.length, 0, '거절하면 서버에 아무것도 남지 않는다');

  await openExport(page);
  await page.click('#share-open');
  await page.selectOption('#share-days', '7');
  await page.click('#share-yes');
  await page.waitForFunction(() => document.getElementById('share-link').value.includes('/shared/#t='));
  const link = await page.locator('#share-link').inputValue();
  assert.match(await page.locator('#share-badge').inputValue(), /\/api\/share\/badge\?id=[0-9a-f-]{36}/);
  assert.equal((await page.locator('#share-badge').inputValue()).includes(link.split('#t=')[1]), false, '배지 주소에는 링크의 값이 없다');
  const stored = JSON.stringify(world.user('tester@example.com').shares);
  assert.equal(stored.includes('안내 문구입니다'), false, '화면의 글귀는 서버에 남지 않는다');
  assert.equal(stored.includes(link.split('#t=')[1]), false, '링크의 값은 서버에 남지 않는다');

  // 로그인하지 않은 다른 사람이 연다
  const guest = await open(on.base, link.slice(on.base.length), await browser.newContext());
  await guest.page.waitForSelector('#paper:not([hidden])');
  assert.equal(await guest.page.locator('#shared-source').innerText(), 'site.example.com/');
  assert.match(await guest.page.locator('#shared-summary').innerText(), /자동 검사 점수 \d+점/);
  const shared = await guest.page.locator('#report-body').innerText();
  assert.match(shared, /2\.85 : 1/);
  assert.equal(shared.includes('안내 문구입니다'), false);
  assert.match(await guest.page.locator('.cover-scope').first().innerText(), /글귀와 마크업은 들어 있지 않습니다/);
  assert.equal(await guest.page.locator('meta[name="robots"]').getAttribute('content'), 'noindex, nofollow');
  assert.deepEqual(guest.errors, []);

  // 내 계정에서 지우면 그 주소는 더 열리지 않는다
  await page.goto(on.base + '/account/?tab=shares');
  await page.waitForSelector('#share-rows tr');
  assert.match(await page.locator('#share-rows tr').first().innerText(), /site\.example\.com\/\s+\d+점/);
  await page.locator('#share-rows button').first().click();
  await page.waitForSelector('#shares-empty:not([hidden])');
  await guest.page.reload();
  await guest.page.waitForSelector('#shared-empty:not([hidden])');
  assert.equal(await guest.page.locator('#paper').isHidden(), true);
  const broken = await open(on.base, '/shared/#t=nope', await browser.newContext());
  await broken.page.waitForSelector('#shared-empty:not([hidden])');
  assert.deepEqual(errors, []);
  await context.close();
});

test('내 계정: API 키는 만들 때만 보이고 끄면 거절되며, 기록에서 재검사 목록에 넣고 다시 검사하면 지난 점수와 견준다', async () => {
  const { context, page, errors } = await signIn();
  // 사용량 탭에서 시작하고 API 키는 그 탭을 골라야 보인다
  assert.equal(await page.locator('#account-tabs [data-show="usage"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#api-keys').isVisible(), false);
  await page.click('#account-tabs [data-show="keys"]');
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'keys');
  await page.waitForSelector('#api-keys:not([hidden])');
  await page.click('#key-form button[type="submit"]');
  assert.match(await page.locator('#key-status').innerText(), /키 이름을 적어 주세요/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'key-name');
  await page.fill('#key-name', '배포 스크립트');
  await page.click('#key-form button[type="submit"]');
  await page.waitForSelector('#key-once:not([hidden])');
  const key = await page.locator('#key-value').inputValue();
  assert.match(key, /^al_[A-Za-z0-9_-]{43}$/);
  assert.match(await page.locator('#key-rows tr').first().innerText(), /배포 스크립트\s+al_.{6}…\s+0 \/ 100/);
  const called = await fetch(on.base + '/api/v1/usage', { headers: { authorization: `Bearer ${key}` } });
  assert.deepEqual((await called.json()).usage, { used: 1, daily: 100 });
  await page.reload();
  await page.waitForSelector('#key-rows tr');
  assert.equal(await page.locator('#key-once').isHidden(), true, '다시 열면 키의 값은 보이지 않는다');
  assert.match(await page.locator('#key-rows tr').first().innerText(), /1 \/ 100/);
  await page.locator('#key-rows button').first().click();
  await page.waitForFunction(() => document.getElementById('key-rows').textContent.includes('꺼짐'));
  assert.equal((await fetch(on.base + '/api/v1/usage', { headers: { authorization: `Bearer ${key}` } })).status, 401);

  // 재검사 목록
  await scanUrl(page, 'https://site.example.com/');
  await page.goto(on.base + '/account/?tab=records');
  await page.waitForSelector('#history tr');
  // 앞 시험이 같은 계정으로 같은 주소를 검사해 두었다. 같은 화면이라 수치가 같다
  assert.match(await page.locator('#history tr').first().innerText(), /달라진 수치 없음/);
  await page.locator('#history tr').first().getByRole('button', { name: /재검사 목록에 추가/ }).click();
  await page.click('#account-tabs [data-show="shares"]');
  await page.waitForSelector('#watch-rows tr');
  assert.match(await page.locator('#watch-rows tr').first().innerText(), /site\.example\.com\/.*\d+점/s);
  // 화면 색을 고쳐 점수가 달라진 뒤 다시 검사한다
  world.pages.set('https://site.example.com/', pageOf('첫 화면', '#222'));
  await scanUrl(page, 'https://site.example.com/');
  await page.waitForFunction(() => /재검사 목록의 주소입니다/.test(document.getElementById('work-save-note').textContent));
  assert.match(await page.locator('#work-save-note').innerText(), /지난 점수 \d+점, 이번 점수 100점/);
  // 같은 주소를 이 브라우저에서 두 번 검사했으므로 지난 검사와도 견준다
  await page.waitForSelector('#baseline:not([hidden])');
  assert.match(await page.locator('#baseline').innerText(), /고친|해결|사라/);
  await page.goto(on.base + '/account/?tab=records');
  await page.waitForSelector('#history tr');
  assert.match(await page.locator('#history tr').first().innerText(), /점수 \d+ → 100 · 명암비 미달 1 → 0/);
  world.pages.set('https://site.example.com/', pageOf('첫 화면', '#999'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('사이트맵 검사: 같은 사이트의 페이지만 고르게 하고, 고른 만큼만 횟수를 쓰며 화면별 결과를 모아 보여 준다', async () => {
  const { context, page, errors } = await signIn();
  const user = world.user('tester@example.com');
  const before = user.used;
  await page.goto(on.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  await page.waitForSelector('#url-form:not([hidden])');
  await page.locator('#sitemap > summary').click();
  await page.click('#sitemap-read');
  assert.match(await page.locator('#sitemap-status').innerText(), /주소를 넣어 주세요/);
  await page.fill('#url', 'https://site.example.com/');
  await page.click('#sitemap-read');
  await page.waitForSelector('#sitemap-box:not([hidden])');
  assert.deepEqual(await page.locator('#sitemap-list input').evaluateAll((boxes) => boxes.map((box) => box.value)), ['https://site.example.com/', 'https://site.example.com/about'], '다른 사이트의 주소는 목록에 없다');
  assert.equal(user.used, before, '사이트맵을 읽는 것은 횟수를 쓰지 않는다');
  await page.locator('#sitemap-list input').nth(0).uncheck();
  await page.locator('#sitemap-list input').nth(1).uncheck();
  await page.click('#sitemap-run');
  assert.match(await page.locator('#sitemap-status').innerText(), /하나 이상 골라 주세요/);
  await page.locator('#sitemap-list input').nth(0).check();
  await page.locator('#sitemap-list input').nth(1).check();
  await page.click('#sitemap-run');
  await page.waitForFunction(() => /2개 중 2개를 검사했습니다/.test(document.getElementById('sitemap-status').textContent), null, { timeout: 60000 });
  assert.equal(user.used, before + 2, '페이지마다 한 번씩 쓴다');
  assert.equal(world.scans().filter((s) => s.path === '/about').length, 1);
  assert.deepEqual(errors, []);
  await context.close();
});
