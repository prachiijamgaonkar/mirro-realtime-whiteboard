import React, { useEffect, useState } from 'react';
import Badge from '@mui/material/Badge';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Popover from '@mui/material/Popover';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import NotificationsIcon from '@mui/icons-material/NotificationsNoneOutlined';
import { api } from '../api';

const WHAT: Record<string, string> = { mention: 'mentioned you', critique: 'finished a design review' };

export function Bell({ onOpen }: { onOpen: (boardId: string, objectId?: string) => void }) {
  const [list, setList] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const load = () => api('/api/notifications').then((r) => { setList(r.notifications); setUnread(r.unread); }).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  const click = async (n: any) => { await api('/api/notifications/read', { body: { ids: [n.id] } }); load(); setAnchor(null); onOpen(n.board_id, n.payload?.object_id); };
  const readAll = async () => { await api('/api/notifications/read', { body: {} }); load(); };
  return (
    <>
      <Tooltip title="Notifications">
        <IconButton size="small" onClick={(e) => setAnchor(e.currentTarget)}>
          <Badge badgeContent={unread} color="error"><NotificationsIcon fontSize="small" /></Badge>
        </IconButton>
      </Tooltip>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Box sx={{ width: 320, maxWidth: '90vw', p: 1 }}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', px: 1 }}>
            <Typography variant="h6">Notifications</Typography>
            {unread > 0 && <Button size="small" onClick={readAll}>Mark all read</Button>}
          </Stack>
          <List dense>
            {list.map((n) => (
              <ListItemButton key={n.id} onClick={() => click(n)} sx={{ bgcolor: n.read ? 'transparent' : 'action.selected' }}>
                <ListItemText
                  primary={<><b>{n.payload?.by}</b> {WHAT[n.kind] ?? 'replied in a thread you are in'}</>}
                  secondary={<>{n.payload?.snippet}<br />{n.board_name}</>} />
              </ListItemButton>
            ))}
          </List>
          {!list.length && <Typography variant="body2" sx={{ color: 'text.secondary', px: 1, pb: 1 }}>Nothing yet. You'll see @mentions and thread replies here.</Typography>}
        </Box>
      </Popover>
    </>
  );
}
