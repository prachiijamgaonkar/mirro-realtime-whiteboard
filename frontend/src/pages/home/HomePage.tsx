import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import GroupIcon from '@mui/icons-material/GroupOutlined';
import { api, setToken } from '../../api';
import { go } from '../../router';
import { toast, confirmDialog, promptDialog } from '../../ui';
import { Bell } from '../../components/Bell';
import { Logo } from '../../components/Logo';
import { BoardCard } from './BoardCard';
import { Members } from './Members';
import { Starters } from './Starters';
import { setStarter } from '../../templates';

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 2, mt: 3 };

export function HomePage() {
  const [me, setMe] = useState<any>(null);
  const [wss, setWss] = useState<any[]>([]);
  const [ws, setWs] = useState('');
  const [boards, setBoards] = useState<any[]>([]);
  const [shared, setShared] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [showMembers, setShowMembers] = useState(false);
  const [err, setErr] = useState('');
  const [mail, setMail] = useState(false);
  useEffect(() => { api('/api/auth/config').then((r) => setMail(r.mail)).catch(() => {}); }, []);
  const resend = async () => { await api('/api/auth/verify/resend', { body: {} }); toast.success('Confirmation email sent'); };

  const loadWorkspaces = (select?: string) => api('/api/workspaces').then((r) => { setWss(r.workspaces); setWs((cur) => select ?? (cur || (r.workspaces[0]?.id ?? ''))); });
  const loadBoards = () => api(`/api/workspaces/${ws}/boards`).then((r) => setBoards(r.boards));
  useEffect(() => { api('/api/me').then((r) => setMe(r.user)); api('/api/shared-boards').then((r) => setShared(r.boards)); loadWorkspaces(); }, []);
  useEffect(() => { setErr(''); if (ws) loadBoards().catch((e) => setErr(e.message)); }, [ws]);

  const role = wss.find((w) => w.id === ws)?.role;
  const canCreate = role === 'owner' || role === 'editor';
  const newBoard = async (templateId?: string, fallback = 'Untitled board') => {
    if (!canCreate) return;
    try {
      const b = await api(`/api/workspaces/${ws}/boards`, { body: { name: name.trim() || fallback } });
      if (templateId) setStarter(b.id, templateId);
      go(`#/b/${b.id}`);
    } catch (e: any) { setErr(e.message); }
  };
  const create = (e: React.FormEvent) => { e.preventDefault(); void newBoard(); };
  const rename = async (b: any) => {
    const next = await promptDialog('Rename board', b.name);
    if (next === null || next === b.name) return;
    await api(`/api/boards/${b.id}`, { method: 'PATCH', body: { name: next } }); await loadBoards(); toast.success('Board renamed');
  };
  const remove = async (b: any) => {
    if (!(await confirmDialog('Delete board?', `"${b.name}", its history and its comments will be deleted for everyone. This cannot be undone.`, 'Delete'))) return;
    await api(`/api/boards/${b.id}`, { method: 'DELETE' }); await loadBoards(); toast.success('Board deleted');
  };

  return (
    <>
      <AppBar position="static" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar sx={{ gap: 1.5 }}>
          <Logo size={28} /><Typography variant="h6" sx={{ flex: 1 }}>Mirro</Typography>
          <Bell onOpen={(bid) => go(`#/b/${bid}`)} />
          <Typography variant="body2" sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }}>{me?.name}</Typography>
          <Button color="inherit" variant="outlined" size="small" onClick={() => { setToken(null); location.reload(); }}>Log out</Button>
        </Toolbar>
      </AppBar>
      <Container maxWidth="lg" sx={{ py: 4 }}>
        {mail && me && !me.email_verified && <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={resend}>Send again</Button>}>Please confirm your email: we sent a link to {me.email}.</Alert>}
        <Typography variant="h4" component="h1">{me ? `Welcome, ${me.name.split(' ')[0]}` : 'Welcome'}</Typography>
        <Typography sx={{ color: 'text.secondary', mt: 0.5 }}>Plan, sketch and decide together, live. Start from a template or a blank board.</Typography>
        {canCreate && <Starters onPick={newBoard} />}
        <Typography variant="h6" component="h2" sx={{ mt: 4 }}>Your boards</Typography>
        <Stack component="form" onSubmit={create} direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', mt: 2 }}>
          <TextField select value={wss.length ? ws : ''} onChange={(e) => setWs(e.target.value)} sx={{ minWidth: 220 }} slotProps={{ htmlInput: { 'aria-label': 'Workspace' } }}>
            {wss.map((w) => <MenuItem key={w.id} value={w.id}>{w.name} ({w.role})</MenuItem>)}
          </TextField>
          <Button variant="outlined" startIcon={<GroupIcon />} onClick={() => setShowMembers(!showMembers)}>Members</Button>
          <TextField placeholder="New board name" value={name} onChange={(e) => setName(e.target.value)} disabled={!canCreate} sx={{ flex: 1, minWidth: 180 }} />
          <Button type="submit" variant="contained" startIcon={<AddIcon />} disabled={!canCreate}>Create board</Button>
        </Stack>
        {role && !canCreate && <Alert severity="info" sx={{ mt: 2 }}>You are a {role} in this workspace. Only owners and editors can create boards.</Alert>}
        {err && <Alert severity="error" sx={{ mt: 2 }}>{err}</Alert>}
        {showMembers && ws && <Members ws={ws} isOwner={role === 'owner'} onCreated={(id) => loadWorkspaces(id)} />}
        <Box sx={grid}>
          {boards.map((b) => <BoardCard key={b.id} board={b}
            onRename={b.role === 'owner' || b.role === 'editor' ? () => rename(b) : undefined}
            onDelete={b.role === 'owner' ? () => remove(b) : undefined} />)}
        </Box>
        {!boards.length && <Paper variant="outlined" sx={{ p: 5, textAlign: 'center', color: 'text.secondary', borderStyle: 'dashed' }}>No boards yet.{canCreate ? ' Name one above and press Create board.' : ''}</Paper>}
        {shared.length > 0 && <>
          <Typography variant="h6" component="h2" sx={{ mt: 4 }}>Shared with you</Typography>
          <Box sx={grid}>{shared.map((b) => <BoardCard key={b.id} board={b} />)}</Box>
        </>}
      </Container>
    </>
  );
}
