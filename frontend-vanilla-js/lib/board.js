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

const nameOf = (report) => {
  if (report.fetch?.url) {
    try {
      const target = new URL(report.fetch.url);
      return target.host + target.pathname;
    } catch { return t('주소로 검사한 화면'); }
  }
  return line(String(report.source || t('검사 화면')).split(/[?#]/, 1)[0].split(/[\\/]/).pop(), 120) || t('검사 화면');
};

// 검사 결과에서 고칠 줄을 뽑는다. 기준 미달과 규칙 위반만 옮긴다. 직접 확인 항목은 사람이 본 뒤에 정한다
export const boardItems = (report) => {
  const source = nameOf(report);
  const rows = [];
  for (const f of report.findings) {
    if (f.verdict !== 'fail') continue;
    rows.push({ source, rule: '', what: t('명암비 미달 ({0} : 1, 기준 {required} : 1)', { 0: Number.isFinite(f.ratio) ? f.ratio : '?', required: f.required }), selector: safeLocation(f.selector, 300) });
  }
  for (const i of report.axe?.issues ?? []) {
    if (i.verdict !== 'fail' || !ruleNames.has(i.rule)) continue;
    rows.push({ source, rule: i.rule, what: ruleNames.get(i.rule), selector: safeLocation(i.selector, 300) });
  }
  return rows;
};

const keyOf = (item) => [item.source, item.rule || '명암비', item.selector].join('\u0001');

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

const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export const boardMarkdown = (items) => [
  t('| 상태 | 담당자 | 화면 | 확인할 사항 | 위치 |'),
  '| --- | --- | --- | --- | --- |',
  ...items.map((i) => `| ${BOARD_STATES[i.state]} | ${cell(i.assignee) || t('미정')} | ${cell(i.source)} | ${cell(t(i.what))}${i.rule ? ` (\`${i.rule}\`)` : ''} | \`${cell(i.selector) || t('원본 결과에서 위치 확인')}\` |`),
].join('\n');

// 스프레드시트가 수식으로 읽지 않게 = + - @ 로 시작하는 칸 앞에 작은따옴표를 둔다
const csvCell = (value) => {
  const text = String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""')}"`;
};

export const boardCsv = (items) => '﻿' + [
  [t('상태'), t('담당자'), t('화면'), t('확인할 사항'), t('규칙'), t('위치')],
  ...items.map((i) => [BOARD_STATES[i.state], i.assignee, i.source, t(i.what), i.rule, i.selector]),
].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
