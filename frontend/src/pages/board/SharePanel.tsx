import React, { useEffect, useState } from 'react';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api } from '../../api';
import { toast, confirmDialog } from '../../ui';
import { SidePanel, Muted, Row } from './SidePanel';

const linkFor = (token: string) => `${location.origin}/#/join/${token}`;

export function SharePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const [link, setLink] = useState(''); const [role, setRole] = useState('viewer');
  const [guests, setGuests] = useState<any[]>([]);
  const loadGuests = () => api(`/api/boards/${id}/members`).then((r) => setGuests(r.members.filter((m: any) => m.guest)));
  useEffect(() => {
    api(`/api/boards/${id}`).then((r) => { if (!r.board.share_token) return; setLink(linkFor(r.board.share_token)); setRole(r.board.share_role); });
    loadGuests();
  }, []);
  const make = async () => { const r = await api(`/api/boards/${id}/share`, { body: { role } }); setLink(linkFor(r.share_token)); };
  const revoke = async () => {
    if (!(await confirmDialog('Revoke share link?', 'Nobody new can join with it. People who already joined keep access.', 'Revoke'))) return;
    await api(`/api/boards/${id}/share`, { method: 'DELETE' }); setLink(''); toast.success('Share link revoked');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast.success('Link copied'); } catch { toast.error('Could not copy. Select the link and copy it.'); }
  };
  const removeGuest = async (g: any) => {
    const note = link ? ' The share link is still active, so revoke it too if they should not join again.' : '';
    if (!(await confirmDialog('Remove from board?', `${g.name} will lose access to this board.${note}`, 'Remove'))) return;
    await api(`/api/boards/${id}/members/${g.id}`, { method: 'DELETE' }); await loadGuests(); toast.success(`${g.name} was removed`);
  };
  return (
    <SidePanel title="Share link" onClose={onClose}>
      <Stack direction="row" spacing={1}>
        <TextField select value={role} onChange={(e) => setRole(e.target.value)} sx={{ flex: 1 }} slotProps={{ htmlInput: { 'aria-label': 'Role for the link' } }}>
          {['viewer', 'commenter', 'editor'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
        <Button variant="contained" onClick={make}>{link ? 'Regenerate' : 'Create link'}</Button>
      </Stack>
      {link && <>
        <TextField fullWidth value={link} sx={{ mt: 1 }} onFocus={(e) => e.target.select()} slotProps={{ htmlInput: { readOnly: true, 'aria-label': 'Share link' } }} />
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}><Button variant="contained" size="small" onClick={copy}>Copy link</Button><Button size="small" color="error" onClick={revoke}>Revoke</Button></Stack>
      </>}
      <Typography variant="h6" sx={{ mt: 2 }}>Joined by link</Typography>
      {guests.map((g) => <Row key={g.id} primary={g.name} secondary={g.role} action={<Button size="small" color="error" onClick={() => removeGuest(g)}>Remove</Button>} />)}
      {!guests.length && <Muted>Nobody yet.</Muted>}
    </SidePanel>
  );
}
