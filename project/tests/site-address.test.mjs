'use strict';
// site-address.test.mjs — 사이트의 대표 주소(wrangler.jsonc 의 SITE_ORIGIN)가 한 곳에서 나와
// 화면의 canonical · 링크 미리보기, sitemap, robots, API 문서, 예전 주소의 이동에 같은 값으로 쓰이는지 본다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile, stat } from 'node:fs/promises';
import { handle } from '../../backend-cloudflare-workers/index.js';
import { PAGES } from '../../backend-cloudflare-workers/lib/visits.js';
import { createWorld, ENV } from './fake-supabase.mjs';

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const origin = /"SITE_ORIGIN"\s*:\s*"([^"]*)"/.exec(await read('backend-cloudflare-workers/wrangler.jsonc'))[1];
const PRIVATE = ['/account/', '/history/', '/board/', '/report/', '/shared/'];
const fileOf = (path) => `dist/site-account${path}index.html`;

test('대표 주소는 https 이고 끝에 빗금이 없다', () => {
  assert.match(origin, /^https:\/\/[a-z0-9.-]+$/);
});

test('검색에 싣는 화면은 자기 주소를 canonical 과 링크 미리보기에 적는다', async () => {
  for (const path of PAGES.filter((page) => !PRIVATE.includes(page))) {
    const html = await read(fileOf(path));
    assert.ok(html.includes(`<link rel="canonical" href="${origin}${path}" />`), path);
    assert.ok(html.includes(`<meta property="og:url" content="${origin}${path}" />`), path);
    // 주소는 언어와 상관없이 하나다. 다른 언어의 벌(/en/…)도 같은 대표 주소를 적고, 언어별 주소를 따로 알리지 않는다
    assert.ok((await read(fileOf(`/en${path}`))).includes(`<link rel="canonical" href="${origin}${path}" />`), path);
    assert.equal(html.includes('hreflang="x-default"') || html.includes('rel="alternate"'), false, path);
    assert.ok(html.includes(`<meta property="og:image" content="${origin}/assets/share.png" />`), path);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    assert.ok(html.includes(`<meta property="og:title" content="${title}" />`), path);
    assert.match(html, /<meta property="og:description" content="[^"]+" \/>/, path);
    assert.equal(html.includes('name="robots"'), false, path);
  }
});

test('본인 전용 화면과 운영 현황은 검색에 싣지 않는다', async () => {
  for (const path of [...PRIVATE, '/admin/', '/en/account/', '/en/admin/']) {
    const html = await read(fileOf(path));
    assert.match(html, /<meta name="robots" content="noindex, nofollow" \/>/, path);
    assert.equal(html.includes('rel="canonical"'), false, path);
    assert.equal(html.includes('og:url'), false, path);
  }
});

test('sitemap 은 검색에 싣는 화면만, robots 는 서버 길과 본인 전용 화면을 막는다', async () => {
  const sitemap = await read('dist/site-account/sitemap.xml');
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual([...listed].sort(), PAGES.filter((page) => !PRIVATE.includes(page)).map((page) => origin + page).sort());
  assert.equal(listed[0], origin + '/');
  const robots = await read('dist/site-account/robots.txt');
  for (const line of ['Disallow: /api/', 'Disallow: /account/', 'Disallow: /history/', 'Disallow: /admin/', `Sitemap: ${origin}/sitemap.xml`]) assert.ok(robots.split('\n').includes(line), line);
  // AI 로봇을 막는 줄이 없다. 이름을 적은 묶음도 같은 길만 막고 나머지를 연다
  assert.equal(/^Disallow: \/$/m.test(robots), false);
  const groups = robots.split('\n\n').filter((group) => group.includes('User-agent:'));
  assert.equal(groups.length, 2);
  for (const name of ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'PerplexityBot', 'Google-Extended', 'CCBot']) assert.ok(groups[1].split('\n').includes(`User-agent: ${name}`), name);
  const rulesOf = (group) => group.split('\n').filter((line) => /^(Allow|Disallow):/.test(line));
  assert.deepEqual(rulesOf(groups[1]), rulesOf(groups[0]));
  assert.equal(rulesOf(groups[1])[0], 'Allow: /');
  // AI 도구용 안내는 검색에 싣는 화면을 모두, 그 화면만 적는다
  const llms = await read('dist/site-account/llms.txt');
  assert.ok(llms.startsWith('# A11y Lens\n\n> '));
  assert.deepEqual([...llms.matchAll(/^- \[[^\]]+\]\((https:[^)]+\/)\)/gm)].map((match) => match[1]).sort(), [...listed].sort());
  for (const hidden of ['/account/', '/history/', '/admin/', '/shared/']) assert.equal(llms.includes(`${origin}${hidden}`), false, hidden);
  assert.ok(robots.includes(`${origin}/llms.txt`));
  // 끈 빌드의 sitemap 에는 그 빌드에 없는 화면이 나오지 않는다
  const off = await read('dist/site/sitemap.xml');
  assert.equal(/\/pricing\/|\/developers\/|\/privacy\/|\/terms\//.test(off), false);
  assert.ok(off.includes(`<loc>${origin}/try/</loc>`));
});

test('링크 미리보기 그림은 1200×630 PNG 로 두 빌드에 있다', async () => {
  for (const build of ['site', 'site-account']) {
    const bytes = await readFile(new URL(`../../dist/${build}/assets/share.png`, import.meta.url));
    assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
    assert.ok((await stat(new URL(`../../dist/${build}/assets/share.png`, import.meta.url))).size < 300_000);
  }
});

test('검색 도구의 소유 확인 값은 설정에 적은 것만 첫 화면과 robots 에 싣는다', async () => {
  const setting = async (name) => new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(await read('backend-cloudflare-workers/wrangler.jsonc'))[1];
  const naver = await setting('NAVER_SITE_VERIFICATION');
  const daum = (await setting('DAUM_WEBMASTER_PIN')).replace(/^#?DaumWebMasterTool:/, '');
  for (const build of ['site', 'site-account']) {
    const home = await read(`dist/${build}/index.html`);
    assert.equal(home.includes(`<meta name="naver-site-verification" content="${naver}" />`), Boolean(naver), build);
    assert.equal((await read(`dist/${build}/guide/index.html`)).includes('naver-site-verification'), false, build);
    const robots = await read(`dist/${build}/robots.txt`);
    assert.equal(robots.includes('#DaumWebMasterTool:'), Boolean(daum), build);
    if (daum) assert.ok(robots.includes(`#DaumWebMasterTool:${daum}\n`), build);
  }
});

test('첫 화면은 구조화 데이터를 싣고, 사이트맵은 화면을 고친 날을 적는다', async () => {
  const home = await read('dist/site-account/index.html');
  const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(home)[1]);
  const app = data['@graph'].find((item) => item['@type'] === 'WebApplication');
  assert.equal(app.url, origin + '/');
  assert.equal(app.description, /<meta name="description" content="([^"]*)"/.exec(home)[1]);
  assert.deepEqual(app.offers, { '@type': 'Offer', price: '0', priceCurrency: 'KRW' });
  assert.equal((await read('dist/site-account/guide/index.html')).includes('application/ld+json'), false);
  const days = [...(await read('dist/site-account/sitemap.xml')).matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].map((match) => match[1]);
  for (const day of days) assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
});

test('검색에 싣는 화면의 제목과 설명은 화면마다 다르고 길이가 검색 결과에 맞는다', async () => {
  const seen = new Map();
  // 영어 화면은 같은 주소로 나가는 다른 벌(/en/…)에 있다
  for (const path of PAGES.filter((page) => !PRIVATE.includes(page)).flatMap((page) => [page, `/en${page}`])) {
    const html = await read(fileOf(path));
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    const description = /<meta name="description" content="([^"]*)"/.exec(html)[1];
    assert.ok(title.endsWith('A11y Lens'), path);
    // 검색 결과는 너비로 자른다. 영어 글자는 한글보다 좁아 같은 너비에 더 들어간다
    const english = path.startsWith('/en/');
    assert.ok(title.length <= (english ? 60 : 45), `${path} ${title.length}`);
    assert.ok(description.length >= 20 && description.length <= (english ? 160 : 110), `${path} ${description.length}`);
    assert.equal(seen.has(title), false, path);
    seen.set(title, path);
  }
});

test('배포하는 API 문서 원본은 서버 주소를 대표 주소로 적는다', async () => {
  assert.deepEqual(JSON.parse(await read('dist/site-account/developers/openapi.json')).servers.map((server) => server.url), [origin]);
  assert.deepEqual(JSON.parse(await read('frontend-vanilla-js/developers/openapi.json')).servers.map((server) => server.url), ['/']);
});

test('예전 주소(workers.dev)로 온 읽기 요청은 대표 주소의 같은 길로 옮긴다', async () => {
  const env = { ...ENV, SITE_ORIGIN: origin };
  const world = createWorld();
  const ask = (address, init) => handle(new Request(address, { redirect: 'manual', ...init }), env, { fetch: world.fetch });
  for (const path of ['/', '/try/?kind=sample&from=resume', '/api/auth/start?provider=github', '/api/me']) {
    const response = await ask('https://a11y-lens.someone.workers.dev' + path);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get('location'), origin + path, path);
  }
  // 옮긴 요청은 방문으로 세지 않는다. 대표 주소에서 한 번만 센다
  assert.equal(world.visits.length, 0);
  // 상태를 바꾸는 요청은 옮기지 않는다. 출처가 달라 원래대로 거절된다
  assert.notEqual((await ask('https://a11y-lens.someone.workers.dev/api/auth/logout', { method: 'POST', headers: { origin: 'https://a11y-lens.someone.workers.dev' } })).status, 301);
  // 대표 주소와 다른 도메인(로컬 실행 등)은 그대로 둔다
  assert.notEqual((await ask(origin + '/api/me')).status, 301);
  assert.notEqual((await ask('http://127.0.0.1:8787/api/me')).status, 301);
  // 대표 주소를 정하지 않았으면 옮기지 않는다
  assert.notEqual((await handle(new Request('https://a11y-lens.someone.workers.dev/api/me'), ENV, { fetch: world.fetch })).status, 301);
});
