import React, { useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CheckIcon from '@mui/icons-material/Check';
import { api, setToken } from '../api';
import { Logo } from '../components/Logo';

const FEATURES = ["Live editing with everyone's cursor", 'Works offline and merges when you reconnect', 'AI that groups notes, draws diagrams and summarises'];

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState(() => { const m = sessionStorage.getItem('flash') ?? ''; sessionStorage.removeItem('flash'); return m; });
  const login = mode === 'login';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api(`/api/auth/${mode}`, { body: f });
      setToken(r.token);
      const back = sessionStorage.getItem('after-login');
      sessionStorage.removeItem('after-login');
      location.hash = back || '#/'; location.reload();
    } catch (e: any) { setErr(e.message); }
  };
  const field = (key: 'name' | 'email' | 'password', label: string, type: string, autoComplete: string) => (
    <TextField label={label} type={type} autoComplete={autoComplete} fullWidth size="medium" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
  );
  return (
    <Box sx={{ minHeight: '100%', display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.1fr 1fr' } }}>
      <Stack spacing={4} sx={{ display: { xs: 'none', md: 'flex' }, justifyContent: 'space-between', p: 7, color: '#fff', background: 'linear-gradient(150deg,#312e81,#4f46e5 60%,#7c3aed)' }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}><Logo /><Typography variant="h6">Mirro</Typography></Stack>
        <Box>
          <Typography sx={{ fontSize: 34, fontWeight: 700, lineHeight: 1.2, maxWidth: '16ch', mb: 2 }}>Think together on one endless canvas.</Typography>
          {FEATURES.map((t) => <Stack key={t} direction="row" spacing={1} sx={{ mb: 1, color: '#e0e7ff' }}><CheckIcon fontSize="small" /><span>{t}</span></Stack>)}
        </Box>
        <span />
      </Stack>
      <Box component="main" sx={{ display: 'grid', placeItems: 'center', p: 4 }}>
        <Stack component="form" spacing={2} onSubmit={submit} noValidate sx={{ width: '100%', maxWidth: 360 }}>
          <Logo size={40} />
          <Box>
            <Typography variant="h5" component="h1">{login ? 'Welcome back' : 'Create your account'}</Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>{login ? 'Log in to open your boards.' : 'It takes a few seconds.'}</Typography>
          </Box>
          {!login && field('name', 'Name', 'text', 'name')}
          {field('email', 'Email', 'email', 'email')}
          {field('password', 'Password (6+ characters)', 'password', login ? 'current-password' : 'new-password')}
          {err && <Alert severity="error">{err}</Alert>}
          <Button type="submit" variant="contained" size="large">{login ? 'Log in' : 'Create account'}</Button>
          <Button onClick={() => { setErr(''); setMode(login ? 'signup' : 'login'); }}>{login ? 'Need an account?' : 'Have an account?'}</Button>
        </Stack>
      </Box>
    </Box>
  );
}
