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
  const ed = (await verifyToken(s.editor_token))!, ow = (await verifyToken(s.owner_token))!, vi = (await verifyToken(s.viewer_token))!;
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
  const ow = (await verifyToken(s.owner_token))!;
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
test('workspace members: owner manages them, the owner cannot be demoted, removal removes access', async () => {
  const signup = async (name: string) => {
    const email = `${name}${Date.now()}${Math.random().toString(36).slice(2, 6)}@test.local`;
    const r = (await (await fetch(`${API}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, name, password: 'Test-pass-123' }) })).json()) as any;
    return { email, token: r.token as string, id: r.user.id as string };
  };
  const owner = await signup('own'), other = await signup('oth');
  const req = async (path: string, t: string, method = 'GET', body?: unknown) => fetch(`${API}${path}`, { method, headers: body ? H(t) : { authorization: `Bearer ${t}` }, body: body ? JSON.stringify(body) : undefined });
  const ws = ((await (await req('/api/workspaces', owner.token)).json()) as any).workspaces[0].id;
  const board = ((await (await req(`/api/workspaces/${ws}/boards`, owner.token, 'POST', { name: 'b' })).json()) as any).id;
  const members = `/api/workspaces/${ws}/members`;
  assert.equal((await req(members, other.token)).status, 403);
  assert.equal((await req(members, owner.token, 'POST', { email: owner.email, role: 'viewer' })).status, 400, 'owner keeps ownership');
  assert.equal((await req(members, owner.token, 'POST', { email: other.email, role: 'commenter' })).status, 200);
  assert.equal(((await (await req(members, other.token)).json()) as any).members.length, 2);
  assert.equal((await req(members, other.token, 'POST', { email: other.email, role: 'editor' })).status, 403, 'non-owners cannot promote themselves');
  assert.equal((await req(`/api/workspaces/${ws}/boards`, other.token, 'POST', { name: 'no' })).status, 403);
  assert.equal((await req(`/api/boards/${board}`, other.token)).status, 200);
  assert.equal((await req(`${members}/${owner.id}`, owner.token, 'DELETE')).status, 400);
  assert.equal((await req(`${members}/${other.id}`, owner.token, 'DELETE')).status, 200);
  assert.equal((await req(`/api/boards/${board}`, other.token)).status, 403);
});

test('errors have one shape and never leak internals', async () => {
  const s = await session();
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${API}${path}`, { headers: H(s.owner_token), ...init });
    return { status: r.status, body: (await r.json()) as any };
  };
  assert.deepEqual(await call('/api/boards/not-a-uuid'), { status: 400, body: { error: 'invalid id' } });
  assert.deepEqual(await call('/api/nothing'), { status: 404, body: { error: 'not found' } });
  assert.deepEqual(await call('/api/auth/login', { method: 'POST', body: '{bad' }), { status: 400, body: { error: 'request body is not valid JSON' } });
  const crash = await call('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 5, name: 'x', password: 'abcdefg' }) });
  assert.deepEqual(crash, { status: 500, body: { error: 'something went wrong, please try again' } });
});

test('boards: rename, delete and removing a link guest follow roles; login and AI are rate limited', async () => {
  const signup = async (name: string) => {
    const email = `${name}${Date.now()}${Math.random().toString(36).slice(2, 6)}@test.local`;
    const r = (await (await fetch(`${API}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, name, password: 'Test-pass-123' }) })).json()) as any;
    return { email, token: r.token as string, id: r.user.id as string };
  };
  const owner = await signup('own'), guest = await signup('gst');
  const req = async (path: string, t: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${API}${path}`, { method, headers: body ? H(t) : { authorization: `Bearer ${t}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json()) as any };
  };
  const ws = (await req('/api/workspaces', owner.token)).body.workspaces[0].id;
  const board = (await req(`/api/workspaces/${ws}/boards`, owner.token, 'POST', { name: 'old' })).body.id;
  const share = (await req(`/api/boards/${board}/share`, owner.token, 'POST', { role: 'viewer' })).body.share_token;
  await req(`/api/share/${share}/join`, guest.token, 'POST', {});
  assert.deepEqual((await req('/api/shared-boards', guest.token)).body.boards.map((b: any) => b.name), ['old']);
  assert.equal((await req(`/api/boards/${board}`, guest.token, 'PATCH', { name: 'x' })).status, 403);
  assert.equal((await req(`/api/boards/${board}`, guest.token, 'DELETE')).status, 403);
  assert.equal((await req(`/api/boards/${board}`, owner.token, 'PATCH', { name: '  ' })).status, 400);
  assert.equal((await req(`/api/boards/${board}`, owner.token, 'PATCH', { name: 'new' })).body.name, 'new');
  assert.equal((await req(`/api/boards/${board}/members`, owner.token)).body.members.find((m: any) => m.id === guest.id).guest, true);
  assert.equal((await req(`/api/boards/${board}/members/${owner.id}`, owner.token, 'DELETE')).status, 404, 'the owner cannot be removed');
  assert.equal((await req(`/api/boards/${board}/members/${guest.id}`, owner.token, 'DELETE')).status, 200);
  assert.equal((await req(`/api/boards/${board}`, guest.token)).status, 403);
  assert.equal((await req(`/api/boards/${board}`, owner.token, 'DELETE')).status, 200);
  assert.equal((await req(`/api/boards/${board}`, owner.token)).status, 403);

  const login = (password: string) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: guest.email, password }) });
  for (let i = 0; i < 10; i++) assert.equal((await login('wrong-one')).status, 401);
  assert.equal((await login('Test-pass-123')).status, 429, 'locked after 10 failures');

  const s = await session();
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) codes.push((await req(`/api/boards/${s.board_id}/ai`, s.owner_token, 'POST', { kind: 'diagram', prompt: '' })).status);
  assert.ok(codes.every((c) => c === 400), 'rejected requests do not use up the AI allowance');
});

after(() => setTimeout(() => process.exit(0), 100));
