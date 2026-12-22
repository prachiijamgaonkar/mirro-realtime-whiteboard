import React, { useEffect, useState } from 'react';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { api } from '../../api';
import { toast, confirmDialog } from '../../ui';
import { SidePanel, Muted, Row } from './SidePanel';

export function HistoryPanel({ id, canEdit, onClose }: { id: string; canEdit: boolean; onClose: () => void }) {
  const [versions, setVersions] = useState<any[]>([]); const [label, setLabel] = useState('');
  const load = () => api(`/api/boards/${id}/versions`).then((r) => setVersions(r.versions));
  useEffect(() => { load(); }, []);
  const save = async () => { await api(`/api/boards/${id}/versions`, { body: { label: label || 'Manual save' } }); setLabel(''); await load(); toast.success('Version saved'); };
  const restore = async (v: any) => {
    if (!(await confirmDialog('Restore this version?', `The board goes back to "${v.label}". The current state is saved first.`, 'Restore'))) return;
    await api(`/api/boards/${id}/versions/${v.id}/restore`, { body: {} }); await load(); toast.success('Version restored');
  };
  return (
    <SidePanel title="Version history" onClose={onClose}>
      {canEdit && <Stack direction="row" spacing={1}><TextField placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} sx={{ flex: 1 }} /><Button variant="contained" onClick={save}>Save</Button></Stack>}
      {versions.map((v) => <Row key={v.id} primary={v.label} secondary={new Date(v.created_at).toLocaleString()} action={canEdit && <Button size="small" onClick={() => restore(v)}>Restore</Button>} />)}
      {!versions.length && <Muted>No saved versions yet.</Muted>}
    </SidePanel>
  );
}
