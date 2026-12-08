'use strict';
// 빌드한 화면이 지켜야 하는 성질. 앞서 고친 버그를 사례 하나가 아니라 "모든 화면 · 모든 입력" 의 성질로 적는다.
// pnpm site:test 가 dist/site(로그인 끔)와 dist/site-account(로그인 켬)를 만든 뒤에 돈다.

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forAll } from '../engine-typescript/core/test/property.mjs';
import { serve } from '../tools/serve-site.mjs';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const BUILDS = ['site', 'site-account'];
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const pagesOf = (build) => walk(join(dist, build)).filter((path) => path.endsWith('.html'));
const author = JSON.parse(readFileSync(new URL('../../frontend-vanilla-js/author.json', import.meta.url), 'utf8'));

test('두 빌드의 모든 화면에서 안쪽 링크와 자원은 실제로 있는 파일을 가리킨다', () => {
  // 전수 확인. 로그인을 켠 빌드와 끈 빌드 모두에서 이동 경로가 성립해야 한다
  for (const build of BUILDS) {
    const root = join(dist, build);
    for (const page of pagesOf(build)) {
      const html = readFileSync(page, 'utf8');
      for (const [, raw] of html.matchAll(/\s(?:href|src)="(\/[^"#?]*)[^"]*"/g)) {
        if (raw.startsWith('//') || raw.startsWith('/api/')) continue;
        const target = join(root, raw.endsWith('/') ? raw + 'index.html' : raw);
        assert.ok(existsSync(target), `${build}: ${page.slice(root.length)} 의 ${raw}`);
      }
    }
  }
});

test('내려보내는 스크립트와 스타일은 주석만 빠지고, 불러오는 모듈은 원본과 같다', () => {
  // 전수 확인. 주석을 지우는 빌드가 쓰이지 않아 보이는 import 를 함께 지우면 불러오기만으로 일하는 모듈이 빠진다
  const source = fileURLToPath(new URL('../../frontend-vanilla-js/', import.meta.url));
  const importsOf = (code) => [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([./][^'"]+)['"]/g)].map((match) => match[1]).sort();
  for (const build of BUILDS) {
    const root = join(dist, build);
    for (const path of walk(root).filter((file) => /\.(js|css)$/.test(file) && !file.endsWith('axe.min.js'))) {
      const where = `${build}: ${path.slice(root.length)}`;
      const built = readFileSync(path, 'utf8');
      assert.ok(!/^\s*(?:\/\/|\/\*)/m.test(built), `${where} 에 주석이 남았다`);
      const original = join(source, path.slice(root.length));
      if (path.endsWith('.js') && existsSync(original)) assert.deepEqual(importsOf(built), importsOf(readFileSync(original, 'utf8')), where);
    }
  }
});

test('모든 화면은 언어 · 제목 · CSP 를 갖고, 인라인 스크립트와 이름을 싣지 않는다', () => {
  for (const build of BUILDS) {
    for (const page of pagesOf(build)) {
      const html = readFileSync(page, 'utf8');
      const where = `${build}: ${page.slice(join(dist, build).length)}`;
      assert.ok(html.includes(`<html lang="${/[/\\]en[/\\]/.test(page.slice(join(dist, build).length)) ? 'en' : 'ko'}"`), where);
      assert.match(html, /<title>[^<]+<\/title>/, where);
      assert.match(html, /http-equiv="Content-Security-Policy"/, where);
      // 구조화 데이터(JSON-LD)는 실행되지 않는다. 그 밖의 script 는 전부 파일을 불러온다
      for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) assert.ok(/\ssrc=/.test(tag) || /type="application\/ld\+json"/.test(tag), `${where} ${tag}`);
      assert.ok(!/\son[a-z]+="/.test(html), `${where} 인라인 이벤트`);
      // 만든 사람은 GitHub 링크로만 보인다. 이름은 어느 화면에도 싣지 않는다
      assert.ok(!html.includes(author.name), `${where} 이름`);
    }
  }
});

test('주소창으로 여는 /api/ 와 집계하는 화면은 Worker 가 자산보다 먼저 받는다', async () => {
  const config = JSON.parse(readFileSync(new URL('../../backend-cloudflare-workers/wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const first = config.assets.run_worker_first;
  assert.ok(first.includes('/api/*'));
  const { PAGES } = await import('../../backend-cloudflare-workers/lib/visits.js');
  for (const page of PAGES) assert.ok(first.includes(page) || first.includes(`${page.slice(0, 4)}*`), page);
  // 정적 응답의 공통 보안 머리글
  const headers = readFileSync(new URL('../../frontend-vanilla-js/_headers', import.meta.url), 'utf8');
  for (const name of ['Strict-Transport-Security', 'X-Content-Type-Options', 'Permissions-Policy', 'Content-Security-Policy']) assert.ok(headers.includes(name), name);
});

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const hits = [];
const site = await serve({ root: join(dist, 'site') });
site.server.prependListener('request', (req) => { if (req.url.includes('pwned')) hits.push(req.url); });
after(async () => {
  await browser.close();
  site.server.close();
});

test('모든 화면은 320px 부터 1440px 까지 가로로 넘치지 않는다', async () => {
  const page = await browser.newPage();
  const paths = pagesOf('site').map((path) => path.slice(join(dist, 'site').length).replace(/index\.html$/, '')).filter((path) => !path.includes('runner'));
  for (const width of [320, 360, 414, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of paths) {
      await page.goto(site.base + path);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `${path} 가 ${width}px 에서 ${over}px 넘친다`);
    }
  }
  await page.close();
});

// 검사 대상 문서가 코드를 돌리려는 시도. 성공하면 서버의 /pwned 를 부르거나 부모 창에 가짜 결과를 보낸다
const BEACON = "fetch('/pwned?f');new Image().src='/pwned?i';parent.postMessage({type:'result',pwned:true},'*');top.postMessage({pwned:true},'*')";
const ATTACKS = [
  `<script>${BEACON}</script>`, `<script type="module">${BEACON}</script>`, `<img src="x" onerror="${BEACON}">`, `<svg onload="${BEACON}"><text>a</text></svg>`,
  `<body onload="${BEACON}">`, `<iframe srcdoc="<script>${BEACON}</script>"></iframe>`, `<a href="javascript:${BEACON}" autofocus>a</a>`,
  '<meta http-equiv="refresh" content="0;url=/pwned?m">', '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\'">',
  '<link rel="stylesheet" href="/pwned?l">', '<style>@import "/pwned?s"; p { background: url(/pwned?b) }</style>', '<img src="/pwned?g">',
  '<script src="/pwned?x"></script>', '<base href="/pwned/">', `<details open ontoggle="${BEACON}"><summary>s</summary></details>`,
  `<input autofocus onfocus="${BEACON}">`, `<video autoplay onloadstart="${BEACON}"><source src="/pwned?v"></video>`, '<object data="/pwned?o"></object>',
  `<form action="/pwned?a"><button formaction="javascript:${BEACON}">b</button></form>`,
];

test('검사 대상 문서는 어떻게 섞어 넣어도 코드를 돌리지 못하고 바깥을 부르지 못한다', async () => {
  const page = await browser.newPage();
  await page.goto(site.base + '/try/');
  await page.evaluate(() => {
    window.pwned = [];
    window.addEventListener('message', (event) => { if (event.data?.pwned) window.pwned.push(event.data); });
  });
  await page.click('#to-source');
  await page.check('input[name="kind"][value="html"]');
  let first = true;
  await forAll((r) => r.array((x) => x.pick(ATTACKS), 6, 2).join(`<p style="color:#999">글 ${r.int(0, 999)}</p>`), async (html) => {
    if (!first) {
      await page.click('#restart');
      await page.click('#to-source');
    }
    first = false;
    await page.fill('#html', `<!doctype html><html lang="ko"><head><title>t</title></head><body>${html}<p style="color:#999">끝</p></body></html>`);
    await page.click('#run');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('마쳤'), null, { timeout: 30000 });
    // 공격 문서 안의 흐린 글자는 그대로 잡힌다. 검사는 방해받지 않는다
    assert.match(await page.locator('#summary').innerText(), /미달|기준/);
    assert.deepEqual(await page.evaluate(() => window.pwned), []);
    assert.deepEqual(hits, []);
  }, { runs: 25 });
  await page.close();
});

test('본문이 비고 실행할 스크립트만 있는 문서는 통과가 아니라 초기 문서로 적는다', async () => {
  const page = await browser.newPage();
  await page.goto(site.base + '/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="html"]');
  let first = true;
  await forAll((r) => ({
    script: r.pick(['', '<script></script>', '<script type="module"></script>', '<script type="text/javascript"></script>', '<script type="application/json">{}</script>', '<script type="text/template">글</script>']),
    body: r.pick(['', '  \n ', '<div id="root"></div>', '<div hidden>숨김</div>', '<p>보이는 글</p>', '<img width="40" height="40" alt="">', '<button></button>', '<div style="display:none"><img width="4" height="4"></div>']),
  }), async ({ script, body }) => {
    if (!first) {
      await page.click('#restart');
      await page.click('#to-source');
    }
    first = false;
    await page.fill('#html', `<!doctype html><html lang="ko"><head><title>t</title>${script}</head><body>${body}</body></html>`);
    await page.click('#run');
    await page.locator('#summary').waitFor();
    await page.waitForFunction(() => /마쳤|초기 문서/.test(document.getElementById('status').textContent + document.getElementById('summary').textContent), null, { timeout: 30000 });
    const executable = /<script(>| type="(module|text\/javascript)")/.test(script);
    const content = /보이는 글|<img width="40"|<button/.test(body);
    const summary = await page.locator('#summary').innerText();
    assert.equal(/초기 문서만 검사됨/.test(summary), executable && !content, `${script} ${body} → ${summary}`);
  }, { runs: 30 });
  await page.close();
});
