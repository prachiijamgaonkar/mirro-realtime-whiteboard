import React from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import { TEMPLATES } from '../../templates';

/** Tiny picture of each template: blocks as [left %, top px, width %, height px, colour]. */
type Block = [number, number, number, number, string];
const columns = (colors: string[]): Block[] => colors.flatMap((c, i): Block[] => [[8 + i * 30, 14, 24, 8, '#c7cbe0'], [8 + i * 30, 28, 24, 20, c], [8 + i * 30, 53, 24, 20, c]]);
const PREVIEWS: Record<string, Block[]> = {
  retro: columns(['#d4f7c5', '#ffc9de', '#fff3a3']),
  kanban: columns(['#c9f0ff', '#fff3a3', '#d4f7c5']),
  brainstorm: [[36, 32, 28, 22, '#c7cbff'], [8, 10, 16, 20, '#fff3a3'], [42, 6, 16, 20, '#c9f0ff'], [76, 10, 16, 20, '#d4f7c5'], [8, 58, 16, 20, '#ffc9de'], [42, 62, 16, 20, '#e4d4ff'], [76, 58, 16, 20, '#fff3a3']],
  journey: [0, 1, 2, 3, 4].flatMap((i): Block[] => [[6 + i * 18, 12, 15, 10, '#c7cbff'], [6 + i * 18, 28, 15, 15, '#c9f0ff'], [6 + i * 18, 47, 15, 15, '#fff3a3'], [6 + i * 18, 66, 15, 15, '#ffc9de']]),
};

function Tile({ name, description, onClick, children }: { name: string; description: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Card variant="outlined" sx={{ '&:hover': { borderColor: 'primary.main' } }}>
      <CardActionArea onClick={onClick} sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start' }}>
        <Box aria-hidden sx={{ height: 92, position: 'relative', bgcolor: '#f8f9ff' }}>{children}</Box>
        <Box sx={{ p: 1.5 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{name}</Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>{description}</Typography>
        </Box>
      </CardActionArea>
    </Card>
  );
}

export function Starters({ onPick }: { onPick: (templateId?: string, name?: string) => void }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(auto-fill, minmax(170px, 1fr))' }, gap: 2, mt: 2.5 }}>
      <Tile name="Blank board" description="An empty infinite canvas" onClick={() => onPick()}>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'primary.main' }}><AddIcon fontSize="large" /></Box>
      </Tile>
      {TEMPLATES.map((t) => (
        <Tile key={t.id} name={t.name} description={t.description} onClick={() => onPick(t.id, t.name)}>
          {(PREVIEWS[t.id] ?? []).map(([left, top, width, height, bgcolor], i) => <Box key={i} sx={{ position: 'absolute', left: `${left}%`, top, width: `${width}%`, height, bgcolor, borderRadius: '3px' }} />)}
        </Tile>
      ))}
    </Box>
  );
}
