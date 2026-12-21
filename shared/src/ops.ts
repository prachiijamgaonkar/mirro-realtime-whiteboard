import * as Y from 'yjs';

/**
 * AI edits are expressed as a small declarative op list, never as raw Yjs updates.
 * The same applier runs in the browser (so the edit is a normal LOCAL transaction in the
 * requesting user's Y.UndoManager -> Ctrl+Z works) and on the server (fallback when the
 * requester has left). Either way it produces an ordinary CRDT edit that syncs to everyone.
 *
 * Every applied batch also writes a record into the doc's `aiBatches` map holding the ids it
 * created and the previous value of every field it changed. That record lets ANY editor undo
 * the batch from the UI, and because the record is inside the CRDT it syncs to all clients.
 */
export interface AiCreate { tempId: string; type: string; x: number; y: number; w: number; h: number; text?: string; color?: string; from?: string; to?: string; parent?: string; [k: string]: unknown }
export interface AiUpdate { id: string; fields: Record<string, unknown> }
export interface AiOps { kind: string; label: string; create: AiCreate[]; update: AiUpdate[] }
export interface AiBatch { jobId: string; kind: string; label: string; by: { id: string; name: string }; ts: number; created: string[]; before: Record<string, Record<string, unknown>>; undone: boolean }

const MISSING = '__missing__'; // marker: field did not exist before the AI edit

export const aiBatchesMap = (doc: Y.Doc) => doc.getMap<AiBatch>('aiBatches');

export function applyAiOps(doc: Y.Doc, jobId: string, ops: AiOps, by: { id: string; name: string }, origin: unknown): string[] {
  const objects = doc.getMap<Y.Map<any>>('objects');
  const created: string[] = [];
  doc.transact(() => {
    if (aiBatchesMap(doc).has(jobId)) return; // idempotent: never apply the same job twice
    let z = 0;
    objects.forEach((m) => { z = Math.max(z, m.get('z') ?? 0); });
    const idOf = new Map<string, string>();
    for (const c of ops.create) idOf.set(c.tempId, crypto.randomUUID());
    const before: AiBatch['before'] = {};

    for (const u of ops.update) {
      const m = objects.get(u.id);
      if (!m) continue; // object deleted meanwhile
      before[u.id] = {};
      for (const [k, v] of Object.entries(u.fields)) {
        before[u.id][k] = m.has(k) ? m.get(k) : MISSING;
        m.set(k, v);
      }
    }
    for (const c of ops.create) {
      const id = idOf.get(c.tempId)!;
      const m = new Y.Map<any>();
      objects.set(id, m);
      const { tempId, ...f } = c;
      const fields: Record<string, unknown> = { ...f, id, z: ++z, text: f.text ?? '' };
      if (typeof f.from === 'string') fields.from = idOf.get(f.from) ?? f.from;
      if (typeof f.to === 'string') fields.to = idOf.get(f.to) ?? f.to;
      if (typeof f.parent === 'string') fields.parent = idOf.get(f.parent) ?? f.parent;
      for (const [k, v] of Object.entries(fields)) if (v !== undefined) m.set(k, v);
      created.push(id);
    }
    // updates that point at freshly created frames use tempIds too
    for (const u of ops.update) {
      const m = objects.get(u.id);
      const p = u.fields.parent;
      if (m && typeof p === 'string' && idOf.has(p)) m.set('parent', idOf.get(p));
    }
    aiBatchesMap(doc).set(jobId, { jobId, kind: ops.kind, label: ops.label, by, ts: Date.now(), created, before, undone: false });
  }, origin);
  return created;
}

/** Reverse a batch: delete what it created, restore what it changed. Any editor may call this. */
export function undoAiBatch(doc: Y.Doc, jobId: string, origin: unknown): boolean {
  const batch = aiBatchesMap(doc).get(jobId);
  if (!batch || batch.undone) return false;
  const objects = doc.getMap<Y.Map<any>>('objects');
  doc.transact(() => {
    const gone = new Set(batch.created);
    objects.forEach((m, id) => { if (m.get('type') === 'connector' && (gone.has(m.get('from')) || gone.has(m.get('to')))) gone.add(id); });
    gone.forEach((id) => objects.delete(id));
    for (const [id, fields] of Object.entries(batch.before)) {
      const m = objects.get(id);
      if (!m) continue;
      for (const [k, v] of Object.entries(fields)) v === MISSING ? m.delete(k) : m.set(k, v);
    }
    aiBatchesMap(doc).set(jobId, { ...batch, undone: true });
  }, origin);
  return true;
}
