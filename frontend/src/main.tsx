import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { api, getToken, setToken, colorFor } from './api';
import { Engine, type Tool, type Peer } from './engine';
import { exportPNG, exportSVG, exportPDF } from './export';
import { TEMPLATES, applyTemplate } from './templates';
import { startVoice, voiceSupported, type VoiceState } from './voice';
import { Icon, Logo, type IconName } from './icons';
import { toast, confirmDialog, promptDialog, UiHost, ErrorBoundary } from './ui';
import './styles.css';

const useHash = () => useSyncExternalStore((cb) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb); }, () => location.hash || '#/');
const go = (h: string) => { location.hash = h; };

function Auth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState(() => { const m = sessionStorage.getItem('flash') ?? ''; sessionStorage.removeItem('flash'); return m; });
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
    <div className="auth-page">
      <aside className="auth-hero">
        <div className="brand"><Logo /> Mirro</div>
        <div>
          <h2>Think together on one endless canvas.</h2>
          <ul>
            <li>Live editing with everyone's cursor</li>
            <li>Works offline and merges when you reconnect</li>
            <li>AI that groups notes, draws diagrams and summarises</li>
          </ul>
        </div>
        <span />
      </aside>
      <main className="auth-side">
        <form className="auth" onSubmit={submit}>
          <Logo size={40} />
          <h1>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
          <p className="muted">{mode === 'login' ? 'Log in to open your boards.' : 'It takes a few seconds.'}</p>
          {mode === 'signup' && <input placeholder="Name" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
          <input placeholder="Email" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <input placeholder="Password (6+ chars)" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          {err && <div className="err">{err}</div>}
          <button className="btn">{mode === 'login' ? 'Log in' : 'Create account'}</button>
          <button type="button" className="link" onClick={() => { setErr(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>{mode === 'login' ? 'Need an account?' : 'Have an account?'}</button>
        </form>
      </main>
    </div>
  );
}

function Home() {
  const [me, setMe] = useState<any>(null);
  const [wss, setWss] = useState<any[]>([]);
  const [ws, setWs] = useState<string>('');
  const [boards, setBoards] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [showMembers, setShowMembers] = useState(false);
  const [shared, setShared] = useState<any[]>([]);
  useEffect(() => { api('/api/shared-boards').then((r) => setShared(r.boards)); }, []);
  const reload = () => api(`/api/workspaces/${ws}/boards`).then((r) => setBoards(r.boards));
  const rename = async (b: any) => {
    const next = await promptDialog('Rename board', b.name);
    if (next === null || next === b.name) return;
    await api(`/api/boards/${b.id}`, { method: 'PATCH', body: { name: next } }); await reload(); toast.success('Board renamed');
  };
  const remove = async (b: any) => {
    if (!(await confirmDialog('Delete board?', `"${b.name}", its history and its comments will be deleted for everyone. This cannot be undone.`, 'Delete'))) return;
    await api(`/api/boards/${b.id}`, { method: 'DELETE' }); await reload(); toast.success('Board deleted');
  };
  const card = (b: any) => (
    <button className="card" onClick={() => go(`#/b/${b.id}`)}>
      <span className="thumb"><i /><i /><i /></span>
      <span className="card-body"><b>{b.name}</b><span className="muted">{new Date(b.created_at).toLocaleDateString()}</span></span>
    </button>
  );
  const [err, setErr] = useState('');
  const loadWorkspaces = (select?: string) => api('/api/workspaces').then((r) => { setWss(r.workspaces); setWs((cur) => select ?? (cur || (r.workspaces[0]?.id ?? ''))); });
  useEffect(() => { api('/api/me').then((r) => setMe(r.user)); loadWorkspaces(); }, []);
  useEffect(() => { setErr(''); if (ws) api(`/api/workspaces/${ws}/boards`).then((r) => setBoards(r.boards)).catch((e) => setErr(e.message)); }, [ws]);
  const role = wss.find((w) => w.id === ws)?.role;
  const canCreate = role === 'owner' || role === 'editor';
  const create = async () => {
    try { const b = await api(`/api/workspaces/${ws}/boards`, { body: { name: name.trim() || 'Untitled board' } }); go(`#/b/${b.id}`); } catch (e: any) { setErr(e.message); }
  };
  return (
    <>
      <header className="appbar">
        <div className="brand"><Logo size={28} /> Mirro</div>
        <div className="row"><Bell onOpen={(bid) => go(`#/b/${bid}`)} /><span className="muted">{me?.name}</span><button className="btn ghost sm" onClick={() => { setToken(null); location.reload(); }}>Log out</button></div>
      </header>
      <div className="home">
        <h1>Your boards</h1>
        <div className="toolbar-row">
          <select value={ws} onChange={(e) => setWs(e.target.value)} aria-label="Workspace">{wss.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.role})</option>)}</select>
          <button className="btn ghost" onClick={() => setShowMembers(!showMembers)}><Icon name="users" size={17} /> Members</button>
          <input placeholder="New board name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && canCreate && create()} disabled={!canCreate} />
          <button className="btn" onClick={create} disabled={!canCreate}><Icon name="plus" size={17} /> Create board</button>
        </div>
        {role && !canCreate && <p className="muted">You are a {role} in this workspace. Only owners and editors can create boards.</p>}
        {err && <div className="err">{err}</div>}
        {showMembers && ws && <Members ws={ws} isOwner={role === 'owner'} onCreated={(id) => loadWorkspaces(id)} />}
        <div className="cards">{boards.map((b) => (
          <div key={b.id} className="card-wrap">
            {card(b)}
            <span className="card-actions">
              {(b.role === 'owner' || b.role === 'editor') && <button className="btn ghost icon" title="Rename board" aria-label={`Rename ${b.name}`} onClick={() => rename(b)}><Icon name="edit" size={15} /></button>}
              {b.role === 'owner' && <button className="btn ghost icon" title="Delete board" aria-label={`Delete ${b.name}`} onClick={() => remove(b)}><Icon name="trash" size={15} /></button>}
            </span>
          </div>))}</div>
        {!boards.length && <div className="empty">No boards yet.{canCreate ? ' Name one above and press Create board.' : ''}</div>}
        {shared.length > 0 && <><h2>Shared with you</h2><div className="cards">{shared.map((b) => <div key={b.id} className="card-wrap">{card(b)}</div>)}</div></>}
      </div>
    </>
  );
}

const ROLES = ['editor', 'commenter', 'viewer'];

function Members({ ws, isOwner, onCreated }: { ws: string; isOwner: boolean; onCreated: (id: string) => void }) {
  const [list, setList] = useState<any[]>([]);
  const [email, setEmail] = useState(''); const [role, setRole] = useState('editor');
  const [wsName, setWsName] = useState(''); const [err, setErr] = useState('');
  const load = () => api(`/api/workspaces/${ws}/members`).then((r) => setList(r.members)).catch((e) => setErr(e.message));
  useEffect(() => { setErr(''); load(); }, [ws]);
  const run = async (action: () => Promise<unknown>, done: string) => { setErr(''); try { await action(); await load(); toast.success(done); return true; } catch (e: any) { setErr(e.message); return false; } };
  const setMember = (mail: string, r: string) => run(() => api(`/api/workspaces/${ws}/members`, { body: { email: mail, role: r } }), `${mail} is now ${r}`);
  const removeMember = async (m: any) => {
    if (await confirmDialog('Remove member?', `${m.name} will lose access to every board in this workspace.`, 'Remove'))
      await run(() => api(`/api/workspaces/${ws}/members/${m.id}`, { method: 'DELETE' }), `${m.name} was removed`);
  };
  return (
    <div className="members">
      <h3>Workspace members</h3>
      {list.map((m) => (
        <div className="row member" key={m.id}>
          <span style={{ flex: 1 }}>{m.name} <span className="muted">{m.email}</span></span>
          {isOwner && m.role !== 'owner'
            ? <><select value={m.role} onChange={(e) => setMember(m.email, e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
              <button className="btn ghost sm" onClick={() => removeMember(m)}>Remove</button></>
            : <span className="badge">{m.role}</span>}
        </div>
      ))}
      {isOwner && <div className="row">
        <input placeholder="Email of a registered user" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: 1 }} />
        <select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
        <button className="btn sm" disabled={!email.trim()} onClick={() => setMember(email.trim(), role).then((ok) => ok && setEmail(''))}>Add member</button>
      </div>}
      <div className="row">
        <input placeholder="New workspace name" value={wsName} onChange={(e) => setWsName(e.target.value)} style={{ flex: 1 }} />
        <button className="btn ghost sm" disabled={!wsName.trim()} onClick={() => run(async () => { const w = await api('/api/workspaces', { body: { name: wsName.trim() } }); setWsName(''); onCreated(w.id); }, 'Workspace created')}>New workspace</button>
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function Join({ token }: { token: string }) {
  const [err, setErr] = useState('');
  useEffect(() => { api(`/api/share/${token}/join`, { method: 'POST', body: {} }).then((r) => go(`#/b/${r.board_id}`)).catch((e) => setErr(e.message)); }, []);
  return <div className="notice">{err ? <><div className="err">{err}</div><button className="btn" onClick={() => go('#/')}>Go to your boards</button></> : 'Joining board…'}</div>;
}

const TOOLS: [Tool & IconName, string][] = [['select', 'Select (V)'], ['hand', 'Pan (H / hold Space)'], ['sticky', 'Sticky note (S)'], ['rect', 'Rectangle (R)'], ['ellipse', 'Ellipse (O)'], ['text', 'Text (T)'], ['connector', 'Connector (C)'], ['frame', 'Frame (F)']];
const NOTE_COLORS = ['#fff3a3', '#ffc9de', '#c9f0ff', '#d4f7c5', '#ffd9a8', '#e4d4ff'];
const SHAPE_COLORS = ['#ffffff', '#fee2e2', '#fef3c7', '#dcfce7', '#dbeafe', '#ede9fe'];

/** Actions for whatever is selected: colour, edit, duplicate, delete. */
function SelectionBar({ eng }: { eng: Engine }) {
  const sel = eng.selected();
  if (!sel.length) return null;
  const notes = sel.some((o) => o.type === 'sticky'), shapes = sel.some((o) => o.type === 'rect' || o.type === 'ellipse');
  const colors = notes ? NOTE_COLORS : shapes ? SHAPE_COLORS : [];
  return (
    <div className="pill selection-bar">
      {colors.map((c) => <button key={c} className="swatch" style={{ background: c }} title="Change colour" aria-label={`Colour ${c}`} onClick={() => eng.recolor(c)} />)}
      {colors.length > 0 && <span className="sep" />}
      {sel.length === 1 && sel[0].type !== 'connector' && <button className="btn ghost icon" title="Edit text (double-click)" onClick={() => eng.beginEdit(sel[0].id)}><Icon name="edit" size={18} /></button>}
      <button className="btn ghost icon" title="Duplicate (Ctrl+D)" onClick={() => eng.duplicateSelection()}><Icon name="copy" size={18} /></button>
      <button className="btn ghost icon" title="Delete (Del)" onClick={() => { eng.deleteSelection(); eng.setSelection([]); }}><Icon name="trash" size={18} /></button>
    </div>
  );
}

function BoardPage({ id }: { id: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null); const hostRef = useRef<HTMLDivElement>(null);
  const [eng, setEng] = useState<Engine | null>(null);
  const [info, setInfo] = useState<any>(null); const [err, setErr] = useState('');
  const [tool, setTool] = useState<Tool>('select'); const [status, setStatus] = useState('connecting');
  const [peers, setPeers] = useState<Peer[]>([]); const [zoom, setZoom] = useState(100); const [panel, setPanel] = useState<'' | 'share' | 'history' | 'ai' | 'comments' | 'export'>('');
  const [commentObj, setCommentObj] = useState<string | null>(null);
  const [comments, setComments] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [me, setMe] = useState<any>(null);
  const [voice, setVoice] = useState<{ state: VoiceState; msg?: string }>({ state: 'idle' });
  const stopVoice = useRef<null | (() => void)>(null);
  const toggleVoice = () => {
    if (stopVoice.current) { stopVoice.current(); stopVoice.current = null; return; }
    stopVoice.current = startVoice((t) => eng?.addNote(t), (state, msg) => { setVoice({ state, msg }); if (state !== 'listening') stopVoice.current = null; });
  };
  useEffect(() => () => stopVoice.current?.(), []);
  const [, force] = useState(0);
  useEffect(() => { if (eng) eng.rightInset = panel ? 360 : 0; }, [eng, panel]);

  useEffect(() => {
    let e: Engine | null = null; let dead = false;
    (async () => {
      try {
        const [b, me] = await Promise.all([api(`/api/boards/${id}`), api('/api/me')]);
        if (dead) return;
        setInfo(b); setMe(me.user);
        api(`/api/boards/${id}/members`).then((m) => setMembers([...new Map(m.members.map((x: any) => [x.id, x])).values()]));
        e = new Engine(canvasRef.current!, hostRef.current!, id, getToken()!, { name: me.user.name, color: colorFor(me.user.id) });
        e.editable = b.role === 'owner' || b.role === 'editor';
        e.onOpenComments = (oid) => { setCommentObj(oid); setPanel('comments'); };
        e.onTool = setTool; e.onStatus = setStatus; e.onPeers = setPeers; e.onViewport = () => setZoom(Math.round(e!.zoom * 100)); e.onChange = () => force((n) => n + 1);
        e.px = 120; e.py = 100;
        (window as any).engine = e; // handy for debugging / tests
        setEng(e);
      } catch (x: any) { setErr(x.message); }
    })();
    return () => { dead = true; e?.destroy(); };
  }, [id]);

  const loadComments = () => api(`/api/boards/${id}/comments`).then((r) => {
    setComments(r.comments);
    const counts = new Map<string, number>();
    for (const c of r.comments) if (!c.parent_id && !c.resolved) counts.set(c.object_id, (counts.get(c.object_id) ?? 0) + 1 + r.comments.filter((x: any) => x.parent_id === c.id).length);
    eng?.setCommentCounts(counts);
  }).catch(() => {});
  useEffect(() => { if (!eng) return; loadComments(); const t = setInterval(loadComments, 3000); return () => clearInterval(t); }, [eng]);

  if (err) return <div className="notice"><div className="err">{err}</div><button className="btn" onClick={() => go('#/')}>Back</button></div>;
  const canEdit = info && (info.role === 'owner' || info.role === 'editor');
  return (
    <div className="board">
      <div className="canvas-host" ref={hostRef}><canvas ref={canvasRef} /></div>
      <div className="top">
        <div className="pill">
          <button className="btn ghost icon" title="Back to your boards" onClick={() => go('#/')}><Icon name="back" /></button>
          <b className="title">{info?.board.name ?? '…'}</b>{info && <span className="badge">{info.role}</span>}
          <span className="status" title={status}><span className="dot" style={{ background: status === 'online' ? '#10b981' : status === 'connecting' ? '#f59e0b' : '#ef4444' }} /><span className="text">{status}</span></span>
        </div>
        <div className="pill">
          {peers.length > 0 && <div className="row" style={{ paddingLeft: 8 }}>{peers.slice(0, 6).map((p) => <div key={p.clientId} className="avatar" style={{ background: p.color }} title={p.name}>{p.name[0]?.toUpperCase()}</div>)}</div>}
          <Bell onOpen={(bid, oid) => { if (bid === id && oid) { eng?.setSelection([oid]); setCommentObj(oid); setPanel('comments'); } else if (bid !== id) go(`#/b/${bid}`); }} />
          <button className="btn sm ai" onClick={() => setPanel(panel === 'ai' ? '' : 'ai')}><Icon name="sparkle" size={15} /> AI</button>
          <button className="btn ghost sm" title="Export and templates" onClick={() => setPanel(panel === 'export' ? '' : 'export')}><Icon name="download" size={15} /><span className="label">Export</span></button>
          <button className="btn ghost sm" title="Version history" onClick={() => setPanel(panel === 'history' ? '' : 'history')}><Icon name="history" size={15} /><span className="label">History</span></button>
          {info?.role === 'owner' && <button className="btn sm" title="Share" onClick={() => setPanel(panel === 'share' ? '' : 'share')}><Icon name="share" size={15} /><span className="label">Share</span></button>}
        </div>
      </div>
      <div className="tools">
        {TOOLS.map(([t, title]) => <button key={t} title={title} aria-label={title} className={tool === t ? 'on' : ''} disabled={!canEdit && t !== 'select' && t !== 'hand'} onClick={() => eng?.setTool(t)}><Icon name={t} /></button>)}
        <hr />
        <button title={voice.state === 'listening' ? 'Stop voice notes' : 'Voice to sticky notes: each phrase becomes a note'} aria-label="Voice notes" className={voice.state === 'listening' ? 'on' : ''} disabled={!canEdit} onClick={toggleVoice}><Icon name="mic" /></button>
        <button title="Comment on selected object" aria-label="Comment" disabled={!eng || eng.selection.size !== 1 || info?.role === 'viewer'} onClick={() => { const sid = [...eng!.selection][0]; if (sid) { setCommentObj(sid); setPanel('comments'); } }}><Icon name="comment" /></button>
        <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!canEdit} onClick={() => eng?.undoOp()}><Icon name="undo" /></button>
        <button title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!canEdit} onClick={() => eng?.redoOp()}><Icon name="redo" /></button>
      </div>
      <div className="bottom pill">
        <button className="btn ghost icon" title="Zoom out" onClick={() => eng?.zoomBy(1 / 1.25)}><Icon name="minus" size={16} /></button><span className="zoom">{zoom}%</span>
        <button className="btn ghost icon" title="Zoom in" onClick={() => eng?.zoomBy(1.25)}><Icon name="plus" size={16} /></button><button className="btn ghost sm" onClick={() => eng?.fit()}>Fit</button>
        <span className="muted">{eng?.stats.total ?? 0} {eng?.stats.total === 1 ? 'object' : 'objects'}</span>
      </div>
      {eng && canEdit && <SelectionBar eng={eng} />}
      {eng && status === 'online' && eng.stats.total === 0 && <div className="hint">
        <b>{canEdit ? 'Your board is empty' : 'Nothing here yet'}</b>
        {canEdit && <span>Double-click anywhere to add a note, press <kbd>S</kbd> <kbd>R</kbd> <kbd>O</kbd> <kbd>T</kbd> to draw,<br />or ask the AI to draw a diagram.</span>}
      </div>}
      {status === 'offline' && <div className="offline" role="status">You are offline. Changes are kept here and will sync when the connection returns.</div>}
      {voice.state === 'listening' && <div className="pill voice"><span className="dot" style={{ background: '#ef4444' }} /> Listening… each phrase becomes a sticky note</div>}
      {voice.state === 'error' && <div className="pill voice err">{voice.msg} <button className="btn ghost icon" onClick={() => setVoice({ state: 'idle' })}><Icon name="close" size={14} /></button></div>}
      {panel && <button className="panel-close" title="Close panel" aria-label="Close panel" onClick={() => setPanel('')}><Icon name="close" size={16} /></button>}
      {panel === 'comments' && <CommentPanel id={id} objectId={commentObj} eng={eng} comments={comments} members={members} me={me} role={info?.role} reload={loadComments} onPick={setCommentObj} />}
      {panel === 'export' && eng && (
        <div className="panel" style={{ width: 300 }}>
          <h3>Export</h3>
          <div className="row"><button className="btn sm" onClick={() => exportPNG(eng, info?.board.name)}>PNG</button><button className="btn sm" onClick={() => exportSVG(eng, info?.board.name)}>SVG</button><button className="btn sm" onClick={() => exportPDF(eng, info?.board.name)}>PDF</button></div>
          <p className="muted">Exports the whole board, not just what is on screen.</p>
          <h3 style={{ marginTop: 14 }}>Templates</h3>
          {TEMPLATES.map((t) => <div className="item" key={t.id}><span>{t.name}<div className="muted">{t.description}</div></span><button className="btn ghost sm" disabled={!canEdit} onClick={() => applyTemplate(eng, t)}>Insert</button></div>)}
          {!canEdit && <p className="muted">Editors can insert templates.</p>}
        </div>
      )}
      {panel === 'ai' && eng && <AiPanel id={id} eng={eng} canEdit={!!canEdit} canComment={!!info && info.role !== 'viewer'} onCommentsChanged={loadComments} />}
      {panel === 'share' && <SharePanel id={id} />}
      {panel === 'history' && <HistoryPanel id={id} canEdit={!!canEdit} />}
    </div>
  );
}

function AiPanel({ id, eng, canEdit, canComment, onCommentsChanged }: { id: string; eng: Engine; canEdit: boolean; canComment: boolean; onCommentsChanged: () => void }) {
  const [prompt, setPrompt] = useState('');
  const [job, setJob] = useState<{ kind: string; progress: number; message: string; status: string } | null>(null);
  const [err, setErr] = useState('');
  const nSel = eng.selectedStickyIds().length;

  const run = async (kind: 'cluster' | 'diagram' | 'summary' | 'critique') => {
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
      if (kind === 'critique') onCommentsChanged();
      setTimeout(() => setJob(null), 1500);
    } catch (e: any) { setErr(e.message); setJob(null); }
  };

  const batches = eng.batches();
  const busy = !!job;
  return (
    <div className="panel" style={{ width: 340 }}>
      <h3>AI facilitator</h3>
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
      <div className="item" style={{ display: 'block' }}>
        <b>Critique my system design</b><div className="muted">Leaves review comments on the components (works on a diagram)</div>
        <button className="btn sm" style={{ marginTop: 6 }} disabled={!canComment || busy} onClick={() => run('critique')}>Review design</button>
      </div>
      {job && <div style={{ marginTop: 10 }}>
        <div className="progress"><div style={{ width: `${job.progress}%` }} /></div>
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

function Bell({ onOpen }: { onOpen: (boardId: string, objectId?: string) => void }) {
  const [list, setList] = useState<any[]>([]); const [unread, setUnread] = useState(0); const [open, setOpen] = useState(false);
  const load = () => api('/api/notifications').then((r) => { setList(r.notifications); setUnread(r.unread); }).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  const click = async (n: any) => { await api('/api/notifications/read', { body: { ids: [n.id] } }); load(); setOpen(false); onOpen(n.board_id, n.payload?.object_id); };
  const readAll = async () => { await api('/api/notifications/read', { body: {} }); load(); };
  return (
    <div style={{ position: 'relative' }}>
      <button className="btn ghost sm" onClick={() => setOpen(!open)} title="Notifications" aria-label="Notifications"><Icon name="bell" size={16} />{unread > 0 && <b style={{ color: '#dc2626' }}>{unread}</b>}</button>
      {open && <div className="panel" style={{ top: 40, right: 0, width: 320, textAlign: 'left' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}><h3>Notifications</h3>{unread > 0 && <button className="btn ghost sm" onClick={readAll}>Mark all read</button>}</div>
        {list.map((n) => (
          <div key={n.id} className="item" style={{ cursor: 'pointer', background: n.read ? 'transparent' : '#f3f0ff' }} onClick={() => click(n)}>
            <span><b>{n.payload?.by}</b> {n.kind === 'mention' ? 'mentioned you' : n.kind === 'critique' ? 'finished a design review' : 'replied in a thread you are in'}<div className="muted">{n.payload?.snippet}</div><div className="muted">{n.board_name}</div></span>
          </div>))}
        {!list.length && <p className="muted">Nothing yet. You'll see @mentions and thread replies here.</p>}
      </div>}
    </div>
  );
}

function CommentPanel({ id, objectId, eng, comments, members, me, role, reload, onPick }: any) {
  const [text, setText] = useState(''); const [replyTo, setReplyTo] = useState<string | null>(null); const [err, setErr] = useState('');
  const [picked, setPicked] = useState<Map<string, string>>(new Map()); // name -> user id
  const canComment = role && role !== 'viewer';
  const obj = objectId ? eng?.get(objectId) : null;
  const threadObjects = [...new Set(comments.map((c: any) => c.object_id))] as string[];
  const mine = comments.filter((c: any) => c.object_id === objectId);
  const roots = mine.filter((c: any) => !c.parent_id);
  const query = text.match(/@([\w.-]*)$/)?.[1];
  const suggestions = query === undefined ? [] : members.filter((m: any) => m.id !== me?.id && m.name.toLowerCase().replace(/\s+/g, '').startsWith(query.toLowerCase())).slice(0, 5);
  const pick = (m: any) => { setText(text.replace(/@([\w.-]*)$/, '@' + m.name.replace(/\s+/g, '') + ' ')); setPicked(new Map(picked).set(m.name.replace(/\s+/g, ''), m.id)); };
  const send = async () => {
    setErr('');
    try {
      const mentions = [...picked].filter(([n]) => text.includes('@' + n)).map(([, uid]) => uid);
      await api(`/api/boards/${id}/comments`, { body: { object_id: objectId, body: text, parent_id: replyTo, mentions } });
      setText(''); setReplyTo(null); setPicked(new Map()); reload();
    } catch (e: any) { setErr(e.message); }
  };
  const resolve = async (c: any) => { await api(`/api/comments/${c.id}/resolve`, { body: { resolved: !c.resolved } }); reload(); };
  const del = async (c: any) => {
    if (!(await confirmDialog('Delete comment?', 'This cannot be undone.', 'Delete'))) return;
    await api(`/api/comments/${c.id}`, { method: 'DELETE' }); reload();
  };
  const render = (t: string) => t.split(/(@\w[\w.-]*)/g).map((p, i) => (p.startsWith('@') ? <b key={i} style={{ color: '#4f46e5' }}>{p}</b> : p));
  const row = (c: any, reply = false) => (
    <div key={c.id} style={{ margin: reply ? '6px 0 0 14px' : '10px 0', opacity: c.resolved ? 0.55 : 1, borderLeft: reply ? '2px solid #e5e7eb' : 'none', paddingLeft: reply ? 8 : 0 }}>
      <div className="muted"><b style={{ color: '#111' }}>{c.author_name}</b> · {new Date(c.created_at).toLocaleString()}{c.resolved ? ' · resolved' : ''}</div>
      <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{render(c.body)}</div>
      <div className="row" style={{ gap: 4 }}>
        {canComment && !reply && <button className="btn ghost sm" onClick={() => setReplyTo(c.id)}>Reply</button>}
        {!reply && canComment && (c.author_id === me?.id || role === 'owner' || role === 'editor') && <button className="btn ghost sm" onClick={() => resolve(c)}>{c.resolved ? 'Reopen' : 'Resolve'}</button>}
        {(c.author_id === me?.id || role === 'owner') && <button className="btn ghost sm" onClick={() => del(c)}>Delete</button>}
      </div>
    </div>
  );
  return (
    <div className="panel" style={{ width: 340 }}>
      <h3>Comments</h3>
      {!objectId && <p className="muted">Select an object and press the comment button, or click a comment badge on the canvas.</p>}
      {objectId && <div className="muted">On: <b>{obj ? (obj.text || obj.type).slice(0, 40) : 'deleted object'}</b></div>}
      {roots.map((r: any) => <div key={r.id}>{row(r)}{mine.filter((c: any) => c.parent_id === r.id).map((c: any) => row(c, true))}</div>)}
      {objectId && !roots.length && <p className="muted">No comments yet.</p>}
      {objectId && canComment && <div style={{ marginTop: 8, position: 'relative' }}>
        {replyTo && <div className="muted">Replying in thread · <a href="#" onClick={(e) => { e.preventDefault(); setReplyTo(null); }}>cancel</a></div>}
        {suggestions.length > 0 && <div style={{ position: 'absolute', bottom: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #ddd', borderRadius: 8, zIndex: 2 }}>
          {suggestions.map((m: any) => <div key={m.id} className="item" style={{ cursor: 'pointer', padding: '6px 10px' }} onMouseDown={(e) => { e.preventDefault(); pick(m); }}>@{m.name} <span className="muted">{m.role}</span></div>)}</div>}
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a comment… use @ to mention" rows={3}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) send(); e.stopPropagation(); }} style={{ width: '100%', font: 'inherit', padding: 8, borderRadius: 8, border: '1px solid #d1d5db' }} />
        <button className="btn sm" disabled={!text.trim()} onClick={send}>Comment</button>
        {err && <div className="err">{err}</div>}
      </div>}
      {objectId && !canComment && <p className="muted">Viewers can read but not comment.</p>}
      {threadObjects.length > 0 && <><h3 style={{ marginTop: 14 }}>All threads</h3>
        {threadObjects.map((oid) => { const o = eng?.get(oid); const n = comments.filter((c: any) => c.object_id === oid).length;
          return <div key={oid} className="item" style={{ cursor: 'pointer' }} onClick={() => { onPick(oid); eng?.setSelection([oid]); }}><span>{o ? (o.text || o.type).slice(0, 30) : 'deleted object'}</span><span className="badge">{n}</span></div>; })}</>}
    </div>
  );
}

function SharePanel({ id }: { id: string }) {
  const [link, setLink] = useState(''); const [role, setRole] = useState('viewer');
  useEffect(() => { api(`/api/boards/${id}`).then((r) => { if (!r.board.share_token) return; setLink(`${location.origin}/#/join/${r.board.share_token}`); setRole(r.board.share_role); }); }, []);
  const make = async () => { const r = await api(`/api/boards/${id}/share`, { body: { role } }); setLink(`${location.origin}/#/join/${r.share_token}`); };
  const revoke = async () => {
    if (!(await confirmDialog('Revoke share link?', 'Nobody new can join with it. People who already joined keep access.', 'Revoke'))) return;
    await api(`/api/boards/${id}/share`, { method: 'DELETE' }); setLink(''); toast.success('Share link revoked');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast.success('Link copied'); } catch { toast.error('Could not copy. Select the link and copy it.'); }
  };
  const [guests, setGuests] = useState<any[]>([]);
  const loadGuests = () => api(`/api/boards/${id}/members`).then((r) => setGuests(r.members.filter((m: any) => m.guest)));
  useEffect(() => { loadGuests(); }, []);
  const removeGuest = async (g: any) => {
    const note = link ? ' The share link is still active, so revoke it too if they should not join again.' : '';
    if (!(await confirmDialog('Remove from board?', `${g.name} will lose access to this board.${note}`, 'Remove'))) return;
    await api(`/api/boards/${id}/members/${g.id}`, { method: 'DELETE' }); await loadGuests(); toast.success(`${g.name} was removed`);
  };
  return <div className="panel"><h3>Share link</h3>
    <div className="row"><select value={role} onChange={(e) => setRole(e.target.value)}><option>viewer</option><option>commenter</option><option>editor</option></select><button className="btn sm" onClick={make}>{link ? 'Regenerate' : 'Create link'}</button></div>
    {link && <><input readOnly value={link} style={{ width: '100%', marginTop: 8 }} onFocus={(e) => e.target.select()} /><div className="row" style={{ marginTop: 6 }}><button className="btn sm" onClick={copy}>Copy link</button><button className="btn ghost sm" onClick={revoke}>Revoke</button></div></>}
    <h3 style={{ marginTop: 16 }}>Joined by link</h3>
    {guests.map((g) => <div className="item" key={g.id}><span>{g.name}<div className="muted">{g.role}</div></span><button className="btn ghost sm" onClick={() => removeGuest(g)}>Remove</button></div>)}
    {!guests.length && <p className="muted">Nobody yet.</p>}</div>;
}

function HistoryPanel({ id, canEdit }: { id: string; canEdit: boolean }) {
  const [vs, setVs] = useState<any[]>([]); const [label, setLabel] = useState('');
  const load = () => api(`/api/boards/${id}/versions`).then((r) => setVs(r.versions));
  useEffect(() => { load(); }, []);
  const save = async () => { await api(`/api/boards/${id}/versions`, { body: { label: label || 'Manual save' } }); setLabel(''); await load(); toast.success('Version saved'); };
  const restore = async (v: any) => {
    if (!(await confirmDialog('Restore this version?', `The board goes back to "${v.label}". The current state is saved first.`, 'Restore'))) return;
    await api(`/api/boards/${id}/versions/${v.id}/restore`, { body: {} }); await load(); toast.success('Version restored');
  };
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

createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /><UiHost /></ErrorBoundary>);
