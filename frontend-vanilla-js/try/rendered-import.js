'use strict';
import { $, copyText } from '/lib/dom.js';
import { LIMITS, sizeText } from '/lib/limits.js';
import { t, portable } from '/lib/i18n.js';

const help = $('rendered-import-help');
const field = $('html');
const fileInput = $('capture-file');
const fileStatus = $('capture-file-status');
const bookmark = $('capture-bookmark');
const bookmarkStatus = $('capture-bookmark-status');
const copyBookmark = $('copy-capture-bookmark');

function clearAccountSave() {
  const save = $('save-on');
  if (save?.checked) {
    save.checked = false;
    save.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function openImport() {
  document.querySelector('input[name="kind"][value="html"]').click();
  help.open = true;
  help.querySelector('summary').focus();
}

$('url-rendered-import').addEventListener('click', openImport);
const query = new URLSearchParams(location.search);
if (query.get('source') === 'rendered' && !query.has('resume') && !query.has('kind')) {
  function openAfterScope() {
    if ($('step-source').hidden) return;
    $('to-source').removeEventListener('click', openAfterScope);
    openImport();
  }
  $('to-source').addEventListener('click', openAfterScope);
}

// 북마크에 담아 대상 탭에서 실행한다. 다운로드는 그 탭의 문서를 로컬 파일로 만든다.
function downloadScreen(capture) {
  try {
    const html = capture();
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'a11y-lens-screen.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (error) {
    window.alert(t('화면을 저장할 수 없습니다. {message}', { message: error.message }));
  }
}

help.addEventListener('toggle', async () => {
  if (!help.open) return;
  clearAccountSave();
  if (bookmark.hasAttribute('href')) return;
  try {
    const { captureRenderedPage } = await import('/lib/rendered-snapshot.js');
    const source = '(' + portable(downloadScreen) + ')(' + portable(captureRenderedPage) + ')';
    bookmark.href = 'javascript:' + encodeURIComponent(source);
    bookmark.hidden = false;
    copyBookmark.disabled = false;
    bookmarkStatus.textContent = '';
  } catch {
    bookmarkStatus.textContent = t('북마크 도구를 불러오지 못했습니다. 아래의 개발자 도구 복사 방법을 이용하세요.');
  }
});

bookmark.addEventListener('click', (event) => {
  event.preventDefault();
  bookmarkStatus.textContent = t('이 링크를 북마크에 추가한 뒤 검사할 사이트에서 실행하세요.');
});

copyBookmark.addEventListener('click', () => {
  bookmarkStatus.parentElement.querySelector('.fallback')?.remove();
  copyText(bookmark.href, bookmarkStatus, t('북마크 주소를 복사했습니다. 새 북마크의 주소 칸에 붙여넣으세요.'));
});

let inputVersion = 0;
field.addEventListener('input', () => {
  inputVersion += 1;
  delete field.dataset.rendered;
  fileStatus.textContent = '';
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const version = ++inputVersion;
  fileInput.value = '';
  if (file.size > LIMITS.perFile) {
    fileStatus.textContent = t('화면 HTML 한 개는 {0}까지 가져올 수 있습니다.', { 0: sizeText(LIMITS.perFile) });
    return;
  }
  try {
    const html = await file.text();
    if (inputVersion !== version || $('step-source').hidden || $('kind-html').hidden) return;
    if (!html.includes('<meta name="a11y-lens-capture" content="rendered-v1">')) {
      fileStatus.textContent = t('‘화면 HTML 저장’ 북마크로 만든 파일을 선택하세요. 다른 HTML은 아래 입력칸에 붙여넣을 수 있습니다.');
      return;
    }
    clearAccountSave();
    field.value = html;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dataset.rendered = 'true';
    fileStatus.textContent = t('화면 HTML을 가져왔습니다. 내용을 확인한 뒤 검사하기를 누르세요.');
  } catch {
    if (inputVersion === version) fileStatus.textContent = t('파일을 읽지 못했습니다. 파일을 다시 선택하세요.');
  }
});
