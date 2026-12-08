'use strict';
// 명암비 계산 화면. 명암비와 추천색은 core 가 계산한다 — 검사 화면과 같은 잣대다(작업 지침)
import { contrastRatio, suggestColor } from '/engine/suggest.js';
import { AA } from '/engine/thresholds.js';
import { $, el, swatch, copyText, tag } from '/lib/dom.js';
import { normalizeColor, toHash, fromHash, shownRatio } from '/lib/contrast-tool.js';
import { t } from '/lib/i18n.js';

const status = $('status');
// 기준값은 core 의 AA 에서 가져온다. 화면에 숫자를 따로 적어 두면 기준이 바뀔 때 한쪽만 바뀐다
const ROWS = [
  { label: t('본문 글씨'), required: AA.minNormal },
  { label: t('큰 글씨'), required: AA.minLarge },
];

let colors = fromHash(location.hash) ?? { fg: '#767676', bg: '#FFFFFF' };

const render = () => {
  $('fg').value = colors.fg;
  $('bg').value = colors.bg;
  $('fg-pick').value = colors.fg.toLowerCase();
  $('bg-pick').value = colors.bg.toLowerCase();
  const box = $('preview');
  box.style.color = colors.fg;
  box.style.background = colors.bg;

  const ratio = contrastRatio(colors.fg, colors.bg);
  $('ratio').textContent = `${shownRatio(ratio, ROWS.map((r) => r.required))} : 1`;
  const body = $('verdicts');
  body.replaceChildren();
  for (const row of ROWS) {
    const tr = el('tr');
    const th = el('th', '', row.label);
    th.scope = 'row';
    const ok = ratio >= row.required;
    const verdict = el('td');
    verdict.append(tag(ok ? 'pass' : 'fail', ok ? t('통과') : t('미달')));
    const fix = el('td');
    if (ok) {
      fix.textContent = t('고칠 필요 없음');
    } else {
      const s = suggestColor(colors.fg, colors.bg, row.required);
      if (s) {
        const use = el('button', 'kms-btn kms-btn--secondary kms-btn--small');
        use.type = 'button';
        use.append(swatch(s.hex), t('{hex} 적용 ({0} : 1)', { hex: s.hex, 0: s.ratio.toFixed(2) }));
        use.addEventListener('click', () => {
          colors = { ...colors, fg: s.hex };
          commit(t('글자색을 {hex} 로 바꿨습니다.', { hex: s.hex }));
        });
        fix.append(use);
      } else {
        fix.textContent = t('이 바탕에서는 어떤 글자색도 기준을 넘지 못합니다. 바탕색을 바꾸세요.');
      }
    }
    tr.append(th, el('td', '', `${row.required} : 1`), verdict, fix);
    body.append(tr);
  }
};

const commit = (message = '') => {
  // 주소에 색을 남겨 새로고침·공유에도 같은 계산이 열리게 한다
  history.replaceState(null, '', toHash(colors.fg, colors.bg));
  status.textContent = message;
  render();
};

const fromText = (id, key) => {
  const value = normalizeColor($(id).value);
  if (!value) {
    status.textContent = t('{0}을 읽지 못했습니다. #767676 이나 rgb(118, 118, 118) 처럼 적어 주세요.', { 0: key === 'fg' ? t('글자색') : t('바탕색') });
    return;
  }
  colors = { ...colors, [key]: value };
  commit();
};

$('fg').addEventListener('change', () => fromText('fg', 'fg'));
$('bg').addEventListener('change', () => fromText('bg', 'bg'));
$('fg-pick').addEventListener('input', () => { colors = { ...colors, fg: $('fg-pick').value.toUpperCase() }; commit(); });
$('bg-pick').addEventListener('input', () => { colors = { ...colors, bg: $('bg-pick').value.toUpperCase() }; commit(); });
// 처음 값은 기준선 바로 위(#767676)다. 이 페이지도 자체 검사를 받으므로 미달 예시는 눌렀을 때만 넣는다
$('example').addEventListener('click', () => {
  colors = { fg: '#949494', bg: '#FFFFFF' };
  commit(t('미달 예시를 넣었습니다. 흰 바탕의 #949494 는 3.03 : 1 입니다.'));
});
$('swap').addEventListener('click', () => {
  colors = { fg: colors.bg, bg: colors.fg };
  commit(t('글자색과 바탕색을 바꿨습니다.'));
});
$('share').addEventListener('click', () => copyText(location.origin + location.pathname + toHash(colors.fg, colors.bg), status, t('주소를 복사했습니다.')));
$('form').addEventListener('submit', (event) => event.preventDefault());
window.addEventListener('hashchange', () => {
  const next = fromHash(location.hash);
  if (next) { colors = next; render(); }
});

render();
