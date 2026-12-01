'use strict';
// score.ts — 자동 검사 통과율을 0~100 의 점수 한 개로 줄인다. 배지와 재검사 비교에 쓴다.
// 점수는 자동 검사가 본 범위의 통과율이다. 접근성 준수 여부를 뜻하지 않는다.
// 명암비 쪽은 측정한 글자 중 미달이 아닌 비율, 규칙 쪽은 실행한 규칙 중 위반이 없는 규칙의 비율이다.
// 판단 불가는 미달로 세지 않는다. 대신 건수를 함께 돌려줘 화면이 따로 알리게 한다.
// 실행하지 못한 쪽은 평균에서 뺀다. 둘 다 없으면 점수도 없다(null).

export interface ScoreInput {
  // 측정한 글자 수. 명암비를 검사하지 않았으면 null
  scanned: number | null;
  fail: number;
  undeterminable: number;
  // 실행한 규칙 수와 위반이 나온 규칙 수. 규칙을 검사하지 않았으면 null
  rules: { tested: number; violated: number } | null;
}

export interface Score {
  score: number | null;
  contrast: number | null;
  rules: number | null;
  undeterminable: number;
  grade: 'good' | 'fair' | 'poor' | 'none';
}

// 등급의 경계. 배지 색과 재검사 안내가 같은 값을 쓴다
export const SCORE_GOOD = 90;
export const SCORE_FAIR = 70;

const rate = (pass: number, total: number): number | null => (total > 0 ? Math.max(0, Math.min(1, pass / total)) : null);

export const gradeOf = (score: number | null): Score['grade'] =>
  score === null ? 'none' : score >= SCORE_GOOD ? 'good' : score >= SCORE_FAIR ? 'fair' : 'poor';

export function scoreOf(input: ScoreInput): Score {
  const contrast = input.scanned === null ? null : rate(input.scanned - input.fail, input.scanned);
  const rules = input.rules ? rate(input.rules.tested - input.rules.violated, input.rules.tested) : null;
  const parts = [contrast, rules].filter((part): part is number => part !== null);
  // 반올림하면 미달이 남은 화면이 100 으로 보일 수 있다. 내림한다
  const score = parts.length ? Math.floor((parts.reduce((a, b) => a + b, 0) / parts.length) * 100) : null;
  const percent = (part: number | null) => (part === null ? null : Math.floor(part * 100));
  return { score, contrast: percent(contrast), rules: percent(rules), undeterminable: input.undeterminable, grade: gradeOf(score) };
}
