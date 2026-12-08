'use strict';
// 터치 화면에서는 :hover 스타일이 걸리지 않아야 한다. 빌드가 :hover 규칙을 올려 둘 수 있는 기기 전용으로 감싼다.
// pnpm site:test 가 dist/site 를 만든 뒤에 돈다.

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOVER_MEDIA, hoverOnly } from '../tools/lib/hover-only.mjs';
import { serve } from '../tools/serve-site.mjs';

const dist = fileURLToPath(new URL('../../dist/site/', import.meta.url));

test('hover 규칙만 감싸고, 섞인 선택자는 올려 두지 않아도 걸리는 쪽을 바깥에 남긴다', () => {
  assert.equal(hoverOnly('a { color: red; }'), 'a { color: red; }');
  assert.equal(hoverOnly('a:hover { color: red; }'), `${HOVER_MEDIA} {\na:hover { color: red; }\n}`);
  assert.equal(hoverOnly('a:hover, a:focus-visible { color: red; }'), `a:focus-visible { color: red; }\n${HOVER_MEDIA} {\na:hover { color: red; }\n}`);
  // 괄호 안의 쉼표에서는 나누지 않는다
  assert.equal(hoverOnly('a:is(.b, .c):hover { top: 0; }'), `${HOVER_MEDIA} {\na:is(.b, .c):hover { top: 0; }\n}`);
});

test('다른 묶음 안의 hover 규칙도 감싸고, 이미 감싼 규칙은 다시 감싸지 않는다', () => {
  assert.equal(hoverOnly('@media (min-width: 40rem) {a:hover { top: 0; }}'), `@media (min-width: 40rem) {${HOVER_MEDIA} {\na:hover { top: 0; }\n}}`);
  const once = hoverOnly('a:hover { top: 0; } @keyframes spin { to { rotate: 1turn; } } @import url("x.css"); b { top: 0; }');
  assert.equal(hoverOnly(once), once);
  assert.match(once, /@keyframes spin \{ to \{ rotate: 1turn; \} \}/);
});

// 묶음을 따라 내려가며 올려 둘 수 있는 기기로 좁히지 않은 :hover 선택자를 모은다
const bareHovers = (css, inHover = false) => {
  const found = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf('{', at);
    if (open === -1) break;
    let depth = 0;
    let close = open;
    for (; close < css.length; close += 1) {
      if (css[close] === '{') depth += 1;
      else if (css[close] === '}' && (depth -= 1) === 0) break;
    }
    const prelude = css.slice(at, open).split(';').pop().trim();
    const body = css.slice(open + 1, close);
    if (prelude.startsWith('@')) found.push(...bareHovers(body, inHover || prelude.includes('(hover: hover)')));
    else if (!inHover && prelude.includes(':hover')) found.push(prelude);
    at = close + 1;
  }
  return found;
};

test('내려보내는 모든 스타일시트에서 :hover 는 올려 둘 수 있는 기기 전용 묶음 안에만 있다', () => {
  const sheets = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.css'));
  assert.ok(sheets.includes('site.css'));
  let wrapped = 0;
  for (const file of sheets) {
    const css = readFileSync(join(dist, file), 'utf8');
    assert.deepEqual(bareHovers(css), [], file);
    wrapped += css.split(HOVER_MEDIA).length - 1;
  }
  assert.ok(wrapped > 20, `감싼 규칙 ${wrapped}개`);
});

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const served = await serve({ root: dist });
after(async () => {
  await browser.close();
  served.server.close();
});

test('마우스로는 버튼에 올리면 모양이 바뀌고, 터치 화면에서는 바뀌지 않는다', async () => {
  const look = async (options) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto(served.base + '/try/');
    const button = page.locator('#to-source');
    const read = () => button.evaluate((node) => getComputedStyle(node).filter + getComputedStyle(node).backgroundColor + getComputedStyle(node).transform);
    const before = await read();
    await button.hover();
    await page.waitForTimeout(400);
    const after = await read();
    await context.close();
    return before !== after;
  };
  assert.equal(await look({ viewport: { width: 1280, height: 800 } }), true);
  assert.equal(await look({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }), false);
});
