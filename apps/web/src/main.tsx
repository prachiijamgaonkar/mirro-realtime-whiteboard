import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { api, getToken, setToken, colorFor } from './api';
import { Engine, type Tool, type Peer } from './engine';
import './styles.css';

const useHash = () => useSyncExternalStore((cb) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb); }, () => location.hash || '#/');
const go = (h: string) => { location.hash = h; };

function Auth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api(`/api/auth/${mode}`, { body: f });
      setToken(r.token);
      const back = sessionStorage.getItem('after-login');
      sessionStorage.removeItem('after-login');
      location.hash = back || '#/'; location.reload();
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <form className="auth" onSubmit={submit}>
      <h1>Mirro</h1><p className="muted">Realtime collaborative whiteboard with an AI facilitator</p>
      {mode === 'signup' && <input placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
      <input placeholder="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <input placeholder="Password (6+ chars)" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      {err && <div className="err">{err}</div>}
      <div className="row"><button className="btn">{mode === 'login' ? 'Log in' : 'Create account'}</button>
        <button type="button" className="btn ghost" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'Need an account?' : 'Have an account?'}</button></div>
    </form>
  );
}

function Home() {
  const [me, setMe] = useState<any>(null);
  const [wss, setWss] = useState<any[]>([]);
  const [ws, setWs] = useState<string>('');
  const [boards, setBoards] = useState<any[]>([]);
  const [name, setName] = useState('');
  useEffect(() => { api('/api/me').then((r) => setMe(r.user)); api('/api/workspaces').then((r) => { setWss(r.workspaces); setWs(r.workspaces[0]?.id ?? ''); }); }, []);
  const load = () => ws && api(`/api/workspaces/${ws}/boards`).then((r) => setBoards(r.boards));
  useEffect(() => { load(); }, [ws]);
  const create = async () => { const b = await api(`/api/workspaces/${ws}/boards`, { body: { name: name || 'Untitled board' } }); go(`#/b/${b.id}`); };
  return (
    <div className="home">
      <div className="row" style={{ justifyContent: 'space-between' }}><h1>Your boards</h1>
        <div className="row"><span className="muted">{me?.name}</span><button className="btn ghost sm" onClick={() => { setToken(null); location.reload(); }}>Log out</button></div></div>
      <div className="row"><select value={ws} onChange={(e) => setWs(e.target.value)}>{wss.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.role})</option>)}</select>
        <input placeholder="New board name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1 }} /><button className="btn" onClick={create}>Create board</button></div>
      <div className="cards">{boards.map((b) => <div key={b.id} className="card" onClick={() => go(`#/b/${b.id}`)}><b>{b.name}</b><div className="muted">{new Date(b.created_at).toLocaleDateString()}</div></div>)}</div>
      {!boards.length && <p className="muted">No boards yet. Create one to get started.</p>}
    </div>
  );
}

function Join({ token }: { token: string }) {
  const [err, setErr] = useState('');
  useEffect(() => { api(`/api/share/${token}/join`, { method: 'POST', body: {} }).then((r) => go(`#/b/${r.board_id}`)).catch((e) => setErr(e.message)); }, []);
  return <div className="auth">{err ? <div className="err">{err}</div> : 'Joining board…'}</div>;
}

const TOOLS: [Tool, string, string][] = [['select', '↖', 'Select (V)'], ['hand', '✋', 'Pan (H / hold Space)'], ['sticky', '🗒', 'Sticky note (S)'], ['rect', '▭', 'Rectangle (R)'], ['ellipse', '◯', 'Ellipse (O)'], ['text', 'T', 'Text (T)'], ['connector', '⤳', 'Connector (C)'], ['frame', '▢', 'Frame (F)']];

function BoardPage({ id }: { id: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null); const hostRef = useRef<HTMLDivElement>(null);
  const [eng, setEng] = useState<Engine | null>(null);
  const [info, setInfo] = useState<any>(null); const [err, setErr] = useState('');
  const [tool, setTool] = useState<Tool>('select'); const [status, setStatus] = useState('connecting');
  const [peers, setPeers] = useState<Peer[]>([]); const [zoom, setZoom] = useState(100); const [panel, setPanel] = useState<'' | 'share' | 'history' | 'ai'>('');
  const [, force] = useState(0);

  useEffect(() => {
    let e: Engine | null = null; let dead = false;
    (async () => {
      try {
        const [b, me] = await Promise.all([api(`/api/boards/${id}`), api('/api/me')]);
        if (dead) return;
        setInfo(b);
        e = new Engine(canvasRef.current!, hostRef.current!, id, getToken()!, { name: me.user.name, color: colorFor(me.user.id) });
        e.editable = b.role === 'owner' || b.role === 'editor';
        e.onTool = setTool; e.onStatus = setStatus; e.onPeers = setPeers; e.onViewport = () => setZoom(Math.round(e!.zoom * 100)); e.onChange = () => force((n) => n + 1);
        e.px = 120; e.py = 100;
        (window as any).engine = e; // handy for debugging / tests
        setEng(e);
      } catch (x: any) { setErr(x.message); }
    })();
    return () => { dead = true; e?.destroy(); };
  }, [id]);

  if (err) return <div className="auth"><div className="err">{err}</div><button className="btn" onClick={() => go('#/')}>Back</button></div>;
  const canEdit = info && (info.role === 'owner' || info.role === 'editor');
  return (
    <div className="board">
      <div className="canvas-host" ref={hostRef}><canvas ref={canvasRef} /></div>
      <div className="top">
        <div className="pill"><button className="btn ghost sm" onClick={() => go('#/')}>←</button><b>{info?.board.name ?? '…'}</b>{info && <span className="badge">{info.role}</span>}
          <span title={status}><span className="dot" style={{ background: status === 'online' ? '#10b981' : status === 'connecting' ? '#f59e0b' : '#ef4444' }} /> {status}</span></div>
        <div className="pill">
          <div className="row" style={{ marginRight: 6 }}>{peers.slice(0, 6).map((p) => <div key={p.clientId} className="avatar" style={{ background: p.color }} title={p.name}>{p.name[0]?.toUpperCase()}</div>)}</div>
          <button className="btn sm" style={{ background: '#7c3aed' }} onClick={() => setPanel(panel === 'ai' ? '' : 'ai')}>✨ AI</button>
          <button className="btn ghost sm" onClick={() => setPanel(panel === 'history' ? '' : 'history')}>History</button>
          {info?.role === 'owner' && <button className="btn sm" onClick={() => setPanel(panel === 'share' ? '' : 'share')}>Share</button>}
        </div>
      </div>
      <div className="tools">
        {TOOLS.map(([t, ic, title]) => <button key={t} title={title} className={tool === t ? 'on' : ''} disabled={!canEdit && t !== 'select' && t !== 'hand'} onClick={() => eng?.setTool(t)}>{ic}</button>)}
        <hr style={{ width: '100%', border: 0, borderTop: '1px solid #eee' }} />
        <button title="Undo (Ctrl+Z)" disabled={!canEdit} onClick={() => eng?.undoOp()}>↶</button>
        <button title="Redo (Ctrl+Shift+Z)" disabled={!canEdit} onClick={() => eng?.redoOp()}>↷</button>
      </div>
      <div className="bottom pill"><button className="btn ghost sm" onClick={() => eng?.zoomBy(1 / 1.25)}>−</button><span style={{ minWidth: 44, textAlign: 'center' }}>{zoom}%</span><button className="btn ghost sm" onClick={() => eng?.zoomBy(1.25)}>+</button><button className="btn ghost sm" onClick={() => eng?.fit()}>Fit</button>
        <span className="muted">{eng?.stats.total ?? 0} objects</span></div>
      {panel === 'ai' && eng && <AiPanel id={id} eng={eng} canEdit={!!canEdit} />}
      {panel === 'share' && <SharePanel id={id} />}
      {panel === 'history' && <HistoryPanel id={id} canEdit={!!canEdit} />}
    </div>
  );
}

function AiPanel({ id, eng, canEdit }: { id: string; eng: Engine; canEdit: boolean }) {
  const [prompt, setPrompt] = useState('');
  const [job, setJob] = useState<{ kind: string; progress: number; message: string; status: string } | null>(null);
  const [err, setErr] = useState('');
  const nSel = eng.selectedStickyIds().length;

  const run = async (kind: 'cluster' | 'diagram' | 'summary') => {
    setErr('');
    try {
      const { job_id } = await api(`/api/boards/${id}/ai`, { body: { kind, ids: eng.selectedStickyIds(), prompt, anchor: eng.viewAnchor() } });
      setJob({ kind, progress: 2, message: 'Queued…', status: 'queued' });
      // poll progress; when ready, claim the result (atomic) and apply it as a local, undoable edit
      for (;;) {
        await new Promise((r) => setTimeout(r, 500));
        const j = await api(`/api/ai/jobs/${job_id}`);
        setJob({ kind, progress: j.progress, message: j.message ?? '', status: j.status });
        if (j.status === 'failed') throw new Error(j.message || 'AI job failed');
        if (j.status === 'applied') break; // server fallback already applied it
        if (j.status === 'ready') {
          const { ops } = await api(`/api/ai/jobs/${job_id}/claim`, { body: {} });
          const me = await api('/api/me');
          eng.applyAi(job_id, ops, me.user);
          eng.fit();
          break;
        }
      }
      setTimeout(() => setJob(null), 1500);
    } catch (e: any) { setErr(e.message); setJob(null); }
  };

  const batches = eng.batches();
  const busy = !!job;
  return (
    <div className="panel" style={{ width: 340 }}>
      <h3>✨ AI facilitator</h3>
      {!canEdit && <p className="muted">You need editor access to run AI edits.</p>}
      <div className="item" style={{ display: 'block' }}>
        <b>Cluster selected notes</b><div className="muted">{nSel} sticky note{nSel === 1 ? '' : 's'} selected</div>
        <button className="btn sm" style={{ marginTop: 6 }} disabled={!canEdit || busy || nSel < 2} onClick={() => run('cluster')}>Group into themes</button>
      </div>
      <div className="item" style={{ display: 'block' }}>
        <b>Text to diagram</b>
        <input placeholder="e.g. draw the architecture of a URL shortener" value={prompt} onChange={(e) => setPrompt(e.target.value)} style={{ width: '100%', margin: '6px 0' }} />
        <button className="btn sm" disabled={!canEdit || busy || !prompt.trim()} onClick={() => run('diagram')}>Draw diagram</button>
      </div>
      <div className="item" style={{ display: 'block' }}>
        <b>Summarise board</b><div className="muted">Summary and action items as notes on the canvas</div>
        <button className="btn sm" style={{ marginTop: 6 }} disabled={!canEdit || busy} onClick={() => run('summary')}>Summarise</button>
      </div>
      {job && <div style={{ marginTop: 10 }}>
        <div style={{ height: 8, background: '#eee', borderRadius: 4, overflow: 'hidden' }}><div style={{ height: '100%', width: `${job.progress}%`, background: '#7c3aed', transition: 'width .3s' }} /></div>
        <div className="muted" style={{ marginTop: 4 }}>{job.message}</div></div>}
      {err && <div className="err">{err}</div>}
      <h3 style={{ marginTop: 14 }}>Recent AI edits</h3>
      {batches.slice(0, 6).map((b) => (
        <div className="item" key={b.jobId}>
          <span>{b.label}<div className="muted">by {b.by.name}{b.undone ? ' · undone' : ''}</div></span>
          {canEdit && !b.undone && <button className="btn ghost sm" onClick={() => eng.undoAiBatch(b.jobId)}>Undo</button>}
        </div>
      ))}
      {!batches.length && <p className="muted">None yet. Ctrl+Z also undoes your last AI edit.</p>}
    </div>
  );
}

function SharePanel({ id }: { id: string }) {
  const [link, setLink] = useState(''); const [role, setRole] = useState('viewer');
  useEffect(() => { api(`/api/boards/${id}`).then((r) => r.board.share_token && setLink(`${location.origin}/#/join/${r.board.share_token}`)); }, []);
  const make = async () => { const r = await api(`/api/boards/${id}/share`, { body: { role } }); setLink(`${location.origin}/#/join/${r.share_token}`); };
  const revoke = async () => { await api(`/api/boards/${id}/share`, { method: 'DELETE' }); setLink(''); };
  return <div className="panel"><h3>Share link</h3>
    <div className="row"><select value={role} onChange={(e) => setRole(e.target.value)}><option>viewer</option><option>commenter</option><option>editor</option></select><button className="btn sm" onClick={make}>{link ? 'Regenerate' : 'Create link'}</button></div>
    {link && <><input readOnly value={link} style={{ width: '100%', marginTop: 8 }} onFocus={(e) => e.target.select()} /><button className="btn ghost sm" style={{ marginTop: 6 }} onClick={revoke}>Revoke</button></>}</div>;
}

function HistoryPanel({ id, canEdit }: { id: string; canEdit: boolean }) {
  const [vs, setVs] = useState<any[]>([]); const [label, setLabel] = useState('');
  const load = () => api(`/api/boards/${id}/versions`).then((r) => setVs(r.versions));
  useEffect(() => { load(); }, []);
  const save = async () => { await api(`/api/boards/${id}/versions`, { body: { label: label || 'Manual save' } }); setLabel(''); load(); };
  const restore = async (v: any) => { if (confirm(`Restore "${v.label}"? Current state is auto-saved first.`)) { await api(`/api/boards/${id}/versions/${v.id}/restore`, { body: {} }); load(); } };
  return <div className="panel"><h3>Version history</h3>
    {canEdit && <div className="row"><input placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} style={{ flex: 1 }} /><button className="btn sm" onClick={save}>Save</button></div>}
    {vs.map((v) => <div className="item" key={v.id}><span>{v.label}<div className="muted">{new Date(v.created_at).toLocaleString()}</div></span>{canEdit && <button className="btn ghost sm" onClick={() => restore(v)}>Restore</button>}</div>)}
    {!vs.length && <p className="muted">No saved versions yet.</p>}</div>;
}

function App() {
  const hash = useHash();
  if (!getToken()) {
    if (hash.startsWith('#/join/') || hash.startsWith('#/b/')) sessionStorage.setItem('after-login', hash);
    return <Auth />;
  }
  const j = hash.match(/^#\/join\/(.+)/); if (j) return <Join token={j[1]} />;
  const b = hash.match(/^#\/b\/([0-9a-f-]{36})/); if (b) return <BoardPage key={b[1]} id={b[1]} />;
  return <Home />;
}

createRoot(document.getElementById('root')!).render(<App />);
