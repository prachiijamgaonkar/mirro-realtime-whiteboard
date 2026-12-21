// Needs api, sync and worker running with ENABLE_EVAL=1.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const API = 'http://localhost:4000', SYNC = 'http://localhost:4001';
const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const session = async () => (await fetch(`${API}/api/eval/session`, { method: 'POST' })).json() as Promise<any>;
const objects = async (s: any) => ((await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: H(s.viewer_token) })).json()) as any).objects as any[];
const addNote = (s: any, text: string, i: number) => fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'sticky', text, x: i * 200, y: 0, w: 180, h: 180 }) }).then((r) => r.json()) as Promise<any>;
const start = (s: any, token: string, body: any) => fetch(`${API}/api/boards/${s.board_id}/ai`, { method: 'POST', headers: H(token), body: JSON.stringify(body) });
async function until(s: any, token: string, id: string, status: string[]) {
  for (let i = 0; i < 100; i++) { const j = (await (await fetch(`${API}/api/ai/jobs/${id}`, { headers: H(token) })).json()) as any; if (status.includes(j.status)) return j; await sleep(300); }
  throw new Error('timeout waiting for ' + status);
}

test('only editors and owners can start AI jobs (server-side)', async () => {
  const s = await session();
  for (const t of [s.viewer_token, s.commenter_token]) assert.equal((await start(s, t, { kind: 'summary' })).status, 403);
  assert.equal((await start(s, s.editor_token, { kind: 'bogus' })).status, 400);
  assert.equal((await start(s, s.editor_token, { kind: 'cluster', ids: ['x'] })).status, 400);
  assert.equal((await fetch(`${API}/api/boards/${s.board_id}/ai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});

test('summary: progress, claim exactly once, result is on the shared board', async () => {
  const s = await session();
  await addNote(s, 'We should fix the slow login page', 0); await addNote(s, 'Need pricing page rewrite', 1);
  const { job_id } = (await (await start(s, s.editor_token, { kind: 'summary' })).json()) as any;
  const ready = await until(s, s.editor_token, job_id, ['ready']);
  assert.equal(ready.progress, 100);
  assert.equal((await fetch(`${API}/api/ai/jobs/${job_id}/claim`, { method: 'POST', headers: H(s.owner_token), body: '{}' })).status, 403, 'only the requester may claim');
  const c1 = await fetch(`${API}/api/ai/jobs/${job_id}/claim`, { method: 'POST', headers: H(s.editor_token), body: '{}' });
  assert.equal(c1.status, 200);
  assert.equal((await fetch(`${API}/api/ai/jobs/${job_id}/claim`, { method: 'POST', headers: H(s.editor_token), body: '{}' })).status, 409, 'second claim refused');
  const { ops } = (await c1.json()) as any;
  assert.ok(ops.create.some((c: any) => c.type === 'frame') && ops.create.length >= 3);
});

test('requester never claims: server fallback applies it, as a normal edit everyone sees', async () => {
  const s = await session();
  await addNote(s, 'Add dark mode', 0); await addNote(s, 'Add dark theme toggle', 1); await addNote(s, 'Fix billing bug', 2);
  const { job_id } = (await (await start(s, s.editor_token, { kind: 'cluster', ids: (await objects(s)).map((o) => o.id) })).json()) as any;
  await until(s, s.editor_token, job_id, ['applied']); // fallback fires ~20s after ready
  const objs = await objects(s);
  const frames = objs.filter((o) => o.type === 'frame');
  assert.ok(frames.length >= 1, 'frames appear for viewers via REST (same CRDT)');
  assert.ok(objs.filter((o) => o.type === 'sticky').every((o) => frames.some((f) => f.id === o.parent)), 'every note moved into a frame');
  assert.equal((await fetch(`${API}/api/ai/jobs/${job_id}/claim`, { method: 'POST', headers: H(s.editor_token), body: '{}' })).status, 409, 'client cannot double-apply');
});
test('critique: commenters can request it; it leaves AI comments on real components and notifies the requester', async () => {
  const s = await session();
  const mk = async (text: string, x: number) => ((await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'rect', text, x, y: 0, w: 160, h: 80 }) })).json()) as any).id as string;
  const [lb, api, db] = [await mk('Load Balancer', 0), await mk('Shortener API', 300), await mk('Postgres', 600)];
  for (const [from, to] of [[lb, api], [api, db]]) await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'connector', from, to }) });
  assert.equal((await start(s, s.viewer_token, { kind: 'critique' })).status, 403, 'viewers cannot request it');
  const { job_id } = (await (await start(s, s.commenter_token, { kind: 'critique' })).json()) as any;
  const done = await until(s, s.commenter_token, job_id, ['applied']);
  assert.match(done.message, /review comments/);
  const comments = ((await (await fetch(`${API}/api/boards/${s.board_id}/comments`, { headers: H(s.viewer_token) })).json()) as any).comments as any[];
  assert.ok(comments.length >= 2, 'comments were left');
  assert.ok(comments.every((c) => c.author_name === 'Mirro AI' && [lb, api, db].includes(c.object_id) && c.body.startsWith('🤖')), 'attached to real components, authored by the AI user');
  const n = (await (await fetch(`${API}/api/notifications`, { headers: H(s.commenter_token) })).json()) as any;
  assert.equal(n.notifications[0].kind, 'critique');
  const empty = await session(); // nothing to review -> a clear failure, not a hang
  const j2 = (await (await start(empty, empty.editor_token, { kind: 'critique' })).json()) as any;
  assert.equal((await until(empty, empty.editor_token, j2.job_id, ['failed'])).status, 'failed');
});

after(() => setTimeout(() => process.exit(0), 100));
