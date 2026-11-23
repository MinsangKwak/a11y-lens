'use strict';
// ZIP 으로 받은 사이트에서 검사할 화면을 고르고, 화면이 부르는 스타일시트를 ZIP 안에서 찾는다.
// 문서 해석은 검사 프레임이 한다(runner.js 의 inspect). 여기는 경로만 다룬다 — 화면 없이 node 테스트로 경계를 본다
import { LIMITS } from './limits.js';
import { isSkippedDir } from './code-scan.js';

// ZIP 안의 경로를 주소처럼 다루려고 붙이는 가짜 출처. 상대 경로 · ../ · 물음표를 URL 규칙 그대로 풀기 위해서다
// .invalid 는 실제로 열리지 않게 예약된 이름이다
const ORIGIN = 'https://zip.invalid/';

const skipped = (path) => path.split('/').slice(0, -1).some(isSkippedDir);
const depth = (path) => path.split('/').length;
const isIndex = (path) => /(^|\/)index\.html?$/i.test(path);

/** 검사할 HTML 화면. 얕은 폴더 · index 먼저, 한도까지만 고르고 넘친 수를 함께 돌려준다 */
export const pagesOf = (entries) => {
  const all = entries
    .filter((e) => /\.html?$/i.test(e.name) && !skipped(e.path))
    .sort((a, b) => depth(a.path) - depth(b.path) || Number(isIndex(b.path)) - Number(isIndex(a.path)) || a.path.localeCompare(b.path));
  return { pages: all.slice(0, LIMITS.pages), more: Math.max(0, all.length - LIMITS.pages) };
};

/** 화면의 기준 주소. 검사 프레임이 이 주소로 스타일시트의 상대 경로를 푼다 */
export const baseOf = (path) => ORIGIN + path.split('/').map(encodeURIComponent).join('/');

/**
 * 프레임이 풀어 준 스타일시트 주소를 ZIP 안의 항목으로 바꾼다. 바깥 주소(CDN 등)는 null — ZIP 에 없으니 반영할 수 없다
 * "/css/a.css" 처럼 뿌리부터 적은 경로는 ZIP 을 감싼 맨 위 폴더 아래에서도 찾는다. 폴더째 압축하면 그 폴더가 사이트의 뿌리다
 */
export const findSheet = (byPath, href, pagePath) => {
  if (typeof href !== 'string' || !href.startsWith(ORIGIN)) return null;
  let path;
  try {
    path = decodeURIComponent(new URL(href).pathname.slice(1));
  } catch {
    return null;
  }
  const top = pagePath.includes('/') ? pagePath.slice(0, pagePath.indexOf('/') + 1) : '';
  return byPath.get(path) ?? (top && !path.startsWith(top) ? byPath.get(top + path) : undefined) ?? null;
};

/**
 * 문서에서 무엇을 반영했고 무엇을 못 했는지를 문장으로 만든다.
 * 반영하지 못한 스타일이 있으면 수치가 실제 화면과 다를 수 있다 — 조용히 넘기지 않는다(지침 1장)
 */
export const sourceNotes = (info) => {
  const notes = [];
  const missed = info.stylesFound - info.stylesApplied;
  if (missed > 0) notes.push({ warn: true, text: `스타일시트 ${info.stylesFound}개 중 ${missed}개를 반영하지 못했습니다. 그 스타일이 정하는 색은 결과에 빠져 있습니다.` });
  if (info.imports > 0) notes.push({ warn: true, text: `스타일 안의 @import ${info.imports}건은 따라가지 않았습니다. 거기서 정하는 색은 결과에 빠져 있습니다.` });
  if (info.scripts > 0) notes.push({ warn: false, text: `스크립트 ${info.scripts}개는 실행하지 않았습니다. 스크립트가 그리는 화면은 검사에 들어가지 않습니다.` });
  if (info.frames > 0) notes.push({ warn: false, text: `프레임 ${info.frames}개의 안쪽은 불러오지 않았습니다.` });
  return notes;
};
