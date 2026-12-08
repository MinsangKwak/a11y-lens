'use strict';
// 레퍼런스 분석 화면. 분석 규칙은 /lib/code-scan.js · /lib/image-compare.js 에 있고 여기서는 파일 읽기와 그리기만 한다
import { $, el, termRows } from '/lib/dom.js';
import { scanSources, pickFiles, isSkippedDir, sizeText, LIMITS, SAMPLE_SOURCES } from '/lib/code-scan.js';
import { comparePixels, sameAspect, fitSize, percentText, checklistRate, IMAGE_LIMITS } from '/lib/image-compare.js';
import { listZip, readEntry, ZipError } from '/lib/zip.js';
import { t, locale } from '/lib/i18n.js';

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
  window.history.replaceState(null, '', location.pathname + location.search + (tab.id === 'tab-design' ? '#design' : '#code'));
  if (focus) tab.focus();
};
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab, false));
  tab.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    selectTab(event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(i + step + tabs.length) % tabs.length], true);
  });
});
const tabFromHash = () => selectTab(location.hash === '#design' ? tabs[1] : tabs[0], false);
window.addEventListener('hashchange', tabFromHash);
tabFromHash();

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
    ? t('정적 마크업의 버튼 · 버튼형 링크 {buttonCount}개를 기준으로 셉니다. 공통 클래스(btn 등)는 여러 용도에 겹쳐 나오므로 원문에서 함께 쓰인 클래스를 확인하세요.', { buttonCount: index.buttonCount })
    : t('호출과 마크업을 따로 셉니다. 레이어 후보는 실제로 여는 버튼, 닫는 동작, 닫힌 뒤 초점이 돌아오는 자리를 확인한 뒤에 레퍼런스로 쓰세요.');
  if (!rows.length) list.append(el('li', 'empty', t('일치하는 항목이 없습니다.')));
  for (const row of rows.slice(0, 80)) {
    const item = el('li', 'stat');
    const details = el('details');
    const summary = el('summary');
    summary.append(el('b', '', (view === 'classes' ? '.' : '') + row.name));
    const share = view === 'classes' && index.buttonCount ? t(' · 버튼의 {0}%', { 0: Math.round((100 * row.count) / index.buttonCount) }) : '';
    summary.append(el('span', '', t('{count}회 · {files}개 파일{share}', { count: row.count, files: row.files, share })));
    details.append(summary);
    for (const hit of row.hits) {
      const ev = el('div', 'evidence');
      ev.append(el('strong', '', t('{path} · {line}행', { path: hit.path, line: hit.line })));
      ev.append(el('code', '', hit.snippet));
      details.append(ev);
    }
    if (row.count > row.hits.length) details.append(el('p', 'hint', t('근거는 처음 {length}개만 보여 줍니다.', { length: row.hits.length })));
    item.append(details);
    list.append(item);
  }
  if (rows.length > 80) list.append(el('li', 'empty', t('상위 80개만 보여 줍니다. 검색으로 범위를 좁혀 보세요.')));

  const warn = $('code-warn');
  warn.hidden = index.warnings.length === 0;
  $('code-warn-title').textContent = t('읽다 멈춘 자리 {length}건', { length: index.warnings.length });
  $('code-warn-list').replaceChildren(...index.warnings.slice(0, 15).map((w) => el('li', '', w)));
};

const setView = (next) => {
  view = next;
  $('view-classes').setAttribute('aria-pressed', String(view === 'classes'));
  $('view-popups').setAttribute('aria-pressed', String(view === 'popups'));
  $('view-classes').classList.toggle('kms-btn--secondary', view !== 'classes');
  $('view-popups').classList.toggle('kms-btn--secondary', view !== 'popups');
  $('code-query-label').textContent = view === 'classes' ? t('클래스명 검색') : t('팝업 방식 검색');
  $('code-query').placeholder = view === 'classes' ? t('예: btn_primary') : t('예: 윈도우, 레이어');
  $('code-query').value = '';
  renderCode();
};

// 한국 공공·금융 사이트에는 아직 EUC-KR 파일이 남아 있다. UTF-8 로 엄격히 읽어 보고 깨지면 EUC-KR 로 다시 읽는다
const readText = async (source) => {
  const bytes = await source.read();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
};

termRows('code-limits', [
  [t('형식'), t('ZIP 또는 HTML · HTM · JS · MJS · CJS (UTF-8 우선, 실패하면 EUC-KR)')],
  [t('개수'), t('분석할 파일 {files}개까지', { files: LIMITS.files })],
  [t('용량'), t('파일당 {0}, 합계 {1}, ZIP 은 {2} 까지', { 0: sizeText(LIMITS.perFile), 1: sizeText(LIMITS.total), 2: sizeText(LIMITS.zip) })],
  [t('제외'), t('node_modules · dist · build · .git 폴더와 그 밖의 형식은 세지 않습니다')],
]);

const showUsage = (origin, picked) => {
  $('code-usage').hidden = false;
  $('usage-origin').textContent = t('{origin} · 건너뛴 파일 {skipped}개', { origin, skipped: picked.skipped });
  const bar = (id, value, max, text) => {
    $(id).max = max;
    $(id).value = Math.min(value, max);
    $(`${id}-text`).textContent = text;
    // 넘친 양은 색과 함께 글자로도 알린다
    $(id).parentElement.classList.toggle('over', value > max);
  };
  bar('usage-count', picked.count, LIMITS.files, t('{count} / {files}개{0}', { count: picked.count, files: LIMITS.files, 0: picked.count > LIMITS.files ? t(' · 한도 초과') : '' }));
  bar('usage-bytes', picked.bytes, LIMITS.total, `${sizeText(picked.bytes)} / ${sizeText(LIMITS.total)}${picked.bytes > LIMITS.total ? t(' · 한도 초과') : ''}`);
};

// 고른 것(File)과 ZIP 안의 항목을 같은 꼴 { name, path, size, read } 로 맞춘다
const fromFile = (file, path) => ({ name: file.name, path: path || file.webkitRelativePath || file.name, size: file.size, read: () => file.arrayBuffer() });

const expandZip = async (file) => {
  if (file.size > LIMITS.zip) throw new ZipError(t('{name} 이 {0} 입니다. ZIP 은 {1} 까지 받습니다. 소스 폴더만 다시 압축해 주세요.', { name: file.name, 0: sizeText(file.size), 1: sizeText(LIMITS.zip) }));
  const bytes = new Uint8Array(await file.arrayBuffer());
  return listZip(bytes).map((entry) => ({ name: entry.name, path: entry.path, size: entry.size, read: () => readEntry(bytes, entry) }));
};

const isZip = (file) => /\.zip$/i.test(file.name);

// 끌어다 놓은 폴더를 훑는다. 한도의 몇 배를 넘으면 멈춘다 — 홈 폴더를 놓았을 때 끝없이 돌지 않게 한다
const WALK_CAP = LIMITS.files * 20;
const walk = async (entry, out) => {
  if (out.length >= WALK_CAP) return;
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    out.push(fromFile(file, entry.fullPath.replace(/^\//, '')));
    return;
  }
  if (isSkippedDir(entry.name)) return;
  const reader = entry.createReader();
  for (;;) {
    // readEntries 는 한 번에 일부만 준다. 빈 배열이 올 때까지 부른다
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    for (const child of batch) await walk(child, out);
  }
};

const readFiles = async (list, origin) => {
  if (!list.length) return;
  const token = ++generation;
  const zone = $('drop-code');
  zone.setAttribute('aria-busy', 'true');
  try {
    const all = [];
    const zips = list.filter((item) => item.file && isZip(item.file));
    if (zips.length) codeStatus.textContent = t('ZIP 의 목록을 읽는 중입니다…');
    for (const item of list) {
      if (item.file && isZip(item.file)) all.push(...(await expandZip(item.file)));
      else all.push(item);
    }
    if (token !== generation) return;
    const picked = pickFiles(all);
    showUsage(origin, picked);
    if (picked.error) {
      codeStatus.textContent = picked.error;
      return;
    }
    const sources = [];
    const seen = new Map();
    for (const [i, f] of picked.files.entries()) {
      codeStatus.textContent = t('{length}개 중 {0}번째 파일을 읽는 중입니다…', { length: picked.files.length, 0: i + 1 });
      const content = await readText(f);
      if (token !== generation) return;
      // 파일 선택으로 다른 폴더의 같은 이름을 함께 고르면 경로가 겹친다. 순번을 붙여 구별한다
      const nth = (seen.get(f.path) || 0) + 1;
      seen.set(f.path, nth);
      sources.push({ path: nth === 1 ? f.path : `(${nth})/${f.path}`, content });
    }
    index = scanSources(sources);
    $('code-origin').textContent = origin;
    codeStatus.textContent = t('{length}개 파일을 분석했습니다.{0}', { length: sources.length, 0: picked.skipped ? t(' 지원하지 않거나 건너뛴 파일 {skipped}개는 뺐습니다.', { skipped: picked.skipped }) : '' });
    setView(view);
  } catch (error) {
    if (token === generation) codeStatus.textContent = error instanceof ZipError ? error.message : t('파일을 읽지 못했습니다. 다시 골라 주세요.');
  } finally {
    if (token === generation) zone.removeAttribute('aria-busy');
  }
};

// 무엇을 올렸는지 결과 제목에 남긴다
const originOf = (files) => (files.length === 1 ? files[0].name : t('{name} 외 {0}개', { name: files[0].name, 0: files.length - 1 }));

for (const id of ['pick-files', 'pick-folder']) {
  $(id).addEventListener('change', async (event) => {
    const files = [...(event.target.files || [])];
    const folder = files[0]?.webkitRelativePath.split('/')[0];
    if (files.length) await readFiles(files.map((file) => ({ ...fromFile(file), file })), folder ? t('{folder} 폴더', { folder }) : originOf(files));
    event.target.value = '';
  });
}

// 끌어다 놓기. 놓을 수 있는 자리라는 것을 테두리로 알리고, 놓으면 고른 것과 같은 길로 보낸다
const droppable = (zone, onDrop) => {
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

droppable($('drop-code'), async (data) => {
  // 폴더는 files 에 내용이 없다. 항목 API 가 있으면 그쪽으로 훑는다
  const entries = [...(data.items || [])].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  const files = [...data.files];
  if (!files.length) return;
  const list = [];
  try {
    if (entries.length) {
      codeStatus.textContent = t('놓은 항목을 훑는 중입니다…');
      for (const entry of entries) await walk(entry, list);
    } else {
      list.push(...files.map((file) => fromFile(file)));
    }
  } catch {
    codeStatus.textContent = t('놓은 항목을 읽지 못했습니다. 선택 버튼으로 다시 골라 주세요.');
    return;
  }
  // walk 가 만든 항목에는 원래 File 이 없어 ZIP 을 알아볼 수 없다. 최상위에 놓인 ZIP 은 File 로 되돌린다
  const tops = new Map(files.filter(isZip).map((file) => [file.name, file]));
  await readFiles(list.map((item) => (tops.has(item.path) ? { ...item, file: tops.get(item.path) } : item)), originOf(files));
});

$('code-sample').addEventListener('click', () => {
  generation++;
  $('code-usage').hidden = true;
  index = scanSources(SAMPLE_SOURCES);
  $('code-origin').textContent = t('예제 프로젝트');
  codeStatus.textContent = t('예제 프로젝트를 보여 줍니다.');
  setView(view);
});
$('view-classes').addEventListener('click', () => setView('classes'));
$('view-popups').addEventListener('click', () => setView('popups'));
$('code-query').addEventListener('input', renderCode);

// ── 시안 비교 ────────────────────────────────────────────────────────────────
const designStatus = $('design-status');
const CHECKS = [t('배치와 여백'), t('서체와 글자 크기'), t('색상과 명암'), t('버튼과 입력 요소')];
// 판정 값은 일치율 계산(lib/image-compare.js)이 보는 값이라 그대로 두고, 화면에는 옮긴 말을 보여 준다
const VERDICTS = { 미확인: t('미확인'), 일치: t('일치'), '차이 있음': t('차이 있음') };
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
  if (!IMAGE_LIMITS.types.includes(file.type)) throw new Error(t('{name} 은 읽을 수 없는 형식입니다. PNG · JPEG · WebP 이미지를 넣으세요.', { name: file.name }));
  if (file.size > IMAGE_LIMITS.bytes) throw new Error(t('{name} 이 {0} 입니다. {1} 이하로 내보내 다시 넣으세요.', { name: file.name, 0: sizeText(file.size), 1: sizeText(IMAGE_LIMITS.bytes) }));
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > IMAGE_LIMITS.pixels) throw new Error(t('{0}만 화소 이하로 내보내 다시 넣으세요.', { 0: (IMAGE_LIMITS.pixels / 10_000).toLocaleString(locale) }));
    return { ...normalize(image, image.naturalWidth, image.naturalHeight, file.name), bytes: file.size };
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
  ctx.fillText(t('회원가입'), 62, 82);
  ctx.font = '18px sans-serif';
  ctx.fillText(t('이메일'), 62, 134);
  ctx.fillStyle = '#f5f3f9';
  ctx.fillRect(62, 148, 556, 52);
  ctx.fillStyle = '#544f5f';
  ctx.fillText('name@example.com', 78, 181);
  const y = revised ? 242 : 226;
  ctx.fillStyle = revised ? '#593e88' : '#6943ca';
  ctx.fillRect(62, y, revised ? 418 : 556, 52);
  ctx.fillStyle = '#fff';
  ctx.fillText(t('다음'), revised ? 251 : 319, y + 32);
  return normalize(c, 680, 350, revised ? t('구현 예제') : t('시안 예제'));
};

const renderChecks = () => {
  const list = $('check-list');
  list.replaceChildren();
  CHECKS.forEach((name, i) => {
    const item = el('li');
    const id = `check-${i}`;
    const label = el('label', '', name);
    label.htmlFor = id;
    const select = el('select', 'kms-input kms-input--select');
    select.id = id;
    for (const [v, word] of Object.entries(VERDICTS)) {
      const option = el('option', '', word);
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
  $('check-rate').textContent = t('{judged}/{length}개 판정 · {0}', { judged, length: CHECKS.length, 0: rate === null ? t('아직 판정 전') : t('판정한 항목 중 일치 {rate}%', { rate }) });
};

const renderDesign = () => {
  ['a', 'b'].forEach((side, i) => {
    const shot = pair[i];
    const img = $(`img-${side}`);
    img.hidden = !shot;
    if (shot) {
      img.src = shot.preview;
      img.alt = t('{0} 미리보기: {name}', { 0: i ? t('구현 화면') : t('시안'), name: shot.name });
      $(`meta-${side}`).textContent = `${shot.name} · ${shot.width} × ${shot.height}${shot.bytes ? ` · ${sizeText(shot.bytes)}` : ''}`;
    }
  });
  const [a, b] = pair;
  const both = Boolean(a && b);
  $('design-checks').hidden = !both;
  $('design-result').hidden = true;
  if (!both) return;
  if (!sameAspect(a.width, a.height, b.width, b.height)) {
    designStatus.textContent = t('두 이미지의 가로세로 비율이 다릅니다. 같은 화면 영역으로 잘라 다시 고르면 픽셀 대조와 겹쳐 보기가 열립니다.');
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
  $('score-note').textContent = t('{width} × {height}px 로 맞춘 뒤 RGB 각 채널 차이가 16 이하인 픽셀의 비율입니다. 빈 여백도 분모에 들어가므로 이 수치로 구현률을 말할 수는 없습니다.', { width, height });
  $('diff-title').textContent = t('달라진 위치 보기 · {0}개 픽셀', { 0: result.changed.toLocaleString(locale) });
  $('diff-note').textContent = result.changed
    ? t('허용 오차를 넘은 픽셀을 진한 분홍색으로 칠했습니다. 여백이 넓으면 중요한 버튼이 달라도 전체 일치율은 높게 나옵니다.')
    : t('허용 오차를 넘은 픽셀이 없습니다. 동작과 반응형 상태는 실제 화면에서 확인하세요.');
  $('diff-img').src = target.toDataURL('image/png');
  $('diff-img').alt = t('허용 오차를 넘은 픽셀 {0}개의 위치를 칠한 지도', { 0: result.changed.toLocaleString(locale) });
  $('over-a').src = a.preview;
  $('over-b').src = b.preview;
  designStatus.textContent = '';
};

const load = async (file, side) => {
  const id = ++version[side];
  designStatus.textContent = t('{name} 을 읽는 중입니다…', { name: file.name });
  try {
    const shot = await readImage(file);
    if (version[side] !== id) return;
    pair[side] = shot;
    entries = CHECKS.map(() => '미확인');
    designStatus.textContent = '';
    renderChecks();
    renderDesign();
  } catch (error) {
    if (version[side] === id) designStatus.textContent = error instanceof Error ? error.message : t('이미지를 읽지 못했습니다.');
  }
};

['a', 'b'].forEach((side, i) => {
  $(`pick-${side}`).addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (file) load(file, i);
    event.target.value = '';
  });
  droppable($(`drop-${side}`), (data) => {
    const file = data.files[0];
    if (file) load(file, i);
  });
});
termRows('design-limits', [
  [t('형식'), t('PNG · JPEG · WebP, 칸마다 한 장')],
  [t('용량'), t('장당 {0}, {1}만 화소까지', { 0: sizeText(IMAGE_LIMITS.bytes), 1: (IMAGE_LIMITS.pixels / 10_000).toLocaleString(locale) })],
  [t('맞춤'), t('두 장의 가로세로 비율이 같아야 픽셀을 대조합니다')],
]);
$('design-sample').addEventListener('click', () => {
  version[0]++;
  version[1]++;
  pair[0] = exampleScreen(false);
  pair[1] = exampleScreen(true);
  entries = CHECKS.map(() => '미확인');
  renderChecks();
  renderDesign();
  designStatus.textContent = t('예제 시안과 구현 화면을 불러왔습니다.');
});
$('mix').addEventListener('input', () => {
  $('mix-value').textContent = `${$('mix').value}%`;
  $('over-b').style.opacity = String(Number($('mix').value) / 100);
});
$('over-b').style.opacity = '0.5';

renderCode();

