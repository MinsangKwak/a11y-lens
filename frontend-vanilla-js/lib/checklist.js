'use strict';
import { t, locale } from './i18n.js';
// 수동 점검표. 자동 검사가 못 잡아 사람이 확인해야 하는 항목과 그 기록을 다룬다

export const ITEMS = [
  {
    id: 'keyboard', title: t('키보드만으로 모든 기능을 쓸 수 있다'),
    steps: [t('마우스 없이 Tab과 Shift+Tab으로 메뉴, 본문 링크, 양식까지 앞뒤로 이동합니다.'), t('Enter 또는 스페이스로 버튼을 실행하고 탭·라디오 묶음은 방향키로 선택합니다.')],
    expected: t('주요 작업을 끝까지 마칠 수 있고, 어느 컨트롤에서도 다음 항목과 이전 항목으로 빠져나올 수 있습니다.'),
  },
  {
    id: 'focus-visible', title: t('초점이 눈에 보이고 순서가 화면 순서와 맞다'),
    steps: [t('페이지 처음부터 Tab을 누르며 초점 표시를 따라갑니다.'), t('스크롤한 뒤 고정 헤더·하단 바 주변에서 Shift+Tab으로 되돌아갑니다.')],
    expected: t('현재 초점이 배경과 구분되고 고정 영역에 완전히 가려지지 않습니다. 이동 순서가 읽거나 작업하는 순서와 맞습니다.'),
  },
  {
    id: 'focus-return', title: t('레이어를 열면 초점이 안으로 가고, 닫으면 연 버튼으로 돌아온다'),
    steps: [t('키보드로 모달 대화상자를 열고 Tab과 Shift+Tab으로 안의 항목을 순회합니다.'), t('닫기 버튼과 제공되는 Esc 동작을 각각 시험합니다.')],
    expected: t('모달이 열리면 초점이 안으로 이동하고 뒤의 페이지로 새지 않습니다. 닫으면 연 버튼이나 이어서 작업할 위치로 돌아옵니다.'),
  },
  {
    id: 'alt-meaning', title: t('대체 텍스트가 이미지의 뜻을 전한다'),
    steps: [t('정보 이미지, 장식 이미지, 이미지로만 된 링크를 하나씩 고릅니다.'), t('스크린리더로 이미지 주변 문장까지 듣고 화면을 본 사람이 받는 정보와 비교합니다.')],
    expected: t('정보 이미지의 뜻과 링크의 목적을 알 수 있습니다. 장식 이미지는 건너뛰고 주변 문장을 중복해서 읽지 않습니다.'),
  },
  {
    id: 'live', title: t('바뀐 내용이 스크린리더에 전달된다'),
    steps: [t('스크린리더를 켜고 검색어를 입력하거나 저장 버튼을 실행합니다.'), t('초점을 그대로 두고 결과 개수, 로딩 완료, 저장 성공 등 화면의 상태 변화를 듣습니다.')],
    expected: t('다음 행동에 필요한 결과를 들을 수 있고 같은 메시지가 반복해서 작업을 끊지 않습니다.'),
  },
  {
    id: 'zoom', title: t('200% 로 확대해도 내용이 잘리거나 겹치지 않는다'),
    steps: [t('데스크톱 브라우저에서 확대율을 200%로 설정합니다.'), t('긴 메뉴, 폼 오류, 대화상자를 열고 모든 텍스트를 읽고 입력·제출해 봅니다.')],
    expected: t('글자가 겹치거나 잘리지 않고 입력 안내와 실행 버튼을 계속 사용할 수 있습니다.'),
  },
  {
    id: 'on-image', title: t('그림 · 그라데이션 위 글자가 실제 화면에서 읽힌다'),
    steps: [t('자동 검사에서 바탕을 판단하지 못한 위치를 실제 화면에서 엽니다.'), t('배너의 밝은 장면과 어두운 장면에서 글자와 바로 뒤 바탕색을 비교합니다.')],
    expected: t('배경이 달라져도 글자를 읽을 수 있습니다. 배경색을 확정할 수 없다면 해당 장면을 메모하고 측정 근거를 남깁니다.'),
  },
  {
    id: 'color-only', title: t('색만으로 정보를 구분하지 않는다'),
    steps: [t('오류, 선택된 탭, 그래프 범례처럼 색이 달라지는 곳을 고릅니다.'), t('색을 가리거나 화면을 회색조로 보고 항목의 의미를 구분해 봅니다.')],
    expected: t('문구, 아이콘 모양, 선 무늬 등으로 상태와 범례를 구분할 수 있습니다.'),
  },
  {
    id: 'error-help', title: t('입력 오류를 글로 알리고 고치는 방법을 안내한다'),
    steps: [t('필수 입력을 비우거나 형식을 틀리게 입력한 뒤 제출합니다.'), t('키보드와 스크린리더로 오류가 난 칸을 찾아 고친 뒤 다시 제출합니다.')],
    expected: t('어느 항목에 어떤 문제가 있는지 알 수 있고 수정할 수 있습니다. 오류가 없는 입력값은 유지됩니다.'),
  },
  {
    id: 'timing', title: t('자동으로 움직이는 내용과 시간 제한을 멈출 수 있다'),
    steps: [t('자동 전환되는 배너·영상에서 일시정지를 찾고 키보드로 실행합니다.'), t('이용 시간 제한이 있는 과정이라면 만료 안내와 연장 수단도 확인합니다.')],
    expected: t('자동 전환을 멈춘 뒤 내용을 읽을 수 있고 연장 가능한 제한에는 시간이 끝나기 전에 조작할 수 있는 안내가 있습니다.'),
  },
  {
    id: 'reflow', title: t('좁은 화면에서도 본문과 주요 기능이 이어진다'),
    steps: [t('브라우저의 반응형 보기에서 너비를 320 CSS 픽셀로 맞춥니다.'), t('본문을 읽고 메뉴를 열고 폼의 마지막 버튼까지 이동합니다. 표나 지도는 해당 영역만 따로 확인합니다.')],
    expected: t('일반 본문과 양식을 페이지 전체에서 좌우로 왕복하지 않고 쓸 수 있습니다. 표나 지도 같은 영역의 가로 스크롤이 페이지 전체로 퍼지지 않습니다.'),
  },
  {
    id: 'motion-preference', title: t('동작 줄이기 설정에서 불필요한 움직임을 줄인다'),
    steps: [t('운영체제에서 동작 줄이기를 켜거나 개발자 도구에서 prefers-reduced-motion을 reduce로 설정합니다.'), t('페이지 전환, 화면 스크롤, 대화상자 열기를 평소와 비교합니다.')],
    expected: t('큰 확대·이동 효과를 줄여도 진행 중인 작업과 도착한 위치를 알 수 있고 기능을 끝까지 쓸 수 있습니다.'),
  },
  {
    id: 'form-label', title: t('입력 이름과 작성 조건을 입력 전후에 알 수 있다'),
    steps: [t('양식에서 비어 있는 필드와 같은 이름이 반복되는 선택지를 찾습니다.'), t('스크린리더로 각 필드에 이동해 필수 여부와 형식을 듣고 값을 입력해 봅니다.')],
    expected: t('어떤 값을 어느 형식으로 적을지 알 수 있고 입력을 시작해도 이름과 필요한 안내를 다시 확인할 수 있습니다.'),
  },
  {
    id: 'headings', title: t('제목과 탐색 영역으로 필요한 본문을 찾을 수 있다'),
    steps: [t('스크린리더의 제목 목록과 영역 목록을 엽니다.'), t('주요 제목 또는 본문 영역을 선택해 도착한 위치와 실제 내용을 확인합니다.')],
    expected: t('제목이 각 구역의 내용을 설명하며 반복 메뉴를 건너뛰고 원하는 본문으로 이동할 수 있습니다.'),
  },
  {
    id: 'widget-state', title: t('컨트롤의 이름과 열림·선택 상태가 전달된다'),
    steps: [t('아이콘 버튼, 접기·펼치기, 탭 중 화면에서 사용하는 요소를 고릅니다.'), t('초점을 놓고 안내를 들은 뒤 실행해서 바뀐 상태와 화면을 비교합니다.')],
    expected: t('이름으로 동작을 구분할 수 있고 열림·닫힘, 선택 여부가 실제 화면과 일치합니다.'),
  },
  {
    id: 'captions', title: t('영상의 음성 정보가 자막으로도 전달된다'),
    steps: [t('말이나 중요한 소리가 있는 영상을 음소거하고 자막을 켭니다.'), t('대사, 화자 전환, 동작을 알려 주는 소리가 나오는 장면을 확인합니다.')],
    expected: t('음소거 상태에서도 누가 무엇을 말했는지와 중요한 소리를 자막으로 이해할 수 있고 자막의 시점이 장면과 맞습니다.'),
  },
].map((item) => ({ ...item, how: item.steps.join(' ') }));

// 판정 값은 저장되는 값이라 언어와 상관없이 그대로 둔다. 화면에는 STATE_WORDS 로 옮겨 보여 준다
export const STATES = ['미확인', '통과', '문제 있음', '해당 없음'];
export const STATE_WORDS = { 미확인: t('미확인'), 통과: t('통과'), '문제 있음': t('문제 있음'), '해당 없음': t('해당 없음') };
const NOTE_MAX = 500;

export const initial = () => ({ target: '', entries: Object.fromEntries(ITEMS.map((i) => [i.id, { state: '미확인', note: '' }])) });

// 저장된 값은 항목이 바뀌기 전 버전일 수 있다. 지금 항목에 맞는 것만 살린다
export const restore = (saved) => {
  const data = initial();
  if (!saved || typeof saved !== 'object') return data;
  if (typeof saved.target === 'string') data.target = saved.target.slice(0, 200);
  for (const item of ITEMS) {
    const e = saved.entries?.[item.id];
    if (!e) continue;
    if (STATES.includes(e.state)) data.entries[item.id].state = e.state;
    if (typeof e.note === 'string') data.entries[item.id].note = e.note.slice(0, NOTE_MAX);
  }
  return data;
};

// 해당 없음은 확인한 것으로 세되 통과율의 분모에서는 뺀다 — 없는 기능을 통과로 세면 숫자가 부푼다
export const summarize = (data) => {
  const states = ITEMS.map((i) => data.entries[i.id].state);
  const count = (s) => states.filter((x) => x === s).length;
  const pass = count('통과');
  const problem = count('문제 있음');
  const judged = pass + problem;
  return { total: ITEMS.length, pending: count('미확인'), pass, problem, skipped: count('해당 없음'), rate: judged ? Math.round((100 * pass) / judged) : null };
};

// 수정 요청서에 붙일 글. 문제 있는 항목을 앞에 두고, 확인하지 않은 항목을 숨기지 않는다
export const toText = (data, when = new Date()) => {
  const s = summarize(data);
  const lines = [t('수동 접근성 점검 결과'), t('대상 · {0}', { 0: data.target.trim() || t('적지 않음') }), t('점검 일시 · {0}', { 0: when.toLocaleString(locale) })];
  lines.push(t('요약 · 통과 {pass} · 문제 있음 {problem} · 해당 없음 {skipped} · 미확인 {pending} (전체 {total})', { pass: s.pass, problem: s.problem, skipped: s.skipped, pending: s.pending, total: s.total }));
  const block = (state, label) => {
    const rows = ITEMS.filter((i) => data.entries[i.id].state === state);
    if (!rows.length) return;
    lines.push(`[${label}]\n` + rows.map((i, n) => `${n + 1}. ${i.title}${data.entries[i.id].note.trim() ? `\n   ${data.entries[i.id].note.trim()}` : ''}`).join('\n'));
  };
  block('문제 있음', t('문제 있음'));
  block('미확인', t('아직 확인하지 않음'));
  block('통과', t('통과'));
  block('해당 없음', t('해당 없음'));
  lines.push(t('이 점검은 사람이 직접 확인한 기록입니다. 자동 검사 결과와 함께 봐야 하며, 웹접근성 품질인증 심사를 대신하지 않습니다.'));
  return lines.join('\n\n');
};

// 점검자가 입력한 문구를 마크다운의 제목, HTML, 링크로 해석하지 않게 한다.
const markdownText = (text) => text.replace(/[\\`*_{}[\]()<>#+.!|~-]/g, '\\$&');

export const toMarkdown = (data, when = new Date()) => {
  const s = summarize(data);
  const lines = [
    t('# 수동 접근성 점검 결과'),
    t('점검 대상 · {0}', { 0: markdownText(data.target.trim() || t('적지 않음')) }),
    t('점검 일시 · {0}', { 0: when.toLocaleString(locale) }),
    t('확인 {0} / {total}개 · 통과 {pass} · 문제 있음 {problem} · 해당 없음 {skipped} · 미확인 {pending}', { 0: s.total - s.pending, total: s.total, pass: s.pass, problem: s.problem, skipped: s.skipped, pending: s.pending }),
  ];
  for (const state of ['문제 있음', '미확인', '통과', '해당 없음']) {
    const items = ITEMS.filter((item) => data.entries[item.id].state === state);
    if (!items.length) continue;
    lines.push(t('## {state} ({length}개)', { state: STATE_WORDS[state], length: items.length }));
    for (const item of items) {
      let row = `- ${item.title}`;
      const note = data.entries[item.id].note.trim();
      if (note) row += t('\n  - 메모 · {0}', { 0: markdownText(note).replace(/\r?\n/g, '  \n    ') });
      lines.push(row);
    }
  }
  lines.push(t('점검자가 직접 확인한 항목과 메모를 기록한 결과입니다.'));
  return lines.join('\n\n') + '\n';
};
