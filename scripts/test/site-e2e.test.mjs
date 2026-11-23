'use strict';
// site-e2e.test.mjs — 빌드한 dist/site 를 실제 브라우저로 열어 명세의 확인 시나리오를 그대로 따라간다.
// node scripts/build-site.mjs 가 먼저 돌아 있어야 한다. 정적 서버는 node 내장 http 로 띄워 도구를 늘리지 않는다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, extname, normalize } from 'node:path';
import { makeZip } from './make-zip.mjs';

const root = fileURLToPath(new URL('../../dist/site/', import.meta.url));
if (!(await stat(join(root, 'index.html')).catch(() => null))) {
  throw new Error('dist/site 가 없습니다. node scripts/build-site.mjs 를 먼저 실행하세요.');
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

// 작업 공간이 설치한 playwright 를 이름으로 부른다 — 특정 기기의 경로를 적지 않는다(지침 6장)
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const chromium = (pw.default ?? pw).chromium;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });

test.after(async () => {
  await browser.close();
  server.close();
});

// 페이지마다 콘솔 오류 · CSP 위반이 없었는지도 함께 본다
const open = async (path) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + path);
  return { page, errors };
};

test('검사 스튜디오: 수정본을 대조하면 네 갈래로 나누고 추천색을 낸다', async () => {
  const { page, errors } = await open('/try/');
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('마쳤'), null, { timeout: 30000 });
  const first = await page.locator('#contrast').innerText();
  assert.match(first, /추천색 #767676/, '흰 바탕 #999 안내 문구에 #767676 을 제안한다');
  await page.selectOption('#sample', 'after');
  await page.waitForFunction(() => !document.getElementById('compare').hidden, null, { timeout: 30000 });
  const counts = await page.locator('#compare-counts').innerText();
  assert.match(counts, /계속 확인 1/);
  assert.match(counts, /요소 재확인 1/);
  assert.match(counts, /신규 발견 0/);
  assert.match(counts, /개선 확인 [1-9]/);
  const list = await page.locator('#compare-list').innerText();
  assert.match(list, /2\.85 : 1 → 3\.45 : 1/, '덜 고친 자리는 변화량과 함께 남는다');
  assert.match(list, /잴 수 없음 → 6\.7 : 1/, '고친 자리는 수정본의 실측값을 보여 준다');
  assert.deepEqual(errors, []);
  await page.close();
});

test('첫클릭: 목표 안과 밖을 한 번씩 고르면 2회 · 1회 · 50%', async () => {
  const { page, errors } = await open('/first-click/');
  // 단계가 바뀌면 화면 위의 입력 칸이 사라져 화면 위치가 달라진다. 누를 때마다 다시 잰다
  const at = async (x, y) => {
    const box = await page.locator('#screen').boundingBox();
    await page.locator('#screen').click({ position: { x: box.width * x, y: box.height * y } });
  };
  await page.click('#start');
  await at(0.75, 0.65);
  await page.click('#again');
  await at(0.1, 0.1);
  assert.equal(await page.locator('#m-total').innerText(), '2');
  assert.equal(await page.locator('#m-hits').innerText(), '1');
  assert.equal(await page.locator('#m-rate').innerText(), '50%');
  // 키보드만으로도 참여할 수 있다
  await page.click('#again');
  await page.focus('#screen');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#m-total').innerText(), '3');
  assert.deepEqual(errors, []);
  await page.close();
});

test('안내: 기록을 지우면 첫클릭 집계가 비워진다', async () => {
  const { page, errors } = await open('/first-click/');
  await page.click('#start');
  await page.locator('#screen').click();
  await page.goto(base + '/guide/');
  await page.click('#clear');
  await page.click('#clear-confirm');
  assert.match(await page.locator('#clear-status').innerText(), /지웠습니다/);
  await page.goto(base + '/first-click/');
  assert.equal(await page.locator('#show-result').isHidden(), true, '지난 결과가 없다');
  assert.deepEqual(errors, []);
  await page.close();
});

test('레퍼런스: btn_primary 검색과 팝업 방식 보기', async () => {
  const { page, errors } = await open('/reference/');
  await page.fill('#code-query', 'btn_primary');
  const classes = await page.locator('#code-list').innerText();
  assert.match(classes, /\.btn_primary\s+3회 · 3개 파일/);
  await page.click('#view-popups');
  const popups = await page.locator('#code-list').innerText();
  assert.match(popups, /윈도우 팝업 요청/);
  assert.match(popups, /커스텀 레이어 표시 후보/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('레퍼런스: ZIP 을 고르면 바로 풀어 분석하고 사용량을 보여 준다', async () => {
  const { page, errors } = await open('/reference/');
  const zip = makeZip([
    { path: 'p/src/a.html', content: '<button class="btn zip_only">확인</button>' },
    { path: 'p/src/b.js', content: 'window.open("/a", "a", "width=300");' },
    { path: 'p/node_modules/x/c.js', content: 'x' },
    { path: 'p/src/s.css', content: 'body{}' },
  ]);
  await page.setInputFiles('#pick-files', { name: 'project.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await page.waitForFunction(() => document.getElementById('code-status').textContent.includes('2개 파일을 분석했습니다'));
  assert.equal(await page.locator('#code-origin').innerText(), 'project.zip');
  assert.match(await page.locator('#usage-count-text').innerText(), /^2 \/ 200개$/);
  assert.match(await page.locator('#usage-origin').innerText(), /건너뛴 파일 2개/);
  assert.match(await page.locator('#code-list').innerText(), /\.zip_only/);
  // ZIP 이 아닌 것을 .zip 으로 올리면 이유를 말한다
  await page.setInputFiles('#pick-files', { name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip at all, just text') });
  await page.waitForFunction(() => document.getElementById('code-status').textContent.includes('ZIP 파일이 아니거나'));
  assert.deepEqual(errors, []);
  await page.close();
});

test('레퍼런스: 끌어다 놓아도 분석하고, 개수 한도를 넘으면 넘은 양을 보여 준다', async () => {
  const { page, errors } = await open('/reference/');
  const drop = (target, files) => page.evaluate(([target, files]) => {
    const data = new DataTransfer();
    for (const [name, body] of files) data.items.add(new File([body], name, { type: 'text/plain' }));
    const zone = document.getElementById(target);
    zone.dispatchEvent(new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }));
    const over = zone.classList.contains('over');
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    return over;
  }, [target, files]);
  assert.equal(await drop('drop-code', [['one.html', '<button class="dropped_btn">a</button>']]), true, '끌고 들어오면 표시가 바뀐다');
  await page.waitForFunction(() => document.getElementById('code-status').textContent.includes('1개 파일을 분석했습니다'));
  assert.match(await page.locator('#code-list').innerText(), /\.dropped_btn/);
  assert.equal(await page.locator('#drop-code').evaluate((n) => n.classList.contains('over')), false);

  await drop('drop-code', Array.from({ length: 201 }, (_, i) => [`${i}.js`, 'x']));
  await page.waitForFunction(() => document.getElementById('code-status').textContent.includes('201개입니다'));
  assert.match(await page.locator('#usage-count-text').innerText(), /201 \/ 200개 · 한도 초과/);
  // 한도를 넘으면 앞선 결과를 그대로 둔다
  assert.match(await page.locator('#code-list').innerText(), /\.dropped_btn/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('시안 비교: 예제는 차이를 내고, 비율이 다른 이미지는 대조하지 않는다', async () => {
  const { page, errors } = await open('/reference/');
  await page.click('#tab-design');
  await page.click('#design-sample');
  await page.waitForSelector('#design-result:not([hidden])');
  assert.match(await page.locator('#score').innerText(), /^\d+\.\d%$/);
  assert.match(await page.locator('#diff-title').innerText(), /[1-9][\d,]* ?개 픽셀/);
  // 같은 이미지를 양쪽에 넣으면 100%
  const png = (w, h) => page.evaluate(([w, h]) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#336';
    x.fillRect(0, 0, w, h);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h]);
  const file = async (w, h, name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(await png(w, h), 'base64') });
  await page.setInputFiles('#pick-a', await file(200, 100, 'a.png'));
  await page.setInputFiles('#pick-b', await file(200, 100, 'b.png'));
  await page.waitForFunction(() => document.getElementById('score').textContent === '100.0%');
  await page.setInputFiles('#pick-b', await file(200, 200, 'c.png'));
  await page.waitForFunction(() => document.getElementById('design-status').textContent.includes('비율이 다릅니다'));
  assert.equal(await page.locator('#design-result').isHidden(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('첫 화면: 잣대를 한 단계 옅게 옮기면 본문 기준에서 미달로 바뀐다', async () => {
  const { page, errors } = await open('/');
  assert.equal(await page.locator('#ruler-ratio').innerText(), '4.54 : 1');
  assert.equal(await page.locator('#ruler-normal').innerText(), '본문 통과');
  await page.focus('#ruler-gray');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#ruler-hex').innerText(), '#777777');
  assert.equal(await page.locator('#ruler-ratio').innerText(), '4.48 : 1');
  assert.equal(await page.locator('#ruler-normal').innerText(), '본문 미달');
  assert.equal(await page.locator('#ruler-large').innerText(), '큰 글씨 통과');
  assert.deepEqual(errors, []);
  await page.close();
});

test('메뉴: 모든 페이지에 같은 메뉴가 있고 현재 위치를 알린다', async () => {
  for (const path of ['/', '/try/', '/contrast/', '/checklist/', '/first-click/', '/reference/', '/guide/']) {
    const { page } = await open(path);
    assert.equal(await page.locator('.side nav a').count(), 7, path);
    assert.equal(await page.locator('.side nav a[aria-current="page"]').getAttribute('href'), path, path);
    await page.close();
  }
});

test('명암비 계산: 미달 예시에 추천색을 적용하면 통과로 바뀌고 주소에 남는다', async () => {
  const { page, errors } = await open('/contrast/');
  await page.click('#example');
  assert.equal(await page.locator('#ratio').innerText(), '3.03 : 1');
  const rows = page.locator('#verdicts tr');
  assert.match(await rows.nth(0).innerText(), /미달/);
  assert.match(await rows.nth(1).innerText(), /통과/, '큰 글씨 기준은 넘는다');
  await rows.nth(0).locator('button').click();
  assert.equal(await page.locator('#fg').inputValue(), '#767676');
  assert.match(await rows.nth(0).innerText(), /통과/);
  assert.match(page.url(), /#fg=767676&bg=FFFFFF$/);
  await page.fill('#fg', 'nope');
  await page.locator('#fg').blur();
  assert.match(await page.locator('#status').innerText(), /읽지 못했습니다/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('수동 점검표: 판정이 새로고침 뒤에도 남고 안내에서 지워진다', async () => {
  const { page, errors } = await open('/checklist/');
  await page.check('#keyboard-1');
  await page.check('#zoom-2');
  assert.match(await page.locator('#summary').innerText(), /통과 1[\s\S]*문제 있음 1[\s\S]*통과 50%/);
  await page.reload();
  assert.equal(await page.isChecked('#keyboard-1'), true);
  await page.goto(base + '/guide/');
  await page.click('#clear');
  await page.click('#clear-confirm');
  await page.goto(base + '/checklist/');
  assert.equal(await page.isChecked('#keyboard-0'), true, '미확인으로 돌아간다');
  assert.deepEqual(errors, []);
  await page.close();
});
