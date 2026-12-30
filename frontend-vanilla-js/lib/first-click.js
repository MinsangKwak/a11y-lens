'use strict';
import { t } from './i18n.js';
// 첫 클릭 테스트의 집계. 화면과 떼어 두어 node 테스트로 경계를 확인한다(project/tests/site-lib.test.mjs).
// 좌표는 전부 화면 크기에 대한 0~1 비율이다 — 창 크기가 달라도 같은 자리를 같은 값으로 센다

const DEFAULT_QUESTION = t('가입하기 전, 이용약관 전문을 어디에서 확인하시겠어요?');
// 샘플 화면(720 × 400)에서 "이용약관 전문 보기" 버튼이 차지하는 자리
const DEFAULT_BOX = [0.63, 0.59, 0.89, 0.72];
// 너무 작은 목표는 손가락·마우스 오차만으로 빗나간다. 화면의 1.5% 미만은 받지 않는다
export const MIN_SIDE = 0.015;
// 한 브라우저에 남기는 선택은 최근 100개까지다
export const MAX_POINTS = 100;

const unit = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
export const clamp = (n) => Math.min(1, Math.max(0, n));

export const initial = () => ({ question: DEFAULT_QUESTION, box: [...DEFAULT_BOX], points: [] });

export const validBox = (box) =>
  Array.isArray(box) && box.length === 4 && box.every(unit) && box[2] - box[0] >= MIN_SIDE && box[3] - box[1] >= MIN_SIDE;

// 저장된 값은 다른 버전이 남겼거나 손상됐을 수 있다. 모양이 어긋나면 처음 상태로 돌린다
export const restore = (saved) => {
  if (!saved || typeof saved.question !== 'string' || !validBox(saved.box) || !Array.isArray(saved.points)) return initial();
  const points = saved.points.filter((p) => Array.isArray(p) && p.length === 2 && p.every(unit)).slice(-MAX_POINTS);
  return { question: saved.question.slice(0, 180), box: saved.box, points };
};

// 두 모서리로 영역을 만든다. 어느 쪽 모서리를 먼저 찍어도 같은 영역이 된다
export const boxFrom = (a, b) => {
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  return validBox(box) ? box : null;
};

// 경계선 위의 선택은 목표 안으로 센다 — 버튼 테두리를 누른 사람은 버튼을 노린 것이다
export const inside = (box, [x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

export const summarize = ({ box, points }) => {
  const hits = points.filter((p) => inside(box, p)).length;
  return { total: points.length, hits, rate: points.length ? Math.round((hits / points.length) * 100) : null };
};

// 질문이나 목표가 바뀌면 이전 선택은 다른 질문에 대한 답이다. 섞어 세지 않도록 비운다
export const withQuestion = (data, question) => (question === data.question ? data : { ...data, question, points: [] });
export const withBox = (data, box) => ({ ...data, box, points: [] });
export const withPoint = (data, point) => ({ ...data, points: [...data.points, point.map(clamp)].slice(-MAX_POINTS) });
