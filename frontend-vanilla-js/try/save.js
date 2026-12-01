'use strict';
// 파일 · ZIP 검사를 계정에 남긴다. 켜지 않으면 아무것도 서버로 가지 않는다 — 기본은 꺼짐이다.
// 서버는 원본을 풀거나 해석하지 않는다. 검사와 판정은 이 창의 검사 프레임이 이미 마쳤고, 여기는 결과 수치와 원본을 보낼 뿐이다
import { $ } from '/lib/dom.js';
import { agree, fileState, saveFile } from '/lib/api.js';
import { sizeText } from '/lib/limits.js';

const box = $('save-box');
const toggle = $('save-on');
const note = $('save-note');
const result = $('save-status');
const dialog = $('save-consent');
let me = null;
let state = null;

// 동의 창을 띄우고 답을 기다린다. Esc 로 닫으면 동의하지 않은 것이다
const askConsent = () => new Promise((done) => {
  $('save-consent-file').textContent = sizeText(state.fileBytes);
  $('save-consent-total').textContent = sizeText(state.storageBytes);
  $('save-consent-count').textContent = state.countLimit;
  $('save-consent-days').textContent = state.retentionDays;
  const answer = (value) => () => {
    dialog.close();
    done(value);
  };
  $('save-consent-yes').onclick = answer(true);
  $('save-consent-no').onclick = answer(false);
  dialog.oncancel = () => done(false);
  dialog.showModal();
  // 내용을 듣기 전에 동의 버튼에 닿지 않게 제목에서 읽기 시작한다
  $('save-consent-title').focus();
});

const usage = () => `저장 용량 ${sizeText(state.usedBytes)} / ${sizeText(state.storageBytes)} · 원본 한 개는 ${sizeText(state.fileBytes)} 까지`;

toggle.addEventListener('change', async () => {
  if (!toggle.checked) {
    note.textContent = '저장하지 않습니다. 넣은 파일은 이 브라우저 안에서만 읽습니다.';
    return;
  }
  if (!state.consent) {
    if (!(await askConsent()) || !(await agree(me.files.consentVersion))) {
      toggle.checked = false;
      note.textContent = '동의하지 않아 저장하지 않습니다. 검사는 지금처럼 이 브라우저 안에서만 합니다.';
      toggle.focus();
      return;
    }
    state.consent = true;
  }
  note.textContent = `검사를 마치면 결과 요약과 원본을 계정에 저장합니다. ${usage()}`;
  toggle.focus();
});

const WHY = {
  size: (bytes) => `원본이 ${sizeText(bytes)} 로 한 개 한도 ${sizeText(state.fileBytes)} 를 넘어 요약만 저장했습니다.`,
  storage: () => '저장 용량이 모자라 요약만 저장했습니다. 내 계정에서 오래된 기록을 지우면 원본도 저장할 수 있습니다.',
  full: () => '서버의 저장 공간이 모자라 요약만 저장했습니다.',
};
const FAIL = {
  login: '로그인이 끝나 저장하지 못했습니다. 다시 로그인해 주세요.',
  consent: '저장 동의가 없어 저장하지 않았습니다.',
  rate: '하루에 저장할 수 있는 건수를 넘어 저장하지 못했습니다.',
};

const count = (reports, pick) => reports.reduce((n, r) => n + pick(r), 0);

// 검사 화면이 결과가 나온 뒤 부른다. 저장을 켠 검사만 보낸다
const save = async ({ kind, name, bytes, reports }) => {
  result.textContent = '';
  if (!toggle.checked || !state?.consent) return;
  result.textContent = '검사 결과를 계정에 저장하는 중입니다…';
  // 서버에는 수치만 보낸다. 걸린 자리의 선택자와 글귀는 이 창과 원본에만 있다
  const summary = {
    scanned: count(reports, (r) => r.scanned),
    fail: count(reports, (r) => r.findings.filter((f) => f.verdict === 'fail').length),
    undeterminable: count(reports, (r) => r.findings.filter((f) => f.verdict === 'undeterminable').length),
    issues: count(reports, (r) => (r.axe ? r.axe.issues.filter((i) => i.verdict === 'fail').length : 0)),
    stylesFound: count(reports, (r) => r.fetch?.stylesFound ?? 0),
    stylesApplied: count(reports, (r) => r.fetch?.stylesApplied ?? 0),
  };
  const saved = await saveFile({ kind, name, bytes, pages: reports.length, summary }, me.files.chunkBytes, (i, total) => {
    result.textContent = `원본을 올리는 중입니다… (${i} / ${total})`;
  });
  if (!saved.ok) {
    result.textContent = FAIL[saved.reason] ?? '저장하지 못했습니다. 검사 결과는 이 화면에 그대로 있습니다.';
    return;
  }
  if (saved.status) state = { ...state, ...saved.status };
  if (!saved.store) result.textContent = `${WHY[saved.why]?.(bytes.length) ?? '요약만 저장했습니다.'} 내 계정에서 볼 수 있습니다.`;
  else if (!saved.uploaded) result.textContent = '요약은 저장했지만 원본을 올리지 못했습니다. 내 계정에서 요약을 볼 수 있습니다.';
  else result.textContent = `결과 요약과 원본(${sizeText(bytes.length)})을 계정에 저장했습니다. 내 계정에서 보고 내려받고 지울 수 있습니다.`;
  const initialOnly = reports.filter((report) => report.coverage === 'initial-document-only').length;
  if (initialOnly) result.textContent += ` ${initialOnly}개 화면은 초기 문서만 검사했습니다.`;
};

export const init = async (account) => {
  me = await account;
  const signedIn = Boolean(me?.configured && me.user);
  box.hidden = false;
  $('save-gate').hidden = signedIn;
  $('save-choice').hidden = !signedIn;
  if (!signedIn) return null;
  const got = await fileState().catch(() => null);
  state = got?.body?.status ?? null;
  if (!state) {
    // 저장 표가 아직 없는 서버(backend-cloudflare-workers/supabase/web-files.sql 실행 전)에서는 저장을 권하지 않는다
    box.hidden = true;
    return null;
  }
  note.textContent = `켜지 않으면 넣은 파일은 이 브라우저 안에서만 읽습니다. ${usage()}`;
  return save;
};
