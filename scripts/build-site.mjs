'use strict';
// 소개 페이지를 dist/site 로 모은다. wrangler.jsonc 의 assets.directory 가 이 자리를 가리킨다.
// 체험 페이지가 쓰는 core 빌드 산출물과 axe-core 를 함께 모은다. Electron 은 필요 없다.
import { cp, mkdir, rm, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'dist', 'site');

// 지난 빌드가 남긴 파일이 함께 올라가지 않게 매번 비운다
await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });
await cp(join(root, 'site'), out, { recursive: true });
// 메뉴는 한 벌만 두고 빌드에서 페이지마다 끼운다. 페이지마다 손으로 복사하면 메뉴를 하나 더할 때 한 곳을 빠뜨린다
// 현재 위치(aria-current)는 페이지 주소로 정한다. 스크립트 없이도 읽히도록 빌드 시점에 넣는다
const nav = await readFile(join(root, 'site', '_partials', 'nav.html'), 'utf8');
await rm(join(out, '_partials'), { recursive: true, force: true });
for (const file of await readdir(out, { recursive: true })) {
  if (!file.endsWith('.html')) continue;
  const path = join(out, file);
  const html = await readFile(path, 'utf8');
  if (!html.includes('<!-- @nav -->')) continue;
  const name = file.split('\\').join('/');
  const here = name === 'index.html' ? '/' : name.endsWith('/index.html') ? '/' + name.slice(0, -'index.html'.length) : null;
  const marked = here ? nav.replace(`href="${here}">`, `href="${here}" aria-current="page">`) : nav;
  await writeFile(path, html.replace('<!-- @nav -->\n', marked));
}

// 구조도는 문서와 같은 원본을 쓴다. PNG(200KB) 대신 4KB 짜리 SVG 를 올린다
await cp(join(root, 'docs', 'assets', 'architecture.svg'), join(out, 'assets', 'architecture.svg'));

// 체험 페이지의 엔진. core 의 빌드 산출물과 CLI 가 쓰는 axe-core 를 그대로 올린다 — 잣대를 한 벌로 유지한다
// core 가 빌드되지 않았으면 체험 페이지가 빈 껍데기로 배포되므로 여기서 멈춘다
const engine = join(root, 'packages', 'core', 'dist');
const built = await stat(join(engine, 'index.js')).catch(() => null);
if (!built) {
  console.error('packages/core/dist 가 없습니다. pnpm --filter @a11y-lens/core build 를 먼저 실행하세요.');
  process.exit(1);
}
await mkdir(join(out, 'engine'), { recursive: true });
for (const name of await readdir(engine)) {
  if (name.endsWith('.js')) await cp(join(engine, name), join(out, 'engine', name));
}
const fromCli = createRequire(join(root, 'packages', 'cli', 'package.json'));
await cp(fromCli.resolve('axe-core/axe.min.js'), join(out, 'engine', 'axe.min.js'));

const files = await readdir(out, { recursive: true });
let bytes = 0;
for (const file of files) {
  const info = await stat(join(out, file));
  if (info.isFile()) bytes += info.size;
}
console.log(`dist/site: ${files.length}개 항목, ${bytes}바이트`);
