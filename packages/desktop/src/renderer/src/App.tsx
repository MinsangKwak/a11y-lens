'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// App — 왼쪽은 조작과 결과, 오른쪽은 검사 대상이 서는 자리.
//
// 대상 뷰(WebContentsView)는 React 트리 밖에 있다. 그래서 자리를 React 가 재서
// 메인에게 알려 준다 — 메인이 따로 계산하면 레이아웃이 두 벌이 되어 어긋난다.
//
// 로그인 전에는 Gate 만 보인다. 대상 뷰의 자리를 0 으로 두어 게이트 위에 겹치지 않게 한다.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react';
import { AA, type Finding, type Verdict } from '@a11y-lens/core';
import { contrastOnly, type ScanResult } from '../../shared/scan.js';
import { AxeFindings } from './AxeFindings.js';
import type { Project, Snapshot, Who } from '../../preload/api.js';
import { Findings, LABEL } from './Findings.js';
import { Compare } from './Compare.js';
import { Gate } from './Gate.js';
import { observeTargetBounds } from './targetBounds.js';

const TABS: Verdict[] = ['fail', 'undeterminable', 'allowed'];

export function App() {
  // undefined = 확인 중. null = 로그아웃 상태. 셋을 구분해야 로그인 화면이 깜빡이지 않는다
  const [me, setMe] = useState<Who | undefined>(undefined);
  const [authError, setAuthError] = useState('');
  useEffect(() => {
    let current = true;
    const unsubscribe = window.auth.onChange((user) => { current = false; setAuthError(''); setMe(user); });
    void window.auth.who().then((user) => { if (current) setMe(user); }).catch(() => {
      if (current) { setAuthError('기존 로그인 상태를 확인하지 못했습니다. 다시 로그인하세요.'); setMe(null); }
    });
    return () => { current = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!me) void window.lens.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }, [me]);

  if (me === undefined) return (
    <div className="gate" role="status" aria-live="polite">
      <h1>a11y-lens</h1>
      <p className="lead">확인 중…</p>
    </div>
  );
  if (me === null) return <><Gate />{authError && <p role="alert">{authError}</p>}</>;

  return <Workspace key={me.email} me={me} />;
}

function Workspace({ me }: { me: NonNullable<Who> }) {
  const stage = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState('https://');
  const [busy, setBusy] = useState(false);
  const [scannedUrl, setScannedUrl] = useState('');
  const [projectName, setProjectName] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Verdict>('fail');
  const selection = useRef(0);
  const [shot, setShot] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [pair, setPair] = useState<Snapshot[] | null>(null);

  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    void window.lensHistory.projects().then((list) => {
      if (active.current) {
        setProjects(list);
        setProjectId((cur) => cur || list[0]?.id || '');
      }
    }).catch(() => {
      if (active.current) setError('프로젝트 목록을 불러오지 못했습니다.');
    });
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (stage.current) return observeTargetBounds(stage.current, (bounds) => void window.lens.setBounds(bounds));
  }, []);

  async function open() {
    if (busy) return;
    setBusy(true);
    setScannedUrl('');
    setResult(null);
    selection.current += 1;
    setShot(null);
    setPair(null);
    setError('');
    try {
      await window.lens.navigate(url);
    } catch (cause) {
      setError(`페이지를 열지 못했습니다: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (busy) return;
    setBusy(true);
    setScannedUrl('');
    setResult(null);
    selection.current += 1;
    setShot(null);
    setPair(null);
    setError('');
    try {
      const got = await window.lens.run(AA);
      if (!active.current) return;
      setResult(got);
      setScannedUrl(got.url);
      // 접근성 결과는 화면에만 표시한다. 이력은 기존 명암비 검사 범위로 유지한다.
      if (projectId) {
        try {
          await window.lensHistory.save({ projectId, url: got.url, opts: AA, result: contrastOnly(got) });
        } catch (cause) {
          setError(`검사는 완료했지만 명암비 이력을 저장하지 못했습니다: ${cause instanceof Error ? cause.message : String(cause)}`);
        }
      }
    } catch (cause) {
      setError(`검사를 완료하지 못했습니다: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  async function compare() {
    if (!projectId || busy) return;
    setError('');
    setPair(null);
    setBusy(true);
    try {
      setPair(await window.lensHistory.lastTwo({ projectId, url: scannedUrl || url.trim() }));
    } catch (cause) {
      setError(`이력 비교 실패 · ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  async function newProject() {
    const name = projectName?.trim();
    if (!name || busy) return;
    setBusy(true);
    setError('');
    try {
      const id = await window.lensHistory.addProject(name);
      setProjects((list) => [...list, { id, name }]);
      setProjectId(id);
      setPair(null);
      setProjectName(null);
    } catch (cause) {
      setError(`프로젝트 추가 실패 · ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  // 목록에서 고르면 대상 페이지에서 그 자리를 보여 주고, 증거 사진을 뜬다
  async function pick(f: Finding) {
    const current = ++selection.current;
    setShot(null);
    setError('');
    try {
      const image = await window.lens.captureFinding(f.selector);
      if (selection.current === current) setShot(image);
    } catch (cause) {
      if (selection.current === current) setError(`증거 캡처 실패 · ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  const items = result?.findings.filter((f) => f.verdict === tab) ?? [];
  const countOf = (v: Verdict) => result?.findings.filter((f) => f.verdict === v).length ?? 0;

  return (
    <div className="app">
      <aside className="panel">
        <header className="me">
          <span>{me.email ?? '로그인됨'}</span>
          <button type="button" disabled={busy} onClick={() => void window.auth.signOut()}>로그아웃</button>
        </header>

        <div className="bar">
          <select aria-label="프로젝트" value={projectId} disabled={busy} onChange={(e) => { setProjectId(e.target.value); setPair(null); }}>
            {!projects.length && <option value="">프로젝트 없음</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button type="button" aria-label="프로젝트 추가" disabled={busy} aria-expanded={projectName !== null} onClick={() => setProjectName(projectName === null ? '' : null)}>＋</button>
        </div>

        {projectName !== null && <form className="bar" onSubmit={(e) => { e.preventDefault(); void newProject(); }}>
          <input autoFocus aria-label="프로젝트 이름" value={projectName} disabled={busy} onChange={(e) => setProjectName(e.target.value)} />
          <button type="submit" disabled={busy || !projectName.trim()}>추가</button>
          <button type="button" disabled={busy} onClick={() => setProjectName(null)}>취소</button>
        </form>}

        <form className="bar" noValidate onSubmit={(e) => { e.preventDefault(); void open(); }}>
          <input aria-label="검사할 URL" disabled={busy} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" />
          <button type="submit" disabled={busy}>열기</button>
        </form>

        <div className="bar">
          <button type="button" className="run" onClick={() => void run()} disabled={busy}>
            {busy ? '검사 중…' : '이 화면 검사'}
          </button>
          <button type="button" onClick={() => void compare()} disabled={!projectId || busy}>지난 명암비와 대조</button>
        </div>

        {error && <p role="alert">{error}</p>}
        {pair && <Compare pair={pair} />}

        {result && (
          <>
            <h2>명암비</h2>
            <p className="scanned">검사한 주소 · {scannedUrl}</p>
            <p className="scanned">훑은 글자 {result.scanned}개 · 기준 {AA.minNormal} / {AA.minLarge}</p>
            <nav className="tabs" aria-label="명암비 결과 필터">
              {TABS.map((v) => (
                <button key={v} type="button" aria-pressed={v === tab} className={v === tab ? 'on' : ''} onClick={() => setTab(v)}>
                  {LABEL[v]} {countOf(v)}
                </button>
              ))}
            </nav>
            <Findings verdict={tab} items={items} onPick={(f) => void pick(f)} />
            <AxeFindings result={result.axe} />
            <p className="scanned">이력 저장과 지난 검사 대조에는 명암비 결과만 포함됩니다.</p>
          </>
        )}

        {shot && (
          <figure className="shot">
            <img src={shot} alt="걸린 자리" />
            <figcaption>보고서에 붙일 증거 · 서버에 올리지 않습니다</figcaption>
          </figure>
        )}
      </aside>

      {/* 검사 대상이 서는 자리. 비어 있는 게 맞다 — 실제 화면은 이 위에 겹친다 */}
      <div className="stage" ref={stage} />
    </div>
  );
}
