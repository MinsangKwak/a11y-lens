'use strict';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve-site.mjs';
import { RUN_AXE } from '../engine-typescript/core/dist/axe.js';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const { server, base } = await serve({ root: join(import.meta.dirname, '../../dist', process.env.SITE_OUT || 'site') });
test.after(async () => { await browser.close(); server.close(); });
const documentOf = (metas) => '<!doctype html><html lang="ko"><head><title>조간</title><meta charset="utf-8">' + metas + '</head><body><main><h1>오늘의 소식</h1></main></body></html>';

async function openRunner() {
  const page = await browser.newPage();
  const destinationRequests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/issue/next') destinationRequests.push(request.url());
  });
  await page.route('**/issue-demo', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>검사</title>' }));
  await page.goto(base + '/issue-demo');
  await page.evaluate(() => new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.sandbox = 'allow-scripts';
    const ready = (event) => {
      if (event.source !== iframe.contentWindow || event.data?.type !== 'ready') return;
      window.removeEventListener('message', ready);
      resolve();
    };
    window.addEventListener('message', ready);
    iframe.src = '/try/runner.html';
    document.body.append(iframe);
  }));
  const scan = (metas, rules, probe = []) => page.evaluate(({ html, rules, runAxe, probe }) => new Promise((resolve) => {
    const frame = document.querySelector('iframe');
    const read = (event) => {
      if (event.source !== frame.contentWindow || event.data?.type !== 'result') return;
      window.removeEventListener('message', read);
      resolve(event.data);
    };
    window.addEventListener('message', read);
    frame.contentWindow.postMessage({ type: 'scan', id: 1, html, rules, scope: { contrast: false, axe: true }, probe, runAxe }, '*');
  }), { html: documentOf(metas), rules, probe, runAxe: RUN_AXE.toString() });
  return { page, scan, destinationRequests };
}

test('자동 새로고침은 원본 axe와 같은 규칙·심각도·근거로 검출하고 프레임을 이동시키지 않는다', async () => {
  const { page, scan, destinationRequests } = await openRunner();
  const reference = await browser.newPage();
  try {
    const published = '<meta http-equiv="refresh" content="1800;url=/issue/next?edition=evening#subscriber">';
    await reference.setContent(documentOf(published));
    const fromCli = createRequire(join(import.meta.dirname, '../engine-typescript/cli/package.json'));
    await reference.addScriptTag({ path: fromCli.resolve('axe-core/axe.min.js') });
    const expected = await reference.evaluate(() => axe.run(document, { runOnly: ['meta-refresh'] }));
    const output = await scan('<meta http-equiv="refresh" content="0;url=/issue/next">' + published, ['document-title', 'meta-refresh']);
    assert.deepEqual(output.errors, []);
    const [actual] = output.axe.violations;
    const [normal] = expected.violations;
    assert.ok(normal, '실제 문서에서 axe가 위반을 판정했다');
    assert.ok(actual, '원본 지시가 포함된 규칙이 반환된다');
    assert.equal(actual.id, normal.id);
    assert.equal(actual.impact, normal.impact);
    assert.equal(actual.nodes.length, 1);
    assert.equal(actual.nodes[0].failureSummary, normal.nodes[0].failureSummary);
    assert.match(actual.nodes[0].html, /1800/);
    const frame = page.frames().find((item) => item !== page.mainFrame());
    assert.equal(await frame.locator('meta[http-equiv="refresh" i]').count(), 0);
    assert.equal(await reference.locator(normal.nodes[0].target[0]).count(), 1);
    assert.doesNotMatch(JSON.stringify(output), /issue\/next|edition=evening|subscriber/);
    const selector = actual.nodes[0].target[0];
    const safe = await scan('<meta name="author"><meta http-equiv="refresh" content="0">', ['meta-refresh'], [selector]);
    assert.equal(safe.probe[0].present, true);
    assert.equal(safe.axe.passes[0].id, 'meta-refresh');
    const removed = await scan('<meta name="author"><meta name="description">', ['meta-refresh'], [selector]);
    assert.equal(removed.probe[0].present, false);
    assert.equal(removed.axe.inapplicable[0].id, 'meta-refresh');
    assert.equal(new URL(frame.url()).pathname, '/try/runner.html');
    assert.equal(output.axe.passes.some((rule) => rule.id === 'document-title'), true);
    assert.equal(output.axe.inapplicable.some((rule) => rule.id === 'meta-refresh'), false);
    assert.deepEqual(destinationRequests, []);
  } finally {
    await reference.close();
    await page.close();
  }
});

test('즉시 이동·20시간 초과·잘못된 지연값과 규칙 미선택은 위반으로 만들지 않는다', async () => {
  const { page, scan, destinationRequests } = await openRunner();
  try {
    const metas = ['0;url=/issue/next', '72001;url=/issue/next', '시간 미정'].map((value) => '<meta http-equiv="refresh" content="' + value + '">').join('');
    const result = await scan(metas, ['meta-refresh']);
    assert.deepEqual(result.errors, []);
    assert.equal(result.axe.violations.length, 0);
    assert.equal(result.axe.passes.filter((rule) => rule.id === 'meta-refresh').length, 1);
    const disabled = await scan('<meta http-equiv="refresh" content="2;url=/issue/next">', ['document-title']);
    assert.deepEqual(disabled.errors, []);
    assert.equal(disabled.axe.violations.length, 0);
    assert.equal(disabled.axe.passes[0].id, 'document-title');
    assert.deepEqual(destinationRequests, []);
  } finally {
    await page.close();
  }
});

test('반복된 새로고침 지시의 고유 위치와 통과 규칙 집계를 보존한다', async () => {
  const { page, scan } = await openRunner();
  try {
    const pass = '<meta http-equiv="refresh" content="0">';
    const fail = '<meta http-equiv="REFRESH" content="5">';
    const summary = await scan(pass.repeat(128) + fail.repeat(32), ['meta-refresh']);
    assert.deepEqual(summary.errors, []);
    const targets = summary.axe.violations[0].nodes.map((node) => node.target[0]);
    assert.equal(targets.length, 32);
    assert.equal(new Set(targets).size, 32);
    assert.match(targets[0], /meta:nth-of-type\(130\)/);
    const corrected = await scan(pass.repeat(160), ['meta-refresh'], targets);
    assert.equal(corrected.axe.passes[0].nodes.length, 1);
    assert.equal(corrected.probe.every((item) => item.present), true);
  } finally {
    await page.close();
  }
});
