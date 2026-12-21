import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import { Redis } from 'ioredis';
import { randomBytes } from 'node:crypto';
import { config, pool } from '@mirro/shared';

/**
 * One live Y.Doc per board, kept in memory by this instance.
 *
 * Persistence model:
 *   - every doc update is appended to board_updates (cheap, incremental)
 *   - when COMPACT_AFTER updates pile up (or the last client leaves) the full
 *     state is written to board_snapshots(kind='compact') and the folded
 *     updates are deleted. Loading = latest compact snapshot + newer updates.
 *
 * Multi-instance: updates and awareness are fanned out through Redis pub/sub.
 * Each message carries the sender instance id so we never echo our own.
 */
export const INSTANCE_ID = randomBytes(8);
const COMPACT_AFTER = 200;

export interface LiveDoc {
  id: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Set<unknown>;
  updatesSinceSnapshot: number;
  lastUpdateId: number;
  writeChain: Promise<unknown>; // serialises DB writes so ids stay ordered
}

const docs = new Map<string, Promise<LiveDoc>>();

export const pub = new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: null });
const sub = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
const byChannel = new Map<string, LiveDoc>();

sub.on('messageBuffer', (chBuf: Buffer, msg: Buffer) => {
  const ch = chBuf.toString();
  const live = byChannel.get(ch);
  if (!live) return;
  if (msg.subarray(0, 8).equals(INSTANCE_ID)) return; // our own echo
  const payload = new Uint8Array(msg.subarray(8));
  if (ch.startsWith('mirro:doc:')) Y.applyUpdate(live.doc, payload, 'redis');
  else awarenessProtocol.applyAwarenessUpdate(live.awareness, payload, 'redis');
});

const publish = (ch: string, data: Uint8Array) => pub.publish(ch, Buffer.concat([INSTANCE_ID, data]));

/** Load a doc's persisted state: latest compact snapshot, then replay newer updates. */
async function load(boardId: string): Promise<LiveDoc> {
  const doc = new Y.Doc();
  const snap = await pool.query(
    `SELECT state, up_to_update_id FROM board_snapshots WHERE board_id=$1 AND kind='compact' ORDER BY id DESC LIMIT 1`,
    [boardId],
  );
  const upTo = Number(snap.rows[0]?.up_to_update_id ?? 0);
  if (snap.rows[0]) Y.applyUpdate(doc, new Uint8Array(snap.rows[0].state), 'load');
  const ups = await pool.query(`SELECT id, update FROM board_updates WHERE board_id=$1 AND id>$2 ORDER BY id`, [boardId, upTo]);
  doc.transact(() => {
    for (const r of ups.rows) Y.applyUpdate(doc, new Uint8Array(r.update), 'load');
  }, 'load');

  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server itself is not a participant
  const live: LiveDoc = {
    id: boardId,
    doc,
    awareness,
    conns: new Set(),
    updatesSinceSnapshot: ups.rows.length,
    lastUpdateId: Number(ups.rows.at(-1)?.id ?? upTo),
    writeChain: Promise.resolve(),
  };

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'load') return;
    if (origin !== 'redis') publish(`mirro:doc:${boardId}`, update); // fan out to other instances
    if (origin === 'redis') return; // the originating instance persists it
    live.writeChain = live.writeChain.then(async () => {
      const r = await pool.query(`INSERT INTO board_updates(board_id, update) VALUES ($1,$2) RETURNING id`, [boardId, Buffer.from(update)]);
      live.lastUpdateId = Number(r.rows[0].id);
      if (++live.updatesSinceSnapshot >= COMPACT_AFTER) await compact(live);
    }).catch((e) => console.error('persist failed', e));
  });
  awareness.on('update', ({ added, updated, removed }: any, origin: unknown) => {
    if (origin === 'redis') return;
    publish(`mirro:aware:${boardId}`, awarenessProtocol.encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]));
  });

  byChannel.set(`mirro:doc:${boardId}`, live);
  byChannel.set(`mirro:aware:${boardId}`, live);
  await sub.subscribe(`mirro:doc:${boardId}`, `mirro:aware:${boardId}`);
  return live;
}

export function getDoc(boardId: string): Promise<LiveDoc> {
  let p = docs.get(boardId);
  if (!p) {
    p = load(boardId);
    docs.set(boardId, p);
    p.catch(() => docs.delete(boardId));
  }
  return p;
}

/** Fold all updates into a single snapshot and drop them. Runs inside writeChain. */
export async function compact(live: LiveDoc) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const state = Y.encodeStateAsUpdate(live.doc);
    await client.query(`INSERT INTO board_snapshots(board_id,state,up_to_update_id,kind) VALUES ($1,$2,$3,'compact')`, [live.id, Buffer.from(state), live.lastUpdateId]);
    await client.query(`DELETE FROM board_updates WHERE board_id=$1 AND id<=$2`, [live.id, live.lastUpdateId]);
    // keep only the two newest compact snapshots
    await client.query(
      `DELETE FROM board_snapshots WHERE board_id=$1 AND kind='compact' AND id NOT IN
         (SELECT id FROM board_snapshots WHERE board_id=$1 AND kind='compact' ORDER BY id DESC LIMIT 2)`,
      [live.id],
    );
    await client.query('COMMIT');
    live.updatesSinceSnapshot = 0;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/** Called when the last client disconnects: compact, then free memory. */
export async function releaseIfIdle(boardId: string) {
  const live = await docs.get(boardId);
  if (!live || live.conns.size > 0) return;
  await live.writeChain;
  if (live.updatesSinceSnapshot > 0) await compact(live);
  if (live.conns.size > 0) return; // someone reconnected meanwhile
  docs.delete(boardId);
  byChannel.delete(`mirro:doc:${boardId}`);
  byChannel.delete(`mirro:aware:${boardId}`);
  await sub.unsubscribe(`mirro:doc:${boardId}`, `mirro:aware:${boardId}`);
  live.awareness.destroy();
  live.doc.destroy();
}
