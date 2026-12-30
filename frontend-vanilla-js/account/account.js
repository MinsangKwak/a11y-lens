'use strict';
// 내 계정. 로그인 상태에 따라 로그인 길 또는 사용량 · 기록 · 삭제를 보여 준다
import { $, el, copyText, download } from '/lib/dom.js';
import { addWatch, createKey, deleteAccount, deleteFiles, deleteScans, deleteShares, fetchMe, fetchSource, fileState, history, keys, logout, removeWatches, revokeKey, shares, watches } from '/lib/api.js';
import { changeText, sameScoring } from '/lib/remote.js';
import { sizeText } from '/lib/limits.js';
import { t, locale } from '/lib/i18n.js';
import { viewTabs } from '/lib/view-tabs.js';

const state = $('state');
const fromUrlScan = location.hash === '#url-scan';
$('close-login-tab').addEventListener('click', () => {
  window.close();
  state.textContent = t('처음 주소를 입력한 검사 탭으로 돌아가세요.');
});
const show = (id, on) => { $(id).hidden = !on; };

// 지우는 일은 한 번 더 묻는다. 묻는 동안 초점은 취소에 둔다. Enter 를 잇달아 눌러도 지워지지 않는다
// Esc 는 취소와 같고, 취소하면 처음 누른 버튼으로 초점이 돌아간다. 지우는 동안에는 확인 버튼을 다시 누를 수 없다
const confirmStep = (prefix, start, message, run) => {
  const status = $(`${prefix}-status`);
  const yes = $(`${prefix}-confirm`);
  const no = $(`${prefix}-cancel`);
  let busy = false;
  const set = (on) => {
    start.hidden = on;
    yes.hidden = !on;
    no.hidden = !on;
    (on ? no : start).focus();
  };
  const cancel = () => {
    status.textContent = t('지우지 않았습니다.');
    set(false);
  };
  start.addEventListener('click', () => {
    status.textContent = message;
    set(true);
  });
  no.addEventListener('click', cancel);
  for (const button of [yes, no]) button.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || busy) return;
    event.preventDefault();
    cancel();
  });
  yes.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    yes.disabled = no.disabled = true;
    let ok = false;
    let result = t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    try { [ok, result] = await run(); } catch { ok = false; } finally {
      busy = false;
      yes.disabled = no.disabled = false;
    }
    // 실패하면 확인 단계를 그대로 두고 까닭만 알린다. 다시 시도하거나 취소할 수 있다
    if (!ok) {
      status.textContent = result;
      no.focus();
      return;
    }
    set(false);
    // 버튼이 사라지거나 비활성이 될 수 있어 결과 문장으로 초점을 옮긴다.
    // 계정을 지우면 이 구역째 숨겨지므로 그때는 맨 위의 상태 문장에 적는다
    const target = status.offsetParent ? status : state;
    target.textContent = result;
    target.tabIndex = -1;
    target.focus();
  });
};

const resultOf = (s) => {
  if (!s) return t('검사를 마치지 못함');
  const parts = s.scanned === 0 ? [t('명암비 측정 대상 없음')] : [t('텍스트 요소 {scanned}개', { scanned: s.scanned }), t('명암비 미달 {fail}', { fail: s.fail }), t('판단 불가 {undeterminable}', { undeterminable: s.undeterminable })];
  parts.push(t('규칙 위반 {issues}', { issues: s.issues }));
  if (s.stylesFound > s.stylesApplied) parts.push(t('스타일 {0}개 미반영', { 0: s.stylesFound - s.stylesApplied }));
  if (Number.isInteger(s.score)) parts.unshift(t('{score}점', { score: s.score }));
  return parts.join(' · ');
};

// 재검사 목록의 앞 점수를 견줄 수 있는지 볼 때도 쓴다
let pastScans = [];

const loadHistory = async () => {
  const { scans } = await history();
  pastScans = scans;
  const body = $('history');
  body.replaceChildren();
  for (const [index, scan] of scans.entries()) {
    const row = el('tr');
    row.append(el('td', 'num', new Date(scan.at).toLocaleString(locale)));
    row.append(el('td', '', scan.host + scan.path));
    row.append(el('td', '', resultOf(scan.summary)));
    // 목록은 새 것부터다. 같은 주소의 바로 앞 기록(더 오래된 것 중 첫 줄)과 수치를 견준다
    const earlier = scans.slice(index + 1).find((other) => other.host === scan.host && other.path === scan.path && other.summary);
    row.append(el('td', '', changeText(earlier?.summary, scan.summary)));
    const watchCell = el('td');
    const watch = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('재검사 목록에 추가'));
    watch.type = 'button';
    watch.setAttribute('aria-label', t('{host}{path} 재검사 목록에 추가', { host: scan.host, path: scan.path }));
    watch.addEventListener('click', async () => {
      const added = await addWatch(scan.host, scan.path).catch(() => null);
      $('watch-status').textContent = added?.ok ? t('{host}{path} 를 재검사 목록에 넣었습니다.', { host: scan.host, path: scan.path }) : added?.status === 429 ? t('재검사 목록이 가득 찼습니다. 쓰지 않는 주소를 뺀 뒤 다시 넣어 주세요.') : t('재검사 목록에 넣지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      if (added?.ok) await loadWatches();
      $('watch-status').tabIndex = -1;
      $('watch-status').focus();
    });
    watchCell.append(watch);
    row.append(watchCell);
    const cell = el('td');
    const button = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('지우기'));
    button.type = 'button';
    button.setAttribute('aria-label', t('{host}{path} 기록 지우기', { host: scan.host, path: scan.path }));
    button.addEventListener('click', async () => {
      const ok = await deleteScans(scan.id);
      $('clear-status').textContent = ok ? t('기록 한 건을 지웠습니다.') : t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      if (ok) await refresh();
    });
    cell.append(button);
    row.append(cell);
    body.append(row);
  }
  show('history-empty', scans.length === 0);
  $('clear').disabled = scans.length === 0;
};

// 저장한 파일 검사. 원본은 누를 때 받아 온다 — 목록에는 싣지 않는다
const loadFiles = async (me) => {
  const got = await fileState().catch(() => null);
  const state = got?.body?.status;
  // 저장 표가 아직 없는 서버에서는 이 구역을 보이지 않는다
  show('saved', Boolean(state));
  if (!state) return;
  $('m-storage').textContent = `${sizeText(state.usedBytes)} / ${sizeText(state.storageBytes)}`;
  const body = $('files');
  body.replaceChildren();
  const status = $('fclear-status');
  for (const file of got.body.files) {
    const row = el('tr');
    row.append(el('td', 'num', new Date(file.at).toLocaleString(locale)));
    row.append(el('td', '', `${file.name} · ${sizeText(file.bytes)}${file.kind === 'zip' ? t(' · 화면 {pages}개', { pages: file.pages }) : ''}`));
    row.append(el('td', '', resultOf(file.summary)));
    const source = el('td');
    if (file.keep && file.sealed) {
      const get = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('내려받기'));
      get.type = 'button';
      get.setAttribute('aria-label', t('{name} 원본 내려받기', { name: file.name }));
      get.addEventListener('click', async () => {
        status.textContent = t('{name} 원본을 받는 중입니다…', { name: file.name });
        const blob = await fetchSource(file.id, file.bytes, me.files.chunkBytes).catch(() => null);
        if (!blob) {
          status.textContent = t('원본을 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
          return;
        }
        // 받은 원본은 열지 않고 파일로만 내려 준다. 이 페이지에서 해석하지 않는다
        download(file.name, blob, 'application/octet-stream');
        status.textContent = t('{name} 원본을 내려받았습니다.', { name: file.name });
      });
      source.append(get);
    } else {
      source.append(el('span', 'dim', t('요약만 저장됨')));
    }
    row.append(source);
    const cell = el('td');
    const button = el('button', 'kms-btn kms-btn--secondary kms-btn--small', t('지우기'));
    button.type = 'button';
    button.setAttribute('aria-label', t('{name} 기록 지우기', { name: file.name }));
    button.addEventListener('click', async () => {
      const ok = await deleteFiles(file.id);
      if (ok) await loadFiles(me);
      status.textContent = ok ? t('기록 한 건을 원본과 함께 지웠습니다.') : t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    });
    cell.append(button);
    row.append(cell);
    body.append(row);
  }
  show('files-empty', got.body.files.length === 0);
  $('fclear').disabled = got.body.files.length === 0;
};

let account = null;

const simpleRows = (bodyId, emptyId, items, build) => {
  const body = $(bodyId);
  body.replaceChildren();
  for (const item of items) {
    const row = el('tr');
    build(row, item);
    body.append(row);
  }
  show(emptyId, items.length === 0);
};

const actionCell = (row, label, name, run) => {
  const cell = el('td');
  const button = el('button', 'kms-btn kms-btn--secondary kms-btn--small', label);
  button.type = 'button';
  button.setAttribute('aria-label', `${name} ${label}`);
  button.addEventListener('click', run);
  cell.append(button);
  row.append(cell);
};

// 표가 아직 없는 서버(backend-cloudflare-workers/supabase/web-extras.sql 실행 전)에서는 구역을 보이지 않는다
const loadShares = async () => {
  const got = await shares().catch(() => null);
  show('shares', Boolean(got?.ok));
  if (!got?.ok) return;
  simpleRows('share-rows', 'shares-empty', got.body.shares, (row, s) => {
    const expired = Date.parse(s.expires_at) <= Date.now();
    row.append(el('td', 'num', new Date(s.created_at).toLocaleString(locale)), el('td', '', s.title), el('td', 'num', Number.isInteger(s.score) ? t('{score}점', { score: s.score }) : t('점수 없음')),
      el('td', 'num', expired ? t('기간이 지나 열리지 않음') : new Date(s.expires_at).toLocaleString(locale)));
    actionCell(row, t('지우기'), t('{title} 공유 링크', { title: s.title }), async () => {
      const ok = await deleteShares(s.id);
      if (ok) await loadShares();
      $('sclear-status').textContent = ok ? t('공유 링크 한 개를 지웠습니다. 그 주소는 더 열리지 않습니다.') : t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    });
  });
  $('sclear').disabled = got.body.shares.length === 0;
};

const loadWatches = async () => {
  const got = await watches().catch(() => null);
  show('watching', Boolean(got?.ok));
  if (!got?.ok) return;
  const every = (account?.watches?.everyDays ?? 7) * 86400000;
  $('watch-max').textContent = account?.watches?.max ?? 3;
  simpleRows('watch-rows', 'watch-empty', got.body.watches, (row, w) => {
    const due = !w.last_at || Date.now() - Date.parse(w.last_at) >= every;
    // 계산 방식이 다른 앞 점수는 나란히 적지 않는다
    const moved = Number.isInteger(w.prev_score) && Number.isInteger(w.last_score) && sameScoring(pastScans, w.host, w.path) ? t(' (앞 검사 {prev_score}점)', { prev_score: w.prev_score }) : '';
    row.append(el('td', '', w.host + w.path), el('td', 'num', w.last_at ? new Date(w.last_at).toLocaleString(locale) : t('아직 없음')),
      el('td', 'num', Number.isInteger(w.last_score) ? t('{last_score}점{moved}', { last_score: w.last_score, moved }) : t('점수 없음')));
    const state = el('td');
    if (due) {
      const again = el('a', '', t('다시 검사할 때입니다'));
      again.href = `/try/?kind=url#url=${encodeURIComponent(`https://${w.host}${w.path}`)}`;
      state.append(again);
    } else {
      state.append(t('{0} 에 알림', { 0: new Date(Date.parse(w.last_at) + every).toLocaleDateString(locale) }));
    }
    row.append(state);
    actionCell(row, t('빼기'), t('{host}{path} 재검사 목록에서', { host: w.host, path: w.path }), async () => {
      const ok = await removeWatches(w.id);
      if (ok) await loadWatches();
      $('watch-status').textContent = ok ? t('재검사 목록에서 뺐습니다.') : t('빼지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    });
  });
};

const loadKeys = async () => {
  const got = await keys().catch(() => null);
  show('api-keys', Boolean(got?.ok));
  if (!got?.ok) return;
  $('key-max').textContent = account?.api?.keys ?? 2;
  $('key-daily').textContent = got.body.daily;
  simpleRows('key-rows', 'keys-empty', got.body.keys, (row, k) => {
    row.append(el('td', '', k.name), el('td', '', `${k.prefix}…`), el('td', 'num', `${k.today} / ${got.body.daily}`), el('td', 'num', k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString(locale) : t('사용 기록 없음')));
    if (k.revoked) {
      row.append(el('td', 'dim', t('꺼짐')));
      return;
    }
    actionCell(row, t('끄기'), t('{name} 키', { name: k.name }), async () => {
      const ok = await revokeKey(k.id);
      if (ok) await loadKeys();
      $('key-status').textContent = ok ? t('{name} 키를 껐습니다. 이 키로는 더 부를 수 없습니다.', { name: k.name }) : t('끄지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    });
  });
};

$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('key-name').value.trim();
  if (!name) {
    $('key-status').textContent = t('키 이름을 적어 주세요.');
    $('key-name').focus();
    return;
  }
  const made = await createKey(name).catch(() => null);
  if (!made?.ok) {
    $('key-status').textContent = made?.status === 429 ? t('키를 더 만들 수 없습니다. 쓰지 않는 키를 끈 뒤 다시 만들어 주세요.') : t('키를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    return;
  }
  show('key-once', true);
  $('key-value').value = made.body.key;
  $('key-name').value = '';
  $('key-status').textContent = t('키를 만들었습니다. 이 화면을 벗어나면 다시 볼 수 없으니 지금 복사해 두세요.');
  await loadKeys();
  $('key-value').focus();
  $('key-value').select();
});
$('key-copy').addEventListener('click', () => copyText($('key-value').value, $('key-status'), t('키를 복사했습니다.')));

const refresh = async () => {
  const me = await fetchMe().catch(() => null);
  if (!me?.configured) {
    state.textContent = t('계정 상태를 확인하지 못했습니다. 잠시 뒤 다시 열어 주세요.');
    return;
  }
  const signedIn = Boolean(me.user);
  show('signed-out', !signedIn);
  show('return-to-checker', signedIn && fromUrlScan);
  for (const id of ['signed-in', 'records', 'leave']) show(id, signedIn);
  $('account-tabs').hidden = !signedIn;
  if (!signedIn) for (const id of ['shares', 'watching', 'api-keys']) show(id, false);
  account = signedIn ? me : null;
  if (!signedIn) {
    show('saved', false);
    // 왜 로그인이 끝났는지 말하지 않으면 고장으로 읽힌다
    if (me.displaced) state.textContent = t('같은 계정으로 다른 곳에서 로그인해 이 브라우저의 로그인이 끝났습니다. 한 계정은 한 곳에서만 쓸 수 있습니다.');
    else state.textContent = new URLSearchParams(location.search).get('login') === 'failed' ? t('로그인을 마치지 못했습니다. 다시 시도해 주세요.') : t('로그인하면 사용량과 검사 기록을 확인할 수 있습니다.');
    const box = $('providers');
    box.replaceChildren();
    for (const p of me.providers) {
      const a = el('a', 'kms-btn', t('{label}로 로그인', { label: t(p.label) }));
      a.href = `/api/auth/login?provider=${encodeURIComponent(p.id)}&next=${encodeURIComponent(fromUrlScan ? '/account/#url-scan' : '/account/')}`;
      box.append(a);
    }
    if (!me.providers.length) box.append(t('로그인 제공자가 아직 설정되지 않았습니다.'));
    return;
  }
  const s = me.status;
  state.textContent = fromUrlScan ? t('로그인했습니다. 처음 주소를 입력한 탭에서 검사를 계속하세요.') : t('로그인했습니다.');
  $('who').textContent = me.user.email ? `${me.user.email} · ${s.plan === 'free' ? t('무료 플랜') : s.plan}` : s.plan === 'free' ? t('무료 플랜') : s.plan;
  $('m-used').textContent = t('{0}회 남음 · 하루 {1}회', { 0: Math.max(0, s.daily - s.used), 1: s.daily });
  $('m-reset').textContent = s.used >= s.daily ? t('오늘 횟수를 모두 썼습니다. 한국 시간 자정에 다시 채워집니다. 예제와 HTML 검사는 계속 쓸 수 있습니다.') : t('남은 횟수는 한국 시간 자정에 다시 채워집니다.');
  $('m-stored').textContent = `${s.stored} / ${s.storedLimit}`;
  $('m-bonus').textContent = t('{bonus}회', { bonus: s.bonus });
  // 이어진 제공자는 이름만, 아직 잇지 않은 제공자는 잇는 길을 보여 준다
  const list = $('linked');
  list.replaceChildren();
  for (const p of me.providers) {
    const item = el('li');
    item.append(el('span', '', t(p.label)));
    if (me.user.providers.includes(p.id)) {
      item.append(el('span', 'dim', t('연결됨')));
    } else {
      const a = el('a', '', t('{label} 연결하기', { label: t(p.label) }));
      a.href = `/api/auth/link?provider=${encodeURIComponent(p.id)}`;
      item.append(a);
    }
    list.append(item);
  }
  const why = new URLSearchParams(location.search).get('link');
  if (why === 'taken') state.textContent = t('그 로그인은 이미 다른 계정에 이어져 있습니다. 그 계정으로 로그인해 계정을 지운 뒤 다시 이어 주세요.');
  if (why === 'failed') state.textContent = t('로그인을 잇지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  await loadHistory();
  await loadFiles(me);
  await Promise.all([loadShares(), loadWatches(), loadKeys()]);
};

$('logout').addEventListener('click', async () => {
  state.textContent = (await logout()) ? t('로그아웃했습니다.') : t('로그아웃하지 못했습니다.');
  await refresh();
});

confirmStep('clear', $('clear'), t('서버에 남은 검사 기록을 전부 지웁니다. 되돌릴 수 없고, 오늘 쓴 횟수는 돌아오지 않습니다.'), async () => {
  const ok = await deleteScans();
  if (ok) await refresh();
  return [ok, ok ? t('검사 기록을 전부 지웠습니다.') : t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.')];
});

confirmStep('fclear', $('fclear'), t('저장한 파일 검사의 기록과 원본을 전부 지웁니다. 되돌릴 수 없습니다.'), async () => {
  const ok = await deleteFiles();
  if (ok && account) await loadFiles(account);
  return [ok, ok ? t('파일 기록과 원본을 전부 지웠습니다.') : t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.')];
});

confirmStep('sclear', $('sclear'), t('공유 링크를 전부 지웁니다. 이미 전달한 주소도 더 열리지 않습니다.'), async () => {
  const ok = await deleteShares();
  if (ok) await loadShares();
  return [ok, ok ? t('공유 링크를 전부 지웠습니다.') : t('지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.')];
});

confirmStep('leave', $('leave-start'), t('계정과 이 계정에 연결된 모든 검사 기록 및 원본 파일을 지웁니다. 이전에 저장한 기록도 함께 삭제되며 복구할 수 없습니다.'), async () => {
  const ok = await deleteAccount();
  if (ok) await refresh();
  return [ok, ok ? t('계정을 지웠습니다.') : t('계정을 지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.')];
});

viewTabs($('account-tabs'));
refresh();
