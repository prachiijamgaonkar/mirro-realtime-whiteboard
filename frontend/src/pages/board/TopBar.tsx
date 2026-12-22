import React from 'react';
import Avatar from '@mui/material/Avatar';
import AvatarGroup from '@mui/material/AvatarGroup';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AiIcon from '@mui/icons-material/AutoAwesome';
import BackIcon from '@mui/icons-material/ArrowBack';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import HistoryIcon from '@mui/icons-material/History';
import ShareIcon from '@mui/icons-material/ShareOutlined';
import type { Peer } from '../../engine';
import { go } from '../../router';
import { Bell } from '../../components/Bell';
import type { PanelName } from './BoardPage';

const pill = { display: 'flex', alignItems: 'center', gap: 1, px: 1, minHeight: 46, pointerEvents: 'auto' } as const;
const wide = { display: { xs: 'none', md: 'inline-flex' } };
const DOT: Record<string, string> = { online: '#10b981', connecting: '#f59e0b' };

type Props = { info: any; status: string; peers: Peer[]; onPanel: (p: PanelName) => void; onNotification: (boardId: string, objectId?: string) => void };

export function TopBar({ info, status, peers, onPanel, onNotification }: Props) {
  const tool = (panel: PanelName, label: string, icon: React.ReactNode, variant: 'text' | 'contained' = 'text') => (
    <Tooltip title={label}>
      <Button size="small" variant={variant} aria-label={label} onClick={() => onPanel(panel)} sx={{ minWidth: 34, gap: 0.5 }}>{icon}<Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>{label}</Box></Button>
    </Tooltip>
  );
  return (
    <Box sx={{ position: 'absolute', top: 12, left: 12, right: 12, zIndex: 10, display: 'flex', justifyContent: 'space-between', gap: 1, pointerEvents: 'none' }}>
      <Paper elevation={3} sx={pill}>
        <Tooltip title="Back to your boards"><IconButton size="small" onClick={() => go('#/')}><BackIcon fontSize="small" /></IconButton></Tooltip>
        <Typography noWrap sx={{ fontWeight: 700, maxWidth: '26vw', display: { xs: 'none', md: 'block' } }}>{info?.board.name ?? '…'}</Typography>
        {info && <Chip size="small" label={info.role} sx={wide} />}
        <Box title={status} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, pr: 0.5 }}>
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DOT[status] ?? '#ef4444' }} />
          <Typography variant="caption" sx={{ color: 'text.secondary', textTransform: 'capitalize', display: { xs: 'none', md: 'block' } }}>{status}</Typography>
        </Box>
      </Paper>
      <Paper elevation={3} sx={{ ...pill, gap: 0.5 }}>
        {peers.length > 0 && <AvatarGroup max={6} sx={{ '& .MuiAvatar-root': { width: 28, height: 28, fontSize: 12 } }}>
          {peers.map((p) => <Avatar key={p.clientId} alt={p.name} title={p.name} sx={{ bgcolor: p.color }}>{p.name[0]?.toUpperCase()}</Avatar>)}
        </AvatarGroup>}
        <Bell onOpen={onNotification} />
        {tool('ai', 'AI', <AiIcon fontSize="small" />, 'contained')}
        {tool('export', 'Export', <DownloadIcon fontSize="small" />)}
        {tool('history', 'History', <HistoryIcon fontSize="small" />)}
        {info?.role === 'owner' && tool('share', 'Share', <ShareIcon fontSize="small" />, 'contained')}
      </Paper>
    </Box>
  );
}
