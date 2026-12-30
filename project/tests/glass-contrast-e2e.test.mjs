'use strict';
// 그라데이션이나 겹친 면 위의 글자는 검사 엔진이 배경색을 정하지 못하고 "사람이 볼 자리"로 넘긴다.
// 그 자리를 비워 두지 않도록, 글자를 숨긴 화면을 찍어 글자 뒤의 실제 바탕 픽셀로 명암비를 잰다.
// 바탕은 글자 자리 픽셀 가운데 글자색과 가장 가까운 쪽 10% 지점을 쓴다(가는 테두리 한 줄에 흔들리지 않게).
// 재는 것은 처음 열었을 때 보이는 글자다. 올렸을 때 · 눌렀을 때 · 쓸 수 없는 상태는 재지 않는다.

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/serve-site.mjs';
import { launchBrowser } from './browser.mjs';

const root = fileURLToPath(new URL('../../dist/site-account/', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const paths = walk(root).filter((path) => path.endsWith('index.html')).map((path) => path.slice(root.length - 1).replace(/index\.html$/, ''));

const browser = await launchBrowser();
const served = await serve({ root });
after(async () => {
  await browser.close();
  served.server.close();
});

const HIDE_TEXT = '*, *::before, *::after, ::placeholder { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; }';

// 보이는 글자 줄마다 자리 · 글자색 · 크기를 모은다. 명암비 계산기의 견본(.preview-box)은 사용자가 넣은 색을 그대로 보여 주는 자리라 뺀다
const collect = () => {
  const lines = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.nodeValue.trim() || el.closest('script, style, noscript, [aria-hidden="true"], :disabled, [aria-disabled="true"], .preview-box')) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const cs = getComputedStyle(el);
    const px = parseFloat(cs.fontSize);
    const large = px >= 24 || (px >= 18.66 && (parseInt(cs.fontWeight, 10) || 400) >= 700);
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      // 화면 밖에 숨겨 둔 건너뛰기 링크 같은 줄은 뺀다
      if (rect.width < 2 || rect.height < 2 || rect.bottom + scrollY <= 0) continue;
      lines.push({ x: rect.x + scrollX, y: rect.y + scrollY, w: rect.width, h: rect.height, color: cs.color, need: large ? 3 : 4.5, text: node.nodeValue.trim().slice(0, 30) });
    }
  }
  return lines;
};

// 찍은 그림에서 줄마다 바탕 픽셀을 읽어 명암비를 낸다
const measure = async ({ png, lines }) => {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const linear = (value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  const lum = (r, g, b) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return lines.flatMap((line) => {
    const [r, g, b, a = 1] = line.color.match(/[\d.]+/g).map(Number);
    const x = Math.max(0, Math.floor(line.x));
    const y = Math.max(0, Math.floor(line.y));
    const w = Math.min(image.width - x, Math.ceil(line.w));
    const h = Math.min(image.height - y, Math.ceil(line.h));
    if (w < 1 || h < 1) return [];
    const data = context.getImageData(x, y, w, h).data;
    const ratios = [];
    for (let i = 0; i < data.length; i += 4) {
      // 반투명한 글자색은 그 자리 바탕 위에 합성한 색으로 잰다
      const front = lum(r * a + data[i] * (1 - a), g * a + data[i + 1] * (1 - a), b * a + data[i + 2] * (1 - a));
      const back = lum(data[i], data[i + 1], data[i + 2]);
      ratios.push((Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05));
    }
    ratios.sort((p, q) => p - q);
    return [{ ...line, ratio: Math.floor(ratios[Math.floor(ratios.length * 0.1)] * 100) / 100 }];
  });
};

test('면 위의 글자는 실제 바탕 픽셀로 재도 밝은 색과 어두운 색 모두에서 명암비 미달이 없다', async (t) => {
  for (const scheme of ['light', 'dark']) {
    // 화면의 style-src 정책이 글자를 숨기는 검사용 스타일을 막지 않게 한다
    const context = await browser.newContext({ bypassCSP: true, colorScheme: scheme, reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
    // 방문 분석 동의 창이 글자 위에 떠서 바탕을 가리지 않게 미리 닫아 둔다
    await context.addInitScript(() => localStorage.setItem('a11y-lens:analytics.v1', JSON.stringify({ choice: 'denied', at: '2026-01-01' })));
    const page = await context.newPage();
    const canvas = await context.newPage();
    let lowest = { ratio: Infinity };
    let count = 0;
    for (const path of paths) {
      await page.goto(served.base + path, { waitUntil: 'load' });
      // 수치를 불러온 뒤에 자리가 바뀌는 화면은 다 그려진 뒤에 잰다
      await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
      // 글꼴과 스타일이 다 붙은 뒤의 화면을 찍는다
      await page.evaluate(() => document.fonts.ready);
      // 스크립트가 그리는 목록과 늦게 붙는 글꼴로 줄 자리가 움직이지 않을 때까지 기다린 뒤에 잰다
      let lines = await page.evaluate(collect);
      for (let turn = 0; turn < 20; turn += 1) {
        await page.waitForTimeout(100);
        const again = await page.evaluate(collect);
        const still = JSON.stringify(again) === JSON.stringify(lines);
        lines = again;
        if (still) break;
      }
      await page.addStyleTag({ content: HIDE_TEXT });
      const png = (await page.screenshot({ fullPage: true })).toString('base64');
      const measured = await canvas.evaluate(measure, { png, lines });
      const failed = measured.filter((line) => line.ratio < line.need).map((line) => `${line.text} ${line.ratio} (${line.color})`);
      assert.deepEqual(failed, [], `${path} ${scheme}`);
      count += measured.length;
      for (const line of measured) if (line.ratio < lowest.ratio) lowest = { ...line, path };
    }
    t.diagnostic(`${scheme}: 화면 ${paths.length}개, 글자 줄 ${count}개, 최저 ${lowest.ratio}:1 (${lowest.path} "${lowest.text}")`);
    await context.close();
  }
});
