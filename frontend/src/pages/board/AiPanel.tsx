import React, { useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import LinearProgress from '@mui/material/LinearProgress';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api } from '../../api';
import type { Engine } from '../../engine';
import { SidePanel, Muted, Row } from './SidePanel';

type Kind = 'cluster' | 'diagram' | 'summary' | 'critique';

export function AiPanel({ id, eng, canEdit, canComment, onCommentsChanged, onClose }: { id: string; eng: Engine; canEdit: boolean; canComment: boolean; onCommentsChanged: () => void; onClose: () => void }) {
  const [prompt, setPrompt] = useState('');
  const [job, setJob] = useState<{ kind: string; progress: number; message: string; status: string } | null>(null);
  const [err, setErr] = useState('');
  const nSel = eng.selectedStickyIds().length;

  const run = async (kind: Kind) => {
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
  const action = (title: string, hint: React.ReactNode, label: string, kind: Kind, disabled: boolean, extra?: React.ReactNode) => (
    <Box sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{title}</Typography>
      {hint && <Muted>{hint}</Muted>}
      {extra}
      <Button variant="contained" size="small" sx={{ mt: 1 }} disabled={disabled || busy} onClick={() => run(kind)}>{label}</Button>
    </Box>
  );
  return (
    <SidePanel title="AI facilitator" onClose={onClose} width={340}>
      {!canEdit && <Alert severity="info">You need editor access to run AI edits.</Alert>}
      {action('Cluster selected notes', `${nSel} sticky note${nSel === 1 ? '' : 's'} selected`, 'Group into themes', 'cluster', !canEdit || nSel < 2)}
      {action('Text to diagram', null, 'Draw diagram', 'diagram', !canEdit || !prompt.trim(),
        <TextField fullWidth placeholder="e.g. draw the architecture of a URL shortener" value={prompt} onChange={(e) => setPrompt(e.target.value)} sx={{ mt: 1 }} />)}
      {action('Summarise board', 'Summary and action items as notes on the canvas', 'Summarise', 'summary', !canEdit)}
      {action('Critique my system design', 'Leaves review comments on the components (works on a diagram)', 'Review design', 'critique', !canComment)}
      {job && <Box sx={{ mt: 1.5 }}><LinearProgress variant="determinate" value={job.progress} /><Muted>{job.message}</Muted></Box>}
      {err && <Alert severity="error" sx={{ mt: 1.5 }}>{err}</Alert>}
      <Typography variant="h6" sx={{ mt: 2 }}>Recent AI edits</Typography>
      {batches.slice(0, 6).map((b) => <Row key={b.jobId} primary={b.label} secondary={`by ${b.by.name}${b.undone ? ' · undone' : ''}`}
        action={canEdit && !b.undone && <Button size="small" onClick={() => eng.undoAiBatch(b.jobId)}>Undo</Button>} />)}
      {!batches.length && <Muted>None yet. Ctrl+Z also undoes your last AI edit.</Muted>}
    </SidePanel>
  );
}
