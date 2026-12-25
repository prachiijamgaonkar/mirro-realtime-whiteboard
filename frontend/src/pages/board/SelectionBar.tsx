import React from 'react';
import ButtonBase from '@mui/material/ButtonBase';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import CopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import type { Engine } from '../../engine';

const NOTE_COLORS = ['#fff3a3', '#ffc9de', '#c9f0ff', '#d4f7c5', '#ffd9a8', '#e4d4ff'];
const SHAPE_COLORS = ['#ffffff', '#fee2e2', '#fef3c7', '#dcfce7', '#dbeafe', '#ede9fe'];

/** Actions for whatever is selected: colour, edit, duplicate, delete. */
export function SelectionBar({ eng }: { eng: Engine }) {
  const sel = eng.selected();
  if (!sel.length) return null;
  const notes = sel.some((o) => o.type === 'sticky'), shapes = sel.some((o) => o.type === 'rect' || o.type === 'ellipse');
  const colors = notes ? NOTE_COLORS : shapes ? SHAPE_COLORS : [];
  return (
    <Paper elevation={3} data-testid="selection-bar" sx={{ position: 'absolute', left: '50%', bottom: { xs: 66, md: 12 }, transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'calc(100% - 16px)', overflowX: 'auto', zIndex: 10, px: 1, py: 0.5 }}>
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
        {colors.map((c) => <ButtonBase key={c} aria-label={`Colour ${c}`} onClick={() => eng.recolor(c)} sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: c, border: '1px solid rgba(0,0,0,.18)' }} />)}
        {colors.length > 0 && <Divider orientation="vertical" flexItem />}
        {sel.length === 1 && sel[0].type !== 'connector' && <Tooltip title="Edit text (double-click)"><IconButton size="small" onClick={() => eng.beginEdit(sel[0].id)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
        <Tooltip title="Duplicate (Ctrl+D)"><IconButton size="small" onClick={() => eng.duplicateSelection()}><CopyIcon fontSize="small" /></IconButton></Tooltip>
        <Tooltip title="Delete (Del)"><IconButton size="small" onClick={() => { eng.deleteSelection(); eng.setSelection([]); }}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
      </Stack>
    </Paper>
  );
}
