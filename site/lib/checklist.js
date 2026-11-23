'use strict';
// 수동 점검표. 자동 검사가 못 잡아 사람이 확인해야 하는 항목과 그 기록을 다룬다
// 항목은 README 의 "검사 범위의 한계" 와 같은 목록이다. 지침 항목 번호는 적지 않는다 — 원문을 확인하지 않은 번호는 틀린 근거가 된다

export const ITEMS = [
  { id: 'keyboard', title: '키보드만으로 모든 기능을 쓸 수 있다', how: 'Tab · Shift+Tab · Enter · 스페이스 · 방향키만으로 메뉴, 버튼, 입력, 탭을 끝까지 조작해 봅니다.' },
  { id: 'focus-visible', title: '초점이 눈에 보이고 순서가 화면 순서와 맞다', how: 'Tab 을 누르며 지금 어디에 있는지 항상 보이는지, 화면에 놓인 순서대로 움직이는지 봅니다.' },
  { id: 'focus-return', title: '레이어를 열면 초점이 안으로 가고, 닫으면 연 버튼으로 돌아온다', how: '팝업·모달을 키보드로 열고 닫습니다. Esc 로 닫히는지, 뒤 화면으로 초점이 새지 않는지 봅니다.' },
  { id: 'alt-meaning', title: '대체 텍스트가 이미지의 뜻을 전한다', how: '이미지를 가리고 대체 텍스트만 읽었을 때 같은 정보를 얻는지 봅니다. 장식 이미지는 빈 값이어야 합니다.' },
  { id: 'live', title: '바뀐 내용이 스크린리더에 전달된다', how: '오류 문구, 검색 결과 수, 알림이 뜰 때 스크린리더가 읽는지 실제 기기에서 들어 봅니다.' },
  { id: 'zoom', title: '200% 로 확대해도 내용이 잘리거나 겹치지 않는다', how: '브라우저 확대를 200% 로 하고 가로 스크롤 없이 읽고 조작할 수 있는지 봅니다.' },
  { id: 'on-image', title: '그림 · 그라데이션 위 글자가 실제 화면에서 읽힌다', how: '검사 결과의 "판단 불가" 자리를 직접 엽니다. 글자 뒤의 가장 밝은 곳과 가장 어두운 곳에서 읽히는지 봅니다.' },
  { id: 'color-only', title: '색만으로 정보를 구분하지 않는다', how: '필수 표시, 오류, 상태, 그래프가 색 말고도 글자·모양·무늬로 구분되는지 봅니다.' },
  { id: 'error-help', title: '입력 오류를 글로 알리고 고치는 방법을 안내한다', how: '일부러 틀리게 입력합니다. 어느 칸이 왜 틀렸는지 글로 나오고 그 칸으로 초점이 가는지 봅니다.' },
  { id: 'timing', title: '자동으로 움직이는 내용과 시간 제한을 멈출 수 있다', how: '배너 넘김, 자동 재생, 세션 만료에 정지·연장 수단이 있는지 봅니다.' },
];

export const STATES = ['미확인', '통과', '문제 있음', '해당 없음'];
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
  const lines = ['수동 접근성 점검 결과', `대상 · ${data.target.trim() || '적지 않음'}`, `점검 일시 · ${when.toLocaleString('ko-KR')}`];
  lines.push(`요약 · 통과 ${s.pass} · 문제 있음 ${s.problem} · 해당 없음 ${s.skipped} · 미확인 ${s.pending} (전체 ${s.total})`);
  const block = (state, label) => {
    const rows = ITEMS.filter((i) => data.entries[i.id].state === state);
    if (!rows.length) return;
    lines.push(`[${label}]\n` + rows.map((i, n) => `${n + 1}. ${i.title}${data.entries[i.id].note.trim() ? `\n   ${data.entries[i.id].note.trim()}` : ''}`).join('\n'));
  };
  block('문제 있음', '문제 있음');
  block('미확인', '아직 확인하지 않음');
  block('통과', '통과');
  block('해당 없음', '해당 없음');
  lines.push('이 점검은 사람이 직접 확인한 기록입니다. 자동 검사 결과와 함께 봐야 하며, 웹접근성 품질인증 심사를 대신하지 않습니다.');
  return lines.join('\n\n');
};
