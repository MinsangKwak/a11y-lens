'use strict';
// kwcag.ts — 자동 검사 결과를 한국형 웹 콘텐츠 접근성 지침(KWCAG) 2.2 의 검사항목 33개에 대응시킨다.
// 대응표는 이 도구가 정한 해석이다. 인증 심사의 판정을 대신하지 않는다.
// 자동 검사가 닿지 않는 항목은 '사람이 확인' 으로 남긴다. 걸린 자리가 없다고 통과로 적지 않는다.
// 켠 규칙은 전부 한 번씩만 대응시킨다. 지침에 직접 대응하는 항목이 없는 규칙은 KWCAG_OUTSIDE 에 따로 둔다.

import type { AxeResult, Finding } from './types.js';

export interface KwcagItem {
  // 지침 문서의 항목 번호
  readonly id: string;
  readonly principle: '인식의 용이성' | '운용의 용이성' | '이해의 용이성' | '견고성';
  readonly title: string;
  // 이 항목을 자동으로 보는 수단. contrast 는 명암비 엔진, rules 는 접근성 규칙이다
  readonly auto: 'contrast' | 'rules' | 'none';
  readonly rules: readonly string[];
}

const item = (id: string, principle: KwcagItem['principle'], title: string, rules: readonly string[] = [], auto?: KwcagItem['auto']): KwcagItem =>
  ({ id, principle, title, auto: auto ?? (rules.length ? 'rules' : 'none'), rules });

const P1 = '인식의 용이성';
const P2 = '운용의 용이성';
const P3 = '이해의 용이성';
const P4 = '견고성';

export const KWCAG_VERSION = '2.2';

export const KWCAG_ITEMS: readonly KwcagItem[] = [
  item('5.1.1', P1, '적절한 대체 텍스트 제공', ['image-alt', 'input-image-alt', 'area-alt', 'object-alt', 'role-img-alt', 'svg-img-alt']),
  item('5.2.1', P1, '자막 제공', ['video-caption']),
  item('5.3.1', P1, '표의 구성', ['th-has-data-cells', 'td-headers-attr']),
  item('5.3.2', P1, '콘텐츠의 선형구조'),
  item('5.3.3', P1, '명확한 지시사항 제공'),
  item('5.4.1', P1, '색에 무관한 콘텐츠 인식'),
  item('5.4.2', P1, '자동 재생 금지', ['no-autoplay-audio']),
  item('5.4.3', P1, '텍스트 콘텐츠의 명도 대비', [], 'contrast'),
  item('5.4.4', P1, '콘텐츠 간의 구분'),
  item('6.1.1', P2, '키보드 사용 보장', ['server-side-image-map', 'scrollable-region-focusable', 'nested-interactive', 'frame-focusable-content']),
  item('6.1.2', P2, '초점 이동과 표시', ['aria-hidden-focus']),
  item('6.1.3', P2, '조작 가능'),
  item('6.1.4', P2, '문자 단축키'),
  item('6.2.1', P2, '응답시간 조절', ['meta-refresh']),
  item('6.2.2', P2, '정지 기능 제공', ['blink', 'marquee']),
  item('6.3.1', P2, '깜빡임과 번쩍임 사용 제한'),
  item('6.4.1', P2, '반복 영역 건너뛰기', ['bypass']),
  item('6.4.2', P2, '제목 제공', ['document-title', 'frame-title', 'frame-title-unique']),
  item('6.4.3', P2, '적절한 링크 텍스트', ['link-name']),
  item('6.4.4', P2, '고정된 참조 위치 정보'),
  item('6.5.1', P2, '단일 포인터 입력 지원'),
  item('6.5.2', P2, '포인터 입력 취소'),
  item('6.5.3', P2, '레이블과 네임'),
  item('6.5.4', P2, '동작기반 작동'),
  item('7.1.1', P3, '기본 언어 표시', ['html-has-lang', 'html-lang-valid', 'html-xml-lang-mismatch', 'valid-lang']),
  item('7.2.1', P3, '사용자 요구에 따른 실행'),
  item('7.2.2', P3, '찾기 쉬운 도움 정보'),
  item('7.3.1', P3, '오류 정정'),
  item('7.3.2', P3, '레이블 제공', ['label', 'select-name', 'form-field-multiple-labels']),
  item('7.3.3', P3, '접근 가능한 인증'),
  item('7.3.4', P3, '반복 입력 정보'),
  item('8.1.1', P4, '마크업 오류 방지', ['duplicate-id-aria', 'list', 'listitem', 'definition-list', 'dlitem']),
  item('8.2.1', P4, '웹 애플리케이션 접근성 준수', [
    'button-name', 'input-button-name', 'summary-name', 'aria-command-name', 'aria-input-field-name', 'aria-toggle-field-name',
    'aria-tab-name', 'aria-meter-name', 'aria-progressbar-name', 'aria-tooltip-name', 'aria-allowed-attr', 'aria-conditional-attr',
    'aria-deprecated-role', 'aria-prohibited-attr', 'aria-required-attr', 'aria-required-children', 'aria-required-parent',
    'aria-roles', 'aria-valid-attr', 'aria-valid-attr-value', 'aria-braille-equivalent', 'aria-hidden-body',
  ]),
];

// WCAG 에는 있지만 KWCAG 2.2 검사항목에 직접 대응하는 자리가 없는 규칙. 결과에서 빼지 않고 따로 센다
export const KWCAG_OUTSIDE: readonly string[] = ['autocomplete-valid', 'meta-viewport', 'avoid-inline-spacing'];

export type KwcagState = 'fail' | 'review' | 'clear' | 'manual' | 'not-run';

export interface KwcagRow {
  item: KwcagItem;
  state: KwcagState;
  // 기준 미달 건수
  fail: number;
  // 판단할 수 없어 사람에게 넘긴 건수
  review: number;
}

export interface KwcagInput {
  scope: { contrast: boolean; axe: boolean };
  checks: { contrast: boolean; axe: boolean };
  findings: readonly Pick<Finding, 'verdict'>[];
  axe: Pick<AxeResult, 'issues' | 'review'> | null;
}

export interface KwcagReport {
  version: string;
  rows: KwcagRow[];
  // 지침 밖 규칙에 걸린 건수
  outside: number;
  summary: Record<KwcagState, number>;
}

export function kwcagReport(input: KwcagInput): KwcagReport {
  const failByRule = new Map<string, number>();
  const reviewByRule = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const issue of input.axe?.issues ?? []) if (issue.verdict === 'fail') bump(failByRule, issue.rule);
  for (const issue of input.axe?.review ?? []) bump(reviewByRule, issue.rule);
  const sum = (map: Map<string, number>, rules: readonly string[]) => rules.reduce((n, rule) => n + (map.get(rule) ?? 0), 0);

  const rows = KWCAG_ITEMS.map((entry): KwcagRow => {
    if (entry.auto === 'none') return { item: entry, state: 'manual', fail: 0, review: 0 };
    const ran = entry.auto === 'contrast' ? input.scope.contrast && input.checks.contrast : input.scope.axe && input.checks.axe && Boolean(input.axe);
    // 고르지 않았거나 실행에 실패한 검사는 통과가 아니다
    if (!ran) return { item: entry, state: 'not-run', fail: 0, review: 0 };
    const fail = entry.auto === 'contrast' ? input.findings.filter((f) => f.verdict === 'fail').length : sum(failByRule, entry.rules);
    const review = entry.auto === 'contrast' ? input.findings.filter((f) => f.verdict === 'undeterminable').length : sum(reviewByRule, entry.rules);
    return { item: entry, state: fail ? 'fail' : review ? 'review' : 'clear', fail, review };
  });
  const summary: Record<KwcagState, number> = { fail: 0, review: 0, clear: 0, manual: 0, 'not-run': 0 };
  for (const row of rows) summary[row.state] += 1;
  return { version: KWCAG_VERSION, rows, outside: sum(failByRule, KWCAG_OUTSIDE), summary };
}
