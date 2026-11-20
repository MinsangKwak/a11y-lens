import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import * as core from '@a11y-lens/core';

const require = createRequire(import.meta.url);
const src = fileURLToPath(new URL('../src/', import.meta.url));
const options = { minNormal: 4.5, minLarge: 3, allowedColors: [] };

// 실제 IPC와 Inspector 소스를 실행하되 Electron 창과 대상 페이지만 모의 객체로 둔다.
function appHarness({ failAxe = false, navigateDuringScan = false } = {}) {
  const handlers = new Map();
  const calls = [];
  let preferences;
  let windowOptions;
  class WebContentsView {
    constructor(opts) {
      preferences = opts.webPreferences;
      let evaluation = 0;
      let navigation;
      this.webContents = {
        on(_event, handler) { navigation = handler; },
        getURL: () => 'https://example.test/final',
        isLoadingMainFrame: () => false,
        async capturePage(rect) { calls.push({ rect }); return { isEmpty: () => false, toDataURL: () => 'local-shot' }; },
        async insertCSS(css) { calls.push({ css }); },
        async executeJavaScriptInIsolatedWorld(world, scripts) {
          calls.push({ world, code: scripts[0].code });
          if (scripts[0].code.includes('scrollIntoView')) return { x: 8, y: 12, width: 120, height: 44 };
          evaluation += 1;
          if (evaluation === 1) return { scanned: 4, findings: [] };
          if (evaluation === 2) return;
          if (navigateDuringScan) navigation({ isMainFrame: true });
          if (failAxe) throw new Error('접근성 실행 실패');
          return {
            violations: [{
              id: 'image-alt', impact: 'serious', help: '대체 텍스트 필요',
              nodes: [{ target: ['#image'], html: '<img id="image">' }],
            }],
            incomplete: [], passes: [], inapplicable: [],
          };
        },
      };
    }
    setBounds() {}
  }
  class BrowserWindow {
    constructor(options) { windowOptions = options; }
    contentView = { addChildView() {} };
    webContents = { send() {} };
    once() {}
    loadFile() {}
    loadURL() {}
    show() {}
  }
  const electron = {
    WebContentsView, BrowserWindow,
    session: { fromPartition: (name) => name },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    app: {
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on() {},
    },
  };
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const module = { exports: {} };
    cache.set(path, module);
    // CJS 테스트 로더에서도 원래 소스의 파일 위치를 보존한다.
    const source = readFileSync(path, 'utf8').replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path).href));
    const compiled = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      fileName: path,
    }).outputText;
    const localRequire = (name) => {
      if (name === 'electron') return electron;
      if (name === '@a11y-lens/core') return core;
      if (name === 'axe-core') return { source: '/* 접근성 라이브러리 */' };
      if (name === './auth.js') return {
        finish() {}, onChange() {}, registerScheme() {}, signIn() {}, signOut() {}, who() {},
      };
      if (name === './history.js') return { projects() {}, addProject() {}, save() {}, lastTwo() {} };
      if (name.startsWith('.')) return load(resolve(dirname(path), name.replace(/\.js$/, '.ts')));
      return require(name);
    };
    vm.runInNewContext(compiled, {
      exports: module.exports, module, require: localRequire,
      process: { env: {}, platform: 'linux' }, console,
    }, { filename: path });
    return module.exports;
  }
  load(resolve(src, 'main/index.ts'));
  return { handlers, calls, preferences: () => preferences, windowOptions: () => windowOptions };
}

test('일반 검사 IPC가 실제 Inspector의 명암비와 접근성 어댑터를 함께 호출한다', async () => {
  const app = appHarness();
  await Promise.resolve();
  const result = await app.handlers.get('audit:run')(null, options);
  assert.equal(result.scanned, 4);
  assert.equal(result.url, 'https://example.test/final');
  assert.equal(result.axe.issues[0].rule, 'image-alt');
  assert.equal(result.axe.issues[0].selector, '#image');
  const runs = app.calls.filter((call) => call.code);
  assert.equal(runs.length, 3, '명암비 실행·axe 주입·규칙 실행이 모두 필요하다');
  assert.ok(runs.every((call) => call.world === 999));
  assert.equal(runs[1].code, '/* 접근성 라이브러리 */');
  assert.equal(app.preferences().nodeIntegration, false);
  assert.equal(app.preferences().contextIsolation, true);
  assert.equal(app.preferences().session, 'persist:target');
});

test('일반 검사 IPC는 접근성 실행 실패를 성공 결과로 바꾸지 않는다', async () => {
  const app = appHarness({ failAxe: true });
  await Promise.resolve();
  await assert.rejects(app.handlers.get('audit:run')(null, options), /접근성 실행 실패/);
});

test('검사 대상이 아직 없으면 일반 검사 IPC는 명시적으로 실패한다', () => {
  const app = appHarness();
  assert.throws(() => app.handlers.get('audit:run')(null, options), /검사 대상이 준비되지/);
});

test('첫 프레임의 창 바탕은 공통 CSS와 같고 준비되기 전에는 숨겨 둔다', async () => {
  const app = appHarness();
  await Promise.resolve();
  const css = readFileSync(new URL('../src/renderer/src/app.css', import.meta.url), 'utf8');
  const background = css.match(/--bg:\s*(#[a-f\d]+)/i)[1];
  assert.equal(app.windowOptions().backgroundColor, background);
  assert.equal(app.windowOptions().show, false);
  assert.equal(basename(app.windowOptions().webPreferences.preload), 'index.mjs');
});

test('스크롤 뒤에 받은 현재 좌표를 캡처에 사용한다', async () => {
  const app = appHarness();
  await Promise.resolve();
  await app.handlers.get('audit:run')(null, options);
  assert.equal(await app.handlers.get('audit:captureFinding')(null, '#item'), 'local-shot');
  assert.deepEqual(app.calls.at(-1).rect, { x: 8, y: 12, width: 120, height: 44 });
});

test('검사 도중 같은 주소가 다시 열려도 이전 결과를 저장하지 않는다', async () => {
  const app = appHarness({ navigateDuringScan: true });
  await Promise.resolve();
  await assert.rejects(app.handlers.get('audit:run')(null, options), /페이지가 바뀌었습니다/);
});
