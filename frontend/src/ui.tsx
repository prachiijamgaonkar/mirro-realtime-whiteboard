import React, { useEffect, useState } from 'react';
import { Icon } from './icons';

/**
 * The app's only popups. `toast` for results of actions, `confirmDialog` before anything destructive,
 * `ErrorBoundary` so a rendering bug shows a message instead of a blank page.
 * Form mistakes are not popups: they show under the form (class "err").
 */
type Toast = { id: number; kind: 'error' | 'success'; text: string };
type Ask = { title: string; message: string; confirmLabel: string; resolve: (ok: boolean) => void };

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

export function confirmDialog(title: string, message: string, confirmLabel = 'Confirm'): Promise<boolean> {
  return new Promise((resolve) => { ask?.resolve(false); ask = { title, message, confirmLabel, resolve }; listener(); });
}
function answer(ok: boolean) { ask?.resolve(ok); ask = null; listener(); }

export function UiHost() {
  const [, render] = useState(0);
  useEffect(() => {
    listener = () => render((n) => n + 1);
    // any failed action that no component handled ends up here
    const onReject = (e: PromiseRejectionEvent) => { e.preventDefault(); toast.error(e.reason?.message || 'Something went wrong'); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && ask) { e.stopPropagation(); answer(false); } };
    addEventListener('unhandledrejection', onReject);
    addEventListener('keydown', onKey, true);
    return () => { removeEventListener('unhandledrejection', onReject); removeEventListener('keydown', onKey, true); };
  }, []);
  return (
    <>
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span>{t.text}</span>
            <button className="btn ghost icon" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="close" size={14} /></button>
          </div>
        ))}
      </div>
      {ask && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && answer(false)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-label={ask.title}>
            <h3>{ask.title}</h3>
            <p className="muted">{ask.message}</p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn ghost" autoFocus onClick={() => answer(false)}>Cancel</button>
              <button className="btn" onClick={() => answer(true)}>{ask.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="notice"><b>Something went wrong on this screen.</b><span className="muted">Your saved work is safe.</span><button className="btn" onClick={() => location.reload()}>Reload</button></div>;
  }
}
