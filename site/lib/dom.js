'use strict';
// 페이지들이 함께 쓰는 DOM 도우미. 검사 대상의 글귀가 페이지에 해석되지 않게 전부 textContent 로 그린다

export const $ = (id) => document.getElementById(id);

export const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const swatch = (color) => {
  const s = el('span', 'swatch');
  s.style.background = color;
  s.setAttribute('aria-hidden', 'true');
  return s;
};

// 클립보드 권한이 없는 환경(비보안 출처, 브라우저 설정)에서는 선택해 둔 글상자를 대신 보여 준다
export const copyText = async (text, status, done = '복사했습니다.') => {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = done;
    return true;
  } catch {
    status.textContent = '자동 복사가 막혀 있습니다. 아래 글상자에서 직접 복사하세요.';
    const box = el('textarea', 'fallback');
    box.readOnly = true;
    box.rows = Math.min(12, text.split('\n').length + 1);
    box.value = text;
    box.setAttribute('aria-label', '복사할 내용');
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
