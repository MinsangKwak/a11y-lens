'use strict';
// i18n.test.mjs — 영어 화면이 지켜야 하는 성질. 한국어로 쓴 화면과 스크립트 문구가 번역 사전으로 빠짐없이 옮겨지는지 본다.
// 주소는 언어와 상관없이 하나다. 처음 보이는 언어의 화면이 / 아래에, 다른 언어의 벌이 /<언어>/ 아래에 있고 Worker 가 고른 언어(쿠키)의 것을 낸다.
// pnpm site:test 가 dist/site(로그인 끔) · dist/site-account(로그인 켬)를 한국어가 처음 보이게,
// dist/site-english 를 운영과 같이 영어가 처음 보이게 만든 뒤에 돈다

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translator } from '../tools/lib/i18n.mjs';
import { serve } from '../tools/serve-site.mjs';
import { createWorld, ENV } from './fake-supabase.mjs';
import words from '../../frontend-vanilla-js/locales/en.js';
import { launchBrowser } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const HANGUL = /[가-힣]/;
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const pageWords = JSON.parse(readFileSync(join(root, 'frontend-vanilla-js/locales/pages.en.json'), 'utf8'));
const holes = (text) => [...text.matchAll(/\{\w+\}/g)].map(([hole]) => hole).sort().join();

test('화면 번역: 문장 안의 태그는 문장과 함께 옮기고, 스크립트가 값으로 읽는 속성은 그대로 둔다', () => {
  const { page, missing } = translator({ '<a href="/guide/">안내</a>를 보세요.': 'See the <a href="/guide/">guide</a>.', 전체: 'All', 닫기: 'Close' });
  const out = page('<main><p>\n  <a href="/guide/">안내</a>를 보세요.\n</p><option value="전체">전체</option><button aria-label="닫기">×</button><p>없는 문장</p><script>const word = "한글";</script></main>');
  assert.match(out, /<p>\n {2}See the <a href="\/guide\/">guide<\/a>\.\n<\/p>/);
  assert.match(out, /<option value="전체">All<\/option>/);
  assert.match(out, /aria-label="Close"/);
  assert.match(out, /<p>없는 문장<\/p>/, '사전에 없는 문장은 원문 그대로 둔다');
  assert.match(out, /const word = "한글";/, '스크립트 안은 건드리지 않는다');
  assert.deepEqual([...missing], ['없는 문장']);
});

test('화면 번역: 번역이 원문의 태그를 바꾸면 알린다', () => {
  const { page, broken } = translator({ '값은 <span id="count">3</span>개': 'There are 3' });
  page('<p>값은 <span id="count">3</span>개</p>');
  assert.equal(broken.size, 1);
});

test('두 사전의 번역은 원문과 같은 자리 표시({이름})를 갖는다', () => {
  for (const [name, dictionary] of [['en.js', words], ['pages.en.json', pageWords]]) {
    for (const [source, moved] of Object.entries(dictionary)) {
      assert.equal(holes(moved), holes(source), `${name}: ${source}`);
      assert.equal(HANGUL.test(moved.replace('가나다', '')), false, `${name}: ${source} 의 번역에 한글이 남았다`);
    }
  }
});

test('스크립트가 t() 로 부르는 문구는 모두 영어 사전에 있다', () => {
  const lost = [];
  for (const path of walk(join(root, 'frontend-vanilla-js')).filter((file) => file.endsWith('.js') && !file.includes('locales') && !file.includes('vendor'))) {
    const source = readFileSync(path, 'utf8');
    for (const [, quote, body] of source.matchAll(/\bt\((['"`])((?:\\.|(?!\1)[^\\])*)\1\s*[,)]/g)) {
      if (quote === '`' && body.includes('${')) continue;
      const text = body.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
      if (HANGUL.test(text) && !(text in words)) lost.push(`${path.slice(root.length)}: ${text}`);
    }
  }
  assert.deepEqual(lost, []);
});

test('두 빌드의 화면마다 영어 벌이 있고, 두 벌은 같은 대표 주소와 같은 주소의 언어 전환을 갖는다', () => {
  for (const build of ['site', 'site-account']) {
    const dist = join(root, 'dist', build);
    // 메뉴가 붙는 화면만 옮긴다. 검사 프레임처럼 글이 없는 문서는 한 벌이다
    const korean = walk(dist).map((path) => path.slice(dist.length).split('\\').join('/')).filter((path) => path.endsWith('.html') && !path.startsWith('/en/') && readFileSync(join(dist, path), 'utf8').includes('id="site-nav"'));
    assert.ok(korean.length > 10);
    for (const path of korean) {
      const ko = readFileSync(join(dist, path), 'utf8');
      const en = readFileSync(join(dist, 'en', path), 'utf8');
      assert.match(ko, /<html lang="ko"/, `${build} ${path}`);
      assert.match(en, /<html lang="en"/, `${build} /en${path}`);
      assert.match(en, /<link rel="modulepreload" href="\/locales\/en\.js"/, `${build} /en${path}`);
      assert.equal(/href="\/(en|ko)\//.test(en), false, `${build} /en${path} 의 링크가 언어별 주소로 나간다`);
      const here = path === '/404.html' ? '/' : path.replace(/index\.html$/, '');
      const item = (code, word, current) => `<a class="kms-segmented__item" href="${here}?lang=${code}" hreflang="${code}" lang="${code}" aria-label="${word}"${current ? ' aria-current="true"' : ''}>${word.slice(0, 2)}</a>`;
      assert.ok(ko.includes(item('ko', 'KO 한국어', true)) && ko.includes(item('en', 'EN English', false)), `${build} ${path} 의 언어 전환`);
      assert.ok(en.includes(item('ko', 'KO 한국어', false)) && en.includes(item('en', 'EN English', true)), `${build} /en${path} 의 언어 전환`);
    }
    assert.equal(statSync(join(dist, 'locales', 'en.js')).isFile(), true);
    assert.throws(() => statSync(join(dist, 'locales', 'pages.en.json')), '화면 사전은 빌드만 쓰고 내보내지 않는다');
  }
});

test('영어가 처음 보이는 빌드: / 아래가 영어이고, 주소와 sitemap 에 언어 이름이 없다', () => {
  const dist = join(root, 'dist', 'site-english');
  const home = readFileSync(join(dist, 'index.html'), 'utf8');
  const korean = readFileSync(join(dist, 'ko', 'try', 'index.html'), 'utf8');
  assert.match(home, /<html lang="en"/);
  assert.match(korean, /<html lang="ko"/);
  assert.throws(() => statSync(join(dist, 'en')), '영어 화면은 / 아래에만 있다');
  const origin = /<link rel="canonical" href="(https:\/\/[^/"]+)\/" \/>/.exec(home)[1];
  assert.ok(korean.includes(`<link rel="canonical" href="${origin}/try/" />`));
  assert.ok(korean.includes('<a href="/guide/">'));
  assert.equal(korean.includes('/locales/en.js'), false, '한국어 화면은 사전을 받지 않는다');
  const sitemap = readFileSync(join(dist, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes(`<loc>${origin}/try/</loc>`));
  assert.equal(/\/(en|ko)\//.test(sitemap), false);
});

const browser = await launchBrowser();
const world = createWorld();
// 한국어가 처음 보이는 빌드(로그인 끔)와, 운영과 같이 영어가 처음 보이는 빌드(로그인 켬)
const koreanFirst = await serve({ root: join(root, 'dist', 'site'), env: { SITE_LANG: 'ko' } });
const english = await serve({ root: join(root, 'dist', 'site-english'), env: { ...ENV, SITE_LANG: 'en' }, fetch: world.fetch });
after(async () => {
  await browser.close();
  koreanFirst.server.close();
  english.server.close();
});

// 화면에 보이는 글과 읽어 주는 속성에 남은 한글을 모은다. 언어 전환(KO 한국어)과 allow 로 넘긴 자리는 뺀다
const leftover = (page, allow = 'textarea') => page.evaluate((skip) => {
  const found = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (/[가-힣]/.test(node.data) && !node.parentElement.closest(`script, style, .lang-switch, ${skip}`)) found.push(node.data.trim());
  }
  for (const element of document.querySelectorAll('*')) {
    for (const name of ['alt', 'aria-label', 'content', 'placeholder', 'title']) {
      if (/[가-힣]/.test(element.getAttribute(name) ?? '') && !element.closest(`.lang-switch, ${skip}`)) found.push(`${name}=${element.getAttribute(name)}`);
    }
  }
  return found;
}, allow);
const watch = (page) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
};
const langOf = (page) => page.evaluate(() => document.documentElement.lang);
const choose = (context, base, code) => context.addCookies([{ name: 'a11y-lens-lang', value: code, url: base }]);

test('영어 화면을 열면 스크립트가 문구를 그린 뒤에도 한글이 남지 않는다', async () => {
  // 한국어가 처음 보이는 빌드는 영어를 고른 브라우저로, 영어가 처음 보이는 빌드는 처음 온 브라우저로 연다
  for (const [build, served, code] of [['site', koreanFirst, 'en'], ['site-english', english, null]]) {
    const dist = join(root, 'dist', build);
    const paths = walk(dist).filter((path) => path.endsWith('index.html')).map((path) => path.slice(dist.length).split('\\').join('/').replace(/index\.html$/, '')).filter((path) => !/^\/(en|ko)\//.test(path));
    assert.ok(paths.length > 10);
    const context = await browser.newContext();
    if (code) await choose(context, served.base, code);
    const page = await context.newPage();
    const errors = watch(page);
    for (const path of paths) {
      await page.goto(served.base + path, { waitUntil: 'load' });
      await page.waitForFunction(() => !document.querySelector('#theme-toggle[hidden]'));
      assert.equal(await langOf(page), 'en', `${build} ${path}`);
      // 명암비 계산의 미리보기는 한글 글자의 모양을 보여 주려고 "가나다" 를 남긴다
      assert.deepEqual((await leftover(page)).map((text) => text.replace('가나다', '')).filter((text) => /[가-힣]/.test(text)), [], `${build} ${path}`);
    }
    // 운영 화면은 운영자가 아니면 서버가 404 로 답한다
    assert.deepEqual(errors.filter((error) => !error.includes('404')), [], build);
    await context.close();
  }
});

test('처음 온 브라우저에 영어로 예제를 검사해 보이면 결과와 검토 도구가 영어로 나온다', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'ko-KR' });
  const errors = watch(page);
  await page.goto(english.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="sample"]');
  await page.selectOption('#sample', 'before');
  await page.click('#run');
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('Finished scanning'), null, { timeout: 30000 });
  await page.evaluate(() => { for (const box of document.querySelectorAll('details')) box.open = true; });
  // 검사한 문서에서 따온 글귀(예제는 한국어 화면이다)는 따옴표 안에 그대로 보여 준다
  assert.deepEqual((await leftover(page)).filter((text) => !/^“.*”$/.test(text)), []);
  assert.match(await page.locator('#contrast').innerText(), /Below threshold\n2\.85 : 1 \(required 4\.5\)/);
  assert.match(await page.locator('#step-next a[href*="/checklist/"]').getAttribute('href'), /^\/checklist\/#target=/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('언어 전환: 적던 글이 있으면 먼저 묻고, 없는 주소의 안내도 고른 언어로 낸다', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto(english.base + '/try/?kind=html');
  await page.fill('#html', '<p>draft</p>');
  await page.click('.lang-switch a[hreflang="ko"]');
  const guard = page.locator('dialog[open]');
  await guard.waitFor();
  assert.match(await guard.innerText(), /Switch to Korean\?[\s\S]*discards what you entered/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Keep editing');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#html'), '<p>draft</p>', '취소하면 적던 글이 그대로다');
  assert.equal(await page.evaluate(() => document.activeElement.hreflang), 'ko', '누른 링크로 초점이 돌아간다');
  await page.click('.lang-switch a[hreflang="ko"]');
  await guard.getByRole('button', { name: 'Discard and switch' }).click();
  await page.waitForFunction(() => document.documentElement.lang === 'ko');
  // 한국어를 고른 뒤 없는 주소를 열면 안내도 한국어다. 처음 온 브라우저에는 처음 보이는 언어로 낸다
  const lost = await page.goto(english.base + '/no-such-page');
  assert.equal(lost.status(), 404);
  assert.equal(await langOf(page), 'ko');
  assert.match(await page.locator('h1').innerText(), /페이지를 찾을 수 없습니다/);
  const fresh = await browser.newPage();
  assert.equal((await fresh.goto(english.base + '/no-such-page')).status(), 404);
  assert.equal(await fresh.evaluate(() => document.documentElement.lang), 'en');
  await fresh.close();
  assert.deepEqual(errors.filter((error) => !error.includes('404')), []);
  await context.close();
});

test('언어 전환: 주소는 그대로 두고 화면만 바꾸며, 고른 언어를 다음에도 쓴다', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = watch(page);
  const address = english.base + '/contrast/#fg=767676&bg=ffffff';
  const first = await page.goto(address);
  assert.equal(await langOf(page), 'en');
  assert.match(first.headers().vary ?? '', /cookie/i, '같은 주소가 언어에 따라 달리 나간다고 알린다');
  assert.equal(await page.locator('.lang-switch [aria-current]').innerText(), 'EN');
  await page.click('.lang-switch a[hreflang="ko"]');
  await page.waitForFunction(() => document.documentElement.lang === 'ko');
  assert.equal(page.url(), address, '주소에 언어도 ?lang 도 남지 않는다');
  assert.equal(await page.locator('.lang-switch [aria-current]').innerText(), 'KO');
  assert.equal(await page.locator('#theme-toggle').textContent(), '테마 · 시스템 설정 따르기');
  // 다른 화면으로 가도, 주소의 다른 값은 그대로 둔 채 고른 언어로 나온다
  await page.goto(english.base + '/guide/?from=resume#records');
  assert.equal(await langOf(page), 'ko');
  await page.click('.lang-switch a[hreflang="en"]');
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  assert.equal(page.url(), english.base + '/guide/?from=resume#records');
  // 기록을 지우면 고른 언어도 지워져 처음 보이는 언어로 돌아간다
  await page.click('.lang-switch a[hreflang="ko"]');
  await page.waitForFunction(() => document.documentElement.lang === 'ko');
  await page.evaluate(async () => (await import('/lib/store.js')).clear());
  await page.reload();
  assert.equal(await langOf(page), 'en');
  assert.deepEqual(errors, []);
  await context.close();
});

test('스크립트를 끈 브라우저에서도 언어 전환 링크로 한국어 화면을 본다', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(english.base + '/guide/');
  assert.match(await page.locator('h1').innerText(), /^[^가-힣]+$/);
  await page.click('.lang-switch a[hreflang="ko"]');
  await page.waitForURL(english.base + '/guide/');
  assert.match(await page.locator('h1').innerText(), /[가-힣]/);
  await context.close();
});

test('옛 언어별 주소(/ko/… · /en/…)는 같은 화면의 주소로 옮기고, 로그인하고 돌아와도 고른 언어가 이어진다', async () => {
  const context = await browser.newContext();
  for (const [from, to] of [['/ko/try/?kind=zip', '/try/?kind=zip'], ['/en/try/', '/try/'], ['/en/', '/'], ['/ko/', '/']]) {
    const moved = await context.request.get(english.base + from, { maxRedirects: 0 });
    assert.equal(moved.status(), 301, from);
    assert.equal(moved.headers().location, to, from);
  }
  await choose(context, english.base, 'ko');
  const page = await context.newPage();
  await page.goto(english.base + '/account/');
  await page.waitForSelector('#signed-out:not([hidden])');
  const href = await page.locator('#providers a').first().getAttribute('href');
  assert.match(href, /next=%2Faccount%2F$/);
  await context.request.get(english.base + href, { maxRedirects: 0 });
  await page.goto(english.base + '/api/auth/callback?code=good');
  await page.waitForURL(english.base + '/account/');
  await page.waitForSelector('#signed-in:not([hidden])');
  assert.equal(await langOf(page), 'ko');
  await context.close();
});
