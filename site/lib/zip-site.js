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
