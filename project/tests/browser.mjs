'use strict';
// 브라우저 시험이 쓰는 Chromium 을 띄운다. 작업 공간이 설치한 playwright 를 이름으로 부른다 — 특정 기기의 경로를 적지 않는다(작업 지침).
// PLAYWRIGHT_MODULE 은 러너가 playwright 를 다른 곳에 설치한 경우를 위해 남긴다
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
export const launchBrowser = () => (pw.default ?? pw).chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
