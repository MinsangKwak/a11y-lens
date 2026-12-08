'use strict';
import { t } from './i18n.js';
// 자동 검사 점수 배지. README 나 사이트에 붙일 SVG 한 장을 글자로 만든다. 화면과 Worker 가 같은 함수를 쓴다.
// 색은 흰 글자와 4.5 : 1 을 넘는 값만 쓴다. 점수는 색만으로 구분하지 않고 숫자와 대체 텍스트에도 싣는다.

const COLORS = { good: '#1a7f37', fair: '#8a5a00', poor: '#b42318', none: '#57606a' };
const LABEL = t('a11y-lens 자동 검사');

// score 는 0~100 의 정수 또는 null, grade 는 엔진의 gradeOf 가 준 값이다
export const badgeSvg = (score, grade) => {
  const known = Number.isInteger(score) && score >= 0 && score <= 100;
  const value = known ? t('{score}점', { score }) : t('점수 없음');
  const fill = COLORS[known && Object.hasOwn(COLORS, grade) ? grade : 'none'];
  const left = 132;
  const right = known ? 52 : 74;
  const width = left + right;
  const title = `${LABEL} ${value}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" viewBox="0 0 ${width} 24" role="img" aria-label="${title}"><title>${title}</title>`
    + `<rect width="${width}" height="24" rx="4" fill="#24292f"/><rect x="${left}" width="${right}" height="24" rx="4" fill="${fill}"/><rect x="${left}" width="6" height="24" fill="${fill}"/>`
    + `<g fill="#fff" font-family="system-ui,-apple-system,'Segoe UI','Malgun Gothic',sans-serif" font-size="12" text-anchor="middle">`
    + `<text x="${left / 2}" y="16">${LABEL}</text><text x="${left + right / 2}" y="16" font-weight="700">${value}</text></g></svg>`;
};
