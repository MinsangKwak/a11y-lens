import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/main/history.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function historyWith(from) {
  const db = { from, auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } };
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => name === './auth.js' ? { db } : require(name) });
  return exports;
}

test('본문은 저장하지 않고 모든 결과가 기록된 뒤에만 실제 URL 이력을 공개한다', async () => {
  for (const fail of [false, true]) {
    const actions = [];
    let visibleUrl;
    const history = historyWith((table) => ({
      insert(value) {
        actions.push('insert:' + table);
        if (table === 'scans') {
          visibleUrl = value.url;
          assert.match(visibleUrl, /^urn:a11y-lens:pending:/);
          return { select: () => ({ single: async () => ({ data: { id: 'scan' } }) }) };
        }
        assert.equal(value[0].snippet, '');
        assert.ok(!JSON.stringify(value).includes('로컬 본문'));
        return { error: fail ? new Error('저장 실패') : null };
      },
      update({ url }) {
        actions.push('publish');
        visibleUrl = url;
        return { eq: () => ({ select: () => ({ single: async () => ({ data: { id: 'scan' } }) }) }) };
      },
      delete() {
        actions.push('cleanup');
        return { eq: () => ({ eq: (key, pending) => { assert.equal(key, 'url'); assert.equal(pending, visibleUrl); } }) };
      },
    }));
    const saving = history.save('project', 'https://example.test/', {}, { scanned: 1, findings: [{ text: '로컬 본문' }] });
    if (fail) await assert.rejects(saving, /저장 실패/);
    else assert.equal(await saving, 'scan');
    assert.deepEqual(actions, ['insert:scans', 'insert:findings', fail ? 'cleanup' : 'publish']);
  }
});

test('조회 응답 한도가 요청보다 작아도 마지막 결과까지 지난 이력과 대조한다', async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => ({ selector: '#n' + i, snippet: '기존 본문', ratio: 2 }));
  const history = historyWith((table) => {
    const query = {
      select() { return query; },
      eq() { return query; },
      order() { return query; },
      limit: async () => ({ data: [{ id: 'scan', at: '2026-01-01' }] }),
      range: async (from, to) => ({ data: rows.slice(from, Math.min(to + 1, from + 250)) }),
    };
    assert.ok(['scans', 'findings'].includes(table));
    return query;
  });
  const [snapshot] = await history.lastTwo('project', 'https://example.test/');
  assert.equal(snapshot.findings.length, 1001);
  assert.equal(snapshot.findings.at(-1).selector, '#n1000');
  assert.equal(snapshot.findings[0].text, '기존 본문');
});
