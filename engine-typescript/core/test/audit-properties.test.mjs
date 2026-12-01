'use strict';
// 검사 엔진(AUDIT)이 실제 브라우저에서 지켜야 하는 성질을 무작위 문서로 확인한다.
// 아래 세 건은 이 테스트를 쓰면서 찾은 반례다. 지금은 성질로 남아 다시 생기지 못한다.
// 1. id 가 겹친 문서에서 두 자리가 같은 선택자로 나와 대조에서 하나가 사라졌다.
// 2. oklch() · lab() · color(display-p3 …) 글자색을 rgb 숫자로 읽어 밝은 글자가 통과로 나왔다.
// 3. 형제가 많은 목록에서 걸리는 시간이 요소 수의 제곱으로 늘었다(2만 요소 66초).

import { strict as assert } from 'node:assert';
import test, { after } from 'node:test';
import { AUDIT, AA, contrastRatio } from '../dist/index.js';
import { forAll } from './property.mjs';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
after(() => browser.close());

const color = (r) => (r.bool(0.25) ? `rgba(${r.int(0, 255)},${r.int(0, 255)},${r.int(0, 255)},${r.int(0, 100) / 100})` : r.hex());

// 겹친 id, 같은 태그의 형제, 숨긴 요소, 그림 바탕이 섞인 문서
const tree = (r, depth) => {
  const tag = r.pick(['div', 'span', 'section', 'article', 'li', 'p', 'b', 'x-card']);
  const style = [
    r.bool(0.5) ? `color:${color(r)}` : '', r.bool(0.4) ? `background-color:${color(r)}` : '',
    r.bool(0.1) ? 'background-image:linear-gradient(red,blue)' : '', r.bool(0.2) ? `opacity:${r.int(0, 100) / 100}` : '',
    r.bool(0.2) ? `font-size:${r.int(10, 40)}px` : '', r.bool(0.2) ? 'font-weight:700' : '', r.bool(0.05) ? 'display:none' : '',
  ].filter(Boolean).join(';');
  const id = r.bool(0.25) ? ` id="${r.pick(['a', 'b', 'c', 'main', 'x:y', '1st', 'has space'.replace(' ', '_')])}"` : '';
  const kids = depth > 0 ? r.array((x) => tree(x, depth - 1), 3).join('') : '';
  return `<${tag}${id} style="${style}">${r.bool(0.7) ? `글 ${r.int(0, 999999)}` : ''}${kids}</${tag}>`;
};

// 페이지 안에서 선택자를 되짚는다. 선택자마다 가리키는 요소가 하나인지, 그 요소의 글귀가 맞는지 본다
const resolve = (list) => list.map(({ selector, text }) => {
  const found = document.querySelectorAll(selector);
  const own = found.length ? [...found[0].childNodes].filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? '').trim()).join(' ').trim().slice(0, 60) : null;
  return { count: found.length, same: own === text };
});

test('선택자는 문서에서 그 자리 하나만 가리키고 서로 겹치지 않는다', () =>
  forAll((r) => `<body>${r.array((x) => tree(x, 3), 6, 2).join('')}</body>`, async (html) => {
    await page.setContent(html);
    const { findings } = await page.evaluate(AUDIT, AA);
    assert.equal(new Set(findings.map((f) => f.selector)).size, findings.length, '같은 선택자가 두 번 나왔다');
    const back = await page.evaluate(resolve, findings.map(({ selector, text }) => ({ selector, text })));
    back.forEach((b, i) => assert.deepEqual(b, { count: 1, same: true }, findings[i].selector));
  }, { runs: 120 }));

test('보고한 명암비는 색 두 개로 다시 계산한 값과 같고, 기준에 닿은 자리는 보고하지 않는다', () =>
  forAll((r) => `<body>${r.array((x) => tree(x, 3), 6, 2).join('')}</body>`, async (html) => {
    await page.setContent(html);
    const { findings, scanned } = await page.evaluate(AUDIT, AA);
    assert.ok(findings.length <= scanned);
    for (const f of findings) {
      assert.equal(f.large, f.font.px >= 24 || (f.font.weight >= 700 && f.font.px >= 18.66));
      assert.equal(f.required, f.large ? AA.minLarge : AA.minNormal);
      if (f.verdict === 'undeterminable') { assert.deepEqual([f.ratio, f.bg], [null, null]); continue; }
      assert.equal(f.verdict, 'fail');
      assert.ok(f.ratio < f.required, `${f.ratio} >= ${f.required}`);
      // 엔진은 반올림 전 색으로 재고 색은 정수로 적는다. 정수 색으로 다시 재면 그 차이만큼만 벌어진다
      assert.ok(Math.abs(contrastRatio(f.fg, f.bg) - f.ratio) < 0.06, `${f.fg} / ${f.bg} 는 ${contrastRatio(f.fg, f.bg)}, 보고는 ${f.ratio}`);
    }
  }, { runs: 120 }));

test('단색 글자와 단색 바탕이면 기준 미달인 자리만, 하나도 빠짐없이 보고한다', () =>
  forAll((r) => Array.from({ length: 12 }, () => ({ fg: r.hex(), bg: r.hex(), large: r.bool(0.3) })), async (cases) => {
    await page.setContent('<body>' + cases.map((c, i) => `<p id="c${i}" style="color:${c.fg};background:${c.bg};font-size:${c.large ? 24 : 16}px">글</p>`).join('') + '</body>');
    const { findings, scanned } = await page.evaluate(AUDIT, AA);
    assert.equal(scanned, cases.length);
    const reported = new Set(findings.map((f) => f.selector));
    cases.forEach((c, i) => {
      const fails = contrastRatio(c.fg, c.bg) < (c.large ? AA.minLarge : AA.minNormal);
      assert.equal(reported.has(`#c${i}`), fails, `${c.fg} / ${c.bg}`);
    });
  }, { runs: 150 }));

test('같은 색은 어떤 표기로 적어도 같은 판정을 받는다', () =>
  forAll((r) => [r.int(0, 255), r.int(0, 255), r.int(0, 255), r.hex()], async ([red, green, blue, bg]) => {
    const hex = '#' + [red, green, blue].map((x) => x.toString(16).padStart(2, '0')).join('');
    const forms = [hex, `rgb(${red} ${green} ${blue})`, `color(srgb ${red / 255} ${green / 255} ${blue / 255})`, `color-mix(in srgb, ${hex} 100%, white)`];
    await page.setContent(`<body style="background:${bg}">` + forms.map((f) => `<p style="color:${f}">글</p>`).join('') + '</body>');
    const { findings, scanned } = await page.evaluate(AUDIT, AA);
    assert.equal(scanned, forms.length);
    const expected = contrastRatio(hex, bg) < AA.minNormal ? forms.length : 0;
    assert.equal(findings.length, expected, forms.join(' | '));
    assert.equal(new Set(findings.map((f) => `${f.verdict} ${f.ratio} ${f.fg}`)).size, expected ? 1 : 0);
  }, { runs: 150 }));

test('sRGB 밖의 색 표기도 화면에 보이는 색으로 잰다', async () => {
  // 경계 양쪽 한 쌍씩. 밝은 색은 흰 바탕에서 미달이고 어두운 색은 통과다
  const light = ['oklch(0.95 0.02 100)', 'lab(95 0 0)', 'color(display-p3 0.95 0.95 0.95)', 'oklab(0.95 0 0)', 'lch(95 0 0)'];
  const dark = ['oklch(0.2 0.02 100)', 'lab(15 0 0)', 'color(display-p3 0.1 0.1 0.1)', 'oklab(0.2 0 0)', 'lch(15 0 0)'];
  await page.setContent('<body style="background:#fff">' + [...light, ...dark].map((c, i) => `<p id="c${i}" style="color:${c}">글</p>`).join('')
    + '<p id="tiny" style="color:#000;background:color(srgb 1e-7 0 0)">글</p><p id="over" style="color:#fff;background:color(srgb 1.2 -0.1 1.1)">글</p></body>');
  const { findings, scanned } = await page.evaluate(AUDIT, AA);
  assert.equal(scanned, 12);
  const got = new Map(findings.map((f) => [f.selector, f]));
  light.forEach((c, i) => assert.equal(got.get(`#c${i}`)?.verdict, 'fail', c));
  dark.forEach((c, i) => assert.equal(got.has(`#c${i + light.length}`), false, c));
  // 지수 표기(1e-7)는 검정에 가깝다. 검정 글자는 보이지 않는다
  assert.equal(got.get('#tiny')?.ratio, 1);
  // 범위를 벗어난 값은 화면처럼 잘라 낸다. 흰 글자와 자홍 바탕은 미달이다
  assert.equal(got.get('#over')?.bg, 'rgb(255, 0, 255)');
});

test('형제가 2만 개인 목록도 요소 수에 비례하는 시간 안에 끝난다', async () => {
  const items = (n) => '<body><ul>' + Array.from({ length: n }, (_, i) => `<li><span class="c${i % 7}">항목 ${i}</span></li>`).join('') + '</ul><style>.c3{color:#999}</style></body>';
  const timed = async (n) => {
    await page.setContent(items(n));
    return page.evaluate(([source, options]) => {
      const run = new Function(`return (${source})`)();
      const start = performance.now();
      const result = run(options);
      return { ms: performance.now() - start, scanned: result.scanned, findings: result.findings.length };
    }, [AUDIT.toString(), AA]);
  };
  const small = await timed(2000);
  const big = await timed(20000);
  assert.deepEqual([big.scanned, big.findings], [20000, 2857]);
  // 요소가 10배면 시간도 10배 안팎이어야 한다. 제곱으로 늘면 100배가 된다. 여유를 두어 40배에서 끊는다
  assert.ok(big.ms < Math.max(small.ms, 20) * 40, `2천 요소 ${small.ms}ms, 2만 요소 ${big.ms}ms`);
  assert.ok(big.ms < 10000, `${big.ms}ms`);
});
