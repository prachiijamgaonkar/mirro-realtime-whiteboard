import React, { useState } from 'react';
import AppBar from '@mui/material/AppBar';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Container from '@mui/material/Container';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import LogoutIcon from '@mui/icons-material/Logout';
import { Bell } from '../../components/Bell';
import { Logo } from '../../components/Logo';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
const hideOnPhone = { display: { xs: 'none', sm: 'block' } };

/** Home page top bar: brand on the left, notifications and the profile menu on the right. */
export function Header({ name, email, onOpenBoard, onLogout }: { name?: string; email?: string; onOpenBoard: (id: string) => void; onLogout: () => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <AppBar position="sticky" elevation={0} sx={{ background: 'linear-gradient(100deg, #312e81 0%, #4f46e5 55%, #7c3aed 100%)' }}>
      <Container maxWidth="lg">
        <Toolbar disableGutters sx={{ gap: 1.5, minHeight: { xs: 64, sm: 72 } }}>
          <Box sx={{ display: 'flex', p: 0.5, borderRadius: 3, bgcolor: 'rgba(255,255,255,0.18)' }}><Logo size={34} /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.1 }}>Mirro</Typography>
            <Typography noWrap sx={{ ...hideOnPhone, fontSize: 12, opacity: 0.8 }}>Think together, live</Typography>
          </Box>
          <Box sx={{ '& .MuiIconButton-root': { color: '#fff', bgcolor: 'rgba(255,255,255,0.12)', p: 1 }, '& .MuiIconButton-root:hover': { bgcolor: 'rgba(255,255,255,0.24)' } }}>
            <Bell onOpen={onOpenBoard} />
          </Box>
          <IconButton aria-label="Account menu" aria-haspopup="menu" onClick={(e) => setAnchor(e.currentTarget)} sx={{ p: 0.5 }}>
            <Avatar sx={{ width: 36, height: 36, fontSize: 14, fontWeight: 700, bgcolor: '#fff', color: 'primary.main' }}>{initials(name ?? '')}</Avatar>
          </IconButton>
          <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }} slotProps={{ paper: { sx: { minWidth: 220, mt: 1 } } }}>
            <Box sx={{ px: 2, py: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>{name}</Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>{email}</Typography>
            </Box>
            <Divider />
            <MenuItem onClick={onLogout}><ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>Log out</MenuItem>
          </Menu>
        </Toolbar>
      </Container>
    </AppBar>
  );
}
