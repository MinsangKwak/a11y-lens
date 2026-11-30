'use strict';
// 공유 링크에 싣는 검사 결과의 모양. 화면(보내는 쪽)과 Worker(받는 쪽)가 같은 함수로 추린다.
// 싣는 것은 대상 이름, 시각, 건수, 걸린 자리의 선택자 · 규칙 · 측정값 · 색이다.
// 글귀, 마크업, 속성값, 주소의 질의 문자열, 실패 사유의 원문은 싣지 않는다.
// 받은 값을 그대로 믿지 않고 여기서 다시 만든다. 모르는 칸은 버리고, 틀린 값은 빈 값으로 바꾼다.

const SAFE = /^[\p{L}\p{N}_#.:()\s>+~*→\-\[\]]+$/u;
const COLOR = /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\))$/i;
const RULE = /^[a-z][a-z0-9-]{0,40}$/;
const VERDICTS = ['fail', 'undeterminable', 'allowed'];
const IMPACTS = ['critical', 'serious', 'moderate', 'minor'];
const STATUSES = ['complete', 'partial', 'failed', 'limited'];

// 한 번에 싣는 자리 수. 넘는 만큼은 건수로만 남긴다
export const SHARE_MAX_ITEMS = 200;
export const SHARE_MAX_BYTES = 60000;

// 속성값이 들어갈 수 있는 선택자는 자리를 가린다. 읽을 수 없는 꼴이면 빈 글자를 돌려준다
export const safeLocation = (value, max = 700) => {
  const path = String(value || '').replace(/\[[^\[\]]*\]/g, '[속성]');
  return !path || path.length > max || !SAFE.test(path) ? '' : path;
};

const int = (value, max = 1000000) => (Number.isInteger(value) && value >= 0 && value <= max ? value : 0);
const num = (value, min, max) => (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null);
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const color = (value) => (typeof value === 'string' && COLOR.test(value) ? value.slice(0, 40) : '');

const nameOf = (raw) => {
  let source = typeof raw?.source === 'string' ? raw.source : '';
  if (typeof raw?.fetch?.url === 'string') {
    try {
      const target = new URL(raw.fetch.url);
      source = target.host + target.pathname;
    } catch { /* 주소로 읽지 못하면 source 를 쓴다 */ }
  }
  return [...source.split(/[?#]/, 1)[0].replace(/[\u0000-\u001f\u007f]/g, '')].slice(0, 200).join('').trim() || '검사 화면';
};

const issuesOf = (list) => (Array.isArray(list) ? list : []).filter((i) => i && RULE.test(String(i.rule ?? ''))).slice(0, SHARE_MAX_ITEMS).map((i) => ({
  rule: i.rule, verdict: pick(i.verdict, VERDICTS, 'undeterminable'), impact: pick(i.impact, IMPACTS, 'moderate'), selector: safeLocation(i.selector, 300),
}));

/** 검사 보고서에서 공유해도 되는 칸만 골라 새로 만든다. 보고서가 아니면 null */
export const slimReport = (raw) => {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.findings)) return null;
  const at = new Date(raw.scannedAt);
  if (Number.isNaN(at.getTime())) return null;
  const flag = (group, key) => raw[group]?.[key] === true;
  const findings = raw.findings.filter((f) => f && typeof f === 'object');
  const slim = {
    tool: 'a11y-lens',
    source: nameOf(raw),
    scannedAt: at.toISOString(),
    status: pick(raw.status, STATUSES, 'partial'),
    ...(raw.coverage === 'initial-document-only' ? { coverage: 'initial-document-only' } : {}),
    scope: { contrast: flag('scope', 'contrast'), axe: flag('scope', 'axe') },
    checks: { contrast: flag('checks', 'contrast'), axe: flag('checks', 'axe') },
    options: { contrast: { minNormal: num(raw.options?.contrast?.minNormal, 1, 21) ?? 4.5, minLarge: num(raw.options?.contrast?.minLarge, 1, 21) ?? 3 } },
    scanned: int(raw.scanned),
    errors: (Array.isArray(raw.errors) ? raw.errors : []).slice(0, 4).map((e) => ({ stage: e?.stage === 'axe' ? 'axe' : 'contrast' })),
    findings: findings.slice(0, SHARE_MAX_ITEMS).map((f) => ({
      verdict: pick(f.verdict, VERDICTS, 'undeterminable'), selector: safeLocation(f.selector, 300),
      ratio: num(f.ratio, 1, 21), required: num(f.required, 1, 21) ?? 4.5, fg: color(f.fg), bg: color(f.bg),
    })),
    // 줄인 뒤에도 건수는 원래 값으로 남긴다. 잘린 목록이 전부인 것처럼 보이면 안 된다
    counts: {
      fail: int(findings.filter((f) => f.verdict === 'fail').length),
      undeterminable: int(findings.filter((f) => f.verdict === 'undeterminable').length),
    },
    axe: null,
  };
  if (raw.axe && typeof raw.axe === 'object') {
    slim.axe = {
      rules: { tested: int(raw.axe.rules?.tested, 1000), passed: int(raw.axe.rules?.passed, 1000), violated: int(raw.axe.rules?.violated, 1000) },
      issues: issuesOf(raw.axe.issues),
      review: issuesOf(raw.axe.review),
    };
  }
  if (raw.fetch && typeof raw.fetch === 'object') {
    slim.fetch = { mode: raw.fetch.mode === 'rendered' ? 'rendered' : 'static', stylesFound: int(raw.fetch.stylesFound, 1000), stylesApplied: int(raw.fetch.stylesApplied, 1000) };
  }
  return slim;
};
