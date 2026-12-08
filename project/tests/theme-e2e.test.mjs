'use strict';
// 화면 색(밝게 · 어둡게)이 지켜야 하는 성질. 접근성 검사 서비스이므로 어두운 화면에서도 자기 엔진의 명암비 판정을 통과해야 한다.
// pnpm site:test 가 dist/site(로그인 끔)와 dist/site-account(로그인 켬)를 만든 뒤에 돈다.

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT, AA } from '../engine-typescript/core/dist/index.js';
import { serve } from '../tools/serve-site.mjs';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const pathsOf = (build) => walk(join(dist, build))
  .filter((path) => path.endsWith('index.html'))
  .map((path) => path.slice(join(dist, build).length).replace(/index\.html$/, ''));

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const servers = [];
after(async () => {
  await browser.close();
  for (const { server } of servers) server.close();
});
const start = async (build) => {
  const served = await serve({ root: join(dist, build) });
  servers.push(served);
  return served.base;
};
const SURFACE = { light: 'rgb(238, 240, 251)', dark: 'rgb(11, 16, 34)' };

test('두 빌드의 모든 화면은 밝은 색과 어두운 색 모두에서 명암비 미달이 없다', async () => {
  for (const build of ['site', 'site-account']) {
    const base = await start(build);
    for (const scheme of ['light', 'dark']) {
      const context = await browser.newContext({ colorScheme: scheme });
      const page = await context.newPage();
      for (const path of pathsOf(build)) {
        await page.goto(base + path, { waitUntil: 'load' });
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), SURFACE[scheme], `${build} ${path} ${scheme}`);
        const { findings } = await page.evaluate(AUDIT, AA);
        const failed = findings.filter((item) => item.verdict === 'fail').map((item) => `${item.selector} ${item.ratio} (${item.fg} / ${item.bg})`);
        assert.deepEqual(failed, [], `${build} ${path} ${scheme}`);
      }
      await context.close();
    }
  }
});

test('화면 색은 시스템 설정을 따르고, 고른 값은 다시 열어도 첫 화면부터 적용된다', async () => {
  const base = await start('site');
  const context = await browser.newContext({ colorScheme: 'dark' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const surface = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.goto(base + '/');
  const toggle = page.locator('#theme-toggle');
  assert.equal(await toggle.textContent(), '화면 색: 시스템 설정');
  assert.equal(await surface(), SURFACE.dark);
  // 시스템이 어두워도 밝게를 고르면 밝게 그린다
  await toggle.click();
  assert.equal(await toggle.textContent(), '화면 색: 밝게');
  assert.equal(await surface(), SURFACE.light);
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'light');
  assert.equal(await surface(), SURFACE.light);
  // 시스템이 밝아도 어둡게를 고르면 다른 화면에서도 어둡게 그린다
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('#theme-toggle').click();
  assert.equal(await page.locator('#theme-toggle').textContent(), '화면 색: 어둡게');
  await page.goto(base + '/contrast/');
  assert.equal(await surface(), SURFACE.dark);
  // 한 번 더 누르면 고른 값을 지우고 시스템 설정으로 돌아간다
  await page.locator('#theme-toggle').click();
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'light');
  assert.equal(await page.evaluate(() => localStorage.getItem('a11y-lens:theme.v1')), null);
  assert.equal(await surface(), SURFACE.light);
  // 인쇄는 고른 값과 상관없이 밝은 색으로 한다
  await page.locator('#theme-toggle').click();
  await page.locator('#theme-toggle').click();
  await page.emulateMedia({ media: 'print' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'light');
  assert.equal(await surface(), 'rgb(255, 255, 255)');
  assert.deepEqual(errors, []);
  await context.close();
});
