'use strict';
// extras-lib.test.mjs — 공유용으로 줄인 결과, 배지, 지난 검사 비교, 개선 보드, 변경 기록, 새 검토 수집기의 경계.
// 엔진을 쓰는 모듈은 빌드한 dist/site 에서 읽는다(pnpm site:test 가 먼저 빌드한다)

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { slimReport, safeLocation, SHARE_MAX_ITEMS } from '../../frontend-vanilla-js/lib/share-shape.js';
import { badgeSvg } from '../../frontend-vanilla-js/lib/badge.js';
import { compareMarks, fingerprints, marksOf } from '../../dist/site/lib/baseline.js';
import { changeText, sameScoring } from '../../frontend-vanilla-js/lib/remote.js';
import { boardItems, mergeBoard, planTransfer, observeBoard, keyOf, boardMarkdown, boardCsv, BOARD_MAX } from '../../dist/site/lib/board.js';
import { countsOf, kwcagRows, reportModel } from '../../dist/site/try/report-export.js';
import { checkChanges, renderChanges } from '../tools/lib/changelog.mjs';
import { collectReadingOrder } from '../../frontend-vanilla-js/try/reading-order.js';
import { collectAltQuality } from '../../frontend-vanilla-js/try/alt-quality.js';
import { collectSmallTargets } from '../../frontend-vanilla-js/try/target-review.js';
import { portable } from '../../frontend-vanilla-js/lib/i18n.js';
import { launchBrowser } from './browser.mjs';

const report = (extra = {}) => ({
  tool: 'a11y-lens', source: 'C:\\work\\고객사\\main.html?draft=1', scannedAt: '2026-11-30T01:00:00.000Z', status: 'complete',
  scope: { contrast: true, axe: true }, checks: { contrast: true, axe: true }, options: { contrast: { minNormal: 4.5, minLarge: 3 } },
  scanned: 10, errors: [],
  findings: [
    { verdict: 'fail', selector: '#start > span', text: '고객 이름', fg: '#999999', bg: '#ffffff', required: 4.5, ratio: 2.85 },
    { verdict: 'undeterminable', selector: '.hero p', text: '그림 위 글자', fg: '#ffffff', bg: 'url(secret.png)', required: 4.5, ratio: null },
  ],
  axe: { rules: { tested: 60, passed: 58, violated: 2 }, issues: [
    { rule: 'label', verdict: 'fail', impact: 'serious', selector: 'input[value="비밀"]', html: '<input value="비밀">' },
    { rule: 'image-alt', verdict: 'fail', impact: 'critical', selector: 'img:nth-child(2)', html: '<img src="a.png">' },
  ], review: [] },
  ...extra,
});

test('공유용 결과는 정한 칸만 다시 만들고 글귀 · 마크업 · 속성값 · 질의 문자열을 싣지 않는다', () => {
  const slim = slimReport(report({ secret: '넣지 않은 칸', fetch: { url: 'https://site.example.com/a?token=abc#frag', mode: 'rendered', stylesFound: 3, stylesApplied: 2 } }));
  const text = JSON.stringify(slim);
  for (const leak of ['고객 이름', '그림 위 글자', '비밀', 'secret.png', 'token=abc', '넣지 않은 칸', '<input', 'a.png']) assert.equal(text.includes(leak), false, leak);
  assert.equal(slim.source, 'site.example.com/a', '주소는 호스트와 경로만');
  assert.equal(slim.findings[1].bg, '', '색이 아닌 값은 비운다');
  assert.equal(slim.axe.issues[0].selector, 'input[속성]');
  assert.deepEqual(slim.counts, { fail: 1, undeterminable: 1 });
  assert.equal(slimReport({ findings: [], scannedAt: 'nope' }), null);
  assert.equal(slimReport('글자'), null);
  // 줄인 결과로도 같은 점수와 KWCAG 표가 나온다
  assert.equal(countsOf(slim).score.score, countsOf(report()).score.score);
  assert.deepEqual(kwcagRows(slim).rows, kwcagRows(report()).rows);
});

test('공유용 결과의 목록은 200줄까지 싣고 201번째부터는 건수로만 남긴다', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ verdict: 'fail', selector: `#i${i}`, fg: '#999', bg: '#fff', required: 4.5, ratio: 2.8 }));
  assert.equal(slimReport(report({ findings: many(SHARE_MAX_ITEMS) })).findings.length, SHARE_MAX_ITEMS);
  const over = slimReport(report({ findings: many(SHARE_MAX_ITEMS + 1) }));
  assert.equal(over.findings.length, SHARE_MAX_ITEMS);
  assert.equal(over.counts.fail, SHARE_MAX_ITEMS + 1);
  assert.equal(countsOf(over).fail, SHARE_MAX_ITEMS + 1, '점수와 보고서는 원래 건수를 쓴다');
});

test('선택자는 길이 한도까지 받고 읽을 수 없는 꼴은 비운다', () => {
  assert.equal(safeLocation('a'.repeat(700)).length, 700);
  assert.equal(safeLocation('a'.repeat(701)), '');
  assert.equal(safeLocation('a[href="javascript:alert(1)"] > b'), 'a[속성] > b');
  assert.equal(safeLocation('a{color:red}'), '');
  assert.equal(safeLocation('<script>'), '');
});

test('배지는 점수와 등급을 글자로도 싣고, 점수가 아닌 값은 점수 없음으로 그린다', () => {
  const good = badgeSvg(90, 'good');
  assert.match(good, /aria-label="a11y-lens 자동 검사 90점"/);
  assert.match(good, /<title>a11y-lens 자동 검사 90점<\/title>/);
  assert.notEqual(badgeSvg(89, 'fair').match(/fill="(#[0-9a-f]{6})"\/><g/)[1], good.match(/fill="(#[0-9a-f]{6})"\/><g/)[1], '등급이 다르면 색도 다르다');
  for (const value of [null, 101, -1, 50.5, '90', '<script>']) assert.match(badgeSvg(value, 'good'), /점수 없음/, String(value));
  assert.equal(/<script|onload|href/i.test(badgeSvg(0, '"><script>')), false, '모르는 등급은 기본 색으로 그린다');
  assert.match(badgeSvg(0, 'poor'), /0점/);
  assert.match(badgeSvg(100, 'good'), /100점/);
});

test('지난 검사 비교는 지문만으로 고친 수 · 남은 자리 · 새로 생긴 자리를 가른다', async () => {
  const before = marksOf(report());
  const after = marksOf(report({ findings: [{ verdict: 'fail', selector: '#new', fg: '#999', bg: '#fff', required: 4.5, ratio: 2.8 }] }));
  assert.equal(before.length, 4);
  const [was, now] = await Promise.all([fingerprints(before, 'salt'), fingerprints(after, 'salt')]);
  assert.equal(was.every((print) => /^[0-9a-f]{16}$/.test(print)), true);
  assert.equal(JSON.stringify(was).includes('start'), false, '지문에서 선택자를 읽을 수 없다');
  const compared = compareMarks(was, after, now);
  assert.equal(compared.fixed, 2, '명암비 두 자리가 사라졌다');
  assert.deepEqual(compared.added.map((m) => m.selector), ['#new']);
  assert.deepEqual(compared.remaining.map((m) => m.area), ['label', 'image-alt']);
  assert.notDeepEqual(await fingerprints(before, 'other'), was, '소금이 다르면 지문도 다르다');
  assert.equal(marksOf(report({ checks: { contrast: false, axe: true } })).length, 2, '실행하지 못한 검사의 자리는 견주지 않는다');
});

test('기록 사이의 수치 비교는 달라진 값만 말하고, 앞 기록이 없으면 그렇게 말한다', () => {
  assert.equal(changeText(null, { fail: 1 }), '앞선 기록 없음');
  assert.equal(changeText({ fail: 1 }, null), '–');
  assert.equal(changeText({ score: 70, fail: 3, undeterminable: 1, issues: 2 }, { score: 85, fail: 1, undeterminable: 1, issues: 2 }), '점수 70 → 85 · 명암비 미달 3 → 1');
  assert.equal(changeText({ fail: 3, issues: 2 }, { fail: 3, issues: 2 }), '달라진 수치 없음');
  assert.equal(changeText({ fail: 3 }, { score: 80, fail: 3 }), '달라진 수치 없음', '한쪽에만 점수가 있으면 견주지 않는다');
  assert.equal(changeText({ score: 95, fail: 3 }, { score: 80, scoring: 2, fail: 1 }), '점수 계산 방식이 달라 점수는 비교하지 않음 · 명암비 미달 3 → 1');
  assert.equal(changeText({ score: 70, scoring: 2 }, { score: 80, scoring: 2 }), '점수 70 → 80');
});

test('재검사 목록은 바로 앞 검사와 계산 방식이 같을 때만 점수를 견준다', () => {
  const scan = (scoring, path = '/') => ({ host: 'a.example', path, summary: { score: 80, ...(scoring ? { scoring } : {}) } });
  assert.equal(sameScoring([scan(2), scan(2)], 'a.example', '/'), true);
  assert.equal(sameScoring([scan(2), scan(2, '/b'), scan(0)], 'a.example', '/'), false, '다른 주소는 건너뛰고 본다');
  assert.equal(sameScoring([scan(2)], 'a.example', '/'), false, '앞 기록이 지워졌으면 견주지 않는다');
  assert.equal(sameScoring([scan(0), scan(0)], 'a.example', '/'), false);
  assert.equal(sameScoring(undefined, 'a.example', '/'), false);
});

test('공유 화면은 링크를 만들 때의 점수를 보여 배지와 어긋나지 않는다', () => {
  const now = reportModel(report()).score.score;
  assert.equal(reportModel(report(), null, now).score.contrast !== null, true, '점수가 같으면 통과율도 함께 적는다');
  const old = reportModel(report(), null, now === 95 ? 96 : 95);
  assert.equal(old.score.score, now === 95 ? 96 : 95);
  assert.equal(old.score.grade, 'good');
  assert.equal(old.summary.join(' ').includes('점수에 넣지 않은'), false, '옛 계산에는 맞지 않는 말이다');
});

test('개선 보드는 기준 미달과 규칙 위반만 옮기고, 다시 보내도 적어 둔 담당자와 상태를 지킨다', () => {
  const items = boardItems(report());
  assert.deepEqual(items.map((i) => i.rule), ['', 'label', 'image-alt'], '판단 불가는 옮기지 않는다');
  assert.equal(items[0].source, 'main.html', '내 컴퓨터의 폴더 경로와 질의 문자열은 뗀다');
  assert.equal(items[1].selector, 'input[속성]');
  assert.equal(JSON.stringify(items).includes('고객 이름'), false);
  const first = mergeBoard([], items);
  assert.equal(first.added, 3);
  first.items[1].assignee = '김담당';
  first.items[1].state = 'doing';
  const again = mergeBoard(first.items, items);
  assert.equal(again.added, 0);
  assert.deepEqual([again.items[1].assignee, again.items[1].state], ['김담당', 'doing']);
  // 저장해 둔 값이 망가져 있어도 다시 만든다
  const repaired = mergeBoard([{ source: 'a', what: 'b', state: 'nope', rule: '<x>', assignee: 'x'.repeat(99) }, null, { what: '화면 없음' }], []);
  assert.equal(repaired.items.length, 1);
  assert.deepEqual([repaired.items[0].state, repaired.items[0].rule, repaired.items[0].assignee.length], ['todo', '', 40]);
});

test('개선 보드는 300줄까지 담고 301번째부터는 담지 못한 수로 알린다', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ source: 'a.html', what: '규칙', rule: 'label', selector: `#i${i}` }));
  const at = mergeBoard([], rows(BOARD_MAX));
  assert.deepEqual([at.items.length, at.added, at.dropped], [BOARD_MAX, BOARD_MAX, 0]);
  const over = mergeBoard([], rows(BOARD_MAX + 1));
  assert.deepEqual([over.items.length, over.added, over.dropped], [BOARD_MAX, BOARD_MAX, 1]);
});

// 작업 지침의 보드 시나리오. 결과 화면의 건수와 실행이 같은 함수(planTransfer)를 쓴다
const boardRow = (source, rule, selector) => ({ source, what: '규칙', rule, selector });

test('개선 보드 전송: 추린 1건만 보내고, 이어서 전체를 보내면 이미 추가한 항목 1건 · 새 항목 5건이다', () => {
  const all = ['button-name', 'image-alt', 'label', 'link-name', 'html-has-lang', 'document-title'].map((rule, i) => boardRow('a.html', rule, `#i${i}`));
  const first = planTransfer({ visible: [all[0]], all, scope: 'visible', current: [] });
  assert.deepEqual([first.additions.length, first.duplicate, first.overflow], [1, 0, 0], '숨긴 전체 목록은 저절로 골라지지 않는다');
  const board = mergeBoard([], first.additions).items;
  board[0].assignee = '김담당';
  board[0].state = 'doing';
  const second = planTransfer({ visible: [all[0]], all, scope: 'all', current: board });
  assert.deepEqual([second.duplicate, second.additions.length], [1, 5]);
  const merged = mergeBoard(board, second.additions).items;
  assert.equal(merged.length, 6);
  assert.deepEqual([merged[0].assignee, merged[0].state], ['김담당', 'doing'], '있던 줄의 담당자와 작업 상태를 지킨다');
});

test('개선 보드 전송: 직접 확인 항목만 고르면 보낼 것이 0건이다', () => {
  const plan = planTransfer({ visible: [null, null], all: [null, null, boardRow('a.html', 'label', '#x')], current: [] });
  assert.deepEqual([plan.picked, plan.excluded, plan.additions.length], [2, 2, 0]);
});

test('개선 보드 전송: 299줄이 찬 보드에 새 항목 5건을 보내면 1건만 담을 수 있고 4건이 넘친다고 알린다', () => {
  const current = Array.from({ length: BOARD_MAX - 1 }, (_, i) => boardRow('old.html', 'label', `#o${i}`));
  const fresh = Array.from({ length: 5 }, (_, i) => boardRow('new.html', 'label', `#n${i}`));
  const plan = planTransfer({ visible: fresh, all: fresh, current });
  assert.deepEqual([plan.fresh, plan.additions.length, plan.overflow], [5, 1, 4]);
  const full = planTransfer({ visible: fresh, all: fresh, current: [...current, boardRow('old.html', 'label', '#last')] });
  assert.deepEqual([full.additions.length, full.overflow], [0, 5], '300줄이 찬 보드에는 하나도 담지 않는다');
  assert.equal(mergeBoard(current, plan.additions).items.length, BOARD_MAX);
});

test('개선 보드: 이름이 같은 파일도 경로가 다르면 다른 줄로 남고, 다시 보내면 같은 경로의 줄에만 이어진다', () => {
  const page = (source) => ({ ...report(), source });
  const order = boardItems(page('order/index.html'));
  const member = boardItems(page('member\\index.html'));
  assert.equal(order[0].source, 'order/index.html');
  assert.equal(member[0].source, 'member/index.html', '경로 구분자는 / 로 맞춘다');
  const board = mergeBoard(mergeBoard([], order).items, member);
  assert.equal(board.items.length, order.length + member.length, '규칙과 선택자가 같아도 두 줄이다');
  board.items[0].assignee = '주문팀';
  const again = planTransfer({ visible: order, all: order, current: board.items });
  assert.deepEqual([again.duplicate, again.additions.length], [order.length, 0]);
  assert.equal(mergeBoard(board.items, order).items.find((i) => i.source === 'member/index.html').assignee, '');
  assert.equal(boardItems(page('../../etc/site/index.html?token=1#top'))[0].source, 'etc/site/index.html', '상위 경로 표시와 질의 문자열은 뗀다');
});

test('개선 보드: 완료로 적은 항목이 재검사에서 다시 걸리면 작업 상태는 완료로 두고 재검사 결과에 다시 발견을 적는다', () => {
  const found = boardItems(report());
  const board = mergeBoard([], [...found, boardRow('main.html', 'link-name', '#gone'), boardRow('main.html', 'button-name', '#fixed'), boardRow('other.html', 'label', 'input[속성]')]).items;
  for (const item of board) item.state = 'done';
  board[0].assignee = '개발팀';
  const seen = observeBoard(board, { ...report(), source: board[0].source }, [{ kind: 'missing', area: 'link-name', selector: '#gone' }, { kind: 'fixed', area: 'button-name', selector: '#fixed' }]);
  const by = (selector, source = board[0].source) => seen.items.find((i) => i.selector === selector && i.source === source);
  assert.deepEqual([seen.items[0].state, seen.items[0].check, seen.items[0].assignee], ['done', 'found', '개발팀']);
  assert.equal(by('#gone').check, 'missing', '수정본에서 자리를 찾지 못한 줄은 통과로 적지 않는다');
  assert.equal(by('#fixed').check, 'pass');
  assert.equal(by('input[속성]', 'other.html').check, 'none', '다른 화면의 줄은 건드리지 않는다');
  assert.equal(seen.changed, found.length + 2);
  assert.equal(new Set(seen.items.map(keyOf)).size, seen.items.length);
});

test('개선 보드 내보내기: 표를 깨는 글자와 수식으로 읽힐 칸을 막는다', () => {
  const items = mergeBoard([], [{ source: 'a|b.html', what: '확인', rule: 'label', selector: '#x', assignee: '=HYPERLINK("http://evil")', state: 'done' }]).items;
  const md = boardMarkdown(items);
  assert.match(md, /a\\\|b\.html/);
  assert.match(md, /\| 완료 \|/);
  const csv = boardCsv(items);
  assert.equal(csv.charCodeAt(0), 0xfeff, '엑셀이 한글을 읽도록 BOM 을 둔다');
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil""\)"/);
  assert.equal(csv.split('\r\n').length, 3);
});

test('보고서 모형은 점수와 KWCAG 표를 싣고, 일부만 마친 검사에는 점수를 붙이지 않는다', () => {
  const model = reportModel(report());
  assert.equal(model.score.score, countsOf(report()).score.score);
  assert.match(model.summary[0], /통과율이며 접근성 준수 여부를 뜻하지 않습니다/);
  const kwcag = model.sections.find((s) => s.title.startsWith('KWCAG'));
  assert.equal(kwcag.table.rows.length, 33);
  assert.match(kwcag.lines[0], /인증 심사의 판정이 아닙니다/);
  const alt = kwcag.table.rows.find((row) => row[0] === '5.1.1');
  assert.equal(alt[3], '기준 미달 1건');
  assert.equal(kwcag.table.rows.find((row) => row[0] === '5.3.2')[3], '사람이 확인', '자동 검사가 닿지 않는 항목은 통과로 적지 않는다');
  const partial = reportModel(report({ status: 'partial', checks: { contrast: true, axe: false }, axe: null }));
  assert.equal(partial.score.score, null);
  assert.match(partial.summary[0], /점수를 매기지 않았습니다/);
  assert.equal(partial.sections.find((s) => s.title.startsWith('KWCAG')).table.rows.find((row) => row[0] === '7.3.2')[3], '검사하지 않음');
});

test('변경 기록: 맨 위가 엔진 버전과 같고, 모양이 틀리거나 순서가 뒤집히거나 같은 날 버전을 두 번 올린 기록은 빌드를 멈춘다', async () => {
  const read = async (path) => JSON.parse(await readFile(new URL(`../../${path}`, import.meta.url), 'utf8'));
  const changes = await read('frontend-vanilla-js/changelog/changes.json');
  assert.equal(changes[0].version, (await read('project/engine-typescript/core/package.json')).version);
  const item = { id: 'change-0123456789', area: 'score', brief: '짧은 설명', text: 'a & b' };
  const entry = { version: '1.0.0', date: '2026-01-02', title: '제목', kind: '종류', summary: '<b>요약</b>', items: [item] };
  const html = renderChanges([entry]);
  assert.match(html, /&lt;b&gt;요약&lt;\/b&gt;/);
  assert.match(html, /a &amp; b/);
  assert.match(html, /id="v-1-0-0"/, '버전마다 예전과 같은 주소를 갖는다');
  assert.match(html, /id="change-0123456789"[^>]*data-area="score"/);
  assert.throws(() => checkChanges([]));
  assert.throws(() => checkChanges([{ ...entry, version: '1.0' }]));
  assert.throws(() => checkChanges([{ ...entry, items: [] }]));
  // 요약이 없거나, 분야가 여섯 개 밖이거나, 항목 주소가 겹치면 멈춘다
  assert.throws(() => checkChanges([{ ...entry, summary: '' }]));
  assert.throws(() => checkChanges([{ ...entry, items: [{ ...item, area: 'etc' }] }]));
  assert.throws(() => checkChanges([{ ...entry, items: [item, { ...item }] }]));
  assert.throws(() => checkChanges([{ ...entry, items: [{ ...item, id: 'change-1' }] }]));
  const older = { ...entry, date: '2026-01-01', items: [{ ...item, id: 'change-aaaaaaaaaa' }] };
  const newer = { ...older, version: '1.1.0', date: '2026-01-02', items: [{ ...item, id: 'change-bbbbbbbbbb' }] };
  assert.doesNotThrow(() => checkChanges([newer, older]));
  assert.throws(() => checkChanges([older, newer]), /새 기록이 위에/);
  // 버전은 날짜당 한 번만 올린다. 같은 날짜나 같은 버전의 기록이 둘이면 멈춘다
  assert.throws(() => checkChanges([{ ...newer, version: '1.2.0' }, newer, older]), /날짜당 한 번/);
  assert.throws(() => checkChanges([newer, { ...older, version: '1.1.0' }]), /기록이 둘/);
  assert.equal(new Set(changes.map((entry) => entry.date)).size, changes.length);
  const built = await readFile(new URL('../../dist/site/changelog/index.html', import.meta.url), 'utf8');
  assert.equal(/<!-- @/.test(built), false);
  assert.ok(built.includes(`<strong>${changes[0].version}</strong>`));
  // 세부 변경은 날짜별 화면에 한 번씩만 실린다
  const total = changes.reduce((sum, each) => sum + each.items.length, 0);
  assert.equal((built.match(/<li id="change-/g) || []).length, total);
  assert.equal(new Set(changes.flatMap((each) => each.items.map((one) => one.id))).size, total);
});

// ── 검사 프레임에서 도는 수집기 ─────────────────────────────────────────────
const browser = await launchBrowser();
test.after(() => browser.close());

const collect = async (markup, collector, arg) => {
  const page = await browser.newPage();
  try {
    await page.setContent(markup);
    const doc = await page.evaluateHandle(() => document);
    // 검사 프레임과 같이 함수를 글자로 넘겨 단독으로 실행한다
    return await page.evaluate(([source, d, a]) => new Function('return ' + source)()(d, a), [portable(collector), doc, arg]);
  } finally {
    await page.close();
  }
};

test('터치 대상: 한 변이 44px 인 것은 지나가고 43.5px 인 것은 모은다. 24px 기준과 따로 센다', async () => {
  const markup = `<style>button { display:block; padding:0; border:0; width:44px; height:44px }</style>
    <button>기준 크기</button><button style="height:43.5px">조금 낮음</button><button style="width:30px">좁음</button><button style="width:20px;height:20px">아주 작음</button>`;
  const touch = await collect(markup, collectSmallTargets, 44);
  assert.equal(touch.title, '44px 미만 터치 영역 후보');
  assert.deepEqual(touch.items.map((row) => row.label), ['조금 낮음', '좁음', '아주 작음']);
  assert.match(touch.items[0].detail, /44 × 43\.5 CSS px/);
  const small = await collect(markup, collectSmallTargets);
  assert.deepEqual(small.items.map((row) => row.label), ['아주 작음'], '기본 기준은 24px 그대로다');
});

test('읽기 순서: 숨긴 것과 장식 이미지를 건너뛰고 역할과 이름을 문서 순서대로 옮긴다', async () => {
  const got = await collect(`<header><a href="/">홈</a></header>
    <main><h1>공지</h1><p>본문 글</p><img src="a.png" alt="행사 포스터"><img src="b.png" alt=""><img src="c.png">
    <p hidden>숨긴 글</p><p aria-hidden="true">읽지 않는 글</p><p style="display:none">안 보이는 글</p>
    <button aria-label="닫기">×</button><label>이름 <input type="text"></label><input type="checkbox" aria-label="동의">
    <details><summary>더 보기</summary><p>접힌 글</p></details></main>`, collectReadingOrder);
  const text = got.items.map((row) => `${row.label} ${row.detail}`).join('\n');
  for (const read of ['홈', '공지', '본문 글', '행사 포스터', '닫기', '이름', '동의', '더 보기']) assert.ok(text.includes(read), read);
  for (const skipped of ['숨긴 글', '읽지 않는 글', '안 보이는 글', '접힌 글']) assert.equal(text.includes(skipped), false, skipped);
  assert.ok(text.indexOf('홈') < text.indexOf('공지') && text.indexOf('공지') < text.indexOf('본문 글') && text.indexOf('본문 글') < text.indexOf('닫기'), '문서 순서대로');
  assert.match(text, /제목/);
  assert.match(text, /대체 텍스트 없음|이름 없음|확인 필요/, '대체 텍스트가 없는 이미지는 그렇게 알린다');
  assert.equal(got.items.every((row) => typeof row.selector === 'string' && row.selector.startsWith('body')), true);
});

test('대체 텍스트 품질: 파일 이름 · 뜻 없는 낱말 · 군말 · 150자를 넘는 값을 모으고, 150자까지와 빈 값은 지나간다', async () => {
  const got = await collect(`<img src="a.png" alt="IMG_2031.jpg"><img src="b.png" alt="이미지"><img src="j.png" alt="★ 01 ★"><img src="k.png" alt="한글만 적은 설명"><img src="c.png" alt="행사 포스터 이미지">
    <img src="d.png" alt="${'가'.repeat(150)}"><img src="e.png" alt="${'나'.repeat(151)}">
    <img src="f.png" alt=""><img src="g.png"><img src="h.png" alt="2026년 봄 행사 안내 포스터">
    <a href="/x"><img src="i.png" alt="logo"></a>`, collectAltQuality);
  const labels = got.items.map((row) => row.label).join('\n');
  assert.ok(labels.includes('IMG_2031.jpg'));
  assert.ok(labels.includes('이미지'));
  assert.ok(labels.includes('logo'));
  assert.ok(got.items.some((row) => row.label.startsWith('나')), '151자는 모은다');
  assert.equal(got.items.some((row) => row.label.startsWith('가')), false, '150자까지는 걸지 않는다');
  assert.equal(labels.includes('2026년 봄 행사 안내 포스터'), false);
  assert.equal(got.total, got.items.length);
  assert.ok(labels.includes('★ 01 ★'), '글자가 하나도 없는 값은 모은다');
  assert.equal(labels.includes('한글만 적은 설명'), false, '한글만 적은 값을 기호로 보지 않는다');
  assert.deepEqual(got.items.map((row) => row.label.slice(0, 6)), ['IMG_20', '이미지', '★ 01 ★', '행사 포스터', '나나나나나나', 'logo'], '빈 값과 없는 값은 이 목록의 대상이 아니다');
});
