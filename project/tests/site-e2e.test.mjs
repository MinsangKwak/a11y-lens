'use strict';
// site-e2e.test.mjs — 빌드한 dist/site 를 실제 브라우저로 열어 명세의 확인 시나리오를 그대로 따라간다.
// node project/tools/build-site.mjs 가 먼저 돌아 있어야 한다. 정적 서버는 node 내장 http 로 띄워 도구를 늘리지 않는다

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { makeZip } from './make-zip.mjs';
import { serve } from '../tools/serve-site.mjs';
import { launchBrowser } from './browser.mjs';

const root = fileURLToPath(new URL('../../dist/site/', import.meta.url));
if (!(await stat(join(root, 'index.html')).catch(() => null))) {
  throw new Error('dist/site 가 없습니다. node project/tools/build-site.mjs 를 먼저 실행하세요.');
}

// 다른 브라우저 시험과 같은 서버를 쓴다. 로그인은 꺼진 채다
const { server, base } = await serve({ root });

const browser = await launchBrowser();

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

// 검사 흐름의 결과가 찰 때까지 기다린다
const done = (page) => page.waitForFunction(() => document.getElementById('status').textContent.includes('마쳤'), null, { timeout: 30000 });
const runSample = async (page, key) => {
  await page.check('input[name="kind"][value="sample"]');
  await page.selectOption('#sample', key);
  await page.click('#run');
  await done(page);
};

test('검사 흐름: 범위 → 대상 → 결과 순서로 열리고, 수정본을 대조하면 네 갈래로 나눈다', async () => {
  const { page, errors } = await open('/try/');
  assert.equal(await page.locator('#step-source').isHidden(), true, '처음에는 범위 단계만 보인다');
  assert.equal(await page.locator('#step-result').isHidden(), true);
  await page.click('#to-source');
  assert.equal(await page.locator('#step-scope').isHidden(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'step-source-title', '새 단계의 제목으로 초점이 간다');
  assert.match(await page.locator('#scope-recap').innerText(), /명암비\(본문 4\.5 : 1 · 큰 글씨 3 : 1\) \+ 접근성 규칙 60개/);
  await runSample(page, 'before');
  assert.equal(await page.locator('#steps li[aria-current="step"]').count(), 1, '지금 단계는 한 곳에만 표시한다');
  const first = await page.locator('#contrast').innerText();
  assert.match(first, /추천색 #767676/, '흰 바탕 #999 안내 문구에 #767676 을 제안한다');
  assert.equal(await page.locator('#compare').isHidden(), true, '첫 검사는 대조할 것이 없다');
  await page.click('#again');
  await runSample(page, 'after');
  const counts = await page.locator('#compare-counts').innerText();
  assert.match(counts, /추가 수정 1/);
  assert.match(counts, /요소 위치 확인 필요 1/);
  assert.match(counts, /신규 발견 0/);
  assert.match(counts, /미달 해소 [1-9]/);
  const list = await page.locator('#compare-list').innerText();
  assert.match(list, /2\.85 : 1 → 3\.45 : 1/, '덜 고친 자리는 변화량과 함께 남는다');
  assert.match(list, /측정 불가 → 6\.7 : 1/, '고친 자리는 수정본의 실측값을 보여 준다');
  assert.equal(await page.locator('#step-next a[href="/first-click/"]').count(), 1, '결과 뒤에 이어서 쓸 도구가 있다');
  assert.deepEqual(errors, []);
  await page.close();
});

test('검사 흐름: 고르지 않은 검사는 결과에서 빠지고, 하나도 고르지 않으면 넘어가지 않는다', async () => {
  const { page, errors } = await open('/try/');
  await page.uncheck('#scope-contrast');
  await page.uncheck('#scope-axe');
  await page.click('#to-source');
  assert.match(await page.locator('#scope-status').innerText(), /하나 이상/);
  assert.equal(await page.locator('#step-source').isHidden(), true);
  await page.check('#scope-axe');
  await page.click('#to-source');
  assert.equal(await page.locator('#scope-recap').innerText(), '검사 범위 · 접근성 규칙 60개');
  await runSample(page, 'before');
  assert.equal(await page.locator('#sec-contrast').isHidden(), true);
  const summary = await page.locator('#summary').innerText();
  assert.doesNotMatch(summary, /명암비 미달/);
  assert.match(summary, /규칙 위반 [1-9]/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('검사 흐름: ZIP 의 화면마다 스타일을 입혀 검사하고, 못 입힌 스타일과 수정본 대조를 알린다', async () => {
  const { page } = await open('/try/');
  const site = (noteColor) => Buffer.from(makeZip([
    { path: 'site/index.html', content: '<!doctype html><html lang="ko"><head><title>홈</title><link rel="stylesheet" href="css/main.css"><link rel="stylesheet" href="https://cdn.example.com/x.css"></head><body><h1>제목</h1><p class="note">옅은 안내 문구</p></body></html>' },
    { path: 'site/sub/about.html', content: '<!doctype html><html lang="ko"><head><title>소개</title><link rel="stylesheet" href="/css/main.css"></head><body><h1>소개</h1><p class="note">옅은 안내 문구</p></body></html>' },
    { path: 'site/css/main.css', content: `body{color:#222;background:#fff}.note{color:${noteColor}}` },
    { path: 'site/node_modules/x/skip.html', content: '<p>x</p>' },
  ]));
  await page.click('#to-source');
  await page.setInputFiles('#pick-zip', { name: 'site.zip', mimeType: 'application/zip', buffer: site('#999') });
  await page.waitForFunction(() => document.getElementById('source-status').textContent.includes('화면 2개를 찾았습니다'));
  assert.match(await page.locator('#zip-pages-text').innerText(), /^2 \/ 20개$/);
  await page.click('#run');
  await done(page);
  const rows = await page.locator('#pages tbody tr').allInnerTexts();
  assert.equal(rows.length, 2);
  // ZIP 의 스타일시트가 입혀졌으면 .note 의 #999 가 미달로 잡힌다. 입혀지지 않았다면 기본 검정이라 0 이 나온다
  assert.match(rows[0], /site\/index\.html\s+2\s+1\s+0\s+0\s+1 \/ 2개 반영 · 수치 주의/);
  assert.match(rows[1], /site\/sub\/about\.html\s+2\s+1\s+0\s+0\s+1 \/ 1개 반영$/, '뿌리부터 적은 경로도 찾는다');
  assert.match(await page.locator('#summary').innerText(), /스타일시트 1개 미반영/);
  assert.match(await page.locator('#source-notes').innerText(), /2개 중 1개를 반영하지 못했습니다/);
  assert.match(await page.locator('#contrast').innerText(), /2\.85 : 1/);
  // 표에서 다른 화면을 고르면 그 화면의 상세로 바뀐다
  await page.click('#pages tbody tr:nth-child(2) button');
  await page.waitForFunction(() => document.getElementById('preview-title').textContent.includes('about.html'));
  assert.equal(await page.locator('#source-notes li').count(), 0, '다 입힌 화면에는 주의가 없다');
  assert.equal(await page.locator('#compare').isHidden(), true, '같은 번의 다른 화면과는 대조하지 않는다');
  // 고친 ZIP 을 다시 넣으면 같은 경로의 화면끼리 대조한다
  await page.click('#again');
  await page.setInputFiles('#pick-zip', { name: 'site-fixed.zip', mimeType: 'application/zip', buffer: site('#595959') });
  await page.waitForFunction(() => document.getElementById('source-status').textContent.includes('화면 2개를 찾았습니다'));
  await page.click('#run');
  await done(page);
  assert.match(await page.locator('#pages tbody tr').first().innerText(), /site\/index\.html\s+2\s+0\s+0/);
  assert.match(await page.locator('#compare-counts').innerText(), /미달 해소 1/);
  assert.match(await page.locator('#compare-list').innerText(), /2\.85 : 1 → 7 : 1/);
  await page.close();
});

test('ZIP 재검수는 직전 검사에서 상세를 열지 않은 화면도 같은 경로끼리 비교한다', async () => {
  const { page } = await open('/try/');
  const run = async (fileName, color) => {
    const zip = makeZip([
      { path: 'index.html', content: '<p>홈</p>' },
      { path: 'about.html', content: `<p id="notice" style="background:white;color:${color}">옅은 소개 문구</p>` },
    ]);
    await page.setInputFiles('#pick-zip', { name: fileName, mimeType: 'application/zip', buffer: Buffer.from(zip) });
    await page.waitForFunction((name) => document.getElementById('zip-name').textContent === name, fileName);
    await page.click('#run');
    await done(page);
  };
  try {
    await page.uncheck('#scope-axe');
    await page.click('#to-source');
    await run('original.zip', '#999');
    assert.match(await page.locator('#preview-title').innerText(), /index.html/);
    await page.click('#again');
    await run('edited.zip', '#111');
    await page.locator('#pages').getByRole('button', { name: 'about.html' }).click();
    await page.waitForFunction(() => document.getElementById('preview-title').textContent.includes('about.html'));
    assert.equal(await page.locator('#compare').isVisible(), true, '처음 상세를 열어도 이전 ZIP의 같은 경로가 기준이 된다');
    assert.match(await page.locator('#compare-counts').innerText(), /미달 해소 1/);
    await page.locator('#compare-list summary').first().click();
    assert.match(await page.locator('#compare-list').innerText(), /#notice/);
  } finally {
    await page.close();
  }
});

test('검사 흐름: 주소 칸은 준비 중이라고 말하고 검사 버튼을 내놓지 않는다', async () => {
  const { page, errors } = await open('/try/');
  await page.click('#to-source');
  await page.check('input[name="kind"][value="url"]');
  assert.match(await page.locator('#kind-url').innerText(), /주소 검사는 준비 중입니다/);
  assert.equal(await page.locator('#run').isHidden(), true);
  await page.check('input[name="kind"][value="html"]');
  await page.click('#run');
  assert.match(await page.locator('#source-status').innerText(), /HTML 을 넣어 주세요/);
  assert.equal(await page.locator('#step-result').isHidden(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('첫 클릭: 목표 안과 밖을 한 번씩 고르면 2회 · 1회 · 50%', async () => {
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
  // 참여하는 동안에는 목표와 판정 방식을 적은 해설을 보이지 않는다
  assert.equal(await page.locator('#study-guide').isHidden(), true);
  await page.focus('#screen');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#m-total').innerText(), '3');
  // 응답이 있을 때 질문을 바꾸면 먼저 묻고, 취소하면 질문과 집계가 그대로다
  await page.click('#back');
  const asked = await page.locator('#question').inputValue();
  await page.fill('#question', '다른 질문');
  await page.locator('#question').blur();
  await page.locator('#reset-confirm').waitFor({ state: 'visible' });
  assert.match(await page.locator('#reset-note').innerText(), /3건/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'reset-no');
  await page.click('#reset-no');
  assert.equal(await page.locator('#question').inputValue(), asked);
  await page.click('#show-result');
  assert.equal(await page.locator('#m-total').innerText(), '3');
  assert.deepEqual(errors, []);
  await page.close();
});

test('안내: 기록을 지우면 첫 클릭 집계가 비워진다', async () => {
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

test('포커스 표시: 처음에는 꺼져 있고, 켠 뒤 Tab 으로 옮긴 한 곳에만 선을 더 그리며, 마우스를 누르거나 끄면 지운다', async () => {
  const { page, errors } = await open('/board/');
  const toggle = page.locator('.masthead-trace');
  const traced = () => page.locator('[data-traced]').count();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.match(await toggle.innerText(), /포커스 표시\s*꺼짐/);
  await page.keyboard.press('Tab');
  assert.equal(await traced(), 0, '꺼져 있으면 Tab 으로 옮겨도 더 그리지 않는다');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.match(await toggle.innerText(), /포커스 표시\s*켜짐/);
  assert.equal(await traced(), 0, '켠 것만으로는 그리지 않는다');
  await page.keyboard.press('Tab');
  assert.equal(await traced(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-traced')), true, '실제로 초점을 받은 요소에 그린다');
  const first = await page.evaluate(() => document.activeElement.outerHTML);
  await page.keyboard.press('Tab');
  assert.equal(await traced(), 1, '표시는 늘 한 곳이다');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.outerHTML), first, 'Tab 순서는 그대로다');
  assert.equal(await traced(), 1);
  await page.mouse.click(5, 400);
  assert.equal(await traced(), 0, '마우스를 누르면 지운다');
  await page.keyboard.press('Tab');
  assert.equal(await traced(), 1, '켜 둔 채로 다시 Tab 을 누르면 다시 그린다');
  await page.locator('.masthead-trace').click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await traced(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('웹 접근성 실습실: 펼침 · 입력 오류 · 상태 알림을 조작하면 화면과 속성이 함께 바뀐다', async () => {
  const { page, errors } = await open('/accessibility/');
  assert.equal(await page.locator('h1').innerText(), '웹 접근성 실습실');
  // 포커스 표시 버튼은 머리의 버튼과 같은 상태를 쓴다
  await page.locator('#tab [data-trace]').click();
  assert.equal(await page.locator('.masthead-trace').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#tab-code').innerText(), /aria-pressed="true"/);
  await page.locator('#tab [data-trace]').click();
  // 닫힌 내용은 보이지 않고 Tab 순서에도 없다
  const reveal = page.locator('#dis-button');
  assert.equal(await page.locator('#dis-panel').isVisible(), false);
  await reveal.focus();
  await page.keyboard.press('Enter');
  assert.equal(await reveal.getAttribute('aria-expanded'), 'true');
  assert.equal(await reveal.getAttribute('aria-controls'), 'dis-panel');
  assert.equal(await page.locator('#dis-panel').isVisible(), true);
  await page.keyboard.press('Space');
  assert.equal(await reveal.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#dis-panel').isVisible(), false);
  // 빈 값이면 입력란과 오류 문구를 잇고 초점을 입력란에 둔다
  await page.locator('#form-try button[type="submit"]').click();
  const field = page.locator('#form-name');
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert.equal(await field.getAttribute('aria-describedby'), 'form-error');
  assert.equal(await page.locator('#form-error').isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'form-name');
  await field.fill('12월 보고서');
  await page.locator('#form-try button[type="submit"]').click();
  assert.equal(await field.getAttribute('aria-invalid'), null);
  assert.equal(await field.getAttribute('aria-describedby'), null);
  assert.equal(await page.locator('#form-error').isVisible(), false);
  // 알림은 미리 둔 영역의 글만 바꾸고 초점은 버튼에 남는다
  const add = page.locator('#status-add');
  await add.click();
  await add.click();
  assert.equal(await page.locator('#status-live').innerText(), '예제 항목 2건을 추가했습니다.');
  assert.equal(await page.locator('#status-live').getAttribute('role'), 'status');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'status-add');
  assert.equal(await page.evaluate(() => localStorage.length), 0, '실습은 브라우저에 아무것도 남기지 않는다');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('메뉴: 모든 페이지에 같은 메뉴가 있고 현재 위치를 알린다', async () => {
  for (const path of ['/', '/try/', '/contrast/', '/checklist/', '/first-click/', '/reference/', '/history/', '/guide/', '/board/', '/report/', '/demo/', '/changelog/', '/accessibility/']) {
    const { page } = await open(path);
    assert.equal(await page.locator('.masthead nav a').count(), 11, path);
    // 홈은 로고가 현재 위치를 알린다. 메뉴에 없는 페이지(보고서)는 현재 위치 표시가 없다
    const here = page.locator('.masthead a[aria-current="page"]');
    if (path === '/report/') assert.equal(await here.count(), 0, path);
    else assert.equal(await here.getAttribute('href'), path, path);
    if (path === '/') assert.equal(await page.locator('.masthead-brand').getAttribute('aria-current'), 'page');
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
  assert.match(await page.locator('#status').innerText(), /글자색의 색상 값을 확인하세요/);
  // 읽지 못한 값 옆에 이전 판정을 남기지 않는다
  assert.equal(await page.locator('#calc-result').isHidden(), true);
  assert.equal(await page.locator('#fg').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('#fg-error').isVisible(), true);
  await page.click('#restore');
  assert.equal(await page.locator('#fg').inputValue(), '#767676');
  assert.equal(await page.locator('#calc-result').isVisible(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('수동 점검표: 판정이 새로고침 뒤에도 남고 안내에서 지워진다', async () => {
  const { page, errors } = await open('/checklist/');
  await page.check('#keyboard-1');
  await page.check('#zoom-2');
  assert.match(await page.locator('#summary').innerText(), /통과 1[\s\S]*문제 있음 1[\s\S]*판정 2건 중 통과 1건/);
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



test('작업 이어보기: 홈에서 마지막 결과를 열고 원본 없이 보고서를 보며 수정본을 비교한다', async () => {
  const { page, errors } = await open('/try/?kind=sample');
  await runSample(page, 'before');
  await page.goto(base + '/');
  assert.equal(await page.locator('#recent-work .work-row').count(), 1);
  assert.equal(await page.locator('#resume-work').innerText(), '검사 결과 보기');
  await page.click('#resume-work');
  // 눌러서 넘어간 화면이 결과를 다시 그릴 때까지 기다린다. 바로 재면 이동 전 화면을 본다
  await page.waitForURL('**/try/?resume=1');
  await page.waitForSelector('#step-result:not([hidden])');
  assert.equal(await page.locator('#step-result').isVisible(), true);
  assert.equal(await page.locator('#preview-empty').isVisible(), true);
  assert.equal(await page.locator('#target').isHidden(), true);
  assert.equal(await page.locator('#download').isEnabled(), true);
  await page.click('#again');
  await runSample(page, 'after');
  assert.match(await page.locator('#compare-counts').innerText(), /미달 해소 [1-9]/);
  await page.goto(base + '/history/');
  assert.equal(await page.locator('#work-list .work-row').count(), 2);
  await page.fill('#work-query', '수정 후');
  assert.equal(await page.locator('#work-list .work-row').count(), 1);
  await page.click('#clear-work');
  await page.click('#confirm-clear');
  assert.equal(await page.locator('#work-list .work-row').count(), 0);
  await page.goto(base + '/try/?resume=1');
  assert.match(await page.locator('#scope-status').innerText(), /이어 볼 상세 결과가 없습니다/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('결과 분류: 선택자 검색과 판정 필터를 함께 쓰고 근거 마크업을 펼친다', async () => {
  const { page, errors } = await open('/try/?kind=sample');
  await runSample(page, 'before');
  // 엔진이 내는 선택자는 클래스가 아니라 경로다. 흐린 안내 문구(.note)의 경로로 찾는다
  await page.fill('#result-query', 'p:nth-of-type(1)');
  assert.equal(await page.locator('#contrast > li:visible').count(), 1);
  await page.click('[data-filter="undeterminable"]');
  assert.equal(await page.locator('#contrast > li:visible').count(), 0);
  assert.match(await page.locator('#result-count').innerText(), /0건 표시/);
  await page.fill('#result-query', '');
  await page.click('[data-filter="fail"]');
  assert.equal(await page.locator('#contrast > li.undeterminable:visible').count(), 0);
  assert.equal(await page.locator('#result-filters button[aria-pressed="true"]').count(), 1);
  const evidence = page.locator('#issues details:not(.finding-more)').first();
  await evidence.locator('summary').click();
  assert.match(await evidence.locator('code').innerText(), /</);
  await page.fill('#result-query', 'P:NTH-OF-TYPE(1)');
  await page.click('#again');
  await runSample(page, 'after');
  assert.equal(await page.locator('#contrast > li:visible').count(), 1);
  assert.match(await page.locator('#contrast > li:visible').innerText(), /3\.45 : 1/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('스크립트 없이도 첫 화면 메뉴가 접혀 있고 키보드로 열 수 있다', async () => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    await page.goto(base + '/');
    const menu = page.locator('#menu-toggle');
    const nav = page.locator('#site-nav');
    assert.equal(await nav.isHidden(), true);
    await menu.focus();
    await page.keyboard.press('Enter');
    assert.equal(await nav.isVisible(), true);
    await page.keyboard.press('Tab');
    assert.equal(await nav.locator('a').first().evaluate((link) => link === document.activeElement), true);
    await menu.focus();
    await page.keyboard.press('Space');
    assert.equal(await nav.isHidden(), true);
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.equal(await menu.isHidden(), true);
    assert.equal(await nav.isVisible(), true);
  } finally {
    await page.close();
  }
});

test('모바일 메뉴: 열기와 Esc 닫기, 화면 효과 끄기와 시스템 설정을 반영한다', async () => {
  const { page, errors } = await open('/');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('#site-nav').isHidden(), true);
  await page.click('#menu-toggle');
  assert.equal(await page.locator('#site-nav').isVisible(), true);
  await page.locator('#site-nav a').first().focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#site-nav').isHidden(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-toggle');
  await page.click('#menu-toggle');
  await page.setViewportSize({ width: 1280, height: 900 });
  const firstLink = page.locator('#site-nav a').first();
  await firstLink.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('.masthead-menu').open);
  assert.equal(await firstLink.evaluate((node) => node === document.activeElement), true);
  // 펼친 메뉴는 화면 전체를 덮고 본문은 구르지 않는다. 닫기는 메뉴 버튼으로 한다
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
  assert.equal(await page.locator('#site-nav').evaluate((node) => Math.round(node.getBoundingClientRect().bottom) === innerHeight), true);
  await page.click('#menu-toggle');
  assert.equal(await page.locator('#site-nav').isHidden(), true);
  await page.click('#motion-toggle');
  assert.equal(await page.locator('html').getAttribute('data-motion'), 'off');
  await page.reload();
  assert.equal(await page.locator('#motion-toggle').getAttribute('aria-pressed'), 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // 시스템 설정의 변경 알림은 다음 틱에 온다
  await page.waitForSelector('#motion-toggle:disabled');
  assert.equal(await page.locator('#motion-toggle').isDisabled(), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('좁은 화면에서 상세 검사 기준과 검토 도구 메뉴를 키보드로 펼친다', async () => {
  const { page, errors } = await open('/try/');
  await page.setViewportSize({ width: 320, height: 800 });
  const settings = page.locator('.scope-settings > summary');
  await settings.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#level-box').isVisible(), true);
  await page.locator('#menu-toggle').click();
  const toolsMenu = page.locator('#site-nav details > summary').first();
  await toolsMenu.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#site-nav a[href="/contrast/"]').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await toolsMenu.evaluate((node) => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('수동 점검 연결: 기존 판정은 보존하고 확인한 뒤 새 검사 대상으로 시작한다', async () => {
  const { page, errors } = await open('/try/?kind=sample');
  await runSample(page, 'before');
  await page.click('#step-next a[href^="/checklist/"]');
  await page.locator('#keyboard-0').waitFor();
  assert.match(await page.locator('#target').inputValue(), /수정 전/);
  await page.check('#keyboard-1');
  await page.goto(base + '/try/?kind=sample');
  await runSample(page, 'after');
  await page.click('#step-next a[href^="/checklist/"]');
  await page.locator('#keyboard-0').waitFor();
  assert.match(await page.locator('#target').inputValue(), /수정 전/);
  assert.equal(await page.isChecked('#keyboard-1'), true);
  await page.click('#apply-incoming');
  await page.click('#reset-confirm');
  assert.match(await page.locator('#target').inputValue(), /수정 후/);
  assert.equal(await page.isChecked('#keyboard-0'), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('시안 비교 바로가기: 연결한 탭을 열고 Home과 End로 이동한다', async () => {
  const { page, errors } = await open('/reference/#design');
  assert.equal(await page.locator('#tab-design').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#panel-design').isVisible(), true);
  await page.focus('#tab-design');
  await page.keyboard.press('Home');
  assert.equal(await page.locator('#tab-code').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('End');
  assert.equal(await page.locator('#tab-design').getAttribute('aria-selected'), 'true');
  assert.deepEqual(errors, []);
  await page.close();
});

test('검사 범위에 맞춰 첫 실행 때만 프레임과 규칙 엔진을 불러온다', async () => {
  const page = await browser.newPage();
  const requests = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  const count = (path) => requests.filter((item) => item === path).length;
  try {
    await page.goto(base + '/try/');
    assert.equal(count('/try/runner.html'), 0);
    assert.equal(count('/engine/axe.min.js'), 0);
    await page.uncheck('#scope-axe');
    await page.click('#to-source');
    await runSample(page, 'before');
    assert.equal(count('/try/runner.html'), 1);
    assert.equal(count('/engine/axe.min.js'), 0);
    assert.match(await page.locator('#contrast').innerText(), /추천색/);

    await page.click('#restart');
    await page.check('#scope-axe');
    await page.click('#to-source');
    await runSample(page, 'after');
    assert.equal(count('/engine/axe.min.js'), 1);
    await page.click('#again');
    await runSample(page, 'before');
    assert.equal(count('/engine/axe.min.js'), 1);

    requests.length = 0;
    await page.goto(base + '/try/?resume=1');
    assert.equal(await page.locator('#preview-empty').isVisible(), true);
    assert.equal(count('/try/runner.html'), 0);
    assert.equal(count('/engine/axe.min.js'), 0);
  } finally {
    await page.close();
  }
});

test('규칙 엔진 전송이 끊겨도 측정한 명암비를 표시하고 다음 검사에서 복구한다', async () => {
  const page = await browser.newPage();
  try {
    await page.route('**/engine/axe.min.js', (route) => route.abort());
    await page.goto(base + '/try/?kind=sample');
    await page.click('#run');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('실패'));
    assert.match(await page.locator('#contrast').innerText(), /추천색/);
    await page.unroute('**/engine/axe.min.js');
    await page.click('#again');
    await runSample(page, 'before');
    assert.match(await page.locator('#issues').innerText(), /[가-힣]/);
  } finally {
    await page.close();
  }
});

test('검사 도구가 답하지 않으면 건수와 점수 대신 검사 중단을 알리고, 다시 검사하면 결과로 바뀐다', async () => {
  const page = await browser.newPage();
  try {
    await page.route('**/try/runner.js', (route) => route.abort());
    await page.goto(base + '/try/?kind=sample');
    await page.click('#run');
    await page.locator('#result-failed').waitFor({ state: 'visible', timeout: 60000 });
    // 실패한 검사에 ‘수정 필요 0건’이 붙으면 문제가 없는 것으로 읽힌다
    assert.equal(await page.locator('#result-headline').isHidden(), true);
    assert.equal(await page.locator('#result-numbers').isHidden(), true);
    assert.equal(await page.locator('#result-actions').isHidden(), true);
    assert.match(await page.locator('#status').innerText(), /검사를 완료하지 못했습니다/);
    assert.match(await page.locator('#failed-scope').innerText(), /측정 실패/);
    assert.equal(await page.locator('#result-failed').innerText().then((text) => /0건|\d+점/.test(text)), false);
    await page.unroute('**/try/runner.js');
    await page.click('#retry-scan');
    await done(page);
    assert.equal(await page.locator('#result-failed').isHidden(), true);
    assert.match(await page.locator('#result-headline').innerText(), /수정 필요 \d+건/);
    // 수정 필요 항목이 있으면 그 갈래부터 보인다
    assert.equal(await page.locator('#result-filters [aria-pressed="true"]').getAttribute('data-filter'), 'fail');
    assert.match(await page.locator('[data-count="fail"]').innerText(), /^[1-9]/);
  } finally {
    await page.close();
  }
});

test('렌더링된 화면을 저장해 다시 검사하면 공개 문구와 스타일은 남고 입력값은 빠진다', async () => {
  const { page } = await open('/try/?source=rendered');
  const target = await browser.newPage();
  try {
    await page.click('#to-source');
    const help = page.locator('#rendered-import-help');
    assert.equal(await help.evaluate((node) => node.open), true);
    const link = help.locator('#capture-bookmark');
    await link.waitFor({ state: 'visible' });
    const bookmark = await link.getAttribute('href');
    assert.ok(bookmark.startsWith('javascript:'));
    await target.route('**/rendered-fixture', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="ko"><head><title>렌더링 예제</title>
      <style>main { background: white } h1 { color: #aaa } .secret { display: none }</style></head>
      <body><main></main><script>
      document.querySelector("main").innerHTML = '<h1>로딩 뒤에 나타난 제목</h1><label for="person">이름</label><input id="person" value="PRIVATE_VALUE"><a href="/?session=PRIVATE_URL">이용 안내</a><div class="secret">PRIVATE_HIDDEN</div>';
      </script></body></html>` }));
    await target.goto(base + '/rendered-fixture');
    await target.evaluate((url) => {
      const save = document.createElement('a');
      save.id = 'export-test';
      save.textContent = '현재 화면 저장';
      save.href = url;
      document.body.append(save);
    }, bookmark);
    const downloaded = target.waitForEvent('download');
    await target.click('#export-test');
    const file = await downloaded;
    const bytes = await readFile(await file.path());
    const html = bytes.toString('utf8');
    assert.match(html, /로딩 뒤에 나타난 제목/);
    assert.match(html, /rendered-v1/);
    assert.doesNotMatch(html, /PRIVATE_|<script\b|javascript:/i);
    const doc = await page.evaluate((markup) => {
      const snapshot = new DOMParser().parseFromString(markup, 'text/html');
      return { title: snapshot.title, lang: snapshot.documentElement.lang, labelWorks: snapshot.querySelector('label')?.control === snapshot.querySelector('input') };
    }, html);
    assert.deepEqual(doc, { title: '렌더링 예제', lang: 'ko', labelWorks: true });
    await help.locator('#capture-file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'text/html', buffer: bytes });
    await page.waitForFunction(() => document.querySelector('#html').value.includes('rendered-v1'));
    await page.click('#run');
    await done(page);
    const summary = await page.locator('#summary').innerText();
    assert.match(summary, /텍스트 요소 [1-9]\d*개 검사/);
    assert.match(summary, /명암비 미달 [1-9]/);
  } finally {
    await target.close();
    await page.close();
  }
});
