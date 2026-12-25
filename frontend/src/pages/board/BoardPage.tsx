import React, { useEffect, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import MinusIcon from '@mui/icons-material/Remove';
import PlusIcon from '@mui/icons-material/Add';
import { api, getToken, colorFor } from '../../api';
import { Engine, type Tool, type Peer } from '../../engine';
import { startVoice, type VoiceState } from '../../voice';
import { go } from '../../router';
import { Notice } from '../../components/Notice';
import { TEMPLATES, applyTemplate, takeStarter } from '../../templates';
import { AiPanel } from './AiPanel';
import { CommentPanel } from './CommentPanel';
import { ExportPanel } from './ExportPanel';
import { HistoryPanel } from './HistoryPanel';
import { SelectionBar } from './SelectionBar';
import { SharePanel } from './SharePanel';
import { ToolRail } from './ToolRail';
import { TopBar } from './TopBar';

export type PanelName = '' | 'share' | 'history' | 'ai' | 'comments' | 'export';

const floating = { position: 'absolute', zIndex: 12 } as const;
// phones: below the top bar, clear of the toolbar and bottom bars; larger screens: bottom left
const voiceNotice = { ...floating, top: { xs: 68, md: 'auto' }, bottom: { xs: 'auto', md: 72 }, left: { xs: 72, md: 12 }, right: { xs: 12, md: 'auto' } } as const;
const canEditRole = (info: any) => !!info && (info.role === 'owner' || info.role === 'editor');

export function BoardPage({ id }: { id: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null); const hostRef = useRef<HTMLDivElement>(null);
  const [eng, setEng] = useState<Engine | null>(null);
  const [info, setInfo] = useState<any>(null); const [err, setErr] = useState('');
  const [tool, setTool] = useState<Tool>('select'); const [status, setStatus] = useState('connecting');
  const [peers, setPeers] = useState<Peer[]>([]); const [zoom, setZoom] = useState(100); const [panel, setPanel] = useState<PanelName>('');
  const [commentObj, setCommentObj] = useState<string | null>(null);
  const [comments, setComments] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [me, setMe] = useState<any>(null);
  const [voice, setVoice] = useState<{ state: VoiceState; msg?: string }>({ state: 'idle' });
  const stopVoice = useRef<null | (() => void)>(null);
  const [, force] = useState(0); // the engine mutates its own state; this re-renders after changes

  const toggleVoice = () => {
    if (stopVoice.current) { stopVoice.current(); stopVoice.current = null; return; }
    stopVoice.current = startVoice((t) => eng?.addNote(t), (state, msg) => { setVoice({ state, msg }); if (state !== 'listening') stopVoice.current = null; });
  };
  useEffect(() => () => stopVoice.current?.(), []);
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
      } catch (x: any) { setErr(x.status === 403 ? "You don't have access to this board. Ask its owner for a new share link." : x.message); }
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

  // a board created from a home-page template gets its content on first open, without waiting
  // for the connection: it is an ordinary CRDT edit and syncs as soon as the socket is up
  useEffect(() => {
    if (!eng || !canEditRole(info)) return;
    const chosen = takeStarter(id);
    const t = TEMPLATES.find((x) => x.id === chosen);
    if (t) applyTemplate(eng, t);
  }, [eng, info, id]);

  if (err) return (
    <Notice>
      <Alert severity="error">{err}</Alert>
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" onClick={() => location.reload()}>Try again</Button>
        <Button variant="contained" onClick={() => go('#/')}>Go to your boards</Button>
      </Stack>
    </Notice>
  );

  const canEdit = canEditRole(info);
  const canCommentNow = !!eng && eng.selection.size === 1 && info?.role !== 'viewer';
  const total = eng?.stats.total ?? 0;
  const close = () => setPanel('');
  const toggle = (p: PanelName) => setPanel(panel === p ? '' : p);
  const openNotification = (boardId: string, objectId?: string) => {
    if (boardId !== id) return go(`#/b/${boardId}`);
    if (objectId) { eng?.setSelection([objectId]); setCommentObj(objectId); setPanel('comments'); }
  };

  return (
    <div className="board">
      <div className="canvas-host" ref={hostRef}><canvas ref={canvasRef} /></div>
      <TopBar info={info} status={status} peers={peers} onPanel={toggle} onNotification={openNotification} />
      <ToolRail tool={tool} canEdit={canEdit} canComment={canCommentNow} listening={voice.state === 'listening'}
        onTool={(t) => eng?.setTool(t)} onVoice={toggleVoice} onUndo={() => eng?.undoOp()} onRedo={() => eng?.redoOp()}
        onComment={() => { const sid = [...eng!.selection][0]; if (sid) { setCommentObj(sid); setPanel('comments'); } }} />

      <Paper elevation={3} sx={{ position: 'absolute', left: 12, bottom: 12, zIndex: 10, display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.5 }}>
        <Tooltip title="Zoom out"><IconButton size="small" onClick={() => eng?.zoomBy(1 / 1.25)}><MinusIcon fontSize="small" /></IconButton></Tooltip>
        <Typography variant="body2" sx={{ minWidth: 44, textAlign: 'center' }}>{zoom}%</Typography>
        <Tooltip title="Zoom in"><IconButton size="small" onClick={() => eng?.zoomBy(1.25)}><PlusIcon fontSize="small" /></IconButton></Tooltip>
        <Button size="small" onClick={() => eng?.fit()}>Fit</Button>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>{total} {total === 1 ? 'object' : 'objects'}</Typography>
      </Paper>

      {eng && canEdit && <SelectionBar eng={eng} />}
      {eng && status === 'online' && total === 0 && (
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', textAlign: 'center', pointerEvents: 'none', px: 10, color: 'text.secondary', zIndex: 1 }}>
          <Typography variant="h6" sx={{ color: 'text.primary' }}>{canEdit ? 'Your board is empty' : 'Nothing here yet'}</Typography>
          {canEdit && <Typography variant="body2">Double-click anywhere to add a note, press S, R, O or T to draw,<br />or ask the AI to draw a diagram.</Typography>}
        </Box>
      )}
      {status === 'offline' && <Alert severity="warning" role="status" sx={{ ...floating, top: 68, left: '50%', transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'calc(100vw - 90px)' }}>You are offline. Changes are kept here and will sync when the connection returns.</Alert>}
      {voice.state === 'listening' && <Alert severity="info" sx={voiceNotice}>Listening… each phrase becomes a sticky note</Alert>}
      {voice.state === 'error' && <Alert severity="error" onClose={() => setVoice({ state: 'idle' })} sx={voiceNotice}>{voice.msg}</Alert>}

      {panel === 'comments' && <CommentPanel id={id} objectId={commentObj} eng={eng} comments={comments} members={members} me={me} role={info?.role} reload={loadComments} onPick={setCommentObj} onClose={close} />}
      {panel === 'export' && eng && <ExportPanel eng={eng} name={info?.board.name} canEdit={canEdit} onClose={close} />}
      {panel === 'ai' && eng && <AiPanel id={id} eng={eng} canEdit={canEdit} canComment={!!info && info.role !== 'viewer'} onCommentsChanged={loadComments} onClose={close} />}
      {panel === 'share' && <SharePanel id={id} onClose={close} />}
      {panel === 'history' && <HistoryPanel id={id} canEdit={canEdit} onClose={close} />}
    </div>
  );
}
