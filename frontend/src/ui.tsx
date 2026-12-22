import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/**
 * The app's only popups. `toast` for results of actions, `confirmDialog` before anything destructive,
 * `ErrorBoundary` so a rendering bug shows a message instead of a blank page.
 * Form mistakes are not popups: they show under the form (class "err").
 */
type Toast = { id: number; kind: 'error' | 'success'; text: string };
type Ask = { title: string; message: string; confirmLabel: string; input?: string; resolve: (value: string | null) => void };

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

function open(next: Ask) { ask?.resolve(null); ask = next; listener(); }
export function confirmDialog(title: string, message: string, confirmLabel = 'Confirm'): Promise<boolean> {
  return new Promise((resolve) => open({ title, message, confirmLabel, resolve: (v) => resolve(v !== null) }));
}
/** Ask for one line of text; resolves to null when cancelled. */
export function promptDialog(title: string, initial: string, confirmLabel = 'Save'): Promise<string | null> {
  return new Promise((resolve) => open({ title, message: '', confirmLabel, input: initial, resolve }));
}
function answer(value: string | null) { ask?.resolve(value); ask = null; listener(); }

/** The browser's own modal dialog keeps keyboard focus inside and closes on Escape. */
function Dialog({ spec }: { spec: Ask }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(spec.input ?? '');
  const asksText = spec.input !== undefined;
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="dialog" aria-label={spec.title} onCancel={(e) => { e.preventDefault(); answer(null); }} onMouseDown={(e) => e.target === ref.current && answer(null)}>
      <form onSubmit={(e) => { e.preventDefault(); if (!asksText || text.trim()) answer(asksText ? text.trim() : ''); }}>
        <h3>{spec.title}</h3>
        {spec.message && <p className="muted">{spec.message}</p>}
        {asksText && <input autoFocus value={text} maxLength={120} aria-label={spec.title} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" autoFocus={!asksText} onClick={() => answer(null)}>Cancel</button>
          <button className="btn" disabled={asksText && !text.trim()}>{spec.confirmLabel}</button>
        </div>
      </form>
    </dialog>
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
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span>{t.text}</span>
            <button className="btn ghost icon" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="close" size={14} /></button>
          </div>
        ))}
      </div>
      {ask && <Dialog spec={ask} />}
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
