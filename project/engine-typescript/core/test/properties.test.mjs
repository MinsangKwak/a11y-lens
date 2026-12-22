'use strict';
// 엔진의 순수 함수가 말없이 기대는 성질을 무작위 입력으로 확인한다.
// 사례 테스트는 고른 값만 보지만 여기서는 "모든 입력에서" 성립해야 하는 것을 적는다.

import { strict as assert } from 'node:assert';
import test from 'node:test';
import {
  AXE_RULES, FIX_RULES, KWCAG_ITEMS, KWCAG_OUTSIDE, SCORE_FAIR, SCORE_GOOD,
  contrastRatio, diff, diffIssues, fixExample, gradeOf, kwcagReport, recheck, scoreOf, suggestBacking, suggestColor, toIssues,
} from '../dist/index.js';
import { forAll } from './property.mjs';

const REQUIRED = [3, 4.5, 7];
const VERDICTS = ['fail', 'undeterminable', 'allowed'];

test('명암비는 순서를 바꿔도 같고 1 이상 21 이하다', () =>
  forAll((r) => [r.hex(), r.hex()], ([a, b]) => {
    const ratio = contrastRatio(a, b);
    assert.equal(ratio, contrastRatio(b, a));
    assert.ok(ratio >= 1 && ratio <= 21, String(ratio));
    assert.equal(contrastRatio(a, a), 1);
  }, { runs: 2000 }));

test('회색 256단계 전체에서 명암비는 밝기 차이가 클수록 커진다', () => {
  // 전수 확인. 흰 바탕에서 글자가 어두워질수록 명암비가 줄어드는 구간은 없어야 한다
  let last = 0;
  for (let v = 255; v >= 0; v -= 1) {
    const ratio = contrastRatio(`rgb(${v}, ${v}, ${v})`, '#ffffff');
    assert.ok(ratio > last, `회색 ${v}`);
    last = ratio;
  }
  assert.equal(Math.round(last * 100) / 100, 21);
});

test('제안한 글자색은 반드시 기준을 넘고, 제안이 없으면 검정과 흰색도 못 넘는다', () =>
  forAll((r) => ({ fg: r.hex(), bg: r.hex(), required: r.pick(REQUIRED) }), ({ fg, bg, required }) => {
    const now = contrastRatio(fg, bg);
    const s = suggestColor(fg, bg, required);
    if (!s) {
      assert.ok(contrastRatio('#000000', bg) < required && contrastRatio('#ffffff', bg) < required);
      return;
    }
    const real = contrastRatio(s.hex, bg);
    assert.ok(real >= required, `${s.hex} 는 ${real}`);
    // 보여 주는 값은 실제 값을 넘지 않는다. 부풀려 보이면 통과로 오해한다
    assert.ok(s.ratio <= real && real - s.ratio < 0.01);
    assert.equal(s.unchanged, now >= required);
    if (s.unchanged) assert.equal(s.hex, fg.toUpperCase());
  }, { runs: 1500 }));

test('제안한 받침색은 검정이나 흰색이고 반드시 기준을 넘는다', () =>
  forAll((r) => ({ fg: r.hex(), required: r.pick(REQUIRED) }), ({ fg, required }) => {
    const s = suggestBacking(fg, required);
    const best = Math.max(contrastRatio(fg, '#000000'), contrastRatio(fg, '#ffffff'));
    if (!s) return assert.ok(best < required);
    assert.ok(['#000000', '#FFFFFF'].includes(s.hex));
    assert.ok(contrastRatio(fg, s.hex) >= required);
    assert.ok(contrastRatio(fg, s.hex) === best);
  }, { runs: 1500 }));

test('읽을 수 없는 색에는 제안도 명암비도 내지 않는다', () =>
  forAll((r) => r.string('#rgb(),. 0123456789xyz%-', 14), (text) => {
    const ratio = contrastRatio(text, '#ffffff');
    if (ratio !== null) assert.ok(ratio >= 1 && ratio <= 21);
    else assert.equal(suggestColor(text, '#ffffff', 4.5), null);
  }, { runs: 1500 }));

const scoreInput = (r) => {
  const scanned = r.bool(0.2) ? null : r.int(0, 400);
  const tested = r.int(0, 60);
  const fail = scanned === null ? 0 : r.int(0, scanned);
  const violated = r.int(0, tested);
  return {
    scanned,
    fail,
    undeterminable: scanned === null ? 0 : r.int(0, scanned - fail),
    review: r.int(0, 50),
    rules: r.bool(0.2) ? null : { tested, violated, undecided: r.int(0, tested - violated) },
  };
};

test('점수는 0~100 의 정수이고, 미달이 한 건이라도 있으면 100 이 아니다', () =>
  forAll(scoreInput, (input) => {
    const s = scoreOf(input);
    const hasContrast = input.scanned !== null && input.scanned > input.undeterminable;
    const hasRules = Boolean(input.rules) && input.rules.tested > input.rules.undecided;
    if (!hasContrast && !hasRules) return assert.deepEqual([s.score, s.grade], [null, 'none']);
    assert.ok(Number.isInteger(s.score) && s.score >= 0 && s.score <= 100);
    const clean = (!hasContrast || input.fail === 0) && (!hasRules || input.rules.violated === 0);
    assert.equal(s.score === 100, clean);
    assert.equal(s.grade, gradeOf(s.score));
    // 판단 불가인 글자와 규칙이 더 있어도 점수는 움직이지 않는다
    const more = { ...input, undeterminable: input.undeterminable + 7, review: 0 };
    if (input.scanned !== null) more.scanned = input.scanned + 7;
    else more.undeterminable = 0;
    if (input.rules) more.rules = { ...input.rules, tested: input.rules.tested + 3, undecided: input.rules.undecided + 3 };
    assert.equal(scoreOf(more).score, s.score);
  }, { runs: 3000 }));

test('미달이 늘면 점수는 오르지 않는다', () =>
  forAll(scoreInput, (input) => {
    if (input.scanned === null || input.fail >= input.scanned - input.undeterminable) return;
    assert.ok(scoreOf({ ...input, fail: input.fail + 1 }).score <= scoreOf(input).score);
  }, { runs: 2000 }));

test('등급은 0~100 전체에서 경계 두 곳에서만 바뀐다', () => {
  for (let score = 0; score <= 100; score += 1) {
    assert.equal(gradeOf(score), score >= SCORE_GOOD ? 'good' : score >= SCORE_FAIR ? 'fair' : 'poor');
  }
  assert.equal(gradeOf(null), 'none');
});

// 선택자가 서로 다른 검사 결과. 엔진은 한 문서의 자리마다 다른 선택자를 낸다(audit-properties 가 확인한다)
const findingsOf = (r) => {
  const pool = Array.from({ length: 12 }, (_, i) => `body > p:nth-of-type(${i + 1})`).filter(() => r.bool(0.6));
  return pool.map((selector) => {
    const verdict = r.pick(VERDICTS);
    return { selector, verdict, ratio: verdict === 'undeterminable' ? null : r.int(100, 449) / 100, required: 4.5, fg: r.hex(), bg: r.hex(), text: 't' };
  });
};
const selectors = (list) => list.map((f) => f.selector).sort();
const live = (list) => list.filter((f) => f.verdict !== 'allowed');

test('대조는 양쪽 결과를 빠짐없이 한 번씩만 나눈다', () =>
  forAll((r) => [findingsOf(r), findingsOf(r)], ([before, after]) => {
    const d = diff(before, after);
    assert.deepEqual(selectors([...d.fixed, ...d.remaining.map((x) => x.before)]), selectors(live(before)));
    assert.deepEqual(selectors([...d.added, ...d.remaining.map((x) => x.after)]), selectors(live(after)));
    assert.deepEqual(d.summary, { before: live(before).length, after: live(after).length, fixed: d.fixed.length, added: d.added.length });
    assert.equal(d.summary.after, d.summary.before - d.summary.fixed + d.summary.added);
    // 합의된 예외는 어느 묶음에도 들어가지 않는다
    for (const f of [...d.fixed, ...d.added, ...d.remaining.flatMap((x) => [x.before, x.after])]) assert.notEqual(f.verdict, 'allowed');
    // 방향을 뒤집으면 해결과 신규가 서로 바뀐다
    const back = diff(after, before);
    assert.deepEqual(selectors(back.added), selectors(d.fixed));
    assert.deepEqual(selectors(back.fixed), selectors(d.added));
  }, { runs: 1500 }));

test('색만 바꾼 수정본은 해결이나 신규를 만들지 않는다', () =>
  forAll((r) => {
    const before = findingsOf(r);
    return [before, before.map((f) => ({ ...f, fg: r.hex(), bg: r.hex(), ratio: f.ratio === null ? null : r.int(100, 449) / 100 }))];
  }, ([before, after]) => {
    const d = diff(before, after);
    assert.deepEqual([d.fixed.length, d.added.length, d.remaining.length], [0, 0, live(before).length]);
    for (const x of d.remaining) {
      if (x.before.ratio === null) assert.equal(x.gained, null);
      else assert.equal(x.gained, +(x.after.ratio - x.before.ratio).toFixed(2));
    }
  }, { runs: 800 }));

const issuesOf = (r) => {
  const out = [];
  for (const rule of ['image-alt', 'label', 'link-name']) {
    for (let i = 1; i <= 4; i += 1) if (r.bool(0.4)) out.push({ rule, selector: `body > a:nth-of-type(${i})`, verdict: r.pick(VERDICTS) });
  }
  return out;
};
const keys = (list) => list.map((i) => i.rule + '@' + i.selector).sort();

test('규칙 대조도 같은 자리의 다른 규칙을 따로 세며 빠짐없이 나눈다', () =>
  forAll((r) => [issuesOf(r), issuesOf(r)], ([before, after]) => {
    const d = diffIssues(before, after);
    assert.deepEqual(keys([...d.fixed, ...d.remaining]), keys(live(before)));
    assert.deepEqual(keys([...d.added, ...d.remaining]), keys(live(after)));
    assert.equal(d.summary.after, d.summary.before - d.summary.fixed + d.summary.added);
    // 남은 자리에는 수정본 쪽 기록을 싣는다
    for (const i of d.remaining) assert.ok(after.includes(i));
  }, { runs: 1500 }));

test('요소 재확인은 해결 목록을 순서대로 둘로만 나눈다', () =>
  forAll((r) => [findingsOf(r), r.int(0, 4095)], ([fixed, mask]) => {
    const exists = (selector) => Boolean(mask & (1 << Number(/\((\d+)\)/.exec(selector)[1])));
    const got = recheck(fixed, exists);
    assert.equal(got.fixed.length + got.missing.length, fixed.length);
    assert.deepEqual(got.fixed, fixed.filter((f) => exists(f.selector)));
    assert.deepEqual(got.missing, fixed.filter((f) => !exists(f.selector)));
  }, { runs: 800 }));

// 아무 모양의 값. 검사 대상 문서가 만든 결과라 믿을 수 없는 입력이다
const junk = (r, depth = 3) => {
  const kind = r.int(0, depth > 0 ? 7 : 5);
  if (kind === 0) return null;
  if (kind === 1) return undefined;
  if (kind === 2) return r.int(-5, 5000);
  if (kind === 3) return r.string('abc<>"\' \n가나', 300);
  if (kind === 4) return r.bool();
  if (kind === 5) return r.pick(['critical', 'serious', 'moderate', 'minor', 'image-alt', 'label']);
  if (kind === 6) return r.array((x) => junk(x, depth - 1), 4);
  const keysOf = ['violations', 'incomplete', 'passes', 'inapplicable', 'id', 'nodes', 'target', 'html', 'impact', 'help', 'helpUrl', 'failureSummary'];
  return Object.fromEntries(r.array((x) => [x.pick(keysOf), junk(x, depth - 1)], 6));
};
const objects = (list) => (Array.isArray(list) ? list.filter((x) => x !== null && typeof x === 'object') : []);
const nodeCount = (rules) => objects(rules).reduce((n, rule) => n + objects(rule.nodes).length, 0);

test('axe 결과는 어떤 모양이 와도 터지지 않고 건수를 잃지 않는다', () =>
  forAll((r) => ({ raw: junk(r), allowed: r.bool(0.3) ? ['image-alt', 'label'] : [] }), ({ raw, allowed }) => {
    const got = toIssues(raw, { allowedRules: allowed });
    assert.equal(got.issues.length, nodeCount(raw?.violations));
    assert.equal(got.review.length, nodeCount(raw?.incomplete));
    const ids = new Set(['violations', 'incomplete', 'passes', 'inapplicable'].flatMap((key) => objects(raw?.[key]).map((rule) => String(rule.id ?? ''))));
    assert.equal(got.rules.tested, ids.size);
    assert.ok(got.rules.passed + got.rules.violated + got.rules.undecided <= got.rules.tested);
    for (const issue of [...got.issues, ...got.review]) {
      assert.ok(['critical', 'serious', 'moderate', 'minor'].includes(issue.impact));
      assert.ok(issue.html.length <= 200);
      assert.equal(typeof issue.selector, 'string');
      if (allowed.includes(issue.rule)) assert.equal(issue.verdict, 'allowed');
    }
    for (const issue of got.review) assert.notEqual(issue.verdict, 'fail');
  }, { runs: 3000 }));

test('수정 예시는 어떤 마크업이 와도 터지지 않고 원래 조각을 그대로 싣는다', () =>
  forAll((r) => ({
    rule: r.pick([...FIX_RULES, 'unknown-rule', 'constructor', '__proto__']),
    html: r.bool(0.5) ? `<${r.pick(['img', 'input', 'button', 'a', 'html', 'body'])}${r.array((x) => ` ${x.pick(['alt', 'id', 'aria-hidden', 'xml:lang', 'class'])}=${x.pick(['"', "'", ''])}${x.string('ab c&<>', 5)}${x.pick(['"', "'", ''])}`, 3).join('')}${r.pick(['>', ' />', '></button>', '', '>글자</a>'])}` : r.string('<>/="\' abc가', 30),
  }), ({ rule, html }) => {
    const got = fixExample(rule, html);
    if (!FIX_RULES.includes(rule)) return assert.equal(got, null);
    assert.equal(typeof got.note, 'string');
    if (got.before !== undefined) {
      assert.equal(got.before, html.trim());
      assert.equal(typeof got.after, 'string');
    }
  }, { runs: 3000 }));

test('켠 규칙은 KWCAG 대응표에 정확히 한 번씩 들어간다', () => {
  // 전수 확인. 빠진 규칙은 위반이 표에서 사라지고, 두 번 든 규칙은 두 번 세어진다
  const placed = [...KWCAG_ITEMS.flatMap((item) => item.rules), ...KWCAG_OUTSIDE];
  assert.deepEqual([...placed].sort(), AXE_RULES.map((rule) => rule.id).sort());
  assert.equal(new Set(placed).size, placed.length);
  for (const rule of FIX_RULES) assert.ok(AXE_RULES.some((x) => x.id === rule), rule);
});

test('KWCAG 표의 건수 합은 입력의 미달 건수와 같고, 실행하지 않은 검사는 통과로 적지 않는다', () =>
  forAll((r) => {
    const issue = (x) => ({ rule: x.pick(AXE_RULES).id, verdict: x.pick(VERDICTS) });
    return {
      scope: { contrast: r.bool(0.8), axe: r.bool(0.8) }, checks: { contrast: r.bool(0.8), axe: r.bool(0.8) },
      findings: r.array((x) => ({ verdict: x.pick(VERDICTS) }), 10),
      axe: r.bool(0.85) ? { issues: r.array(issue, 12), review: r.array(issue, 6) } : null,
    };
  }, (input) => {
    const report = kwcagReport(input);
    assert.equal(report.rows.length, KWCAG_ITEMS.length);
    assert.equal(Object.values(report.summary).reduce((a, b) => a + b, 0), KWCAG_ITEMS.length);
    const ranAxe = input.scope.axe && input.checks.axe && Boolean(input.axe);
    const ranContrast = input.scope.contrast && input.checks.contrast;
    const ruleFails = report.rows.filter((row) => row.item.auto === 'rules').reduce((n, row) => n + row.fail, 0);
    const expected = ranAxe ? input.axe.issues.filter((i) => i.verdict === 'fail' && !KWCAG_OUTSIDE.includes(i.rule)).length : 0;
    assert.equal(ruleFails, expected);
    assert.equal(report.outside, (input.axe?.issues ?? []).filter((i) => i.verdict === 'fail' && KWCAG_OUTSIDE.includes(i.rule)).length);
    for (const row of report.rows) {
      const ran = row.item.auto === 'contrast' ? ranContrast : row.item.auto === 'rules' ? ranAxe : false;
      if (row.item.auto === 'none') assert.equal(row.state, 'manual');
      else if (!ran) assert.equal(row.state, 'not-run');
      else assert.equal(row.state, row.fail ? 'fail' : row.review ? 'review' : 'clear');
    }
  }, { runs: 1500 }));
