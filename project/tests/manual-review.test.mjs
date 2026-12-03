'use strict';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ITEMS } from '../../frontend-vanilla-js/lib/checklist.js';
import { serve } from '../tools/serve-site.mjs';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
test.after(() => browser.close());

for (const build of ['site', 'site-account']) {
  test(`${build}: 기존 기록을 복원하고 필터에서 키보드로 연속 점검한 뒤 전체 결과를 파일로 받는다`, async () => {
    const root = fileURLToPath(new URL(`../../dist/${build}/`, import.meta.url));
    const { base, server } = await serve({ root });
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    try {
      await page.goto(base + '/checklist/');
      await page.evaluate(() => {
        localStorage.setItem('a11y-lens:checklist.v1', JSON.stringify({
          target: '회원가입', entries: { keyboard: { state: '문제 있음', note: '다음 버튼 누락' } },
        }));
      });
      await page.reload();
      assert.equal(await page.locator('#items > li').count(), ITEMS.length);
      assert.equal(await page.locator('#keyboard-note').inputValue(), '다음 버튼 누락');
      assert.equal(await page.locator('#reflow-0').isChecked(), true);
      assert.equal(await page.locator('#review-progress').evaluate((bar) => bar.value), 1);
      await page.selectOption('#state-filter', '미확인');
      const row = page.locator('#items > li[data-item="focus-visible"]');
      const procedure = row.locator('summary');
      await procedure.focus();
      await page.keyboard.press('Enter');
      assert.equal(await row.locator('details[open] li').count(), 2);
      assert.match(await row.innerText(), /기대 결과/);
      await page.locator('#focus-visible-0').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#focus-visible-1').isChecked(), true);
      assert.equal(await row.isVisible(), true, '상태를 바꿔도 메모를 마칠 때까지 현재 행을 유지한다');
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('#focus-visible-note').evaluate((node) => node === document.activeElement), true);
      await page.locator('#focus-visible-note').fill('메뉴 열기 뒤 상태 확인');
      await page.keyboard.press('Tab');
      assert.equal(await row.isHidden(), true);
      assert.equal(await page.locator('#review-progress').evaluate((bar) => bar.value), 2);
      await page.reload();
      assert.equal(await page.locator('#state-filter').inputValue(), '미확인');
      assert.equal(await row.isHidden(), true);
      await page.selectOption('#state-filter', '문제 있음');
      assert.equal(await page.locator('#items > li:visible').count(), 1);
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Markdown 내려받기' }).click();
      const file = await downloading;
      assert.equal(file.suggestedFilename(), 'a11y-lens-manual-review.md');
      const report = await readFile(await file.path(), 'utf8');
      for (const text of ['# 수동 접근성 점검 결과', '회원가입', '다음 버튼 누락', '메뉴 열기 뒤 상태 확인', '## 미확인', '## 통과']) assert.ok(report.includes(text), text);
      await page.check('#keyboard-1');
      await page.locator('#state-filter').focus();
      assert.equal(await page.locator('#items > li:visible').count(), 0);
      assert.match(await page.locator('#filter-status').innerText(), /항목이 없습니다/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    } finally {
      await page.close();
      server.close();
    }
  });
}
