'use strict';
// 주소 검사에서는 공개 문서 또는 클라우드 브라우저의 렌더링 결과를 검사 프레임으로 전달한다.
// 여기는 받아 온 바이트를 글자로 풀어 프레임에 넘기고, 프레임이 알려 준 스타일시트를 마저 받아 온다
import { $, el, askInDialog } from '/lib/dom.js';
import { readSession, writeSession, SESSION_KEYS } from '/lib/store.js';
import { watchUrlLogin } from './url-login.js';
import { agree, fetchMe, fetchPage, fetchStyle, finishScan, history, readSitemap, rememberStatus, watches } from '/lib/api.js';
import { countsOf } from './report-export.js';
import { decode, failureText, sameScoring, sniffCharset } from '/lib/remote.js';
import { sha256Hex } from '/lib/digest.js';
import { SCORING } from '/engine/score.js';
import { t, locale } from '/lib/i18n.js';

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
      say(t('스타일시트를 확인하는 중입니다… ({received} / {length})', { received, length: urls.length }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(urls.length, 3) }, read));
  return { styles, applied: styles.filter((css) => css !== null).length };
};

const askConsent = () => {
  $('consent-stored').textContent = me.limits.storedScans;
  $('consent-days').textContent = me.limits.retentionDays;
  return askInDialog(dialog, $('consent-yes'), $('consent-no'), $('consent-title'));
};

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
  return base + '/' + await sha256Hex(comparisonSalt + target.href);
}

const cancel = () => {
  if (!active) return;
  active.abort();
  say(t('주소 검사를 중단했습니다.'));
};

// 로그인과 동의를 확인한다. 검사해도 되면 true
const allowed = async (signal) => {
  if (!me?.status) {
    say(t('로그인 후 주소 검사를 이용해 주세요.'));
    return false;
  }
  if (!me.status.consent) {
    if (!(await askConsent())) {
      say(t('동의하지 않아 주소 검사를 하지 않았습니다. ZIP · HTML 검사는 그대로 쓸 수 있습니다.'));
      $('url').focus();
      return false;
    }
    signal.throwIfAborted();
    if (!(await agree(me.consentVersion))) {
      say(t('동의를 남기지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
      return false;
    }
    me.status.consent = true;
  }
  return true;
};

// 주소 하나를 검사한다. 마치면 { doc, report } 를, 못 마치면 { failed: 이유 } 를 돌려준다
const scan = async (signal, given) => {
  const input = (given ?? $('url').value).trim();
  if (!input) {
    say(t('검사할 주소를 넣어 주세요.'));
    $('url').focus();
    return { failed: t('주소 없음') };
  }
  if (!(await allowed(signal))) return { failed: t('동의하지 않음') };
  signal.throwIfAborted();
  say(t('검사 엔진을 준비하고 있습니다…'));
  const ready = await tools.prepareRunner();
  signal.throwIfAborted();
  if (!ready) {
    say(t('검사 엔진을 불러오지 못했습니다. 다시 검사해 주세요.'));
    return { failed: t('검사 엔진을 불러오지 못함') };
  }
  say(t('공개 주소를 여는 중입니다…'));
  const progress = setTimeout(() => {
    if (!signal.aborted) say(t('화면을 준비하고 있습니다. 동적 페이지는 클라우드 브라우저가 본문을 그릴 때까지 기다립니다…'));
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
    const why = failureText(page.status, page.body);
    say(why);
    if (page.status === 401) await refresh();
    return { failed: why, stop: page.status === 401 || page.status === 429 && page.body?.error === 'quota' };
  }
  const scanId = page.headers.get('x-scan-id');
  const finalUrl = new URL(page.headers.get('x-final-url'));
  const requested = new URL(input);
  const mode = page.headers.get('x-scan-mode') === 'rendered' ? 'rendered' : 'static';
  try { rememberStatus(JSON.parse(page.headers.get('x-usage'))); } catch { /* 다음 계정 조회에서 사용량을 갱신한다. */ }
  say(mode === 'rendered' ? t('렌더링된 화면을 읽는 중입니다…') : t('받아 온 HTML을 읽는 중입니다…'));
  const charset = sniffCharset(page.bytes, page.headers.get('x-charset') || '');
  const html = decode(page.bytes, charset);
  const found = await tools.inspect(html, finalUrl.href);
  signal.throwIfAborted();
  const { styles, applied } = await collect(found.sheets, scanId, charset, signal);
  signal.throwIfAborted();
  const source = finalUrl.host + finalUrl.pathname;
  const imports = found.imports + styles.reduce((sum, css) => sum + (css?.match(/@import\b/gi)?.length ?? 0), 0);
  const info = { url: finalUrl.origin + finalUrl.pathname, mode, hashRoute: Boolean(requested.hash), stylesFound: found.sheets.length, stylesApplied: applied, imports, scripts: found.scripts, frames: found.frames };
  say(t('화면을 검사하는 중입니다…'));
  const key = await comparisonKey(requested);
  signal.throwIfAborted();
  const report = await new Promise((resolve) => {
    const started = tools.start(html, source, { styles, fetch: info, key, done: resolve, failed: () => resolve(null) });
    if (!started) resolve(null);
  });
  signal.throwIfAborted();
  // 표에서 다시 열 때 서버를 거치지 않게 받아 둔 문서를 함께 돌려준다. 이 탭의 메모리에만 둔다
  const doc = { html, source, styles, fetch: info, key: `url:${key}` };
  if (!report) {
    say(t('검사 결과를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
    return { doc, failed: t('검사 결과를 받지 못함') };
  }
  if (report.status !== 'complete') {
    say(t('검사 범위를 모두 확인할 수 없어 계정에 완료 결과를 남기지 않았습니다.'));
    return { doc, report };
  }
  say(t('{source} 검사를 마쳤습니다.', { source }));
  const counts = countsOf(report);
  finishScan(scanId, {
    score: counts.score.score,
    scoring: SCORING,
    scanned: report.scanned,
    fail: counts.fail,
    undeterminable: counts.undeterminable,
    issues: counts.issues,
    stylesFound: info.stylesFound,
    stylesApplied: info.stylesApplied,
  }).then(async (saved) => {
    // 지난 점수의 계산 방식은 검사 기록에만 있다. 목록에 있는 주소일 때만 읽는다
    const past = Number.isInteger(saved.watch?.previous) ? await history().catch(() => null) : null;
    if (signal.aborted || $('step-result').hidden || $('status').textContent !== t('{source} 검사를 마쳤습니다.', { source })) return;
    if (!saved.ok) $('work-save-note').textContent = t('검사는 마쳤지만 결과 수치를 계정에 저장하지 못했습니다.');
    // 재검사 목록의 주소였으면 지난 점수와 견줘 알린다
    const w = saved.watch;
    if (w && Number.isInteger(w.previous) && Number.isInteger(w.score)) {
      $('work-save-note').textContent = !sameScoring(past?.scans, finalUrl.hostname, finalUrl.pathname.slice(0, 500)) ? t('재검사 목록의 주소입니다. 이번 점수는 {score}점입니다. 지난 점수와 계산 방식이 같은지 확인되지 않아 비교하지 않습니다.', { score: w.score })
        : w.score < w.previous ? t('재검사 목록의 주소입니다. 점수가 {previous}점에서 {score}점으로 내려갔습니다. 새로 생긴 자리를 확인하세요.', { previous: w.previous, score: w.score })
        : t('재검사 목록의 주소입니다. 지난 점수 {previous}점, 이번 점수 {score}점입니다.', { previous: w.previous, score: w.score });
    }
  });
  return { doc, report };
};

// ── 사이트맵으로 여러 페이지 ─────────────────────────────────────────────────
const mapStatus = (text) => { $('sitemap-status').textContent = text; };
let mapMax = 5;
let mapLeft = 0;
// 실행 버튼 옆에 이번에 쓸 횟수와 남은 횟수를 적는다. 목록을 읽는 것은 세지 않는다
const showCost = () => {
  const picked = $('sitemap-list').querySelectorAll('input:checked').length;
  $('sitemap-cost').hidden = false;
  $('sitemap-cost').textContent = t('고른 {picked}페이지를 검사하면 주소 검사 {picked}회를 씁니다. 오늘 남은 횟수는 {left}회이고 한국 시간 자정에 다시 채워집니다.', { picked, left: mapLeft });
};

const readMap = async (signal) => {
  const input = $('url').value.trim();
  if (!input) {
    mapStatus(t('위 칸에 사이트 주소나 sitemap.xml 주소를 넣어 주세요.'));
    $('url').focus();
    return;
  }
  if (!(await allowed(signal))) return;
  mapStatus(t('사이트맵을 읽는 중입니다…'));
  const got = await readSitemap(input, signal);
  if (!got.ok) {
    mapStatus(failureText(got.status, got.body));
    return;
  }
  mapMax = Math.min(got.body.max, got.body.left);
  mapLeft = got.body.left;
  const list = $('sitemap-list');
  list.replaceChildren();
  got.body.pages.forEach((href, index) => {
    const label = el('label');
    const box = el('input', 'kms-check__input');
    box.type = 'checkbox';
    box.value = href;
    box.checked = index < mapMax;
    box.addEventListener('change', showCost);
    label.append(box, el('span', '', href));
    list.append(label);
  });
  $('sitemap-box').hidden = false;
  $('sitemap-run').hidden = false;
  showCost();
  mapStatus(t('같은 사이트의 페이지 {total}개 중 {length}개를 보여 줍니다. 오늘 남은 횟수에 맞춰 {mapMax}개까지 고를 수 있습니다.', { total: got.body.total, length: got.body.pages.length, mapMax }));
  list.querySelector('input')?.focus();
};

const runMap = async (signal) => {
  const picked = [...$('sitemap-list').querySelectorAll('input:checked')].map((box) => box.value);
  if (!picked.length) {
    mapStatus(t('검사할 페이지를 하나 이상 골라 주세요.'));
    return;
  }
  if (picked.length > mapMax) {
    mapStatus(t('한 번에 {mapMax}개까지 검사합니다. 지금 {length}개를 골랐습니다.', { mapMax, length: picked.length }));
    return;
  }
  const entries = [];
  for (const [index, href] of picked.entries()) {
    signal.throwIfAborted();
    mapStatus(t('{length}개 중 {0}번째 페이지를 검사하는 중입니다…', { length: picked.length, 0: index + 1 }));
    const result = await scan(signal, href);
    entries.push({ doc: result.doc ?? { source: href }, report: result.report ?? null, failed: result.failed });
    // 로그인이 끝났거나 횟수를 다 썼으면 남은 페이지를 더 보내지 않는다
    if (result.stop) break;
  }
  const done = entries.filter((entry) => entry.report).length;
  if (done) tools.listScanned(t('사이트맵에서 고른 {length}개 중 {done}개를 검사했습니다. 화면 이름을 누르면 받아 둔 문서로 상세 결과를 다시 엽니다(횟수를 쓰지 않습니다).', { length: picked.length, done }), entries);
  mapStatus(t('{length}개 중 {done}개를 검사했습니다.', { length: picked.length, done }));
};

// 재검사 목록에서 일주일이 지난 주소를 알린다. 서버가 대신 검사하지 않고, 누르면 주소 칸에 채운다
const showDue = async () => {
  const got = await watches().catch(() => null);
  const every = (me?.watches?.everyDays ?? 7) * 86400000;
  const due = (got?.body?.watches ?? []).filter((w) => !w.last_at || Date.now() - Date.parse(w.last_at) >= every);
  $('watch-due').hidden = due.length === 0;
  const list = $('watch-due-list');
  list.replaceChildren();
  for (const w of due) {
    const item = el('li');
    const fill = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('{host}{path} 주소 넣기', { host: w.host, path: w.path }));
    fill.type = 'button';
    fill.addEventListener('click', () => {
      $('url').value = `https://${w.host}${w.path}`;
      $('url').focus();
    });
    item.append(fill, el('span', 'hint', w.last_at ? t(' 마지막 검사 {0}{1}', { 0: new Date(w.last_at).toLocaleDateString(locale), 1: Number.isInteger(w.last_score) ? t(' · {last_score}점', { last_score: w.last_score }) : '' }) : t(' 아직 검사하지 않음')));
    list.append(item);
  }
};

const refresh = async (account = fetchMe()) => {
  me = await account.catch(() => null);
  const signedIn = Boolean(me?.configured && me.user);
  $('url-gate').hidden = signedIn;
  $('url-form').hidden = !signedIn;
  $('sitemap').hidden = !signedIn;
  if (signedIn) {
    $('sitemap-max').textContent = me.sitemap?.pages ?? 5;
    showDue();
  } else {
    $('watch-due').hidden = true;
  }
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
      if (!controller.signal.aborted) say(t('문서나 스타일시트를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
    }).finally(release);
  });
  // 사이트맵 읽기와 여러 페이지 검사도 주소 검사와 같은 자리를 쓴다. 한 번에 하나만 돈다
  const guarded = (button, run) => button.addEventListener('click', () => {
    if (active) return;
    const controller = new AbortController();
    active = controller;
    for (const id of ['run-url', 'sitemap-read', 'sitemap-run']) $(id).disabled = true;
    const release = () => {
      if (controller === active) active = null;
      for (const id of ['run-url', 'sitemap-read', 'sitemap-run']) $(id).disabled = false;
    };
    controller.signal.addEventListener('abort', release, { once: true });
    run(controller.signal).catch(() => {
      if (!controller.signal.aborted) mapStatus(t('사이트맵 검사를 마치지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
    }).finally(release);
  });
  guarded($('sitemap-read'), readMap);
  guarded($('sitemap-run'), runMap);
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

