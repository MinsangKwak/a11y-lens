'use strict';
// 내 계정. 로그인 상태에 따라 로그인 길 또는 사용량 · 기록 · 삭제를 보여 준다
import { $, el } from '/lib/dom.js';
import { deleteAccount, deleteFiles, deleteScans, fetchMe, fetchSource, fileState, history, logout } from '/lib/api.js';
import { sizeText } from '/lib/limits.js';

const state = $('state');
const fromUrlScan = location.hash === '#url-scan';
$('close-login-tab').addEventListener('click', () => {
  window.close();
  state.textContent = '처음 주소를 입력한 검사 탭으로 돌아가세요.';
});
const show = (id, on) => { $(id).hidden = !on; };

// 지우는 일은 한 번 더 묻는다. 묻는 동안 초점을 확인 버튼으로 옮겨 무엇을 누르게 되는지 알린다
const confirmStep = (prefix, start, message, run) => {
  const status = $(`${prefix}-status`);
  const set = (on) => {
    start.hidden = on;
    $(`${prefix}-confirm`).hidden = !on;
    $(`${prefix}-cancel`).hidden = !on;
    (on ? $(`${prefix}-confirm`) : start).focus();
  };
  start.addEventListener('click', () => {
    status.textContent = message;
    set(true);
  });
  $(`${prefix}-cancel`).addEventListener('click', () => {
    status.textContent = '지우지 않았습니다.';
    set(false);
  });
  $(`${prefix}-confirm`).addEventListener('click', async () => {
    set(false);
    const message = await run();
    // 버튼이 사라지거나 비활성이 될 수 있어 결과 문장으로 초점을 옮긴다.
    // 계정을 지우면 이 구역째 숨겨지므로 그때는 맨 위의 상태 문장에 적는다
    const target = status.offsetParent ? status : state;
    target.textContent = message;
    target.tabIndex = -1;
    target.focus();
  });
};

const resultOf = (s) => {
  if (!s) return '검사를 마치지 못함';
  const parts = s.scanned === 0 ? ['명암비 측정 대상 없음'] : [`텍스트 요소 ${s.scanned}개`, `명암비 미달 ${s.fail}`, `판단 불가 ${s.undeterminable}`];
  parts.push(`규칙 위반 ${s.issues}`);
  if (s.stylesFound > s.stylesApplied) parts.push(`스타일 ${s.stylesFound - s.stylesApplied}개 미반영`);
  return parts.join(' · ');
};

const loadHistory = async () => {
  const { scans } = await history();
  const body = $('history');
  body.replaceChildren();
  for (const scan of scans) {
    const row = el('tr');
    row.append(el('td', 'num', new Date(scan.at).toLocaleString('ko-KR')));
    row.append(el('td', '', scan.host + scan.path));
    row.append(el('td', '', resultOf(scan.summary)));
    const cell = el('td');
    const button = el('button', 'small secondary', '지우기');
    button.type = 'button';
    button.setAttribute('aria-label', `${scan.host}${scan.path} 기록 지우기`);
    button.addEventListener('click', async () => {
      const ok = await deleteScans(scan.id);
      $('clear-status').textContent = ok ? '기록 한 건을 지웠습니다.' : '지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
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
    row.append(el('td', 'num', new Date(file.at).toLocaleString('ko-KR')));
    row.append(el('td', '', `${file.name} · ${sizeText(file.bytes)}${file.kind === 'zip' ? ` · 화면 ${file.pages}개` : ''}`));
    row.append(el('td', '', resultOf(file.summary)));
    const source = el('td');
    if (file.keep && file.sealed) {
      const get = el('button', 'small secondary', '내려받기');
      get.type = 'button';
      get.setAttribute('aria-label', `${file.name} 원본 내려받기`);
      get.addEventListener('click', async () => {
        status.textContent = `${file.name} 원본을 받는 중입니다…`;
        const blob = await fetchSource(file.id, file.bytes, me.files.chunkBytes).catch(() => null);
        if (!blob) {
          status.textContent = '원본을 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
          return;
        }
        // 받은 원본은 열지 않고 파일로만 내려 준다. 이 페이지에서 해석하지 않는다
        const link = el('a');
        link.href = URL.createObjectURL(blob);
        link.download = file.name;
        link.click();
        URL.revokeObjectURL(link.href);
        status.textContent = `${file.name} 원본을 내려받았습니다.`;
      });
      source.append(get);
    } else {
      source.append(el('span', 'dim', '요약만 저장됨'));
    }
    row.append(source);
    const cell = el('td');
    const button = el('button', 'small secondary', '지우기');
    button.type = 'button';
    button.setAttribute('aria-label', `${file.name} 기록 지우기`);
    button.addEventListener('click', async () => {
      const ok = await deleteFiles(file.id);
      if (ok) await loadFiles(me);
      status.textContent = ok ? '기록 한 건을 원본과 함께 지웠습니다.' : '지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    });
    cell.append(button);
    row.append(cell);
    body.append(row);
  }
  show('files-empty', got.body.files.length === 0);
  $('fclear').disabled = got.body.files.length === 0;
};

let account = null;

const refresh = async () => {
  const me = await fetchMe().catch(() => null);
  if (!me?.configured) {
    state.textContent = '계정 상태를 확인하지 못했습니다. 잠시 뒤 다시 열어 주세요.';
    return;
  }
  const signedIn = Boolean(me.user);
  show('signed-out', !signedIn);
  show('return-to-checker', signedIn && fromUrlScan);
  for (const id of ['signed-in', 'records', 'leave']) show(id, signedIn);
  account = signedIn ? me : null;
  if (!signedIn) {
    show('saved', false);
    // 왜 로그인이 끝났는지 말하지 않으면 고장으로 읽힌다
    if (me.displaced) state.textContent = '같은 계정으로 다른 곳에서 로그인해 이 브라우저의 로그인이 끝났습니다. 한 계정은 한 곳에서만 쓸 수 있습니다.';
    else state.textContent = new URLSearchParams(location.search).get('login') === 'failed' ? '로그인을 마치지 못했습니다. 다시 시도해 주세요.' : '로그인하지 않았습니다.';
    const box = $('providers');
    box.replaceChildren();
    for (const p of me.providers) {
      const a = el('a', 'cta', `${p.label}로 로그인`);
      a.href = `/api/auth/login?provider=${encodeURIComponent(p.id)}&next=${encodeURIComponent(fromUrlScan ? '/account/#url-scan' : '/account/')}`;
      box.append(a);
    }
    if (!me.providers.length) box.append('로그인 제공자가 아직 설정되지 않았습니다.');
    return;
  }
  const s = me.status;
  state.textContent = fromUrlScan ? '로그인했습니다. 처음 주소를 입력한 탭에서 검사를 계속하세요.' : '로그인했습니다.';
  $('who').textContent = me.user.email ? `${me.user.email} · ${s.plan === 'free' ? '무료 플랜' : s.plan}` : s.plan === 'free' ? '무료 플랜' : s.plan;
  $('m-used').textContent = `${s.used} / ${s.daily}`;
  $('m-stored').textContent = `${s.stored} / ${s.storedLimit}`;
  $('m-bonus').textContent = `${s.bonus}회`;
  // 이어진 제공자는 이름만, 아직 잇지 않은 제공자는 잇는 길을 보여 준다
  const list = $('linked');
  list.replaceChildren();
  for (const p of me.providers) {
    const item = el('li');
    item.append(el('span', '', p.label));
    if (me.user.providers.includes(p.id)) {
      item.append(el('span', 'dim', '연결됨'));
    } else {
      const a = el('a', '', `${p.label} 연결하기`);
      a.href = `/api/auth/link?provider=${encodeURIComponent(p.id)}`;
      item.append(a);
    }
    list.append(item);
  }
  const why = new URLSearchParams(location.search).get('link');
  if (why === 'taken') state.textContent = '그 로그인은 이미 다른 계정에 이어져 있습니다. 그 계정으로 로그인해 계정을 지운 뒤 다시 이어 주세요.';
  if (why === 'failed') state.textContent = '로그인을 잇지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  await loadHistory();
  await loadFiles(me);
};

$('logout').addEventListener('click', async () => {
  state.textContent = (await logout()) ? '로그아웃했습니다.' : '로그아웃하지 못했습니다.';
  await refresh();
});

confirmStep('clear', $('clear'), '서버에 남은 검사 기록을 전부 지웁니다. 되돌릴 수 없고, 오늘 쓴 횟수는 돌아오지 않습니다.', async () => {
  const ok = await deleteScans();
  if (ok) await refresh();
  return ok ? '검사 기록을 전부 지웠습니다.' : '지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
});

confirmStep('fclear', $('fclear'), '저장한 파일 검사의 기록과 원본을 전부 지웁니다. 되돌릴 수 없습니다.', async () => {
  const ok = await deleteFiles();
  if (ok && account) await loadFiles(account);
  return ok ? '파일 기록과 원본을 전부 지웠습니다.' : '지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
});

confirmStep('leave', $('leave-start'), '계정과 이 계정에 연결된 모든 검사 기록 및 원본 파일을 지웁니다. 이전에 저장한 기록도 함께 삭제되며 복구할 수 없습니다.', async () => {
  const ok = await deleteAccount();
  if (ok) await refresh();
  return ok ? '계정을 지웠습니다.' : '계정을 지우지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
});

refresh();
