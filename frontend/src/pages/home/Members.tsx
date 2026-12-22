import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api } from '../../api';
import { toast, confirmDialog } from '../../ui';

const ROLES = ['editor', 'commenter', 'viewer'];
const roleSelect = (value: string, onChange: (r: string) => void, label: string) => (
  <TextField select value={value} onChange={(e) => onChange(e.target.value)} sx={{ width: 140 }} slotProps={{ htmlInput: { 'aria-label': label } }}>
    {ROLES.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
  </TextField>
);

export function Members({ ws, isOwner, onCreated }: { ws: string; isOwner: boolean; onCreated: (id: string) => void }) {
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
  const createWorkspace = () => run(async () => { const w = await api('/api/workspaces', { body: { name: wsName.trim() } }); setWsName(''); onCreated(w.id); }, 'Workspace created');
  return (
    <Paper variant="outlined" sx={{ mt: 2, p: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="h6">Workspace members</Typography>
        {list.map((m) => (
          <Stack key={m.id} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{m.name} <Typography component="span" variant="body2" sx={{ color: 'text.secondary' }}>{m.email}</Typography></Typography>
            {isOwner && m.role !== 'owner'
              ? <>{roleSelect(m.role, (r) => setMember(m.email, r), `Role of ${m.name}`)}<Button color="error" size="small" onClick={() => removeMember(m)}>Remove</Button></>
              : <Chip size="small" label={m.role} />}
          </Stack>
        ))}
        {isOwner && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <TextField placeholder="Email of a registered user" value={email} onChange={(e) => setEmail(e.target.value)} sx={{ flex: 1, minWidth: 200 }} />
            {roleSelect(role, setRole, 'Role for new member')}
            <Button variant="contained" disabled={!email.trim()} onClick={() => setMember(email.trim(), role).then((ok) => ok && setEmail(''))}>Add member</Button>
          </Stack>
        )}
        <Stack direction="row" spacing={1}>
          <TextField placeholder="New workspace name" value={wsName} onChange={(e) => setWsName(e.target.value)} sx={{ flex: 1 }} />
          <Button variant="outlined" disabled={!wsName.trim()} onClick={createWorkspace}>New workspace</Button>
        </Stack>
        {err && <Alert severity="error">{err}</Alert>}
      </Stack>
    </Paper>
  );
}
