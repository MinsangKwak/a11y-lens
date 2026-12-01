'use strict';
// 올릴 수 있는 양의 한도. 화면의 안내 · 사용량 표시 · 거절 판정이 모두 이 값을 읽는다
// 한곳에 모아 둔 이유: 나중에 계정이나 요금제별 한도를 붙일 때 이 모듈만 갈아 끼우면 된다
// 지금 값은 서버 없이 브라우저 메모리에서만 처리해도 탭이 멈추지 않는 선으로 잡았다

// 코드 레퍼런스. zip 은 풀기 전 ZIP 파일 자체의 크기다 — 그림 · 글꼴이 함께 든 프로젝트를 받으려고 합계보다 넉넉히 둔다
// pages 는 ZIP 하나에서 검사할 HTML 화면 수다. 화면마다 검사 프레임을 다시 그리므로 기다릴 만한 선에서 끊는다
export const LIMITS = { files: 200, perFile: 2_000_000, total: 8_000_000, zip: 30_000_000, pages: 20 };

// 시안 비교의 이미지 한 장. 디코딩한 픽셀은 파일보다 훨씬 커서 화소 수도 함께 묶는다
export const IMAGE_LIMITS = { bytes: 8_000_000, pixels: 32_000_000, types: ['image/png', 'image/jpeg', 'image/webp'] };

/** 한도와 사용량을 같은 꼴로 보여 준다. 1MB = 1,000,000바이트로 한도 숫자와 맞춘다 */
export const sizeText = (bytes) => {
  if (bytes < 1000) return `${bytes}B`;
  if (bytes < 1_000_000) return `${Math.ceil(bytes / 1000)}KB`;
  // 한도를 넘은 값이 한도와 같은 숫자로 보이지 않게 올린다
  return `${Math.ceil(bytes / 100_000) / 10}MB`;
};
