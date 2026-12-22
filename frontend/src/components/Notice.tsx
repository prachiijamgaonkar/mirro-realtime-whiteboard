import React from 'react';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';

/** Centred card for whole-page messages (errors, joining a board). */
export const Notice = ({ children }: { children: React.ReactNode }) => (
  <Paper elevation={3} sx={{ maxWidth: 420, mx: 'auto', mt: '16vh', p: 3.5, textAlign: 'center' }}>
    <Stack spacing={2} sx={{ alignItems: 'center' }}>{children}</Stack>
  </Paper>
);
