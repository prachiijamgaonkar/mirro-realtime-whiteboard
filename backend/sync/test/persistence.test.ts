// Snapshot compaction + durable restore. Needs api and sync running (ENABLE_EVAL=1) and Postgres.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { pool } from '@mirro/shared';

const API = process.env.API_URL ?? 'http://localhost:4000';
const SYNC = process.env.SYNC_URL ?? 'http://localhost:4001';
const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });

/** Rebuild a board exactly the way the sync server loads it: latest compact snapshot + newer updates. */
async function rebuild(boardId: string) {
  const doc = new Y.Doc();
  const snap = await pool.query(`SELECT state, up_to_update_id FROM board_snapshots WHERE board_id=$1 AND kind='compact' ORDER BY id DESC LIMIT 1`, [boardId]);
  const upTo = Number(snap.rows[0]?.up_to_update_id ?? 0);
  if (snap.rows[0]) Y.applyUpdate(doc, new Uint8Array(snap.rows[0].state));
  for (const r of (await pool.query(`SELECT update FROM board_updates WHERE board_id=$1 AND id>$2 ORDER BY id`, [boardId, upTo])).rows) Y.applyUpdate(doc, new Uint8Array(r.update));
  return { doc, snapshots: snap.rowCount };
}
const count = async (boardId: string) => Number((await pool.query('SELECT count(*) FROM board_updates WHERE board_id=$1', [boardId])).rows[0].count);

test('updates are appended, compaction folds old ones into a snapshot, and the board still restores exactly', async () => {
  const s = (await (await fetch(`${API}/api/eval/session`, { method: 'POST' })).json()) as any;
  const post = (i: number) => fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'sticky', text: `n${i}`, x: i, y: 0 }) });
  for (let i = 0; i < 230; i++) await post(i);
  await new Promise((r) => setTimeout(r, 500));
  const before = await count(s.board_id);
  assert.ok(before >= 200, `incremental updates were appended (${before})`);
  assert.equal((await rebuild(s.board_id)).snapshots, 0, 'no snapshot yet: compaction waits until updates are older than the safe window');

  // age the rows past the safety window, then the next write triggers compaction (>= 200 pending)
  await pool.query(`UPDATE board_updates SET created_at = now() - interval '5 minutes' WHERE board_id=$1`, [s.board_id]);
  await post(999);
  await new Promise((r) => setTimeout(r, 1000));

  const after = await count(s.board_id);
  const { doc, snapshots } = await rebuild(s.board_id);
  assert.ok(snapshots >= 1, 'a compact snapshot exists');
  assert.ok(after < before / 4, `old updates were deleted (${before} -> ${after})`);
  const objs = doc.getMap<Y.Map<any>>('objects');
  assert.equal(objs.size, 231, 'snapshot + remaining updates reproduce every object');
  const rest = (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: H(s.viewer_token) })).json()) as any;
  assert.deepEqual(new Set(rest.objects.map((o: any) => o.id)), new Set(objs.keys()), 'database state equals what clients see');
});

after(() => setTimeout(() => process.exit(0), 100));
