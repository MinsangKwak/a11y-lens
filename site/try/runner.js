'use strict';
// 검사 대상 문서. sandbox="allow-scripts" 로만 열려 출처가 없으므로 체험 페이지에 손대지 못한다.
// 엔진(AUDIT·RUN_AXE)은 부모가 소스 문자열로 넘긴다 — CLI·데스크톱과 같은 "직렬화해서 넘기는" 길을 그대로 쓴다
(() => {
  const reply = (message) => window.parent.postMessage(message, '*');

  // 붙여넣은 문서로 갈아 끼운다.
  // DOMParser 로 만든 script 는 실행되지 않는다 — 검사 대상의 코드는 돌리지 않고 화면만 잰다
  const mount = (html) => {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    // 붙여넣은 문서의 CSP·새로고침 meta 는 꽂히는 순간 이 프레임에 걸려 엔진을 막고, 지워도 풀리지 않는다
    for (const meta of parsed.querySelectorAll('meta[http-equiv]')) meta.remove();
    document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  };

  // 바깥 스코프를 쓰지 않는 함수라 소스만으로 되살릴 수 있다(지침 3장)
  const revive = (source) => new Function('return (' + source + ')')();

  window.addEventListener('message', async (event) => {
    if (event.source !== window.parent) return;
    const job = event.data;
    // 부모의 모듈이 늦게 뜨면 처음 보낸 준비 신호를 놓친다. 물으면 다시 답한다
    if (job && job.type === 'ping') return reply({ type: 'ready' });
    if (!job || job.type !== 'scan') return;
    const errors = [];
    let contrast = null;
    let axe = null;
    let probe = null;
    try {
      mount(job.html);
      // 글꼴·배치가 자리 잡은 뒤에 잰다. 측정 중에 리플로우가 끼면 수치가 달라진다(지침 4장)
      // requestAnimationFrame 은 화면 밖의 샌드박스 프레임에서 멈추므로 타이머로 기다린다
      await new Promise((done) => setTimeout(done, 30));
      if (document.fonts) await document.fonts.ready;
      const audit = revive(job.audit);
      contrast = audit(job.options);
      // 직전 검사와 대조할 때만 잰다. 직전에 걸렸던 자리가 이 문서에 아직 있는지와, 있으면 지금 몇 : 1 인지 본다
      // 실측값은 같은 엔진에 넘을 수 없는 기준(22)을 줘서 모든 글자를 결과로 받는 방식으로 잰다 — 잣대만 바꾼다
      if (Array.isArray(job.probe) && job.probe.length) {
        const all = new Map(audit({ minNormal: 22, minLarge: 22, allowedColors: [] }).findings.map((f) => [f.selector, f]));
        probe = job.probe.map((selector) => {
          let present = false;
          // 프레임을 건너는 선택자(' → ')나 깨진 선택자는 확인할 수 없다. 없는 것으로 보고 사람에게 넘긴다
          try { present = Boolean(document.querySelector(selector)); } catch { present = false; }
          const f = all.get(selector);
          return { selector, present, measured: f ? { ratio: f.ratio, fg: f.fg, bg: f.bg, required: f.required } : null };
        });
      }
    } catch (error) {
      errors.push({ stage: 'contrast', message: String(error && error.message || error) });
    }
    try {
      axe = await revive(job.runAxe)(job.rules);
    } catch (error) {
      // 규칙 검사만 실패해도 명암비 결과는 살린다. CLI 와 같은 선택이다
      errors.push({ stage: 'axe', message: String(error && error.message || error) });
    }
    try {
      reply({ type: 'result', id: job.id, contrast, axe, probe, errors });
    } catch (error) {
      // 결과를 넘기지 못하면 부모가 "검사 중" 에 멈춘다. 실패를 알린다
      reply({ type: 'result', id: job.id, contrast: null, axe: null, errors: [{ stage: 'contrast', message: String(error && error.message || error) }] });
    }
  });

  reply({ type: 'ready' });
})();
