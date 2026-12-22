import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import { api } from '../api';
import { go } from '../router';
import { Notice } from '../components/Notice';

export function JoinPage({ token }: { token: string }) {
  const [err, setErr] = useState('');
  useEffect(() => { api(`/api/share/${token}/join`, { method: 'POST', body: {} }).then((r) => go(`#/b/${r.board_id}`)).catch((e) => setErr(e.message)); }, []);
  return (
    <Notice>
      {err
        ? <><Alert severity="error">{err}</Alert><Button variant="contained" onClick={() => go('#/')}>Go to your boards</Button></>
        : <><CircularProgress size={28} />Joining board…</>}
    </Notice>
  );
}
