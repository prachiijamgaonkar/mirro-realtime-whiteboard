import React from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';

export function SidePanel({ title, onClose, width = 320, children }: { title: string; onClose: () => void; width?: number; children: React.ReactNode }) {
  return (
    <Paper elevation={4} sx={{ position: 'absolute', right: 12, top: 68, zIndex: 11, width: { xs: 'min(300px, calc(100vw - 80px))', sm: width }, maxHeight: 'calc(100vh - 84px)', overflow: 'auto', p: 2 }}>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Typography variant="h6">{title}</Typography>
        <IconButton size="small" aria-label="Close panel" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
      </Stack>
      {children}
    </Paper>
  );
}

export const Muted = ({ children }: { children: React.ReactNode }) => <Typography variant="body2" sx={{ color: 'text.secondary' }}>{children}</Typography>;

/** One line in a panel list: text on the left, optional action on the right. */
export function Row({ primary, secondary, action, onClick }: { primary: React.ReactNode; secondary?: React.ReactNode; action?: React.ReactNode; onClick?: () => void }) {
  return (
    <Stack direction="row" spacing={1} onClick={onClick} data-testid="panel-row" sx={{ justifyContent: 'space-between', alignItems: 'center', py: 1, borderBottom: 1, borderColor: 'divider', cursor: onClick ? 'pointer' : 'default' }}>
      <Box sx={{ minWidth: 0 }}><Typography variant="body2">{primary}</Typography>{secondary && <Muted>{secondary}</Muted>}</Box>
      {action}
    </Stack>
  );
}
