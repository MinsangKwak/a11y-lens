'use strict';
// 소개 페이지를 dist/site 로 모은다. wrangler.jsonc 의 assets.directory 가 이 자리를 가리킨다.
// 의존성을 쓰지 않는다 — 배포 작업이 pnpm install(Electron 포함)을 건너뛰어 비공개 저장소의 Actions 무료 시간을 아낀다.
import { cp, mkdir, rm, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist', 'site');

// 지난 빌드가 남긴 파일이 함께 올라가지 않게 매번 비운다
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });
await cp(join(root, 'site'), out, { recursive: true });
// 구조도는 문서와 같은 원본을 쓴다. PNG(200KB) 대신 4KB 짜리 SVG 를 올린다
await cp(join(root, 'docs', 'assets', 'architecture.svg'), join(out, 'assets', 'architecture.svg'));

const files = await readdir(out, { recursive: true });
let bytes = 0;
for (const file of files) {
  const info = await stat(join(out, file));
  if (info.isFile()) bytes += info.size;
}
console.log(`dist/site: ${files.length}개 항목, ${bytes}바이트`);
