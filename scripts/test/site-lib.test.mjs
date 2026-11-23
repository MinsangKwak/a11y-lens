'use strict';
// site-lib.test.mjs — 웹 체험판의 집계 · 분석 규칙. 화면 없이 경계만 본다.
// 새 판정 규칙마다 기준선 바로 위 · 바로 아래를 한 쌍 둔다(지침 6장)

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { scanSources, pickFiles, SAMPLE_SOURCES, LIMITS } from '../../site/lib/code-scan.js';
import { comparePixels, sameAspect, fitSize, percentText, checklistRate, TOLERANCE } from '../../site/lib/image-compare.js';
import { restore, boxFrom, summarize, withQuestion, withBox, withPoint, inside, MAX_POINTS, MIN_SIDE, initial } from '../../site/lib/first-click.js';

// ── 첫클릭 ──────────────────────────────────────────────────────────────────
test('목표 안과 밖을 한 번씩 고르면 선택률은 50%', () => {
  let d = initial();
  d = withPoint(d, [0.7, 0.65]);
  d = withPoint(d, [0.1, 0.1]);
  assert.deepEqual(summarize(d), { total: 2, hits: 1, rate: 50 });
});

test('목표 경계선 위는 안으로, 바로 바깥은 밖으로 센다', () => {
  const box = [0.2, 0.2, 0.4, 0.4];
  assert.equal(inside(box, [0.4, 0.4]), true);
  assert.equal(inside(box, [0.4001, 0.4]), false);
});

test('목표 영역은 1.5% 이상이어야 한다', () => {
  assert.ok(boxFrom([0.5, 0.5], [0.5 + MIN_SIDE, 0.5 + MIN_SIDE]), '딱 1.5% 는 받는다');
  assert.equal(boxFrom([0.5, 0.5], [0.5 + MIN_SIDE - 0.001, 0.6]), null, '그보다 좁으면 받지 않는다');
  assert.deepEqual(boxFrom([0.6, 0.6], [0.2, 0.3]), [0.2, 0.3, 0.6, 0.6], '어느 모서리부터 찍어도 같다');
});

test('질문이나 목표를 바꾸면 이전 선택을 비운다', () => {
  const d = withPoint(initial(), [0.7, 0.65]);
  assert.equal(withQuestion(d, d.question).points.length, 1, '같은 질문이면 그대로 둔다');
  assert.equal(withQuestion(d, '다른 질문').points.length, 0);
  assert.equal(withBox(d, [0.1, 0.1, 0.3, 0.3]).points.length, 0);
});

test('선택은 최근 100개만 남긴다', () => {
  let d = initial();
  for (let i = 0; i < MAX_POINTS + 5; i++) d = withPoint(d, [i / 200, 0.5]);
  assert.equal(d.points.length, MAX_POINTS);
  assert.equal(d.points[0][0], 5 / 200, '오래된 것부터 버린다');
});

test('손상된 저장값은 처음 상태로 돌린다', () => {
  assert.deepEqual(restore(null), initial());
  assert.deepEqual(restore({ question: 'q', box: [0.5, 0.5, 0.4, 0.6], points: [] }), initial(), '뒤집힌 영역');
  const kept = restore({ question: 'q', box: [0.1, 0.1, 0.3, 0.3], points: [[0.2, 0.2], [2, 0.5], 'x'] });
  assert.deepEqual(kept.points, [[0.2, 0.2]], '범위 밖 좌표는 버린다');
});

// ── 코드 레퍼런스 ───────────────────────────────────────────────────────────
test('예제에서 btn_primary 는 세 파일의 버튼형 요소에 나온다', () => {
  const r = scanSources(SAMPLE_SOURCES);
  const primary = r.classes.find((c) => c.name === 'btn_primary');
  assert.equal(primary.count, 3);
  assert.equal(primary.files, 3);
  assert.equal(r.buttonCount, 6);
});

test('팝업은 새 창 요청과 레이어 후보로 나누고 원문 행을 남긴다', () => {
  const r = scanSources(SAMPLE_SOURCES);
  const by = Object.fromEntries(r.popups.map((p) => [p.name, p]));
  assert.equal(by['윈도우 팝업 요청'].hits[0].line, 2);
  assert.equal(by['레이어 열기 후보 · showModal'].hits[0].path, 'html/account/confirm.html');
  assert.equal(by['레이어 대화상자 마크업'].hits[0].line, 2);
  assert.equal(by['커스텀 레이어 표시 후보'].hits[0].line, 6);
  assert.equal(by['커스텀 레이어 마크업 후보'].count, 1);
});

test('주석 · 문자열 안의 호출은 세지 않는다', () => {
  const r = scanSources([{ path: 'a.js', content: '// window.open("/x")\nconst s = "window.open(1)";\n/* $(".modal").show() */\nwindow.open(url, "_self");' }]);
  assert.deepEqual(r.popups.map((p) => [p.name, p.count, p.hits[0].line]), [['기존 창 이동 · window.open', 1, 4]]);
});

test('window.open 은 대상과 창 옵션으로 가른다', () => {
  const kinds = (code) => scanSources([{ path: 'a.js', content: code }]).popups.map((p) => p.name);
  assert.deepEqual(kinds('window.open("/a", "w", "width=400")'), ['윈도우 팝업 요청']);
  assert.deepEqual(kinds('window.open("/a", "_blank")'), ['창·탭 열기 요청']);
  assert.deepEqual(kinds('window.open("/a", name)'), ['대상 확인 필요 · window.open']);
});

test('레이어를 드러내는 addClass 는 여는 이름일 때만 센다', () => {
  const kinds = (code) => scanSources([{ path: 'a.js', content: code }]).popups.map((p) => p.name);
  assert.deepEqual(kinds('$(".layer_pop").addClass("on")'), ['커스텀 레이어 표시 후보']);
  assert.deepEqual(kinds('$(".layer_pop").addClass("dim")'), []);
  assert.deepEqual(kinds('$(".notice").fadeIn()'), [], '레이어 이름이 아니면 세지 않는다');
});

test('스크립트 본문 안의 태그 글자는 마크업으로 읽지 않는다', () => {
  const r = scanSources([{ path: 'a.html', content: '<script>const t = "<button class=\\"btn_x\\">";</script>\n<button class="btn_y">y</button>' }]);
  assert.deepEqual(r.classes.map((c) => c.name), ['btn_y']);
});

test('인라인 이벤트의 문자 참조를 풀어서 읽는다', () => {
  const r = scanSources([{ path: 'a.html', content: '<button onclick="window.open(&quot;/t&quot;, &quot;t&quot;, &quot;width=1&quot;)">t</button>' }]);
  assert.deepEqual(r.popups.map((p) => p.name), ['윈도우 팝업 요청']);
});

test('파일 고르기: 지원 형식만, 빌드 산출물 폴더는 건너뛴다', () => {
  const r = pickFiles([
    { name: 'a.html', path: 'p/a.html', size: 10 },
    { name: 'b.css', path: 'p/b.css', size: 10 },
    { name: 'c.js', path: 'p/node_modules/x/c.js', size: 10 },
    { name: 'd.mjs', path: 'p/dist/d.mjs', size: 10 },
  ]);
  assert.deepEqual(r.files.map((f) => f.name), ['a.html']);
  assert.equal(r.skipped, 3);
});

test('파일 고르기: 개수 · 크기 한도의 바로 위와 아래', () => {
  const many = (n, size = 1) => Array.from({ length: n }, (_, i) => ({ name: `${i}.js`, path: `${i}.js`, size }));
  assert.ok(pickFiles(many(LIMITS.files)).files);
  assert.ok(pickFiles(many(LIMITS.files + 1)).error);
  assert.ok(pickFiles(many(1, LIMITS.perFile)).files);
  assert.ok(pickFiles(many(1, LIMITS.perFile + 1)).error);
  assert.ok(pickFiles(many(4, LIMITS.total / 4)).files);
  assert.ok(pickFiles(many(5, LIMITS.total / 4)).error);
});

// ── 시안 비교 ───────────────────────────────────────────────────────────────
const solid = (n, rgb) => {
  const a = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < a.length; i += 4) a.set([...rgb, 255], i);
  return a;
};

test('같은 이미지는 100%, 차이 0', () => {
  const a = solid(4, [10, 20, 30]);
  const r = comparePixels(a, a.slice());
  assert.equal(r.changed, 0);
  assert.equal(percentText(r), '100.0%');
});

test('채널 차이 16 은 같은 픽셀, 17 은 다른 픽셀', () => {
  assert.equal(comparePixels(solid(1, [100, 100, 100]), solid(1, [100 + TOLERANCE, 100, 100])).changed, 0);
  assert.equal(comparePixels(solid(1, [100, 100, 100]), solid(1, [100, 100, 100 + TOLERANCE + 1])).changed, 1);
});

test('거의 같아도 다른 픽셀이 있으면 100% 로 보이지 않는다', () => {
  const a = solid(10000, [0, 0, 0]);
  const b = a.slice();
  b[0] = 255;
  assert.equal(percentText(comparePixels(a, b)), '99.9% 이상(일부 다름)');
});

test('가로세로 비율이 다르면 대조하지 않는다', () => {
  assert.equal(sameAspect(1440, 900, 720, 450), true);
  assert.equal(sameAspect(1440, 900, 721, 450), true, '반올림 1px 은 같은 비율로 본다');
  assert.equal(sameAspect(1440, 900, 720, 400), false);
});

test('긴 변을 800px 로 줄이고 작은 이미지는 키우지 않는다', () => {
  assert.deepEqual(fitSize(1600, 900), { width: 800, height: 450 });
  assert.deepEqual(fitSize(400, 300), { width: 400, height: 300 });
});

test('점검표 일치율은 판정한 항목만 분모로 센다', () => {
  assert.equal(checklistRate(['미확인', '미확인']), null);
  assert.equal(checklistRate(['일치', '차이 있음', '미확인', '미확인']), 50);
});
