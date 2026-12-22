'use strict';
// 같은 주소를 다른 날 다시 검사했을 때 지난 결과와 견준다. 기록은 이 브라우저에만 둔다.
// 오래 남는 기록에는 선택자와 글귀를 두지 않는다(work.js 와 같은 약속). 걸린 자리는 지문으로만 남긴다.
// 그래서 고친 자리는 건수만 알 수 있고, 남은 자리와 새로 생긴 자리는 이번 결과에서 찾아 보여 준다.
import { read, write, KEYS } from './store.js';
import { sha256Hex } from './digest.js';
import { SCORING } from '../engine/score.js';

const MAX = 20;

// 걸린 자리의 열쇠. 명암비는 선택자, 규칙 위반은 규칙 + 선택자다(엔진의 대조와 같은 열쇠)
export const marksOf = (report) => {
  const marks = [];
  if (report.checks.contrast) for (const f of report.findings) if (f.verdict !== 'allowed') marks.push({ key: 'c|' + f.selector, area: '명암비', selector: f.selector });
  if (report.checks.axe && report.axe) for (const i of report.axe.issues) if (i.verdict !== 'allowed') marks.push({ key: 'r|' + i.rule + '|' + i.selector, area: i.rule, selector: i.selector });
  return marks;
};

// 지문은 브라우저마다 다른 소금을 섞어 만든다. 기록을 꺼내 봐도 선택자를 되짚을 수 없다
const saltOf = () => {
  const all = read(KEYS.baselines, null);
  return typeof all?.salt === 'string' ? all.salt : crypto.randomUUID();
};

export const fingerprints = async (marks, salt) => {
  const out = [];
  for (const mark of marks) out.push((await sha256Hex(salt + mark.key)).slice(0, 16));
  return out;
};

// 지난 지문과 이번 자리를 견준다. 순수 함수다
export const compareMarks = (previous, marks, prints) => {
  const before = new Set(previous);
  const now = new Set(prints);
  return {
    fixed: previous.filter((print) => !now.has(print)).length,
    remaining: marks.filter((_, i) => before.has(prints[i])),
    added: marks.filter((_, i) => !before.has(prints[i])),
  };
};

const valid = (entry) => entry && typeof entry.at === 'string' && Array.isArray(entry.prints) && entry.prints.every((p) => typeof p === 'string')
  && typeof entry.scope?.contrast === 'boolean' && typeof entry.scope?.axe === 'boolean';

// 이번 검사를 지난 기록과 견주고, 이번 것을 새 기록으로 남긴다.
// 점수 계산 방식의 판이 다른 기록의 점수는 견주지 않는다(null)
// 돌려주는 값: 지난 기록이 있으면 { at, score, rescored, fixed, remaining, added, sameScope }, 없으면 null
export const againstBaseline = async (key, report, score) => {
  const all = read(KEYS.baselines, null);
  const salt = saltOf();
  const entries = all && typeof all.entries === 'object' && all.entries ? all.entries : {};
  const marks = marksOf(report);
  const prints = await fingerprints(marks, salt);
  const id = (await sha256Hex(salt + key)).slice(0, 24);
  const previous = valid(entries[id]) ? entries[id] : null;
  let result = null;
  if (previous) {
    // 검사 범위가 다르면 건수의 뜻이 달라진다. 견주지 않고 그 사실만 알린다
    const sameScope = previous.scope.contrast === report.scope.contrast && previous.scope.axe === report.scope.axe;
    result = { at: previous.at, score: Number.isInteger(previous.score) && previous.scoring === SCORING ? previous.score : null, rescored: Number.isInteger(previous.score) && previous.scoring !== SCORING, sameScope, ...(sameScope ? compareMarks(previous.prints, marks, prints) : { fixed: 0, remaining: [], added: [] }) };
  }
  entries[id] = { at: report.scannedAt, score: Number.isInteger(score) ? score : null, scoring: SCORING, scope: { ...report.scope }, prints: prints.slice(0, 2000) };
  const kept = Object.entries(entries).filter(([, e]) => valid(e)).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, MAX);
  write(KEYS.baselines, { salt, entries: Object.fromEntries(kept) });
  return result;
};
