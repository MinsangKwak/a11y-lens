'use strict';
// 주소 검사에서는 공개 문서 또는 클라우드 브라우저의 렌더링 결과를 검사 프레임으로 전달한다.
// 여기는 받아 온 바이트를 글자로 풀어 프레임에 넘기고, 프레임이 알려 준 스타일시트를 마저 받아 온다
import { $ } from '/lib/dom.js';
import { readSession, writeSession, SESSION_KEYS } from '/lib/store.js';
import { watchUrlLogin } from './url-login.js';
import { agree, fetchMe, fetchPage, fetchStyle, finishScan, rememberStatus } from '/lib/api.js';
import { decode, failureText, sniffCharset } from '/lib/remote.js';

const MAX_STYLES = 12;

const status = $('url-status');
const dialog = $('consent');
let me = null;
// 검사 화면이 넘겨주는 길 — start: 검사 시작, inspect: 프레임에 문서 묻기, prepareRunner: 검사 프레임 준비
let tools = null;

const say = (text) => { status.textContent = text; };

// 바깥 스타일시트를 서버를 거쳐 받는다. 어느 것을 받을지는 검사 프레임이 문서를 읽어 알려 준다 —
// 받아 온 문서를 이 페이지에서 해석하지 않는다
const collect = async (sheets, scan, charset, signal) => {
  const urls = sheets.slice(0, MAX_STYLES);
  const styles = Array(urls.length).fill(null);
  const deadline = AbortSignal.timeout(18000);
  const assets = AbortSignal.any([signal, deadline]);
  let next = 0;
  let received = 0;
  const read = async () => {
    while (next < urls.length) {
      signal.throwIfAborted();
      const index = next++;
      const href = urls[index];
      if (href && !deadline.aborted) {
        const got = await fetchStyle(scan, href, assets).catch(() => ({ ok: false }));
        if (got.ok) {
          const declared = /^@charset\s+"([\w-]+)"/i.exec(String.fromCharCode(...got.bytes.subarray(0, 64)))?.[1];
          styles[index] = decode(got.bytes, got.headers.get('x-charset') || declared || charset);
        }
      }
      signal.throwIfAborted();
      received += 1;
      say(`스타일시트를 확인하는 중입니다… (${received} / ${urls.length})`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(urls.length, 3) }, read));
  return { styles, applied: styles.filter((css) => css !== null).length };
};

// 동의 창을 띄우고 답을 기다린다. Esc 로 닫으면 동의하지 않은 것이다
const askConsent = () => new Promise((done) => {
  $('consent-stored').textContent = me.limits.storedScans;
  $('consent-days').textContent = me.limits.retentionDays;
  const answer = (value) => () => {
    dialog.close();
    done(value);
  };
  $('consent-yes').onclick = answer(true);
  $('consent-no').onclick = answer(false);
  dialog.oncancel = () => done(false);
  dialog.showModal();
  // 첫 버튼이 아니라 제목에서 읽기 시작하게 한다. 내용을 듣기 전에 동의 버튼에 닿지 않게 하려는 것이다
  $('consent-title').focus();
});

let active = null;
let comparisonSalt;

async function comparisonKey(target) {
  const base = target.origin + target.pathname;
  if (!target.search && !target.hash) return target.host + target.pathname;
  // 같은 탭에서 결과를 복원해도 같은 화면끼리 비교하고, 주소의 쿼리와 해시는 기록하지 않는다.
  if (!comparisonSalt) {
    comparisonSalt = readSession(SESSION_KEYS.urlSalt, null) || crypto.randomUUID();
    writeSession(SESSION_KEYS.urlSalt, comparisonSalt);
  }
  const encoded = new TextEncoder().encode(comparisonSalt + target.href);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
  return base + '/' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const cancel = () => {
  if (!active) return;
  active.abort();
  say('주소 검사를 중단했습니다.');
};

const scan = async (signal) => {
  const input = $('url').value.trim();
  if (!input) {
    say('검사할 주소를 넣어 주세요.');
    $('url').focus();
    return;
  }
  if (!me?.status) {
    say('로그인 후 주소 검사를 이용해 주세요.');
    return;
  }
  if (!me.status.consent) {
    if (!(await askConsent())) {
      say('동의하지 않아 주소 검사를 하지 않았습니다. ZIP · HTML 검사는 그대로 쓸 수 있습니다.');
      $('url').focus();
      return;
    }
    signal.throwIfAborted();
    if (!(await agree(me.consentVersion))) {
      say('동의를 남기지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      return;
    }
    me.status.consent = true;
  }
  signal.throwIfAborted();
  say('검사 엔진을 준비하고 있습니다…');
  const ready = await tools.prepareRunner();
  signal.throwIfAborted();
  if (!ready) {
    say('검사 엔진을 불러오지 못했습니다. 다시 검사해 주세요.');
    return;
  }
  say('공개 주소를 여는 중입니다…');
  const progress = setTimeout(() => {
    if (!signal.aborted) say('화면을 준비하고 있습니다. 동적 페이지는 클라우드 브라우저가 본문을 그릴 때까지 기다립니다…');
  }, 1800);
  let page;
  try {
    const deadline = AbortSignal.timeout(60000);
    page = await fetchPage(input, AbortSignal.any([signal, deadline])).catch((error) => {
      if (deadline.aborted && !signal.aborted) return { ok: false, status: 504, body: { error: 'fetch', reason: 'render-timeout' } };
      throw error;
    });
  } finally {
    clearTimeout(progress);
  }
  signal.throwIfAborted();
  if (!page.ok) {
    say(failureText(page.status, page.body));
    if (page.status === 401) await refresh();
    return;
  }
  const scanId = page.headers.get('x-scan-id');
  const finalUrl = new URL(page.headers.get('x-final-url'));
  const requested = new URL(input);
  const mode = page.headers.get('x-scan-mode') === 'rendered' ? 'rendered' : 'static';
  try { rememberStatus(JSON.parse(page.headers.get('x-usage'))); } catch { /* 다음 계정 조회에서 사용량을 갱신한다. */ }
  say(mode === 'rendered' ? '렌더링된 화면을 읽는 중입니다…' : '받아 온 HTML을 읽는 중입니다…');
  const charset = sniffCharset(page.bytes, page.headers.get('x-charset') || '');
  const html = decode(page.bytes, charset);
  const found = await tools.inspect(html, finalUrl.href);
  signal.throwIfAborted();
  const { styles, applied } = await collect(found.sheets, scanId, charset, signal);
  signal.throwIfAborted();
  const source = finalUrl.host + finalUrl.pathname;
  const imports = found.imports + styles.reduce((sum, css) => sum + (css?.match(/@import\b/gi)?.length ?? 0), 0);
  const info = { url: finalUrl.origin + finalUrl.pathname, mode, hashRoute: Boolean(requested.hash), stylesFound: found.sheets.length, stylesApplied: applied, imports, scripts: found.scripts, frames: found.frames };
  say('화면을 검사하는 중입니다…');
  const key = await comparisonKey(requested);
  signal.throwIfAborted();
  const report = await new Promise((resolve) => {
    const started = tools.start(html, source, { styles, fetch: info, key, done: resolve, failed: () => resolve(null) });
    if (!started) resolve(null);
  });
  signal.throwIfAborted();
  if (!report) {
    say('검사 결과를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    return;
  }
  if (report.status !== 'complete') {
    say('검사 범위를 모두 확인할 수 없어 계정에 완료 결과를 남기지 않았습니다.');
    return;
  }
  say(`${source} 검사를 마쳤습니다.`);
  const count = (verdict) => report.findings.filter((finding) => finding.verdict === verdict).length;
  finishScan(scanId, {
    scanned: report.scanned,
    fail: count('fail'),
    undeterminable: count('undeterminable'),
    issues: report.axe?.issues.filter((item) => item.verdict === 'fail').length ?? 0,
    stylesFound: info.stylesFound,
    stylesApplied: info.stylesApplied,
  }).then((saved) => {
    if (!saved?.ok && !signal.aborted && !$('step-result').hidden && $('status').textContent === `${source} 검사를 마쳤습니다.`) {
      $('work-save-note').textContent = '검사는 마쳤지만 결과 수치를 계정에 저장하지 못했습니다.';
    }
  });
};

const refresh = async (account = fetchMe()) => {
  me = await account.catch(() => null);
  const signedIn = Boolean(me?.configured && me.user);
  $('url-gate').hidden = signedIn;
  $('url-form').hidden = !signedIn;
  return signedIn;
};

export const init = async (given, account, homeAddress) => {
  tools = given;
  $('url-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (active) return;
    const controller = new AbortController();
    active = controller;
    $('run-url').disabled = true;
    const release = () => {
      if (controller !== active) return;
      active = null;
      $('run-url').disabled = false;
    };
    controller.signal.addEventListener('abort', release, { once: true });
    scan(controller.signal).catch(() => {
      if (!controller.signal.aborted) say('문서나 스타일시트를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    }).finally(release);
  });
  $('back-scope').addEventListener('click', cancel);
  $('url').addEventListener('input', cancel);
  for (const radio of document.querySelectorAll('input[name="kind"]')) {
    radio.addEventListener('change', () => { if (radio.value !== 'url') cancel(); });
  }
  window.addEventListener('pagehide', cancel);
  const initialized = refresh(account);
  watchUrlLogin(homeAddress, () => initialized.then(() => refresh()), say);
  await initialized;
  if (homeAddress && $('url').value === homeAddress && !$('url-form').hidden && !$('kind-url').hidden && !$('step-source').hidden) {
    $('url-form').requestSubmit();
  }
};

