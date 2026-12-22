import React from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import CardContent from '@mui/material/CardContent';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import { go } from '../../router';

const NOTES = [{ left: 24, top: 22, bgcolor: '#fff3a3' }, { left: 80, top: 44, bgcolor: '#c9f0ff' }, { left: 138, top: 28, bgcolor: '#e4d4ff' }];
const actionSx = { bgcolor: '#fff', boxShadow: 1, '&:hover': { bgcolor: '#eef2ff' } };

export function BoardCard({ board, onRename, onDelete }: { board: any; onRename?: () => void; onDelete?: () => void }) {
  return (
    <Card variant="outlined" sx={{ position: 'relative' }}>
      <CardActionArea onClick={() => go(`#/b/${board.id}`)}>
        <Box sx={{ height: 108, position: 'relative', bgcolor: '#f8f9ff', backgroundImage: 'radial-gradient(#d4d7e8 1px, transparent 1px)', backgroundSize: '14px 14px' }}>
          {NOTES.map((n) => <Box key={n.left} sx={{ position: 'absolute', width: 40, height: 32, borderRadius: '4px', boxShadow: 1, ...n }} />)}
        </Box>
        <CardContent sx={{ py: 1.5 }}>
          <Typography noWrap sx={{ fontWeight: 600 }} data-testid="board-name">{board.name}</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>{new Date(board.created_at).toLocaleDateString()}</Typography>
        </CardContent>
      </CardActionArea>
      <Stack direction="row" spacing={0.5} sx={{ position: 'absolute', top: 8, right: 8 }}>
        {onRename && <Tooltip title="Rename board"><IconButton size="small" sx={actionSx} aria-label={`Rename ${board.name}`} onClick={onRename}><EditIcon fontSize="small" /></IconButton></Tooltip>}
        {onDelete && <Tooltip title="Delete board"><IconButton size="small" sx={actionSx} aria-label={`Delete ${board.name}`} onClick={onDelete}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
      </Stack>
    </Card>
  );
}
