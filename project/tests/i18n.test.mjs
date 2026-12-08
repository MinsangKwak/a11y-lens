'use strict';
// i18n.test.mjs — 영어 화면이 지켜야 하는 성질. 한국어로 쓴 화면과 스크립트 문구가 번역 사전으로 빠짐없이 옮겨지는지 본다.
// pnpm site:test 가 dist/site(로그인 끔)와 dist/site-account(로그인 켬)를 만든 뒤에 돈다

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translator, localizeLinks } from '../tools/lib/i18n.mjs';
import { serve } from '../tools/serve-site.mjs';
import { createWorld, ENV } from './fake-supabase.mjs';
import words from '../../frontend-vanilla-js/locales/en.js';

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

test('안쪽 링크는 그 언어의 주소로 잇고, 파일과 서버 길은 그대로 둔다', () => {
  const out = localizeLinks('<a href="/try/">a</a><a class="x" href="/guide/#data">b</a><a href="/developers/openapi.json">c</a><a href="/api/auth/logout">d</a><a href="https://example.org/">e</a><form action="/account/"></form>', '/en');
  assert.match(out, /href="\/en\/try\/"/);
  assert.match(out, /href="\/en\/guide\/#data"/);
  assert.match(out, /href="\/developers\/openapi\.json"/);
  assert.match(out, /href="\/api\/auth\/logout"/);
  assert.match(out, /href="https:\/\/example\.org\/"/);
  assert.match(out, /action="\/en\/account\/"/);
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

test('두 빌드의 화면마다 영어 화면이 있고, 서로를 다른 언어 주소로 알린다', () => {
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
      if (path === '/404.html') continue;
      const here = path.replace(/index\.html$/, '');
      assert.ok(ko.includes(`class="kms-btn kms-btn--outline kms-btn--small lang-switch" href="/en${here}" hreflang="en" lang="en">English</a>`), `${build} ${path} 의 언어 전환`);
      assert.ok(en.includes(`lang-switch" href="${here}" hreflang="ko" lang="ko">한국어</a>`), `${build} /en${path} 의 언어 전환`);
    }
    assert.equal(statSync(join(dist, 'locales', 'en.js')).isFile(), true);
    assert.throws(() => statSync(join(dist, 'locales', 'pages.en.json')), '화면 사전은 빌드만 쓰고 내보내지 않는다');
  }
});

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const world = createWorld();
const off = await serve({ root: join(root, 'dist', 'site') });
const on = await serve({ root: join(root, 'dist', 'site-account'), env: ENV, fetch: world.fetch });
after(async () => {
  await browser.close();
  off.server.close();
  on.server.close();
});

// 화면에 보이는 글과 읽어 주는 속성에 남은 한글을 모은다. 언어 전환 링크(한국어)와 allow 로 넘긴 자리는 뺀다
const leftover = (page, allow = 'textarea') => page.evaluate((skip) => {
  const found = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (/[가-힣]/.test(node.data) && !node.parentElement.closest(`script, style, .lang-switch, ${skip}`)) found.push(node.data.trim());
  }
  for (const element of document.querySelectorAll('*')) {
    for (const name of ['alt', 'aria-label', 'content', 'placeholder', 'title']) {
      if (/[가-힣]/.test(element.getAttribute(name) ?? '') && !element.closest(skip)) found.push(`${name}=${element.getAttribute(name)}`);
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

test('영어 화면을 열면 스크립트가 문구를 그린 뒤에도 한글이 남지 않는다', async () => {
  for (const [build, base] of [['site', off.base], ['site-account', on.base]]) {
    const dist = join(root, 'dist', build, 'en');
    const paths = walk(dist).filter((path) => path.endsWith('index.html')).map((path) => `/en${path.slice(dist.length).split('\\').join('/').replace(/index\.html$/, '')}`);
    const page = await browser.newPage();
    const errors = watch(page);
    for (const path of paths) {
      await page.goto(base + path, { waitUntil: 'load' });
      // 명암비 계산의 미리보기는 한글 글자의 모양을 보여 주려고 "가나다" 를 남긴다
      await page.waitForFunction(() => !document.querySelector('#theme-toggle[hidden]'));
      assert.deepEqual((await leftover(page)).map((text) => text.replace('가나다', '')).filter((text) => /[가-힣]/.test(text)), [], `${build} ${path}`);
      assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    }
    // 운영 화면은 운영자가 아니면 서버가 404 로 답한다
    assert.deepEqual(errors.filter((error) => !error.includes('404')), [], build);
    await page.close();
  }
});

test('영어로 예제를 검사하면 결과와 검토 도구가 영어로 나오고, 다음 길도 영어 화면으로 잇는다', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = watch(page);
  await page.goto(off.base + '/en/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="sample"]');
  await page.selectOption('#sample', 'before');
  await page.click('#run');
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('Finished scanning'), null, { timeout: 30000 });
  await page.evaluate(() => { for (const box of document.querySelectorAll('details')) box.open = true; });
  // 검사한 문서에서 따온 글귀(예제는 한국어 화면이다)는 따옴표 안에 그대로 보여 준다
  const left = (await leftover(page)).filter((text) => !/^“.*”$/.test(text));
  assert.deepEqual(left, []);
  assert.match(await page.locator('#contrast').innerText(), /Below threshold\n2\.85 : 1 \(required 4\.5\)/);
  assert.match(await page.locator('#step-next a[href*="/checklist/"]').getAttribute('href'), /^\/en\/checklist\/#target=/);
  for (const href of await page.locator('main a[href^="/"]').evaluateAll((links) => links.map((link) => link.getAttribute('href')))) {
    assert.match(href, /^\/(en\/|api\/|[^?#]*\.[a-z0-9]+([?#]|$))/, `${href} 가 한국어 화면으로 나간다`);
  }
  assert.deepEqual(errors, []);
  await page.close();
});

test('언어 전환: 보던 자리를 지켜 옮기고, 영어를 고른 브라우저는 한국어 주소로 와도 영어 화면을 연다', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto(off.base + '/contrast/#fg=767676&bg=ffffff');
  await page.click('.lang-switch');
  await page.waitForURL(off.base + '/en/contrast/#fg=767676&bg=ffffff');
  assert.equal(await page.locator('#theme-toggle').textContent(), 'Color mode: System setting');
  // 고른 언어를 기억해, 밖에서 한국어 주소로 들어와도 영어 화면으로 옮긴다
  await page.goto(off.base + '/guide/?from=resume#records');
  await page.waitForURL(off.base + '/en/guide/?from=resume#records');
  // 한국어로 되돌리면 한국어 주소에 머문다
  await page.click('.lang-switch');
  await page.waitForURL(off.base + '/guide/?from=resume#records');
  await page.goto(off.base + '/');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'ko');
  assert.equal(new URL(page.url()).pathname, '/');
  // 고른 적이 없는 브라우저는 브라우저 언어가 영어여도 주소의 언어를 따른다
  const fresh = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await fresh.goto(off.base + '/');
  assert.equal(await fresh.evaluate(() => document.documentElement.lang), 'ko');
  assert.deepEqual(errors, []);
  await context.close();
  await fresh.context().close();
});

test('스크립트를 끈 브라우저에서도 언어 전환 링크로 영어 화면에 간다', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(off.base + '/guide/');
  await page.click('.lang-switch');
  await page.waitForURL(off.base + '/en/guide/');
  assert.match(await page.locator('h1').innerText(), /^[^가-힣]+$/);
  await context.close();
});

test('영어 화면에서 로그인하면 영어 화면으로 돌아오고, 계정 화면이 영어로 나온다', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto(on.base + '/en/account/');
  await page.waitForSelector('#signed-out:not([hidden])');
  const href = await page.locator('#providers a').first().getAttribute('href');
  assert.match(href, /next=%2Fen%2Faccount%2F$/);
  await context.request.get(on.base + href, { maxRedirects: 0 });
  await page.goto(on.base + '/api/auth/callback?code=good');
  await page.waitForURL(on.base + '/en/account/');
  await page.waitForSelector('#signed-in:not([hidden])');
  assert.deepEqual(await leftover(page), []);
  // 실패 안내도 시작한 화면의 언어로 돌아온다
  await context.request.get(on.base + href, { maxRedirects: 0 });
  const failed = await context.request.get(on.base + '/api/auth/callback', { maxRedirects: 0 });
  assert.equal(failed.headers().location, '/en/account/?login=failed');
  assert.deepEqual(errors, []);
  await context.close();
});
