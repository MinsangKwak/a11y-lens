'use strict';
// 원본(JSON)의 값을 HTML 의 글과 속성 값 자리에 넣을 수 있게 바꾼다. 빌드가 만드는 화면(변경 기록 · API 문서 · 만든 사람)이 함께 쓴다
export const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
