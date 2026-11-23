'use strict';
// 레퍼런스 분석 화면. 분석 규칙은 /lib/code-scan.js · /lib/image-compare.js 에 있고 여기서는 파일 읽기와 그리기만 한다
import { $, el } from '/lib/dom.js';
import { scanSources, pickFiles, SAMPLE_SOURCES } from '/lib/code-scan.js';
import { comparePixels, sameAspect, fitSize, percentText, checklistRate } from '/lib/image-compare.js';

// ── 탭 ───────────────────────────────────────────────────────────────────────
// 방향키로 탭을 옮기는 WAI-ARIA 탭 패턴을 따른다
const tabs = [$('tab-code'), $('tab-design')];
const selectTab = (tab, focus) => {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
};
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab, false));
  tab.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    selectTab(tabs[(i + step + tabs.length) % tabs.length], true);
  });
});

// ── 코드 레퍼런스 ────────────────────────────────────────────────────────────
const codeStatus = $('code-status');
let index = scanSources(SAMPLE_SOURCES);
let view = 'classes';
// 앞서 고른 파일을 읽는 중에 다시 고르면 늦게 끝난 쪽이 화면을 덮는다. 마지막 선택만 그린다
let generation = 0;

const renderCode = () => {
  const list = $('code-list');
  list.replaceChildren();
  const query = $('code-query').value.trim().replace(/^\./, '').toLowerCase();
  const rows = index[view].filter((row) => row.name.toLowerCase().includes(query));
  $('code-note').textContent = view === 'classes'
    ? `정적 마크업의 버튼 · 버튼형 링크 ${index.buttonCount}개를 기준으로 셉니다. 공통 클래스(btn 등)는 여러 용도에 겹쳐 나오므로 원문에서 함께 쓰인 클래스를 확인하세요.`
    : '호출과 마크업을 따로 셉니다. 레이어 후보는 실제로 여는 버튼, 닫는 동작, 닫힌 뒤 초점이 돌아오는 자리를 확인한 뒤에 레퍼런스로 쓰세요.';
  if (!rows.length) list.append(el('li', 'empty', '일치하는 항목이 없습니다.'));
  for (const row of rows.slice(0, 80)) {
    const item = el('li', 'stat');
    const details = el('details');
    const summary = el('summary');
    summary.append(el('b', '', (view === 'classes' ? '.' : '') + row.name));
    const share = view === 'classes' && index.buttonCount ? ` · 버튼의 ${Math.round((100 * row.count) / index.buttonCount)}%` : '';
    summary.append(el('span', '', `${row.count}회 · ${row.files}개 파일${share}`));
    details.append(summary);
    for (const hit of row.hits) {
      const ev = el('div', 'evidence');
      ev.append(el('strong', '', `${hit.path} · ${hit.line}행`));
      ev.append(el('code', '', hit.snippet));
      details.append(ev);
    }
    if (row.count > row.hits.length) details.append(el('p', 'hint', `근거는 처음 ${row.hits.length}개만 보여 줍니다.`));
    item.append(details);
    list.append(item);
  }
  if (rows.length > 80) list.append(el('li', 'empty', `상위 80개만 보여 줍니다. 검색으로 범위를 좁혀 보세요.`));

  const warn = $('code-warn');
  warn.hidden = index.warnings.length === 0;
  $('code-warn-title').textContent = `읽다 멈춘 자리 ${index.warnings.length}건`;
  $('code-warn-list').replaceChildren(...index.warnings.slice(0, 15).map((w) => el('li', '', w)));
};

const setView = (next) => {
  view = next;
  $('view-classes').setAttribute('aria-pressed', String(view === 'classes'));
  $('view-popups').setAttribute('aria-pressed', String(view === 'popups'));
  $('view-classes').classList.toggle('secondary', view !== 'classes');
  $('view-popups').classList.toggle('secondary', view !== 'popups');
  $('code-query-label').textContent = view === 'classes' ? '클래스명 검색' : '팝업 방식 검색';
  $('code-query').placeholder = view === 'classes' ? '예: btn_primary' : '예: 윈도우, 레이어';
  $('code-query').value = '';
  renderCode();
};

// 한국 공공·금융 사이트에는 아직 EUC-KR 파일이 남아 있다. UTF-8 로 엄격히 읽어 보고 깨지면 EUC-KR 로 다시 읽는다
const readText = async (file) => {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
};

const readFiles = async (list) => {
  const files = [...list];
  if (!files.length) return;
  const token = ++generation;
  const picked = pickFiles(files.map((f) => ({ name: f.name, path: f.webkitRelativePath || f.name, size: f.size, file: f })));
  if (picked.error) {
    codeStatus.textContent = picked.error;
    return;
  }
  codeStatus.textContent = `${picked.files.length}개 파일을 읽는 중입니다…`;
  try {
    const sources = [];
    const seen = new Map();
    for (const f of picked.files) {
      const content = await readText(f.file);
      if (token !== generation) return;
      // 파일 선택으로 다른 폴더의 같은 이름을 함께 고르면 경로가 겹친다. 순번을 붙여 구별한다
      const nth = (seen.get(f.path) || 0) + 1;
      seen.set(f.path, nth);
      sources.push({ path: nth === 1 ? f.path : `(${nth})/${f.path}`, content });
    }
    index = scanSources(sources);
    $('code-origin').textContent = '고른 프로젝트';
    codeStatus.textContent = `${sources.length}개 파일을 분석했습니다.${picked.skipped ? ` 지원하지 않거나 건너뛴 파일 ${picked.skipped}개는 뺐습니다.` : ''}`;
    setView(view);
  } catch {
    if (token === generation) codeStatus.textContent = '파일을 읽지 못했습니다. 다시 골라 주세요.';
  }
};

for (const id of ['pick-files', 'pick-folder']) {
  $(id).addEventListener('change', async (event) => {
    await readFiles(event.target.files || []);
    event.target.value = '';
  });
}
$('code-sample').addEventListener('click', () => {
  generation++;
  index = scanSources(SAMPLE_SOURCES);
  $('code-origin').textContent = '예제 프로젝트';
  codeStatus.textContent = '예제 프로젝트를 보여 줍니다.';
  setView(view);
});
$('view-classes').addEventListener('click', () => setView('classes'));
$('view-popups').addEventListener('click', () => setView('popups'));
$('code-query').addEventListener('input', renderCode);

// ── 시안 비교 ────────────────────────────────────────────────────────────────
const designStatus = $('design-status');
const CHECKS = ['배치와 여백', '서체와 글자 크기', '색상과 명암', '버튼과 입력 요소'];
const VERDICTS = ['미확인', '일치', '차이 있음'];
const pair = [null, null];
let entries = CHECKS.map(() => '미확인');
const version = [0, 0];

// 투명 PNG 의 빈 곳은 흰 바탕으로 채운다 — 디자인 도구와 브라우저가 투명을 다르게 보여 주는 차이를 없앤다
const normalize = (source, width, height, name) => {
  const size = fitSize(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { name, width, height, canvas, preview: canvas.toDataURL('image/png') };
};

const readImage = async (file) => {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('PNG · JPEG · WebP 이미지를 고르세요.');
  if (file.size > 8_000_000) throw new Error('8MB 이하로 내보내 다시 고르세요.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 32_000_000) throw new Error('3,200만 화소 이하로 내보내 다시 고르세요.');
    return normalize(image, image.naturalWidth, image.naturalHeight, file.name);
  } finally {
    URL.revokeObjectURL(url);
  }
};

// 예제 화면은 캔버스에 직접 그린다. 시안과 구현이 버튼 위치·색에서 다르게 해 두었다
const exampleScreen = (revised) => {
  const c = document.createElement('canvas');
  c.width = 680;
  c.height = 350;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2eff7';
  ctx.fillRect(0, 0, 680, 350);
  ctx.fillStyle = '#fff';
  ctx.fillRect(30, 24, 620, 302);
  ctx.fillStyle = '#282432';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('회원가입', 62, 82);
  ctx.font = '18px sans-serif';
  ctx.fillText('이메일', 62, 134);
  ctx.fillStyle = '#f5f3f9';
  ctx.fillRect(62, 148, 556, 52);
  ctx.fillStyle = '#544f5f';
  ctx.fillText('name@example.com', 78, 181);
  const y = revised ? 242 : 226;
  ctx.fillStyle = revised ? '#593e88' : '#6943ca';
  ctx.fillRect(62, y, revised ? 418 : 556, 52);
  ctx.fillStyle = '#fff';
  ctx.fillText('다음', revised ? 251 : 319, y + 32);
  return normalize(c, 680, 350, revised ? '구현 예제' : '시안 예제');
};

const renderChecks = () => {
  const list = $('check-list');
  list.replaceChildren();
  CHECKS.forEach((name, i) => {
    const item = el('li');
    const id = `check-${i}`;
    const label = el('label', '', name);
    label.htmlFor = id;
    const select = el('select');
    select.id = id;
    for (const v of VERDICTS) {
      const option = el('option', '', v);
      option.value = v;
      option.selected = entries[i] === v;
      select.append(option);
    }
    select.addEventListener('change', () => {
      entries[i] = select.value;
      showRate();
    });
    item.append(label, select);
    list.append(item);
  });
  showRate();
};

const showRate = () => {
  const judged = entries.filter((e) => e !== '미확인').length;
  const rate = checklistRate(entries);
  $('check-rate').textContent = `${judged}/${CHECKS.length}개 판정 · ${rate === null ? '아직 판정 전' : `판정한 항목 중 일치 ${rate}%`}`;
};

const renderDesign = () => {
  ['a', 'b'].forEach((side, i) => {
    const shot = pair[i];
    const img = $(`img-${side}`);
    img.hidden = !shot;
    if (shot) {
      img.src = shot.preview;
      img.alt = `${i ? '구현 화면' : '시안'} 미리보기: ${shot.name}`;
      $(`meta-${side}`).textContent = `${shot.name} · ${shot.width} × ${shot.height}`;
    }
  });
  const [a, b] = pair;
  const both = Boolean(a && b);
  $('design-checks').hidden = !both;
  $('design-result').hidden = true;
  if (!both) return;
  if (!sameAspect(a.width, a.height, b.width, b.height)) {
    designStatus.textContent = '두 이미지의 가로세로 비율이 다릅니다. 같은 화면 영역으로 잘라 다시 고르면 픽셀 대조와 겹쳐 보기가 열립니다.';
    return;
  }
  const width = Math.min(a.canvas.width, b.canvas.width);
  const height = Math.min(a.canvas.height, b.canvas.height);
  const target = document.createElement('canvas');
  target.width = width;
  target.height = height;
  const ctx = target.getContext('2d', { willReadFrequently: true });
  const pixels = (shot) => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(shot.canvas, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const result = comparePixels(pixels(a), pixels(b));
  const map = ctx.createImageData(width, height);
  map.data.set(result.mask);
  ctx.putImageData(map, 0, 0);

  $('design-result').hidden = false;
  $('score').textContent = percentText(result);
  $('score-note').textContent = `${width} × ${height}px 로 맞춘 뒤 RGB 각 채널 차이가 16 이하인 픽셀의 비율입니다. 빈 여백도 분모에 들어가므로 이 수치로 구현률을 말할 수는 없습니다.`;
  $('diff-title').textContent = `달라진 위치 보기 · ${result.changed.toLocaleString('ko-KR')}개 픽셀`;
  $('diff-note').textContent = result.changed
    ? '허용 오차를 넘은 픽셀을 진한 분홍색으로 칠했습니다. 여백이 넓으면 중요한 버튼이 달라도 전체 일치율은 높게 나옵니다.'
    : '허용 오차를 넘은 픽셀이 없습니다. 동작과 반응형 상태는 실제 화면에서 확인하세요.';
  $('diff-img').src = target.toDataURL('image/png');
  $('diff-img').alt = `허용 오차를 넘은 픽셀 ${result.changed.toLocaleString('ko-KR')}개의 위치를 칠한 지도`;
  $('over-a').src = a.preview;
  $('over-b').src = b.preview;
  designStatus.textContent = '';
};

const load = async (file, side) => {
  const id = ++version[side];
  try {
    const shot = await readImage(file);
    if (version[side] !== id) return;
    pair[side] = shot;
    entries = CHECKS.map(() => '미확인');
    designStatus.textContent = '';
    renderChecks();
    renderDesign();
  } catch (error) {
    if (version[side] === id) designStatus.textContent = error instanceof Error ? error.message : '이미지를 읽지 못했습니다.';
  }
};

['a', 'b'].forEach((side, i) => {
  $(`pick-${side}`).addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (file) load(file, i);
    event.target.value = '';
  });
});
$('design-sample').addEventListener('click', () => {
  version[0]++;
  version[1]++;
  pair[0] = exampleScreen(false);
  pair[1] = exampleScreen(true);
  entries = CHECKS.map(() => '미확인');
  renderChecks();
  renderDesign();
  designStatus.textContent = '예제 시안과 구현 화면을 불러왔습니다.';
});
$('mix').addEventListener('input', () => {
  $('mix-value').textContent = `${$('mix').value}%`;
  $('over-b').style.opacity = String(Number($('mix').value) / 100);
});
$('over-b').style.opacity = '0.5';

renderCode();
