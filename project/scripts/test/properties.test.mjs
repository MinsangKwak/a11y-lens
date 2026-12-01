'use strict';
// 서버와 화면의 순수 함수가 말없이 기대는 성질을 무작위 입력과 전수 확인으로 본다.
// 주소 방어, ZIP 읽기, 공유 보고서, 쿠키, 방문 집계, 사용량 표시가 대상이다.

import { strict as assert } from 'node:assert';
import test from 'node:test';
import { forAll } from '../../../engine-typescript/core/test/property.mjs';
import { checkUrl, isPublicV4, isPublicV6, judgeAnswers } from '../../../backend-cloudflare-workers/lib/guard.js';
import { LIMITS } from '../../../backend-cloudflare-workers/lib/plans.js';
import { cookie, parseCookies, sessionCookies } from '../../../backend-cloudflare-workers/lib/session.js';
import { PAGES, visitOf } from '../../../backend-cloudflare-workers/lib/visits.js';
import { ZipError, listZip, readEntry } from '../../../frontend-vanilla-js/lib/zip.js';
import { baseOf, findSheet, pagesOf } from '../../../frontend-vanilla-js/lib/zip-site.js';
import { LIMITS as UPLOAD, sizeText } from '../../../frontend-vanilla-js/lib/limits.js';
import { SHARE_MAX_ITEMS, safeLocation, slimReport, storedLength } from '../../../frontend-vanilla-js/lib/share-shape.js';
import { badgeSvg } from '../../../frontend-vanilla-js/lib/badge.js';
import { decode, ratio, sniffCharset, todayKst, usageView } from '../../../frontend-vanilla-js/lib/remote.js';
import { makeZip } from './make-zip.mjs';

const SELF = 'a11y-lens.example.com';

// 주소 한 건. 내부망을 찌르려는 꼴을 섞는다
const urlOf = (r) => {
  const host = r.pick([
    () => `${r.int(0, 255)}.${r.int(0, 255)}.${r.int(0, 255)}.${r.int(0, 255)}`,
    () => String(r.int(0, 0xffffffff)),
    () => '0x' + r.int(0, 0xffffffff).toString(16),
    () => `0${r.int(0, 255).toString(8)}.${r.int(0, 255)}.${r.int(0, 65535)}`,
    () => `${r.int(0, 255)}。${r.int(0, 255)}。${r.int(0, 255)}。${r.int(0, 255)}`,
    () => `[${r.pick(['::1', '::ffff:10.0.0.1', 'fe80::1', '2001:db8::1', '2606:4700::1111'])}]`,
    () => r.pick(['localhost', 'LOCALHOST.', 'intranet', 'router.lan', 'db.internal', 'a.local', 'x.home.arpa', 'svc.corp', SELF, SELF.toUpperCase() + '.']),
    () => `${r.string('abcxyz', 8, 1)}.${r.pick(['com', 'kr', 'co.kr', 'io', 'test', 'invalid', 'onion'])}${r.bool(0.2) ? '.' : ''}`,
    () => `한글.${r.pick(['kr', 'com'])}`,
  ])();
  const scheme = r.pick(['https://', 'http://', 'HTTPS://', 'ftp://', 'file://', 'javascript:', 'data:', '//', '']);
  const auth = r.bool(0.15) ? `${r.string('ab', 3, 1)}${r.bool() ? ':pw' : ''}@` : '';
  const port = r.bool(0.2) ? `:${r.pick([80, 443, 8080, 22, 3000])}` : '';
  return `${r.bool(0.1) ? ' ' : ''}${scheme}${auth}${host}${port}${r.pick(['', '/', '/a/b?q=1#h', '/%2e%2e/'])}`;
};

test('통과한 주소는 기본 포트의 http(s), 계정 없음, 점이 있는 공개 이름뿐이다', () =>
  forAll(urlOf, (raw) => {
    const got = checkUrl(raw, SELF);
    if (!got.ok) return assert.equal(typeof got.reason, 'string');
    const { url } = got;
    assert.ok(['http:', 'https:'].includes(url.protocol), raw);
    assert.deepEqual([url.username, url.password, url.port], ['', '', ''], raw);
    const host = url.hostname.replace(/\.$/, '');
    assert.ok(host.includes('.') && !/^[\d.]+$/.test(host) && !host.startsWith('['), raw);
    assert.ok(!/\.(localhost|local|internal|lan|intranet|corp|home|arpa|test|invalid|onion)$/.test(host), raw);
    assert.notEqual(host, SELF);
    // 통과한 주소를 다시 걸러도 같은 답이 나온다. 넘겨진 주소를 걸음마다 다시 거르는 쪽이 이 성질에 기댄다
    assert.equal(checkUrl(url.href, SELF).url.href, url.href);
  }, { runs: 6000 }));

test('숫자 주소는 어떤 표기로 적어도 통과하지 못한다', () =>
  forAll((r) => {
    const n = r.int(0, 0xffffffff);
    const parts = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    return r.pick([
      parts.join('.'), String(n), '0x' + n.toString(16), parts.map((p) => '0x' + p.toString(16)).join('.'), parts.map((p) => '0' + p.toString(8)).join('.'),
      `${parts[0]}.${(n & 0xffffff)}`, parts.join('。'), parts.join('.') + '.',
    ]);
  }, (host) => {
    for (const scheme of ['http', 'https']) assert.equal(checkUrl(`${scheme}://${host}/`, SELF).ok, false, host);
  }, { runs: 4000 }));

test('한도보다 긴 주소와 글자가 아닌 값은 받지 않는다', () =>
  forAll((r) => r.pick([null, undefined, 5, {}, [], '', '   ', 'https://a.com/' + 'x'.repeat(r.int(LIMITS.urlLength - 20, LIMITS.urlLength + 20))]), (raw) => {
    const got = checkUrl(raw, SELF);
    if (typeof raw !== 'string' || !raw.trim() || raw.length > LIMITS.urlLength) assert.deepEqual(got, { ok: false, reason: 'invalid' });
    else assert.equal(got.ok, true);
  }, { runs: 400 }));

// IANA 특수 목적 대역. 엔진과 따로 적은 기준표다(주소, 접두 길이)
const SPECIAL_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([text, bits]) => {
  const [a, b, c, d] = text.split('.').map(Number);
  return { base: ((a << 24) | (b << 16) | (c << 8) | d) >>> 0, mask: bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0 };
});
const special = (n) => SPECIAL_V4.some(({ base, mask }) => ((n & mask) >>> 0) === base);

test('IPv4 공인 판정은 /24 대역 16,777,216개 전체에서 기준표와 같다', () => {
  // 전수 확인. 판정은 앞 세 칸만 보므로 /24 마다 한 번씩 보면 IPv4 주소 전체를 본 것이다(끝 칸은 아래 테스트가 본다)
  let mismatches = 0;
  let publics = 0;
  for (let a = 0; a < 256; a += 1) {
    for (let b = 0; b < 256; b += 1) {
      const head = `${a}.${b}.`;
      for (let c = 0; c < 256; c += 1) {
        const open = isPublicV4(`${head}${c}.1`);
        if (open) publics += 1;
        if (open === special(((a << 24) | (b << 16) | (c << 8) | 1) >>> 0)) mismatches += 1;
      }
    }
  }
  assert.equal(mismatches, 0);
  // 기준표의 대역 크기를 더해 손으로 낸 값이다
  assert.equal(publics, 16777216 - 2315268);
});

test('IPv4 판정은 끝 칸에 좌우되지 않고, 주소 꼴이 아니면 공인이 아니다', () =>
  forAll((r) => [r.int(0, 255), r.int(0, 255), r.int(0, 255), r.int(0, 255), r.int(0, 255)], ([a, b, c, d, e]) => {
    assert.equal(isPublicV4(`${a}.${b}.${c}.${d}`), isPublicV4(`${a}.${b}.${c}.${e}`));
    assert.equal(isPublicV4(`${a}.${b}.${c}.${d + 256}`), false);
    assert.equal(isPublicV4(`${a}.${b}.${c}`), false);
    assert.equal(isPublicV4(` ${a}.${b}.${c}.${d}`), false);
  }, { runs: 3000 }));

const hextets = (r) => Array.from({ length: 8 }, () => (r.bool(0.4) ? 0 : r.int(0, 0xffff)));
const v6Text = (p) => p.map((n) => n.toString(16)).join(':');

test('IPv6 는 2000::/3 안에서만 공인이고, IPv4 를 품은 주소는 속의 IPv4 로 판정한다', () =>
  forAll((r) => ({ p: hextets(r), v4: [r.int(0, 255), r.int(0, 255), r.int(0, 255), r.int(0, 255)], first: r.pick([0x2001, 0x2400, 0x2606, 0x2a00, 0x3fff, 0xfc00, 0xfe80, 0xff02, 0, 0x64, 0x2002]) }), ({ p, v4, first }) => {
    const q = [first, ...p.slice(1)];
    if (isPublicV6(v6Text(q))) assert.equal(q[0] >> 13, 1, v6Text(q));
    if (isPublicV6(v6Text(p))) assert.equal(p[0] >> 13, 1, v6Text(p));
    const dotted = v4.join('.');
    const inner = isPublicV4(dotted);
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    assert.equal(isPublicV6(`::ffff:${dotted}`), inner);
    assert.equal(isPublicV6(`::ffff:${hi}:${lo}`), inner);
    assert.equal(isPublicV6(`64:ff9b::${dotted}`), inner);
    assert.equal(isPublicV6(`2002:${hi}:${lo}::1`), inner);
    // 줄여 쓴 꼴과 다 쓴 꼴은 같은 답이다
    assert.equal(isPublicV6(v6Text(q).replace(/(^|:)0(:0)+(:|$)/, '::')), isPublicV6(v6Text(q)));
  }, { runs: 4000 }));

test('읽지 못한 IPv6 글자는 공인으로 보지 않는다', () =>
  forAll((r) => r.string('0123456789abcdefg:.%/ ', 30), (text) => {
    const open = isPublicV6(text);
    if (open) assert.match(text.split('%')[0], /^[0-9a-f:.]+$/);
  }, { runs: 5000 }));

test('DNS 답에 내부 주소가 하나라도 섞이면 막고, 주소가 없으면 막는다', () =>
  forAll((r) => r.array((x) => x.pick([
    { type: 1, data: '93.184.216.34' }, { type: 1, data: '10.0.0.5' }, { type: 1, data: '169.254.169.254' }, { type: 28, data: '2606:4700::1111' },
    { type: 28, data: '::1' }, { type: 28, data: 'fe80::1' }, { type: 5, data: 'alias.example.com.' }, null, { type: 1 }, { type: 1, data: 'x' },
  ]), 6), (answers) => {
    const got = judgeAnswers(answers);
    const addresses = answers.filter((a) => a && (a.type === 1 || a.type === 28));
    const allPublic = addresses.every((a) => ['93.184.216.34', '2606:4700::1111'].includes(a.data));
    assert.deepEqual(got, !addresses.length ? { ok: false, reason: 'unresolved' } : allPublic ? { ok: true } : { ok: false, reason: 'private' });
  }, { runs: 2000 }));

const zipFiles = (r) => r.array((x) => ({
  path: x.array((y) => y.string('abc가나.-_ ', 6, 1), 3, 1).join('/') + x.pick(['.html', '.css', '.js', '', '/']),
  content: x.string('<p>가나다 abc</p>\n', 300),
  store: x.bool(0.3),
}), 6, 1);

test('ZIP 은 넣은 그대로 읽히고, 선언보다 크게 풀리지 않는다', () =>
  forAll(zipFiles, async (files) => {
    const bytes = makeZip(files);
    const entries = listZip(bytes);
    const kept = files.filter((f) => !f.path.endsWith('/'));
    assert.deepEqual(entries.map((e) => e.path), kept.map((f) => f.path));
    for (const [i, entry] of entries.entries()) {
      const want = Buffer.from(kept[i].content);
      assert.deepEqual(Buffer.from(await readEntry(bytes, entry)), want);
      if (want.length > 1) await assert.rejects(readEntry(bytes, entry, want.length - 1), ZipError);
    }
  }, { runs: 200 }));

test('깨뜨린 ZIP 은 안내할 수 있는 오류로만 끝나고, 풀린 크기는 한도를 넘지 않는다', () =>
  forAll((r) => {
    const bytes = makeZip(zipFiles(r));
    const broken = bytes.slice(0, r.bool(0.2) ? r.int(0, bytes.length) : bytes.length);
    for (let i = r.int(0, 6); i > 0 && broken.length; i -= 1) broken[r.int(0, broken.length - 1)] = r.int(0, 255);
    return { broken, limit: r.int(0, 400) };
  }, async ({ broken, limit }) => {
    let entries;
    try {
      entries = listZip(broken);
    } catch (error) {
      return assert.ok(error instanceof ZipError, String(error));
    }
    for (const entry of entries) {
      try {
        assert.ok((await readEntry(broken, entry, limit)).length <= limit);
      } catch (error) {
        assert.ok(error instanceof ZipError, String(error?.stack ?? error));
      }
    }
  }, { runs: 1500 }));

test('아무 바이트나 ZIP 으로 읽어도 안내할 수 있는 오류로만 끝난다', () =>
  forAll((r) => {
    const bytes = r.bytes(200);
    // 끝 기록의 서명을 심어 목록 읽기까지 들어가게 한다
    if (bytes.length >= 22 && r.bool(0.7)) bytes.set([0x50, 0x4b, 0x05, 0x06], r.int(0, bytes.length - 22));
    return bytes;
  }, (bytes) => {
    try { listZip(bytes); } catch (error) { assert.ok(error instanceof ZipError, String(error?.stack ?? error)); }
  }, { runs: 4000 }));

test('ZIP 안의 스타일 주소는 ../ 를 아무리 써도 ZIP 안의 항목만 가리킨다', () =>
  forAll((r) => {
    const paths = r.array((x) => x.array((y) => y.string('abc', 3, 1), 3, 1).join('/') + '.css', 5, 1);
    const page = r.array((y) => y.string('abc', 3, 1), 3, 1).join('/') + '.html';
    const href = r.pick(['', '../', '../../', '/', '../../../../', './', 'https://cdn.example.com/', '//evil.example/', '%2e%2e/']) + r.pick(paths);
    return { paths, page, href };
  }, ({ paths, page, href }) => {
    const byPath = new Map(paths.map((path) => [path, { path }]));
    let resolved;
    try { resolved = new URL(href, baseOf(page)).href; } catch { resolved = href; }
    const got = findSheet(byPath, resolved, page);
    if (got) assert.ok(paths.includes(got.path));
    if (/^https:\/\/cdn|^\/\/evil/.test(href)) assert.equal(got, null);
  }, { runs: 3000 }));

test('ZIP 에서 고르는 화면은 한도를 넘지 않고 넘친 수를 정확히 센다', () =>
  forAll((r) => r.array((x) => {
    const path = x.array((y) => y.pick(['a', 'b', 'node_modules', 'dist', 'docs']), 3).concat(x.pick(['index.html', 'a.htm', 'b.HTML', 'c.css'])).join('/');
    return { path, name: path.slice(path.lastIndexOf('/') + 1) };
  }, 60), (entries) => {
    const { pages, more } = pagesOf(entries);
    const eligible = entries.filter((e) => /\.html?$/i.test(e.name) && !/(^|\/)(node_modules|dist)\//.test(e.path));
    assert.ok(pages.length <= UPLOAD.pages);
    assert.equal(pages.length + more, eligible.length);
    for (let i = 1; i < pages.length; i += 1) assert.ok(pages[i - 1].path.split('/').length <= pages[i].path.split('/').length);
  }, { runs: 1500 }));

const junk = (r, depth = 3) => {
  const kind = r.int(0, depth > 0 ? 7 : 5);
  if (kind === 0) return null;
  if (kind === 1) return r.int(-3, 400);
  if (kind === 2) return r.string('ab<>"#. >[]=\'가\u0000?', 40);
  if (kind === 3) return r.bool();
  if (kind === 4) return r.pick(['fail', 'undeterminable', 'allowed', 'image-alt', '2026-11-30T00:00:00Z', 'rgb(1, 2, 3)', '#abc', 'https://user:pw@a.example.com/p?token=secret#x']);
  if (kind === 5) return r.float() * 30;
  if (kind === 6) return r.array((x) => junk(x, depth - 1), 5);
  const keys = ['findings', 'scannedAt', 'source', 'fetch', 'url', 'axe', 'issues', 'review', 'rules', 'verdict', 'selector', 'ratio', 'required', 'fg', 'bg', 'text', 'html', 'rule', 'counts', 'fail', 'scope', 'contrast', 'status', 'errors'];
  return Object.fromEntries(r.array((x) => [x.pick(keys), junk(x, depth - 1)], 8));
};
const reportOf = (r) => ({
  ...junk(r),
  scannedAt: r.bool(0.9) ? '2026-11-30T01:02:03Z' : r.string('ab1', 4),
  findings: r.bool(0.9) ? r.array((x) => (x.bool(0.8) ? { verdict: x.pick(['fail', 'undeterminable', 'allowed', 'x']), selector: x.pick(['body > p', '#a[title="비밀"]', '<script>', 'a'.repeat(400)]), ratio: x.float() * 25, fg: x.pick(['rgb(1, 2, 3)', 'url(x)', '#fff']), text: '비밀 글귀', html: '<b>' } : junk(x, 1)), 260) : junk(r, 1),
});
const ALLOWED_KEYS = ['tool', 'source', 'scannedAt', 'status', 'coverage', 'scope', 'checks', 'options', 'scanned', 'errors', 'findings', 'counts', 'axe', 'fetch'];

test('공유 보고서는 정한 칸만 남기고, 다시 줄여도 달라지지 않는다', () =>
  forAll(reportOf, (raw) => {
    const slim = slimReport(raw);
    if (!Array.isArray(raw.findings) || Number.isNaN(new Date(raw.scannedAt).getTime())) return assert.equal(slim, null);
    for (const key of Object.keys(slim)) assert.ok(ALLOWED_KEYS.includes(key), key);
    assert.ok(slim.findings.length <= SHARE_MAX_ITEMS);
    for (const f of slim.findings) {
      assert.deepEqual(Object.keys(f).sort(), ['bg', 'fg', 'ratio', 'required', 'selector', 'verdict']);
      assert.ok(!/["'<=]/.test(f.selector), f.selector);
    }
    // 글귀, 마크업, 주소의 질의와 계정은 어디에도 남지 않는다
    const text = JSON.stringify(slim);
    for (const secret of ['비밀', '<b>', 'token=secret', 'user:pw']) assert.ok(!text.includes(secret), secret);
    // 화면이 줄여 보낸 것을 Worker 가 다시 줄인다. 두 번 줄여도 같아야 건수가 바뀌지 않는다
    assert.deepEqual(slimReport(JSON.parse(text)), slim);
    // 잘린 목록보다 건수가 작게 적히는 일은 없다
    assert.ok(slim.counts.fail >= slim.findings.filter((f) => f.verdict === 'fail').length);
    const objects = raw.findings.filter((f) => f && typeof f === 'object');
    assert.equal(slim.counts.fail, objects.filter((f) => f.verdict === 'fail').length);
    // 모르는 판정은 목록에서 직접 확인으로 바뀐다. 건수도 같은 기준으로 센다
    assert.equal(slim.counts.undeterminable, objects.filter((f) => f.verdict !== 'fail' && f.verdict !== 'allowed').length);
  }, { runs: 2500 }));

test('DB 가 재는 보고서 길이는 빈칸을 넣어 적은 길이와 같다', () =>
  forAll((r) => junk(r, 4), (value) => {
    if (value === undefined) return;
    const clean = JSON.parse(JSON.stringify(value ?? null));
    // jsonb 의 글자 표기와 같은 규칙으로 직접 적어 본다
    const write = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v)
      : Array.isArray(v) ? `[${v.map(write).join(', ')}]`
        : `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${write(x)}`).join(', ')}}`);
    assert.equal(storedLength(clean), write(clean).length);
  }, { runs: 2500 }));

test('공유하는 자리 표기에는 속성값과 따옴표가 남지 않는다', () =>
  forAll((r) => r.string('ab #.>[]="\'<가:()→-_\n', 60), (text) => {
    const got = safeLocation(text);
    assert.ok(got === '' || (!/["'<=]/.test(got) && got.length <= 700), got);
    assert.equal(safeLocation(got), got);
  }, { runs: 4000 }));

test('배지는 어떤 값이 와도 정해진 글자와 색만 담는다', () =>
  forAll((r) => [r.pick([r.int(-5, 105), null, 50.5, '7', '"><script>', NaN]), r.pick(['good', 'fair', 'poor', 'none', '__proto__', 'constructor', '"><script>', undefined])], ([score, grade]) => {
    const svg = badgeSvg(score, grade);
    assert.ok(!svg.includes('script') && !svg.includes('undefined') && !svg.includes('NaN'), svg);
    const known = Number.isInteger(score) && score >= 0 && score <= 100;
    assert.ok(svg.includes(known ? `${score}점` : '점수 없음'));
    assert.match(svg, /fill="#(1a7f37|8a5a00|b42318|57606a)"/);
  }, { runs: 1500 }));

test('쿠키는 쓴 대로 읽히고, 토큰 꼴이 아니면 세션 쿠키를 만들지 않는다', () =>
  forAll((r) => ({ pairs: r.array((x) => [x.string('abcXYZ_-', 8, 1), x.string('abc123._~+/=-', 20)], 5), token: r.string('abc.-_~+/= ;\n"', 30), life: r.pick([undefined, -5, 0, 30, 3600, 1e9, 'x']) }), ({ pairs, token, life }) => {
    const jar = parseCookies(pairs.map(([k, v]) => `${k}=${v}`).join('; '));
    const last = new Map(pairs);
    for (const [k, v] of last) assert.equal(jar[k], v);
    const made = sessionCookies({ access_token: token, refresh_token: token, expires_in: life });
    const fine = /^[\w.~+/=-]{1,4096}$/.test(token);
    assert.equal(made !== null, fine);
    if (!made) return;
    for (const line of made) assert.match(line, /; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=\d+$/);
    const age = Number(/Max-Age=(\d+)/.exec(made[0])[1]);
    assert.ok(age >= 60 && age <= 86400, String(age));
    assert.match(cookie('__Host-x', token, 1), /^__Host-x=/);
  }, { runs: 2500 }));

test('방문은 정해 둔 화면의 문서 요청만 세고, 유입 표시는 정해진 꼴만 남는다', () =>
  forAll((r) => ({
    path: r.pick([...PAGES, '/api/me', '/try', '/x/', '/site.css']), method: r.pick(['GET', 'GET', 'POST', 'HEAD']),
    query: r.pick(['', '?from=resume', '?from=' + r.string('abAB-<>1', 30), '?from=a&from=b']),
    headers: Object.fromEntries([
      ['user-agent', r.pick(['Mozilla/5.0 Chrome/130', 'Googlebot/2.1', 'curl/8', '', 'kakaotalk-scrap'])], ['sec-fetch-dest', r.pick(['document', 'image', 'empty', null])],
      ['accept', r.pick(['text/html,*/*', 'image/png', null])], ['sec-purpose', r.pick([null, null, 'prefetch'])],
      ['referer', r.pick([null, 'https://self.example.com/try/', 'https://www.google.com/search?q=secret', 'not a url', 'https://' + 'a'.repeat(80) + '.com/', 'https://EVIL.example.com/?x=<b>'])],
    ].filter(([, v]) => v !== null)),
  }), ({ path, method, query, headers }) => {
    const url = new URL(`https://self.example.com${path}${query}`);
    const visit = visitOf(new Request(url, { method, headers }), url);
    const agent = headers['user-agent'] ?? '';
    if (method !== 'GET' || !PAGES.includes(path) || !agent || /bot|curl|scrap/i.test(agent) || headers['sec-purpose']) return assert.equal(visit, null);
    if (headers['sec-fetch-dest'] ? headers['sec-fetch-dest'] !== 'document' : !(headers.accept ?? '').includes('text/html')) return assert.equal(visit, null);
    assert.equal(visit.path, path);
    // 유입 표시에는 호스트 이름까지만 남는다. 검색어나 경로는 남지 않는다
    assert.match(visit.source, /^(direct|internal|ref:other|ref:[a-z0-9.-]{1,70}|[a-z0-9-]{1,24})$/);
    assert.ok(!visit.source.includes('secret'));
  }, { runs: 4000 }));

test('사용량 표시는 음수가 되지 않고, 날이 바뀌면 오늘 쓴 횟수는 0 이다', () =>
  forAll((r) => ({ used: r.int(0, 12), daily: r.int(0, 10), bonus: r.int(0, 5), sameDay: r.bool(), value: r.int(-5, 50), max: r.int(-2, 40) }), ({ used, daily, bonus, sameDay, value, max }) => {
    const today = todayKst(new Date('2026-11-30T15:00:00Z'));
    assert.equal(today, '2026-12-01');
    const view = usageView({ signedIn: true, day: sameDay ? today : '2026-11-30', used, daily, bonus }, today);
    assert.equal(view.used, sameDay ? used : 0);
    assert.equal(view.left, Math.max(0, daily - view.used) + bonus);
    assert.ok(view.left >= bonus);
    const filled = ratio(value, max);
    assert.ok(filled >= 0 && filled <= 1);
  }, { runs: 2000 }));

test('크기 표시는 한도를 1바이트라도 넘으면 한도와 다른 글자로 보인다', () => {
  // 전수는 아니고 한도 값 전체의 경계다. 넘은 값이 한도와 같은 글자로 보이면 거절 이유를 알 수 없다
  for (const limit of [UPLOAD.perFile, UPLOAD.total, UPLOAD.zip, 5_000_000, 20_000_000, 512_000, 999, 1000]) {
    assert.notEqual(sizeText(limit + 1), sizeText(limit), String(limit));
  }
});

test('크기 표시는 값이 커질 때 작아 보이지 않는다', () =>
  forAll((r) => [r.int(0, 40_000_000), r.int(0, 2000)], ([bytes, more]) => {
    const amount = (text) => parseFloat(text) * (text.endsWith('MB') ? 1e6 : text.endsWith('KB') ? 1e3 : 1);
    assert.ok(amount(sizeText(bytes + more)) >= amount(sizeText(bytes)), `${bytes} + ${more}`);
    assert.ok(amount(sizeText(bytes)) >= bytes);
  }, { runs: 4000 }));

test('글자 인코딩 판정은 어떤 바이트가 와도 터지지 않고 글자를 돌려준다', () =>
  forAll((r) => [r.bytes(120), r.pick(['', 'utf-8', 'EUC-KR', 'x-unknown', '"quoted"', 'utf-8;x'])], ([bytes, header]) => {
    const charset = sniffCharset(bytes, header);
    assert.equal(typeof charset, 'string');
    assert.equal(typeof decode(bytes, charset), 'string');
  }, { runs: 2000 }));
