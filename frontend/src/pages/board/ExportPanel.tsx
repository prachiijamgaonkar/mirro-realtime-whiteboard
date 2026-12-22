import React from 'react';
import Button from '@mui/material/Button';
import ButtonGroup from '@mui/material/ButtonGroup';
import Typography from '@mui/material/Typography';
import type { Engine } from '../../engine';
import { exportPNG, exportSVG, exportPDF } from '../../export';
import { TEMPLATES, applyTemplate } from '../../templates';
import { SidePanel, Muted, Row } from './SidePanel';

export function ExportPanel({ eng, name, canEdit, onClose }: { eng: Engine; name: string; canEdit: boolean; onClose: () => void }) {
  return (
    <SidePanel title="Export" onClose={onClose}>
      <ButtonGroup variant="contained" size="small" disableElevation>
        <Button onClick={() => exportPNG(eng, name)}>PNG</Button>
        <Button onClick={() => exportSVG(eng, name)}>SVG</Button>
        <Button onClick={() => exportPDF(eng, name)}>PDF</Button>
      </ButtonGroup>
      <Muted>Exports the whole board, not just what is on screen.</Muted>
      <Typography variant="h6" sx={{ mt: 2 }}>Templates</Typography>
      {TEMPLATES.map((t) => <Row key={t.id} primary={t.name} secondary={t.description} action={<Button size="small" disabled={!canEdit} onClick={() => applyTemplate(eng, t)}>Insert</Button>} />)}
      {!canEdit && <Muted>Editors can insert templates.</Muted>}
    </SidePanel>
  );
}
