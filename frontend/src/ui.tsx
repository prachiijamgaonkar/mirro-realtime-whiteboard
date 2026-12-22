import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { Notice } from './components/Notice';

/**
 * The app's only popups. `toast` for results of actions, `confirmDialog` before anything destructive,
 * `ErrorBoundary` so a rendering bug shows a message instead of a blank page.
 * Form mistakes are not popups: they show under the form.
 */
type Toast = { id: number; kind: 'error' | 'success'; text: string };
type Ask = { id: number; title: string; message: string; confirmLabel: string; input?: string; resolve: (value: string | null) => void };

let toasts: Toast[] = [];
let ask: Ask | null = null;
let listener = () => {};
let nextId = 1;

function push(kind: Toast['kind'], text: string) {
  if (toasts.some((t) => t.text === text)) return; // the same failure repeating should not stack up
  const id = nextId++;
  toasts = [...toasts.slice(-2), { id, kind, text }];
  listener();
  setTimeout(() => dismiss(id), kind === 'error' ? 6000 : 3000);
}
function dismiss(id: number) { toasts = toasts.filter((t) => t.id !== id); listener(); }
export const toast = { error: (text: string) => push('error', text), success: (text: string) => push('success', text) };

function open(next: Omit<Ask, 'id'>) { ask?.resolve(null); ask = { ...next, id: nextId++ }; listener(); }
export function confirmDialog(title: string, message: string, confirmLabel = 'Confirm'): Promise<boolean> {
  return new Promise((resolve) => open({ title, message, confirmLabel, resolve: (v) => resolve(v !== null) }));
}
/** Ask for one line of text; resolves to null when cancelled. */
export function promptDialog(title: string, initial: string, confirmLabel = 'Save'): Promise<string | null> {
  return new Promise((resolve) => open({ title, message: '', confirmLabel, input: initial, resolve }));
}
function answer(value: string | null) { ask?.resolve(value); ask = null; listener(); }

function Prompt({ spec }: { spec: Ask }) {
  const [text, setText] = useState(spec.input ?? '');
  const asksText = spec.input !== undefined;
  return (
    <Dialog open onClose={() => answer(null)} fullWidth maxWidth="xs">
      <form onSubmit={(e) => { e.preventDefault(); if (!asksText || text.trim()) answer(asksText ? text.trim() : ''); }}>
        <DialogTitle>{spec.title}</DialogTitle>
        <DialogContent>
          {spec.message && <DialogContentText>{spec.message}</DialogContentText>}
          {asksText && <TextField autoFocus fullWidth value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { maxLength: 120, 'aria-label': spec.title } }} />}
        </DialogContent>
        <DialogActions>
          <Button color="inherit" autoFocus={!asksText} onClick={() => answer(null)}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={asksText && !text.trim()}>{spec.confirmLabel}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function UiHost() {
  const [, render] = useState(0);
  useEffect(() => {
    listener = () => render((n) => n + 1);
    // any failed action that no component handled ends up here
    const onReject = (e: PromiseRejectionEvent) => { e.preventDefault(); toast.error(e.reason?.message || 'Something went wrong'); };
    addEventListener('unhandledrejection', onReject);
    return () => removeEventListener('unhandledrejection', onReject);
  }, []);
  return (
    <>
      <Stack spacing={1} role="status" aria-live="polite" sx={{ position: 'fixed', left: '50%', top: 72, transform: 'translateX(-50%)', width: 'min(400px, calc(100vw - 32px))', zIndex: (t) => t.zIndex.snackbar }}>
        {toasts.map((t) => <Alert key={t.id} severity={t.kind} elevation={4} onClose={() => dismiss(t.id)}>{t.text}</Alert>)}
      </Stack>
      {ask && <Prompt key={ask.id} spec={ask} />}
    </>
  );
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <Notice><b>Something went wrong on this screen.</b><span>Your saved work is safe.</span><Button variant="contained" onClick={() => location.reload()}>Reload</Button></Notice>;
  }
}
