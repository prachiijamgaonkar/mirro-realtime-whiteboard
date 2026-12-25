// Integration test: needs api (4000) and sync (4001) running with ENABLE_EVAL=1.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import WebSocket from 'ws';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const API = process.env.API_URL ?? 'http://localhost:4000';
const SYNC = process.env.SYNC_URL ?? 'http://localhost:4001';

const session = async () => (await fetch(`${API}/api/eval/session`, { method: 'POST' })).json() as Promise<any>;
const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Minimal Yjs websocket client (same wire protocol as the browser provider). */
function client(boardId: string, token: string) {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  const ws = new WebSocket(`${SYNC.replace('http', 'ws')}/sync/${boardId}?token=${token}`);
  ws.binaryType = 'arraybuffer';
  const send = (e: encoding.Encoder) => ws.readyState === 1 && ws.send(encoding.toUint8Array(e));
  doc.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin === ws) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, 0);
    syncProtocol.writeUpdate(e, u);
    send(e);
  });
  ws.on('open', () => {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, 0);
    syncProtocol.writeSyncStep1(e, doc);
    send(e);
  });
  ws.on('message', (data: ArrayBuffer) => {
    const dec = decoding.createDecoder(new Uint8Array(data));
    const t = decoding.readVarUint(dec);
    if (t === 0) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, 0);
      syncProtocol.readSyncMessage(dec, reply, doc, ws);
      if (encoding.length(reply) > 1) send(reply);
    } else if (t === 1) awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), ws);
  });
  const ready = new Promise<void>((res) => ws.on('open', () => setTimeout(res, 300)));
  return { doc, ws, ready, objects: () => doc.getMap<Y.Map<any>>('objects') };
}

test('6 concurrent editors: no lost edits, REST sees CRDT state', async () => {
  const s = await session();
  const editors = Array.from({ length: 6 }, () => client(s.board_id, s.editor_token));
  await Promise.all(editors.map((e) => e.ready));
  const PER = 25;
  await Promise.all(
    editors.map(async (c, i) => {
      for (let n = 0; n < PER; n++) {
        c.doc.transact(() => {
          const m = new Y.Map();
          c.objects().set(`c${i}-${n}`, m);
          m.set('id', `c${i}-${n}`); m.set('type', 'sticky'); m.set('x', n * 10); m.set('y', i * 10); m.set('w', 100); m.set('h', 100); m.set('text', `hi ${i}`);
        });
        if (n % 5 === 0) await sleep(5);
      }
    }),
  );
  const total = 6 * PER;
  for (let i = 0; i < 50 && editors.some((c) => c.objects().size < total); i++) await sleep(100); // up to 5 s, then assert
  await sleep(200); // let the last writes reach the server's REST view
  for (const c of editors) assert.equal(c.objects().size, total, 'every client converged');
  const rest = (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: H(s.viewer_token) })).json()) as any;
  assert.equal(rest.objects.length, total, 'REST view matches CRDT');
  editors.forEach((c) => c.ws.close());
});

test('concurrent edits to different fields of one object both survive', async () => {
  const s = await session();
  const { id } = (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'sticky', x: 1, y: 2, text: 'a' }) })).json()) as any;
  const [a, b] = [client(s.board_id, s.editor_token), client(s.board_id, s.owner_token)];
  await Promise.all([a.ready, b.ready]);
  a.objects().get(id)!.set('x', 500);
  b.objects().get(id)!.set('text', 'edited');
  await sleep(500);
  for (const c of [a, b]) {
    assert.equal(c.objects().get(id)!.get('x'), 500);
    assert.equal(c.objects().get(id)!.get('text'), 'edited');
  }
  a.ws.close(); b.ws.close();
});

test('roles are enforced on the server (REST and websocket)', async () => {
  const s = await session();
  const post = (t: string) => fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(t), body: JSON.stringify({ type: 'rect' }) });
  assert.equal((await post(s.editor_token)).status, 201);
  assert.equal((await post(s.owner_token)).status, 201);
  assert.equal((await post(s.commenter_token)).status, 403);
  assert.equal((await post(s.viewer_token)).status, 403);
  assert.equal((await fetch(`${SYNC}/api/boards/${s.board_id}/objects`)).status, 401);

  const viewer = client(s.board_id, s.viewer_token);
  const editor = client(s.board_id, s.editor_token);
  await Promise.all([viewer.ready, editor.ready]);
  viewer.doc.transact(() => { const m = new Y.Map(); viewer.objects().set('evil', m); m.set('id', 'evil'); });
  await sleep(500);
  assert.equal(editor.objects().has('evil'), false, 'viewer write over websocket is dropped');
  viewer.ws.close(); editor.ws.close();
});

test('offline edits merge after reconnect', async () => {
  const s = await session();
  const a = client(s.board_id, s.editor_token);
  await a.ready;
  a.objects().set('online', new Y.Map([['id', 'online']]));
  await sleep(300);
  a.ws.close(); // go offline
  await sleep(200);
  a.doc.transact(() => a.objects().set('offline', new Y.Map([['id', 'offline'], ['text', 'made offline']])));
  // meanwhile someone else edits via REST
  await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'ellipse' }) });
  const a2 = client(s.board_id, s.editor_token);
  // reconnect with the same doc state
  Y.applyUpdate(a2.doc, Y.encodeStateAsUpdate(a.doc));
  await a2.ready;
  await sleep(600);
  const rest = (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: H(s.owner_token) })).json()) as any;
  const ids = rest.objects.map((o: any) => o.id);
  assert.ok(ids.includes('offline') && ids.includes('online') && rest.objects.length === 3, `got ${ids}`);
  a2.ws.close();
});

test('version history: save, mutate, restore', async () => {
  const s = await session();
  const post = (b: any) => fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify(b) }).then((r) => r.json()) as Promise<any>;
  const keep = await post({ type: 'sticky', text: 'keep' });
  await fetch(`${SYNC}/api/boards/${s.board_id}/versions`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ label: 'v1' }) });
  const v = ((await (await fetch(`${SYNC}/api/boards/${s.board_id}/versions`, { headers: H(s.owner_token) })).json()) as any).versions[0];
  await post({ type: 'rect', text: 'added later' });
  await fetch(`${SYNC}/api/boards/${s.board_id}/objects/${keep.id}`, { method: 'PATCH', headers: H(s.owner_token), body: JSON.stringify({ text: 'changed' }) });
  const r = await fetch(`${SYNC}/api/boards/${s.board_id}/versions/${v.id}/restore`, { method: 'POST', headers: H(s.owner_token) });
  assert.equal(r.status, 200);
  const objs = ((await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: H(s.owner_token) })).json()) as any).objects;
  assert.equal(objs.length, 1);
  assert.equal(objs[0].text, 'keep');
});

test('initial state download: compressed, access-checked, same content as the CRDT', async () => {
  const s = await session();
  await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'sticky', text: 'from state' }) });
  const url = `${SYNC}/api/boards/${s.board_id}/state`;
  assert.equal((await fetch(url)).status, 401);
  const other = await session();
  assert.equal((await fetch(url, { headers: H(other.owner_token) })).status, 403, 'not a member of this board');
  const r = await fetch(url, { headers: H(s.viewer_token) });
  assert.equal(r.status, 200);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(await r.arrayBuffer()));
  assert.deepEqual([...doc.getMap<Y.Map<any>>('objects').values()].map((m) => m.get('text')), ['from state']);
});

test('removing a member closes their open websocket (code 4003)', async () => {
  const signup = async (name: string) => {
    const email = `${name}${Date.now()}${Math.random().toString(36).slice(2, 6)}@test.local`;
    const r = (await (await fetch(`${API}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, name, password: 'Test-pass-123' }) })).json()) as any;
    return { email, token: r.token as string, id: r.user.id as string };
  };
  const owner = await signup('own'), other = await signup('oth');
  const ws = ((await (await fetch(`${API}/api/workspaces`, { headers: H(owner.token) })).json()) as any).workspaces[0].id;
  const board = ((await (await fetch(`${API}/api/workspaces/${ws}/boards`, { method: 'POST', headers: H(owner.token), body: '{"name":"b"}' })).json()) as any).id;
  await fetch(`${API}/api/workspaces/${ws}/members`, { method: 'POST', headers: H(owner.token), body: JSON.stringify({ email: other.email, role: 'editor' }) });
  const sock = new WebSocket(`${SYNC.replace('http', 'ws')}/sync/${board}?token=${other.token}`);
  await new Promise((r, j) => { sock.on('open', r); sock.on('error', j); });
  const closed = new Promise<number>((r) => sock.on('close', (code) => r(code)));
  let told = false;
  sock.on('message', (d: Buffer) => { if (d[0] === 4) told = true; });
  const started = Date.now();
  await fetch(`${API}/api/workspaces/${ws}/members/${other.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${owner.token}` } });
  assert.equal(await closed, 4003);
  assert.ok(told, 'the browser is also told in a normal message');
  assert.ok(Date.now() - started < 3000, 'disconnected at once, not on the 10 s timer');
});

after(() => setTimeout(() => process.exit(0), 100));
