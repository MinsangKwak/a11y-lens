'use strict';
// 배포용 엔진 빌드. project/engine-typescript/core/src 의 타입 표기만 지워 dist 에 둔다.
// 타입 검사와 .d.ts 는 pnpm verify 의 tsc 가 맡는다. 여기서는 화면과 Worker 가 읽을 JS 만 만든다.
// tsc 로 만들면 배포마다 4초가 걸린다. 타입만 지우는 node 내장 함수는 0.1초 안에 끝난다
import { stripTypeScriptTypes } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const core = join(import.meta.dirname, '..', 'engine-typescript', 'core');
await mkdir(join(core, 'dist'), { recursive: true });
for (const name of await readdir(join(core, 'src'))) {
  if (!name.endsWith('.ts')) continue;
  const source = await readFile(join(core, 'src', name), 'utf8');
  // 지운 자리는 빈칸으로 남는다. 줄 번호가 원본과 같아 오류 위치를 그대로 읽을 수 있다
  await writeFile(join(core, 'dist', name.replace(/\.ts$/, '.js')), stripTypeScriptTypes(source));
}
