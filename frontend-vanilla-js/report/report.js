'use strict';
// PDF 보고서 만들기. 같은 탭에 남은 상세 결과를 읽어 표지와 본문을 그리고, 브라우저의 인쇄로 PDF 를 만든다.
// 서버를 부르지 않는다. 표지에 적은 내용도 어디에도 저장하지 않는다
import { $, el } from '/lib/dom.js';
import { currentWork } from '/lib/work.js';
import { readSession, SESSION_KEYS } from '/lib/store.js';
import { reportModel, renderReportInto } from '/try/report-export.js';
import { t } from '/lib/i18n.js';

const work = currentWork();
if (!work) {
  $('report-empty').hidden = false;
} else {
  const report = work.report;
  // 대조한 줄은 검사 화면이 넘긴다. 다른 검사의 것이 남아 있으면 쓰지 않는다
  const handed = readSession(SESSION_KEYS.compared, null);
  const comparison = work.before && handed?.scannedAt === report.scannedAt && Array.isArray(handed.rows) ? { before: work.before, rows: handed.rows } : null;
  const model = reportModel(report, comparison);
  $('cover-source').textContent = model.source;
  $('cover-date').textContent = model.date;
  $('cover-status').textContent = model.status;
  for (const line of model.summary) $('cover-summary').append(el('p', '', line));
  $('report-foot').textContent = model.footer;
  renderReportInto($('report-body'), model);
  const bind = (input, output, row) => {
    const apply = () => {
      const value = $(input).value.trim();
      $(output).textContent = value;
      if (row) $(row).hidden = !value;
    };
    $(input).addEventListener('input', apply);
    apply();
  };
  // 제목 칸의 처음 값은 화면 파일에 한국어로 적혀 있다. 속성 value 는 빌드가 옮기지 않으므로 여기서 옮긴다
  // 처음 값도 함께 바꿔야 손대지 않은 제목을 적던 글로 세지 않는다
  $('in-title').value = t($('in-title').value);
  $('in-title').defaultValue = $('in-title').value;
  bind('in-title', 'cover-title');
  bind('in-to', 'cover-to', 'row-to');
  bind('in-by', 'cover-by', 'row-by');
  bind('in-no', 'cover-no', 'row-no');
  $('in-title').addEventListener('input', () => {
    // 인쇄한 파일의 이름은 문서 제목에서 온다
    document.title = `${$('in-title').value.trim() || t('웹 접근성 자동 검사 보고서')} · ${model.source}`;
  });
  document.title = `${$('in-title').value} · ${model.source}`;
  $('print').addEventListener('click', () => {
    $('print-status').textContent = t('인쇄 창을 열었습니다. 대상에서 PDF로 저장을 고르세요.');
    window.print();
  });
  // 표지에 적은 내용은 저장하지 않는다. 적은 것이 있으면 떠나기 전에 브라우저가 한 번 묻게 한다. 언어 전환은 shell.js 가 이미 물었다
  window.addEventListener('beforeunload', (event) => {
    if (document.documentElement.dataset.leaving) return;
    if ([...document.querySelectorAll('#cover-form [data-unsaved]')].some((field) => field.value !== field.defaultValue)) event.preventDefault();
  });
  $('cover-form').hidden = false;
  $('paper').hidden = false;
}
