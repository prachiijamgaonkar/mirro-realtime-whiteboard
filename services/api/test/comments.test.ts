// Needs api running with ENABLE_EVAL=1.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { verifyToken } from '@mirro/shared';

const API = 'http://localhost:4000';
const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const session = async () => (await fetch(`${API}/api/eval/session`, { method: 'POST' })).json() as Promise<any>;
const post = (s: any, t: string, b: any) => fetch(`${API}/api/boards/${s.board_id}/comments`, { method: 'POST', headers: H(t), body: JSON.stringify(b) });
const notes = async (t: string) => ((await (await fetch(`${API}/api/notifications`, { headers: H(t) })).json()) as any);

test('roles: viewers cannot comment, commenters can, signed out cannot read', async () => {
  const s = await session();
  assert.equal((await post(s, s.viewer_token, { object_id: 'o1', body: 'hi' })).status, 403);
  assert.equal((await post(s, s.commenter_token, { object_id: 'o1', body: 'hi' })).status, 201);
  assert.equal((await post(s, s.commenter_token, { object_id: 'o1', body: '' })).status, 400);
  const list = (await (await fetch(`${API}/api/boards/${s.board_id}/comments`, { headers: H(s.viewer_token) })).json()) as any;
  assert.equal(list.comments.length, 1, 'viewers can read');
  assert.equal((await fetch(`${API}/api/boards/${s.board_id}/comments`)).status, 401);
});

test('mentions and replies create notifications for the right people only', async () => {
  const s = await session();
  const ed = verifyToken(s.editor_token)!, ow = verifyToken(s.owner_token)!, vi = verifyToken(s.viewer_token)!;
  const { id: root } = (await (await post(s, s.commenter_token, { object_id: 'o1', body: 'Can @Eval owner look?', mentions: [ow] })).json()) as any;
  const o = await notes(s.owner_token);
  assert.equal(o.unread, 1); assert.equal(o.notifications[0].kind, 'mention'); assert.equal(o.notifications[0].payload.object_id, 'o1');
  assert.equal((await notes(s.editor_token)).unread, 0, 'unmentioned user not notified');
  // thread reply -> the commenter (earlier participant) gets a reply notification; mentioning a viewer works too
  await post(s, s.owner_token, { object_id: 'o1', parent_id: root, body: 'on it @viewer', mentions: [vi, ow] });
  assert.equal((await notes(s.commenter_token)).notifications[0].kind, 'reply');
  assert.equal((await notes(s.viewer_token)).notifications[0].kind, 'mention');
  assert.equal((await notes(s.owner_token)).unread, 1, 'no self-notification');
  // bad parent / outsiders
  assert.equal((await post(s, s.owner_token, { object_id: 'other', parent_id: root, body: 'x' })).status, 400);
  const s2 = await session();
  await post(s, s.owner_token, { object_id: 'o2', body: 'psst', mentions: [verifyToken(s2.owner_token)] });
  assert.equal((await notes(s2.owner_token)).unread, 0, 'users outside the board are never notified');
});

test('mark read; resolve and delete permissions', async () => {
  const s = await session();
  const ow = verifyToken(s.owner_token)!;
  const { id } = (await (await post(s, s.commenter_token, { object_id: 'o1', body: 'hey', mentions: [ow] })).json()) as any;
  const n = await notes(s.owner_token);
  await fetch(`${API}/api/notifications/read`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ ids: [n.notifications[0].id] }) });
  assert.equal((await notes(s.owner_token)).unread, 0);
  const call = (path: string, t: string, method = 'POST') => fetch(`${API}${path}`, { method, headers: H(t), body: '{}' });
  assert.equal((await call(`/api/comments/${id}/resolve`, s.viewer_token)).status, 403);
  assert.equal((await call(`/api/comments/${id}/resolve`, s.editor_token)).status, 200, 'editors can resolve');
  assert.equal((await call(`/api/comments/${id}`, s.editor_token, 'DELETE')).status, 403, 'only author/owner delete');
  assert.equal((await call(`/api/comments/${id}`, s.commenter_token, 'DELETE')).status, 200);
});
after(() => setTimeout(() => process.exit(0), 100));
