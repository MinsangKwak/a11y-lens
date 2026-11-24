'use strict';
// 주소로 검사. 서버는 문서와 스타일시트를 받아 주기만 하고, 문서 해석과 판정은 검사 프레임이 한다.
// 여기는 받아 온 바이트를 글자로 풀어 프레임에 넘기고, 프레임이 알려 준 스타일시트를 마저 받아 온다
import { $ } from '/lib/dom.js';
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
const collect = async (sheets, scan, charset) => {
  const styles = [];
  let applied = 0;
  for (const [i, href] of sheets.slice(0, MAX_STYLES).entries()) {
    say(`스타일시트를 받는 중입니다… (${i + 1} / ${sheets.length})`);
    const got = href ? await fetchStyle(scan, href) : { ok: false };
    if (!got.ok) {
      styles.push(null);
      continue;
    }
    // 선언이 없는 스타일시트는 문서의 인코딩을 따른다
    const declared = /^@charset\s+"([\w-]+)"/i.exec(String.fromCharCode(...got.bytes.subarray(0, 64)))?.[1];
    styles.push(decode(got.bytes, got.headers.get('x-charset') || declared || charset));
    applied += 1;
  }
  return { styles, applied };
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

const scan = async () => {
  const url = $('url').value.trim();
  if (!url) {
    say('검사할 주소를 넣어 주세요.');
    $('url').focus();
    return;
  }
  if (!me.status.consent) {
    if (!(await askConsent())) {
      say('동의하지 않아 주소 검사를 하지 않았습니다. ZIP · HTML 검사는 그대로 쓸 수 있습니다.');
      $('url').focus();
      return;
    }
    if (!(await agree(me.consentVersion))) {
      say('동의를 남기지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      return;
    }
    me.status.consent = true;
  }
  $('run-url').disabled = true;
  say('검사 엔진을 준비하고 있습니다…');
  if (!await tools.prepareRunner()) {
    $('run-url').disabled = false;
    say('검사 엔진을 불러오지 못했습니다. 다시 검사해 주세요.');
    return;
  }
  say('서버가 문서를 받아 오는 중입니다…');
  // 해시 경로는 브라우저 안에서만 쓰며 HTTP로 가져올 초기 문서에는 필요하지 않다.
  const page = await fetchPage(url.split('#', 1)[0]);
  if (!page.ok) {
    $('run-url').disabled = false;
    say(failureText(page.status, page.body));
    if (page.status === 401) await refresh();
    return;
  }
  const scanId = page.headers.get('x-scan-id');
  const finalUrl = page.headers.get('x-final-url');
  try { rememberStatus(JSON.parse(page.headers.get('x-usage'))); } catch { /* 표시만 늦는다. 다음 확인에서 맞춰진다 */ }
  const charset = sniffCharset(page.bytes, page.headers.get('x-charset') ?? '');
  const html = decode(page.bytes, charset);
  const found = await tools.inspect(html, finalUrl);
  const { styles, applied } = await collect(found.sheets, scanId, charset);
  const imports = found.imports + styles.reduce((n, css) => n + (css?.match(/@import\b/gi)?.length ?? 0), 0);
  const info = { url: finalUrl, stylesFound: found.sheets.length, stylesApplied: applied, imports, scripts: found.scripts, frames: found.frames };
  const shown = new URL(finalUrl);
  const started = tools.start(html, shown.host + shown.pathname, {
    styles,
    fetch: info,
    done: (report) => {
      $('run-url').disabled = false;
      // 반영하지 못한 스타일의 주의는 결과 단계가 report.fetch 로 그린다
      say(`${shown.host}${shown.pathname} 검사를 마쳤습니다.`);
      if (report.status === 'limited') {
        say('초기 문서만 검사했습니다. 실제 화면을 확인할 수 없어 계정에 완료 결과를 남기지 않았습니다.');
        return;
      }
      if (report.status !== 'complete') {
        say('검사 일부를 마치지 못했습니다. 결과의 실패 항목을 확인해 주세요. 계정에는 완료한 검사로 기록하지 않았습니다.');
        return;
      }
      const count = (v) => report.findings.filter((f) => f.verdict === v).length;
      // 서버에는 수치만 보낸다. 선택자와 글귀는 이 창에만 있다
      finishScan(scanId, {
        scanned: report.scanned,
        fail: count('fail'),
        undeterminable: count('undeterminable'),
        issues: report.axe ? report.axe.issues.filter((i) => i.verdict === 'fail').length : 0,
        stylesFound: info.stylesFound,
        stylesApplied: info.stylesApplied,
      });
    },
    failed: () => {
      $('run-url').disabled = false;
      say('검사 결과를 받지 못했습니다. 원본을 확인한 뒤 다시 시도해 주세요.');
    },
  });
  if (!started) {
    $('run-url').disabled = false;
    say('검사 엔진을 불러오는 중입니다. 잠시 뒤 다시 눌러 주세요.');
    return;
  }
  say('받아 온 문서를 검사하는 중입니다…');
};

const refresh = async (account = fetchMe()) => {
  me = await account.catch(() => null);
  const signedIn = Boolean(me?.configured && me.user);
  $('url-gate').hidden = signedIn;
  $('url-form').hidden = !signedIn;
};

export const init = async (given, account) => {
  tools = given;
  $('url-form').addEventListener('submit', (event) => {
    event.preventDefault();
    scan().catch(() => {
      $('run-url').disabled = false;
      say('문서나 스타일시트를 확인하지 못했습니다. 잠시 뒤 다시 검사해 주세요.');
    });
  });
  await refresh(account);
};

