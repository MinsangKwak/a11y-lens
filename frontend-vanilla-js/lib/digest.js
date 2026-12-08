'use strict';
// 글자를 SHA-256 지문(16진수 64자)으로 바꾼다. 화면(지난 검사 비교, 주소 검사)과 Worker(링크 · 키의 지문)가 같은 함수를 쓴다
export const sha256Hex = async (text) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};
