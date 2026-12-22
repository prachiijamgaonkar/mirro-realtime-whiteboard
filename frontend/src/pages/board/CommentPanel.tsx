import React, { useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import MenuList from '@mui/material/MenuList';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api } from '../../api';
import type { Engine } from '../../engine';
import { confirmDialog } from '../../ui';
import { SidePanel, Muted, Row } from './SidePanel';

type Props = { id: string; objectId: string | null; eng: Engine | null; comments: any[]; members: any[]; me: any; role?: string; reload: () => void; onPick: (objectId: string) => void; onClose: () => void };

const handle = (name: string) => name.replace(/\s+/g, '');
const highlightMentions = (text: string) => text.split(/(@\w[\w.-]*)/g).map((p, i) => (p.startsWith('@') ? <Box component="b" key={i} sx={{ color: 'primary.main' }}>{p}</Box> : p));

export function CommentPanel({ id, objectId, eng, comments, members, me, role, reload, onPick, onClose }: Props) {
  const [text, setText] = useState(''); const [replyTo, setReplyTo] = useState<string | null>(null); const [err, setErr] = useState('');
  const [picked, setPicked] = useState<Map<string, string>>(new Map()); // handle -> user id
  const canComment = !!role && role !== 'viewer';
  const obj = objectId ? eng?.get(objectId) : null;
  const threadObjects = [...new Set(comments.map((c) => c.object_id))] as string[];
  const mine = comments.filter((c) => c.object_id === objectId);
  const roots = mine.filter((c) => !c.parent_id);
  const query = text.match(/@([\w.-]*)$/)?.[1];
  const suggestions = query === undefined ? [] : members.filter((m) => m.id !== me?.id && handle(m.name).toLowerCase().startsWith(query.toLowerCase())).slice(0, 5);
  const pick = (m: any) => { setText(text.replace(/@([\w.-]*)$/, '@' + handle(m.name) + ' ')); setPicked(new Map(picked).set(handle(m.name), m.id)); };
  const send = async () => {
    setErr('');
    try {
      const mentions = [...picked].filter(([n]) => text.includes('@' + n)).map(([, uid]) => uid);
      await api(`/api/boards/${id}/comments`, { body: { object_id: objectId, body: text, parent_id: replyTo, mentions } });
      setText(''); setReplyTo(null); setPicked(new Map()); reload();
    } catch (e: any) { setErr(e.message); }
  };
  const resolve = async (c: any) => { await api(`/api/comments/${c.id}/resolve`, { body: { resolved: !c.resolved } }); reload(); };
  const remove = async (c: any) => {
    if (!(await confirmDialog('Delete comment?', 'This cannot be undone.', 'Delete'))) return;
    await api(`/api/comments/${c.id}`, { method: 'DELETE' }); reload();
  };
  const comment = (c: any, reply = false) => (
    <Box key={c.id} data-testid="comment" sx={{ mt: reply ? 1 : 1.5, ml: reply ? 1.5 : 0, pl: reply ? 1 : 0, borderLeft: reply ? 2 : 0, borderColor: 'divider', opacity: c.resolved ? 0.55 : 1 }}>
      <Muted><Box component="b" sx={{ color: 'text.primary' }}>{c.author_name}</Box> · {new Date(c.created_at).toLocaleString()}{c.resolved ? ' · resolved' : ''}</Muted>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{highlightMentions(c.body)}</Typography>
      <Stack direction="row" spacing={0.5}>
        {canComment && !reply && <Button size="small" onClick={() => setReplyTo(c.id)}>Reply</Button>}
        {!reply && canComment && (c.author_id === me?.id || role === 'owner' || role === 'editor') && <Button size="small" onClick={() => resolve(c)}>{c.resolved ? 'Reopen' : 'Resolve'}</Button>}
        {(c.author_id === me?.id || role === 'owner') && <Button size="small" color="error" onClick={() => remove(c)}>Delete</Button>}
      </Stack>
    </Box>
  );
  return (
    <SidePanel title="Comments" onClose={onClose} width={340}>
      {!objectId && <Muted>Select an object and press the comment button, or click a comment badge on the canvas.</Muted>}
      {objectId && <Muted>On: <b>{obj ? (obj.text || obj.type).slice(0, 40) : 'deleted object'}</b></Muted>}
      {roots.map((r) => <div key={r.id}>{comment(r)}{mine.filter((c) => c.parent_id === r.id).map((c) => comment(c, true))}</div>)}
      {objectId && !roots.length && <Muted>No comments yet.</Muted>}
      {objectId && canComment && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {replyTo && <Muted>Replying in thread <Button size="small" onClick={() => setReplyTo(null)}>Cancel</Button></Muted>}
          {suggestions.length > 0 && <Paper variant="outlined"><MenuList dense disablePadding>
            {suggestions.map((m) => <MenuItem key={m.id} onMouseDown={(e) => { e.preventDefault(); pick(m); }}>@{m.name}&nbsp;<Muted>{m.role}</Muted></MenuItem>)}
          </MenuList></Paper>}
          <TextField multiline minRows={3} value={text} placeholder="Write a comment… use @ to mention" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) send(); e.stopPropagation(); }} />
          <Button variant="contained" size="small" sx={{ alignSelf: 'flex-start' }} disabled={!text.trim()} onClick={send}>Comment</Button>
          {err && <Alert severity="error">{err}</Alert>}
        </Stack>
      )}
      {objectId && !canComment && <Muted>Viewers can read but not comment.</Muted>}
      {threadObjects.length > 0 && <>
        <Typography variant="h6" sx={{ mt: 2 }}>All threads</Typography>
        {threadObjects.map((oid) => {
          const o = eng?.get(oid);
          return <Row key={oid} primary={o ? (o.text || o.type).slice(0, 30) : 'deleted object'} onClick={() => { onPick(oid); eng?.setSelection([oid]); }}
            action={<Chip size="small" label={comments.filter((c) => c.object_id === oid).length} />} />;
        })}
      </>}
    </SidePanel>
  );
}
