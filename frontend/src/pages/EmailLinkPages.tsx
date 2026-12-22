import React, { useEffect, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api, setToken } from '../api';
import { Notice } from '../components/Notice';

const home = () => { location.hash = '#/'; location.reload(); };

export function ResetPage({ token }: { token: string }) {
  const [password, setPassword] = useState(''); const [err, setErr] = useState(''); const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { await api('/api/auth/reset', { body: { token, password } }); setToken(null); setDone(true); } catch (x: any) { setErr(x.message); }
  };
  if (done) return <Notice><Alert severity="success">Your password is changed. All other sessions were signed out.</Alert><Button variant="contained" onClick={home}>Log in</Button></Notice>;
  return (
    <Notice>
      <Stack component="form" spacing={2} onSubmit={submit} noValidate sx={{ width: '100%' }}>
        <Typography variant="h5" component="h1">Set a new password</Typography>
        <TextField label="New password (6+ characters)" type="password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <Alert severity="error">{err}</Alert>}
        <Button type="submit" variant="contained">Change password</Button>
        <Button onClick={home}>Cancel</Button>
      </Stack>
    </Notice>
  );
}

export function VerifyPage({ token }: { token: string }) {
  const [state, setState] = useState<{ ok?: boolean; err?: string }>({});
  const asked = useRef(false); // the link works once, so never send it twice
  useEffect(() => {
    if (asked.current) return; asked.current = true;
    api('/api/auth/verify', { body: { token } }).then(() => setState({ ok: true }), (e) => setState({ err: e.message }));
  }, []);
  return (
    <Notice>
      {!state.ok && !state.err && <><CircularProgress size={28} />Confirming your email…</>}
      {state.ok && <Alert severity="success">Your email is confirmed.</Alert>}
      {state.err && <Alert severity="error">{state.err}</Alert>}
      {(state.ok || state.err) && <Button variant="contained" onClick={home}>Continue</Button>}
    </Notice>
  );
}
