'use strict';
// 웹 접근성 실습실. 네 가지 실습의 조작과, 그때 요소에 적힌 속성을 옆에 보여 준다.
// 실습에서 바꾸는 값은 이 화면 안에만 있다. 보드나 검사 기록에는 아무것도 쓰지 않는다
import { $ } from '/lib/dom.js';
import { t } from '/lib/i18n.js';

// 01 포커스 표시. 버튼의 상태는 shell.js 가 맡고 여기서는 바뀐 값을 코드에 옮겨 적는다
document.addEventListener('trace-change', (event) => {
  $('tab-code').textContent = `<button type="button"\n  aria-pressed="${event.detail.on}">\n  ${t('포커스 표시')}\n</button>`;
  $('tab-note').textContent = event.detail.on ? t('Tab으로 이동하면 현재 위치에 초점선이 표시됩니다.') : t('‘포커스 표시’를 켜면 Tab으로 이동한 자리에 초점선을 더 그립니다.');
});
const help = $('tab-help');
help.addEventListener('click', () => {
  const open = help.getAttribute('aria-expanded') !== 'true';
  help.setAttribute('aria-expanded', String(open));
  $('tab-help-text').hidden = !open;
});

// 02 정보 펼치기. 닫힌 내용은 hidden 이라 Tab 순서에도 남지 않는다
const reveal = $('dis-button');
reveal.addEventListener('click', () => {
  const open = reveal.getAttribute('aria-expanded') !== 'true';
  reveal.setAttribute('aria-expanded', String(open));
  $('dis-panel').hidden = !open;
  $('dis-code').textContent = `<button type="button"\n  aria-expanded="${open}"\n  aria-controls="dis-panel">\n  ${reveal.textContent}\n</button>\n<div id="dis-panel"${open ? '' : ' hidden'}>…</div>`;
});

// 03 입력 오류. 빈 값이면 입력란과 오류 문구를 잇고 초점을 입력란에 둔다. 값이 있으면 둘을 함께 푼다
const field = $('form-name');
const label = () => `<label for="form-name">${t('보고서 제목')}</label>\n`;
$('form-try').addEventListener('submit', (event) => {
  event.preventDefault();
  const bad = !field.value.trim();
  $('form-error').hidden = !bad;
  if (bad) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'form-error');
    field.focus();
  } else {
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  }
  $('form-code').textContent = label() + (bad
    ? `<input id="form-name"\n  aria-invalid="true"\n  aria-describedby="form-error">\n<p id="form-error">${$('form-error').textContent}</p>`
    : '<input id="form-name">');
  $('form-note').textContent = bad ? '' : t('입력값을 확인했습니다. 오류 문구와 상태를 함께 해제했습니다.');
});

// 04 상태 알림. 미리 둔 영역의 글만 바꾼다. 초점은 누른 버튼에 그대로 있다
let added = 0;
$('status-add').addEventListener('click', () => {
  added += 1;
  const text = t('예제 항목 {added}건을 추가했습니다.', { added });
  $('status-live').textContent = text;
  $('status-code').textContent = `<p role="status">${text}</p>`;
});

// 목차. 지금 보는 실습을 글자 굵기와 aria-current 로 알린다. 좁은 화면에서는 목차를 접어 둔다
const toc = $('lab-toc');
const links = [...toc.querySelectorAll('a')];
const mark = () => {
  const here = links.find((link) => link.hash === location.hash) ?? links[0];
  for (const link of links) {
    if (link === here) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
};
const narrow = matchMedia('(max-width: 60rem)');
const fold = () => { toc.open = !narrow.matches; };
narrow.addEventListener('change', fold);
addEventListener('hashchange', mark);
for (const link of links) link.addEventListener('click', () => { if (narrow.matches) toc.open = false; });
fold();
mark();
