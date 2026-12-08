'use strict';
import { t } from './i18n.js';
// 페이지들이 함께 쓰는 DOM 도우미. 검사 대상의 글귀가 페이지에 해석되지 않게 전부 textContent 로 그린다

export const $ = (id) => document.getElementById(id);

export const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

// 판정 낱말을 design-guide 키트의 배지(kms-tag) 색에 잇는다. 모르는 낱말은 기본 색이다
const TAG_TONES = { pass: 'success', fail: 'danger', unknown: 'warning', undeterminable: 'warning', missing: 'brand' };
export const tag = (verdict, text) => el('span', TAG_TONES[verdict] ? `kms-tag kms-tag--${TAG_TONES[verdict]}` : 'kms-tag', text);

export const swatch = (color) => {
  const s = el('span', 'swatch');
  s.style.background = color;
  s.setAttribute('aria-hidden', 'true');
  return s;
};

// 용어와 설명의 줄을 dl 에 채운다. 한도 표는 LIMITS 에서 만든다 — 문구에 숫자를 따로 적으면 한도를 바꿀 때 화면만 옛 값으로 남는다
export const termRows = (target, rows) => {
  $(target).replaceChildren(...rows.map(([term, text]) => {
    const row = el('div');
    row.append(el('dt', '', term), el('dd', '', text));
    return row;
  }));
};

// 끌어다 놓기. 놓을 수 있는 자리라는 것을 테두리로 알리고, 놓으면 고른 것과 같은 길로 보낸다
export const droppable = (zone, onDrop) => {
  let depth = 0;
  const leave = () => {
    depth = 0;
    zone.classList.remove('over');
  };
  zone.addEventListener('dragenter', (event) => {
    event.preventDefault();
    depth++;
    zone.classList.add('over');
  });
  zone.addEventListener('dragover', (event) => event.preventDefault());
  // 자식 위를 지날 때마다 leave 가 오므로 들어온 횟수로 센다
  zone.addEventListener('dragleave', () => {
    if (--depth <= 0) leave();
  });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    leave();
    if (event.dataTransfer) onDrop(event.dataTransfer);
  });
};

// 동의 창을 띄우고 답을 기다린다. Esc 로 닫으면 동의하지 않은 것이다.
// 첫 버튼이 아니라 제목에서 읽기 시작하게 한다. 내용을 듣기 전에 동의 버튼에 닿지 않게 하려는 것이다
export const askInDialog = (dialog, yes, no, title) => new Promise((done) => {
  const answer = (value) => () => {
    dialog.close();
    done(value);
  };
  yes.onclick = answer(true);
  no.onclick = answer(false);
  dialog.oncancel = () => done(false);
  dialog.showModal();
  title.focus();
});

// 클립보드 권한이 없는 환경(비보안 출처, 브라우저 설정)에서는 선택해 둔 글상자를 대신 보여 준다
export const copyText = async (text, status, done = t('복사했습니다.')) => {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = done;
    return true;
  } catch {
    status.textContent = t('자동 복사가 막혀 있습니다. 아래 글상자에서 직접 복사하세요.');
    const box = el('textarea', 'kms-input kms-input--area kms-input--code fallback');
    box.readOnly = true;
    box.rows = Math.min(12, text.split('\n').length + 1);
    box.value = text;
    box.setAttribute('aria-label', t('복사할 내용'));
    status.after(box);
    box.focus();
    box.select();
    return false;
  }
};

// 파일을 서버를 거치지 않고 내려받게 한다
export const download = (name, text, type = 'application/json') => {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
