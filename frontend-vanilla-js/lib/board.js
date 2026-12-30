'use strict';
// 개선 보드의 줄을 만들고 합치고 내보낸다. 화면과 시험이 같은 함수를 쓴다.
// 줄에는 화면 이름, 규칙, 선택자만 넣는다. 글귀와 마크업, 속성값은 넣지 않는다
import { AXE_RULES } from '../engine/axe.js';
import { safeLocation } from './share-shape.js';
import { t } from './i18n.js';

export const BOARD_STATES = { todo: t('할 일'), doing: t('진행 중'), done: t('완료') };
export const BOARD_MAX = 300;

const ruleNames = new Map(AXE_RULES.map((entry) => [entry.id, entry.ko]));
const line = (value, max) => [...String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ')].slice(0, max).join('').trim();

// 화면 이름. ZIP 은 묶음 안의 상대 경로를 그대로 쓴다. 마지막 이름만 쓰면 order/index.html 과 member/index.html 이 한 줄로 합쳐진다
export const sourceOf = (report) => {
  if (report.fetch?.url) {
    try {
      const target = new URL(report.fetch.url);
      return target.host + target.pathname;
    } catch { return t('주소로 검사한 화면'); }
  }
  const raw = String(report.source || '').split(/[?#]/, 1)[0].replace(/\\/g, '/');
  const parts = raw.split('/').filter((part) => part && part !== '.' && part !== '..');
  // 내 컴퓨터의 절대 경로(C:/…, /home/…)는 폴더 이름을 싣지 않고 파일 이름만 남긴다. 묶음 안의 상대 경로는 그대로 둔다
  const path = /^([a-z]:|\/|~)/i.test(raw) ? parts.slice(-1) : parts;
  return line(path.join('/'), 200) || t('검사 화면');
};

// 결과 한 줄을 보드 줄로 바꾼다. 기준 미달과 규칙 위반만 옮긴다. 직접 확인 항목은 사람이 본 뒤에 정하므로 null 을 돌려준다
export const contrastRow = (source, f) => (f.verdict !== 'fail' ? null : {
  source, rule: '', what: t('명암비 미달 ({0} : 1, 기준 {required} : 1)', { 0: Number.isFinite(f.ratio) ? f.ratio : '?', required: f.required }), selector: safeLocation(f.selector, 300),
});
export const issueRow = (source, i) => (i.verdict !== 'fail' || !ruleNames.has(i.rule) ? null : {
  source, rule: i.rule, what: ruleNames.get(i.rule), selector: safeLocation(i.selector, 300),
});

// 검사 결과 전체에서 고칠 줄을 뽑는다
export const boardItems = (report) => {
  const source = sourceOf(report);
  return [
    ...report.findings.map((f) => contrastRow(source, f)),
    ...(report.axe?.issues ?? []).map((i) => issueRow(source, i)),
  ].filter(Boolean);
};

// 같은 줄인지는 화면 경로 · 규칙 · 위치로 가른다. 표시 이름이나 파일의 마지막 이름으로 합치지 않는다
export const keyOf = (item) => [item.source, item.rule || '명암비', item.selector].join('\u0001');

// 재검사에서 본 것. 작업 상태(담당자가 적은 것)와 따로 둔다
export const BOARD_CHECKS = { none: t('미검증'), found: t('다시 발견'), missing: t('요소 위치 확인 필요'), pass: t('통과') };

// 저장해 둔 값도 믿지 않고 다시 만든다. 모르는 칸은 버린다
const clean = (item) => {
  if (!item || typeof item !== 'object') return null;
  const source = line(item.source, 200);
  const what = line(item.what, 120);
  if (!source || !what) return null;
  return {
    source, what,
    rule: /^[a-z][a-z0-9-]{0,40}$/.test(item.rule ?? '') ? item.rule : '',
    selector: safeLocation(item.selector, 300),
    assignee: line(item.assignee, 40),
    state: Object.hasOwn(BOARD_STATES, item.state) ? item.state : 'todo',
    check: Object.hasOwn(BOARD_CHECKS, item.check) ? item.check : 'none',
  };
};

// 보드에 넣기 전에 세어 본다. 고른 범위에서 보낼 수 있는 줄, 이미 있는 줄, 자리가 없어 못 넣는 줄을 가른다
// visible 과 all 은 결과 화면의 줄(보낼 수 없는 줄은 null). 화면의 건수 · 실행 · 안내가 모두 이 함수를 쓴다
export const planTransfer = ({ visible, all, scope = 'visible', current, capacity = BOARD_MAX }) => {
  const source = scope === 'all' ? all : visible;
  const eligible = source.filter(Boolean).map(clean).filter(Boolean);
  const existing = new Set(mergeBoard([], current).items.map(keyOf));
  const unique = new Map(eligible.map((item) => [keyOf(item), item]));
  const fresh = [...unique].filter(([key]) => !existing.has(key));
  const free = Math.max(0, capacity - existing.size);
  return {
    picked: source.length,
    excluded: source.length - eligible.length,
    duplicate: unique.size - fresh.length,
    fresh: fresh.length,
    overflow: Math.max(0, fresh.length - free),
    additions: fresh.slice(0, free).map(([, item]) => item),
  };
};

// 있던 줄에 새 줄을 더한다. 같은 화면 · 규칙 · 위치는 한 줄로 두고 적어 둔 담당자와 상태를 지킨다
export const mergeBoard = (current, incoming) => {
  const items = [];
  const seen = new Set();
  let added = 0;
  let dropped = 0;
  const take = (raw, fresh) => {
    const item = clean(raw);
    if (!item || seen.has(keyOf(item))) return;
    if (items.length >= BOARD_MAX) {
      if (fresh) dropped += 1;
      return;
    }
    seen.add(keyOf(item));
    items.push(item);
    if (fresh) added += 1;
  };
  for (const raw of Array.isArray(current) ? current : []) take(raw, false);
  for (const raw of Array.isArray(incoming) ? incoming : []) take(raw, true);
  return { items, added, dropped };
};

// 같은 화면을 다시 검사한 결과를 보드의 줄에 적는다. 작업 상태와 담당자는 건드리지 않는다
// 이번에도 걸렸으면 '다시 발견', 대조에서 자리를 찾지 못했으면 '요소 위치 확인 필요', 같은 자리가 기준을 넘었으면 '통과'
// compared 는 결과 화면이 넘긴 대조 줄({ kind, area, selector }). 없으면 통과로 적지 않는다(지운 요소를 통과로 세지 않는다)
export const observeBoard = (current, report, compared = []) => {
  const source = sourceOf(report);
  const failing = new Set(boardItems(report).map(keyOf));
  const seen = new Map((Array.isArray(compared) ? compared : []).map((row) => [[row.area === '명암비' ? '명암비' : row.area, safeLocation(row.selector, 300)].join('\u0001'), row.kind]));
  let changed = 0;
  const items = mergeBoard([], current).items.map((item) => {
    if (item.source !== source) return item;
    const kind = seen.get([item.rule || '명암비', item.selector].join('\u0001'));
    const check = failing.has(keyOf(item)) ? 'found' : kind === 'missing' ? 'missing' : kind === 'fixed' ? 'pass' : item.check;
    if (check !== item.check) changed += 1;
    return { ...item, check };
  });
  return { items, changed };
};

const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export const boardMarkdown = (items) => [
  t('| 작업 상태 | 재검사 결과 | 담당자 | 화면 | 확인할 사항 | 위치 |'),
  '| --- | --- | --- | --- | --- | --- |',
  ...items.map((i) => `| ${BOARD_STATES[i.state]} | ${BOARD_CHECKS[i.check]} | ${cell(i.assignee) || t('미정')} | ${cell(i.source)} | ${cell(t(i.what))}${i.rule ? ` (\`${i.rule}\`)` : ''} | \`${cell(i.selector) || t('원본 결과에서 위치 확인')}\` |`),
].join('\n');

// 스프레드시트가 수식으로 읽지 않게 = + - @ 로 시작하는 칸 앞에 작은따옴표를 둔다
const csvCell = (value) => {
  const text = String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""')}"`;
};

export const boardCsv = (items) => '﻿' + [
  [t('작업 상태'), t('재검사 결과'), t('담당자'), t('화면'), t('확인할 사항'), t('규칙'), t('위치')],
  ...items.map((i) => [BOARD_STATES[i.state], BOARD_CHECKS[i.check], i.assignee, i.source, t(i.what), i.rule, i.selector]),
].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
