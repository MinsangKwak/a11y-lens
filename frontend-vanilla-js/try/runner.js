'use strict';
// 검사 대상 문서. sandbox="allow-scripts" 로만 열려 출처가 없으므로 체험 페이지에 손대지 못한다.
// 부모 페이지는 CLI와 공유하는 검사 엔진을 문자열로 전달한다.
(() => {
  const reply = (message) => window.parent.postMessage(message, '*');

  const refreshPredicate = '[http-equiv="refresh" i][content]';

  // 원문 선택자를 남기고 실제 프레임에 가져오기 전에 이동 지시를 지운다.
  const readRefresh = (parsed) => {
    const entries = [];
    const positions = new WeakMap();
    for (const meta of parsed.querySelectorAll('meta' + refreshPredicate)) {
      const parts = [];
      for (let node = meta; node !== parsed.documentElement; node = node.parentElement) {
        if (!positions.has(node)) {
          const counts = new Map();
          for (const sibling of node.parentElement.children) {
            const tag = sibling.localName;
            const position = (counts.get(tag) || 0) + 1;
            counts.set(tag, position);
            positions.set(sibling, position);
          }
        }
        parts.push(CSS.escape(node.localName) + ':nth-of-type(' + positions.get(node) + ')');
      }
      const selector = 'html > ' + parts.reverse().join(' > ') + refreshPredicate;
      entries.push({ content: meta.getAttribute('content'), selector });
    }
    return entries;
  };

  // 붙여넣은 문서로 갈아 끼운다.
  // DOMParser 로 만든 script 는 실행되지 않는다 — 검사 대상의 코드는 돌리지 않고 화면만 잰다
  // styles 는 주소 검사일 때만 온다 — 부모가 서버를 거쳐 받아 온 바깥 스타일시트다. 이 프레임은 바깥을 부르지 못한다
  const mount = (html, styles, inspectRefresh) => {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    // 붙여넣은 문서의 CSP·새로고침 meta 는 꽂히는 순간 이 프레임에 걸려 엔진을 막고, 지워도 풀리지 않는다
    const refresh = inspectRefresh ? readRefresh(parsed) : [];
    for (const meta of parsed.querySelectorAll('meta[http-equiv]')) meta.remove();
    if (Array.isArray(styles)) {
      sheetsOf(parsed).forEach((link, i) => {
        if (typeof styles[i] !== 'string') return;
        const style = parsed.createElement('style');
        style.textContent = styles[i];
        const media = link.getAttribute('media');
        if (media) style.setAttribute('media', media);
        link.replaceWith(style);
      });
      // 받지 못한 스타일시트와 나머지 link 는 어차피 이 프레임이 막는다. 개수는 부모가 세어 결과 위에 적는다
      for (const link of parsed.querySelectorAll('link')) link.remove();
    }
    document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
    return refresh;
  };

  // 실제 문서에 꽂지 않은 새로고침 지시도 CLI와 같은 axe 규칙으로 판정한다.
  const addRefreshResult = (report, directives) => {
    if (!directives.length) return;
    const rule = 'meta-refresh';
    const groups = ['violations', 'incomplete', 'passes', 'inapplicable'];
    const seen = new Map();
    const cache = new Map();
    for (const { content, selector } of directives) {
      let evaluation = cache.get(content);
      if (!evaluation) {
        let result;
        try {
          result = window.axe.runVirtualRule(rule, { nodeName: 'meta', attributes: { 'http-equiv': 'refresh', content } });
        } catch {
          throw new Error('원본 새로고침 지시의 규칙 판정을 완료하지 못했습니다.');
        }
        const group = groups.find((key) => result[key].length);
        const evaluated = result[group][0];
        if (!seen.has(group)) seen.set(group, { ...evaluated, nodes: [] });
        const node = evaluated.nodes[0];
        const delay = node?.any?.[0]?.data?.redirectDelay;
        // 증거에는 검사 엔진이 읽은 초만 남기고 원래 이동 주소는 보고서로 보내지 않는다.
        const html = Number.isFinite(delay) ? '<meta http-equiv="refresh" content="' + delay + '">' : '<meta http-equiv="refresh">';
        evaluation = { group, sample: node ? { impact: node.impact, failureSummary: node.failureSummary, html } : null };
        if (cache.size < 256) cache.set(content, evaluation);
      }
      const nodes = seen.get(evaluation.group).nodes;
      if (evaluation.sample && (evaluation.group !== 'passes' || !nodes.length)) {
        nodes.push({ ...evaluation.sample, target: [selector] });
      }
    }
    for (const group of groups) report[group] = report[group].filter((item) => item.id !== rule);
    const group = groups.find((key) => seen.has(key));
    report[group].push(seen.get(group));
  };

  // 화면에 쓰이는 바깥 스타일시트. 인쇄용은 화면 검사와 무관하고, 대체 스타일시트는 브라우저도 기본으로 쓰지 않는다
  const sheetsOf = (doc) => [...doc.querySelectorAll('link[href]')].filter((link) => {
    const rel = (link.getAttribute('rel') || '').toLowerCase().split(/\s+/);
    if (!rel.includes('stylesheet') || rel.includes('alternate') || link.hasAttribute('disabled')) return false;
    return (link.getAttribute('media') || '').trim().toLowerCase() !== 'print';
  });

  // 받아 온 문서를 이 프레임 안에서만 읽어, 따로 받아야 할 스타일시트의 주소와 검사에 들어가지 않는 것의 개수를 알려 준다.
  // 남의 문서를 부모 페이지에서 해석하지 않으려는 것이다
  const inspect = (html, base) => {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    let root = base;
    try {
      const own = parsed.querySelector('base[href]');
      if (own) root = new URL(own.getAttribute('href'), base).href;
    } catch { root = base; }
    const sheets = sheetsOf(parsed).map((link) => {
      try { return new URL(link.getAttribute('href'), root).href; } catch { return null; }
    });
    const imports = [...parsed.querySelectorAll('style')].reduce((n, s) => n + (s.textContent.match(/@import\b/gi) || []).length, 0);
    return { sheets, imports, scripts: parsed.querySelectorAll('script').length, frames: parsed.querySelectorAll('iframe, frame').length };
  };

  // 글자가 없는 이미지·컨트롤도 검사 대상이다. 실행할 스크립트만 있고 본문이 비어 있는 경우만 구분한다.
  const initialDocumentOnly = () => {
    const executable = [...document.scripts].some((script) => {
      const type = script.type.split(';')[0].trim().toLowerCase();
      return !type || type === 'module' || /^(text|application)\/(java|ecma)script$/.test(type);
    });
    if (!executable || !document.body || document.body.innerText.trim()) return false;
    const nativeContent = 'img, svg, canvas, video, audio, iframe, object, embed, button, input:not([type="hidden"]), textarea, select, summary, a[href], [contenteditable]:not([contenteditable="false"])';
    const widgetRoles = 'button link img checkbox radio switch textbox searchbox combobox listbox slider spinbutton menuitem tab progressbar meter'.split(' ');
    const roleSelectors = widgetRoles.map((role) => `[role~="${role}"]`).join(', ');
    const candidates = document.body.querySelectorAll(`${nativeContent}, ${roleSelectors}`);
    for (const node of candidates) {
      if (node.getClientRects().length && getComputedStyle(node).visibility === 'visible') return false;
    }
    return true;
  };

  // 바깥 스코프를 쓰지 않는 함수라 소스만으로 되살릴 수 있다(작업 지침)
  const revive = (source) => new Function('return (' + source + ')')();
  let mountedId = null;
  let viewportProbe;
  let highlight;
  let marks = null;

  // 목록의 순서를 미리보기 위에 번호로 그린다. 번호는 body 밖에 두어 다른 검토 목록에 잡히지 않게 한다
  const drawMarks = (selectors) => {
    marks?.remove();
    marks = null;
    if (!selectors.length) return 0;
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647';
    let drawn = 0;
    selectors.slice(0, 80).forEach((selector, index) => {
      let node = null;
      try { node = document.querySelector(selector); } catch { node = null; }
      const box = node?.getClientRects()[0];
      if (!box) return;
      const badge = document.createElement('span');
      badge.textContent = String(index + 1);
      badge.style.cssText = 'position:absolute;min-width:20px;height:20px;padding:0 4px;box-sizing:border-box;border-radius:10px;background:#0b3d91;color:#fff;font:700 12px/20px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff';
      badge.style.left = Math.max(0, box.left + window.scrollX - 6) + 'px';
      badge.style.top = Math.max(0, box.top + window.scrollY - 6) + 'px';
      layer.append(badge);
      drawn += 1;
    });
    document.documentElement.append(layer);
    marks = layer;
    return drawn;
  };

  window.addEventListener('message', async (event) => {
    if (event.source !== window.parent) return;
    const job = event.data;
    if (job?.type === 'viewport-review' && mountedId !== null) {
      // 폭이나 간격이 바뀌면 번호의 자리가 어긋난다. 지우고 다시 그리게 한다
      drawMarks([]);
      try {
        viewportProbe ??= revive(job.probe)();
        reply({ type: 'viewport-reviewed', id: job.id, values: viewportProbe(job.spacing === true) });
      } catch {
        reply({ type: 'viewport-reviewed', id: job.id, error: true });
      }
      return;
    }
    if (job?.type === 'review-read' && mountedId !== null && job.id === mountedId) {
      let section = null;
      try {
        const result = revive(job.read)(document, job.arg);
        section = job.sectionIndex < 0 ? result : result.sections[job.sectionIndex];
      } catch { section = null; }
      reply({ type: 'review-result', id: mountedId, revision: job.revision, section });
      return;
    }
    if (job?.type === 'review-mark' && mountedId !== null && job.id === mountedId) {
      reply({ type: 'review-marked', id: mountedId, revision: job.revision, count: drawMarks(Array.isArray(job.selectors) ? job.selectors : []) });
      return;
    }
    if (job?.type === 'review-locate' && mountedId !== null && job.id === mountedId) {
      let found = false;
      try {
        const node = document.querySelector(job.selector);
        if (node && node.getClientRects().length) {
          node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
          highlight?.cancel();
          highlight = node.animate([{ outline: '3px solid #005ca8', outlineOffset: '2px' }], { duration: 2200, easing: 'steps(1, start)' });
          found = true;
        }
      } catch { found = false; }
      reply({ type: 'review-located', id: mountedId, revision: job.revision, found });
      return;
    }
    if (job && job.type === 'inspect') {
      try {
        return reply({ type: 'inspected', id: job.id, ...inspect(String(job.html), String(job.base)) });
      } catch {
        return reply({ type: 'inspected', id: job.id, sheets: [], imports: 0, scripts: 0, frames: 0 });
      }
    }
    if (!job || job.type !== 'scan') return;
    const errors = [];
    let contrast = null;
    let axe = null;
    let probe = null;
    let initialOnly = false;
    let refresh = [];
    mountedId = null;
    viewportProbe = null;
    highlight?.cancel();
    highlight = null;
    marks = null;
    try {
      refresh = mount(job.html, job.styles, job.scope.axe && job.rules.includes('meta-refresh'));
      mountedId = job.id;
      // 글꼴·배치가 자리 잡은 뒤에 잰다. 측정 중에 리플로우가 끼면 수치가 달라진다(작업 지침)
      // requestAnimationFrame 은 화면 밖의 샌드박스 프레임에서 멈추므로 타이머로 기다린다
      await new Promise((done) => setTimeout(done, 30));
      // 화면 밖의 프레임에서는 글꼴 준비 신호가 오지 않을 수 있다. 1.5초를 넘기면 지금 배치로 잰다
      if (document.fonts) await Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, 1500))]);
      const audit = job.scope.contrast ? revive(job.audit) : null;
      if (audit) contrast = audit(job.options);
      if (!contrast?.scanned) initialOnly = initialDocumentOnly();
      // 직전 검사와 대조할 때만 잰다. 직전에 걸렸던 자리가 이 문서에 아직 있는지와, 있으면 지금 몇 : 1 인지 본다
      // 실측값은 같은 엔진에 넘을 수 없는 기준(22)을 줘서 모든 글자를 결과로 받는 방식으로 잰다 — 잣대만 바꾼다
      if (Array.isArray(job.probe) && job.probe.length) {
        const measured = audit ? audit({ minNormal: 22, minLarge: 22, allowedColors: [] }).findings : [];
        const all = new Map(measured.map((finding) => [finding.selector, finding]));
        const refreshTargets = new Set(refresh.map((entry) => entry.selector));
        probe = job.probe.map((selector) => {
          let present = false;
          // 프레임을 건너는 선택자(' → ')나 깨진 선택자는 확인할 수 없다. 없는 것으로 보고 사람에게 넘긴다
          try {
            present = selector.endsWith(refreshPredicate) ? refreshTargets.has(selector) : Boolean(document.querySelector(selector));
          } catch { present = false; }
          const f = all.get(selector);
          return { selector, present, measured: f ? { ratio: f.ratio, fg: f.fg, bg: f.bg, required: f.required } : null };
        });
      }
    } catch (error) {
      errors.push({ stage: 'contrast', message: String(error && error.message || error) });
    }
    try {
      if (job.scope.axe) {
        const result = await revive(job.runAxe)(job.rules, true);
        addRefreshResult(result, refresh);
        axe = result;
      }
    } catch (error) {
      // 규칙 검사만 실패해도 명암비 결과는 살린다. CLI 와 같은 선택이다
      errors.push({ stage: 'axe', message: String(error && error.message || error) });
    }
    try {
      reply({ type: 'result', id: job.id, contrast, axe, probe, errors, initialOnly });
    } catch (error) {
      // 결과를 넘기지 못하면 부모가 "검사 중" 에 멈춘다. 실패를 알린다
      reply({ type: 'result', id: job.id, contrast: null, axe: null, errors: [{ stage: 'contrast', message: String(error && error.message || error) }] });
    }
  });

  const ready = (rulesLoaded) => reply({ type: 'ready', rulesLoaded });
  if (location.search === '?contrast') {
    ready(false);
  } else {
    // 대상 문서를 넣기 전에 같은 출처의 규칙 엔진을 한 번만 불러온다.
    const script = document.createElement('script');
    script.src = '/engine/axe.min.js';
    script.onload = () => ready(true);
    script.onerror = () => ready(false);
    document.head.append(script);
  }
})();
