'use strict';
// site-lib.test.mjs — 웹 체험판의 집계 · 분석 규칙. 화면 없이 경계만 본다.
// 새 판정 규칙마다 기준선 바로 위 · 바로 아래를 한 쌍 둔다(지침 6장)

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { scanSources, pickFiles, sizeText, isSkippedDir, SAMPLE_SOURCES, LIMITS } from '../../site/lib/code-scan.js';
import { listZip, readEntry, ZipError } from '../../site/lib/zip.js';
import { makeZip } from './make-zip.mjs';
import { pagesOf, baseOf, findSheet, sourceNotes } from '../../site/lib/zip-site.js';
import { comparePixels, sameAspect, fitSize, percentText, checklistRate, TOLERANCE } from '../../site/lib/image-compare.js';
import { normalizeColor, toHash, fromHash, shownRatio } from '../../site/lib/contrast-tool.js';
import * as checklist from '../../site/lib/checklist.js';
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

test('파일 고르기: 한도를 넘어도 사용량을 함께 돌려준다', () => {
  const over = pickFiles(Array.from({ length: LIMITS.files + 1 }, (_, i) => ({ name: `${i}.js`, path: `${i}.js`, size: 3 })));
  assert.ok(over.error);
  assert.equal(over.count, LIMITS.files + 1);
  assert.equal(over.bytes, (LIMITS.files + 1) * 3);
  const ok = pickFiles([{ name: 'a.js', path: 'a.js', size: 5 }, { name: 'b.png', path: 'b.png', size: 9 }]);
  assert.deepEqual([ok.count, ok.bytes, ok.skipped], [1, 5, 1]);
});

test('용량 표시: 한도를 넘은 값이 한도와 같은 숫자로 보이지 않는다', () => {
  assert.equal(sizeText(999), '999B');
  assert.equal(sizeText(1000), '1KB');
  assert.equal(sizeText(LIMITS.total), '8MB');
  assert.equal(sizeText(LIMITS.total + 1), '8.1MB');
  assert.equal(sizeText(LIMITS.perFile), '2MB');
});

test('폴더 훑기: 빌드 산출물 폴더에는 들어가지 않는다', () => {
  assert.equal(isSkippedDir('node_modules'), true);
  assert.equal(isSkippedDir('.git'), true);
  assert.equal(isSkippedDir('src'), false);
  assert.equal(isSkippedDir('distribution'), false);
});

// ── ZIP ─────────────────────────────────────────────────────────────────────
const text = (bytes) => new TextDecoder().decode(bytes);

test('ZIP: 압축한 항목과 그대로 담은 항목을 풀고, 폴더 · macOS 자원 파일은 목록에서 뺀다', async () => {
  const zip = makeZip([
    { path: 'p/', content: '', store: true },
    { path: 'p/a.html', content: '<button class="btn">확인</button>'.repeat(50) },
    { path: 'p/b.js', content: 'open()', store: true },
    { path: '__MACOSX/p/._a.html', content: 'x' },
    { path: 'p/.DS_Store', content: 'x' },
  ]);
  const entries = listZip(zip);
  assert.deepEqual(entries.map((e) => [e.path, e.name]), [['p/a.html', 'a.html'], ['p/b.js', 'b.js']]);
  assert.equal(text(await readEntry(zip, entries[0])), '<button class="btn">확인</button>'.repeat(50));
  assert.equal(text(await readEntry(zip, entries[1])), 'open()');
});

test('ZIP: UTF-8 표시가 없는 EUC-KR 이름을 읽는다', () => {
  // "가.js" 의 EUC-KR 바이트
  const zip = makeZip([{ path: Buffer.from([0xb0, 0xa1, 0x2e, 0x6a, 0x73]), content: 'x', flags: 0 }]);
  assert.equal(listZip(zip)[0].path, '가.js');
});

test('ZIP: 선언한 크기까지는 풀고, 그보다 크게 풀리면 멈춘다', async () => {
  const body = 'a'.repeat(1000);
  const exact = makeZip([{ path: 'a.js', content: body }]);
  assert.equal((await readEntry(exact, listZip(exact)[0])).length, 1000);
  const lying = makeZip([{ path: 'a.js', content: body, declared: 999 }]);
  await assert.rejects(readEntry(lying, listZip(lying)[0]), ZipError);
});

test('ZIP: ZIP 이 아닌 파일 · 암호가 걸린 항목은 이유를 대고 거절한다', async () => {
  assert.throws(() => listZip(new TextEncoder().encode('<html></html> 이것은 ZIP 이 아니다')), ZipError);
  assert.throws(() => listZip(new Uint8Array(4)), ZipError);
  const locked = makeZip([{ path: 'a.js', content: 'x', flags: 0x801 }]);
  await assert.rejects(readEntry(locked, listZip(locked)[0]), /암호/);
});

// ── ZIP 으로 받은 사이트 ─────────────────────────────────────────────────────
const entry = (path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) });

test('ZIP 사이트: 화면은 얕은 폴더 · index 먼저 고르고 빌드 산출물 폴더는 뺀다', () => {
  const { pages, more } = pagesOf(['p/sub/a.html', 'p/b.htm', 'p/index.html', 'p/node_modules/x/c.html', 'p/dist/d.html', 'p/s.css'].map(entry));
  assert.deepEqual(pages.map((p) => p.path), ['p/index.html', 'p/b.htm', 'p/sub/a.html']);
  assert.equal(more, 0);
});

test('ZIP 사이트: 화면 수 한도의 바로 위와 아래', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => entry(`p/${String(i).padStart(3, '0')}.html`));
  assert.deepEqual([pagesOf(many(LIMITS.pages)).pages.length, pagesOf(many(LIMITS.pages)).more], [LIMITS.pages, 0]);
  assert.deepEqual([pagesOf(many(LIMITS.pages + 1)).pages.length, pagesOf(many(LIMITS.pages + 1)).more], [LIMITS.pages, 1]);
});

test('ZIP 사이트: 스타일시트는 상대 경로 · 뿌리 경로로 찾고 바깥 주소는 찾지 않는다', () => {
  const byPath = new Map([['p/css/main.css', 'main'], ['p/한글 폴더/a.css', 'ko']]);
  const resolve = (href, page) => new URL(href, baseOf(page)).href;
  assert.equal(findSheet(byPath, resolve('css/main.css?v=3', 'p/index.html'), 'p/index.html'), 'main');
  assert.equal(findSheet(byPath, resolve('../css/main.css', 'p/sub/a.html'), 'p/sub/a.html'), 'main');
  // 폴더째 압축하면 "/css/…" 의 뿌리는 그 폴더다
  assert.equal(findSheet(byPath, resolve('/css/main.css', 'p/sub/a.html'), 'p/sub/a.html'), 'main');
  assert.equal(findSheet(byPath, resolve('a.css', 'p/한글 폴더/b.html'), 'p/한글 폴더/b.html'), 'ko');
  assert.equal(findSheet(byPath, resolve('css/none.css', 'p/index.html'), 'p/index.html'), null);
  assert.equal(findSheet(byPath, 'https://cdn.example.com/css/main.css', 'p/index.html'), null);
  assert.equal(findSheet(byPath, null, 'p/index.html'), null);
});

test('ZIP 사이트: 반영하지 못한 스타일은 주의로 알리고, 다 반영했으면 알리지 않는다', () => {
  const base = { stylesFound: 2, stylesApplied: 2, imports: 0, scripts: 0, frames: 0 };
  assert.deepEqual(sourceNotes(base), []);
  const missed = sourceNotes({ ...base, stylesApplied: 1 });
  assert.equal(missed.length, 1);
  assert.equal(missed[0].warn, true);
  assert.match(missed[0].text, /2개 중 1개/);
  assert.equal(sourceNotes({ ...base, imports: 1 })[0].warn, true);
  assert.equal(sourceNotes({ ...base, scripts: 3 })[0].warn, false);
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

// ── 명암비 계산 ─────────────────────────────────────────────────────────────
test('사람이 적은 색을 #RRGGBB 로 맞춘다', () => {
  assert.equal(normalizeColor('#abc'), '#AABBCC');
  assert.equal(normalizeColor('767676'), '#767676');
  assert.equal(normalizeColor(' rgb(118, 118, 118) '), '#767676');
  assert.equal(normalizeColor('rgb(256, 0, 0)'), null, '255 를 넘으면 읽지 않는다');
  assert.equal(normalizeColor('rgb(255, 0, 0)'), '#FF0000');
  assert.equal(normalizeColor('gray'), null);
});

test('주소에 실은 색을 그대로 되읽는다', () => {
  assert.deepEqual(fromHash(toHash('#767676', '#FFFFFF')), { fg: '#767676', bg: '#FFFFFF' });
  assert.equal(fromHash('#fg=zzz&bg=fff'), null);
  assert.equal(fromHash(''), null);
});

test('보여 주는 명암비는 반올림하되 미달이 기준에 닿아 보이면 내린다', () => {
  assert.equal(shownRatio(4.478, [4.5]), '4.48', '보고서와 같은 반올림');
  assert.equal(shownRatio(4.499, [4.5]), '4.49', '4.50 으로 보이면 통과처럼 읽힌다');
  assert.equal(shownRatio(4.5, [4.5]), '4.50');
});

// ── 수동 점검표 ─────────────────────────────────────────────────────────────
test('해당 없음은 통과율의 분모에서 뺀다', () => {
  const d = checklist.initial();
  const [a, b, c] = checklist.ITEMS;
  d.entries[a.id].state = '통과';
  d.entries[b.id].state = '문제 있음';
  d.entries[c.id].state = '해당 없음';
  const s = checklist.summarize(d);
  assert.equal(s.rate, 50);
  assert.equal(s.pending, checklist.ITEMS.length - 3);
  assert.equal(checklist.summarize(checklist.initial()).rate, null, '판정 전에는 비율을 내지 않는다');
});

test('결과 글은 문제 있는 항목을 앞에 두고 미확인을 숨기지 않는다', () => {
  const d = checklist.initial();
  d.target = '회원가입';
  d.entries[checklist.ITEMS[1].id] = { state: '문제 있음', note: '닫기 버튼에 초점 표시 없음' };
  const text = checklist.toText(d, new Date(0));
  assert.ok(text.indexOf('[문제 있음]') < text.indexOf('[아직 확인하지 않음]'));
  assert.match(text, /닫기 버튼에 초점 표시 없음/);
  assert.match(text, /미확인 9/);
});

test('저장된 점검표에서 모르는 항목 · 상태는 버린다', () => {
  const id = checklist.ITEMS[0].id;
  const d = checklist.restore({ target: 't', entries: { [id]: { state: '합격', note: 'n' }, gone: { state: '통과', note: '' } } });
  assert.equal(d.entries[id].state, '미확인');
  assert.equal(d.entries[id].note, 'n');
  assert.equal('gone' in d.entries, false);
});
