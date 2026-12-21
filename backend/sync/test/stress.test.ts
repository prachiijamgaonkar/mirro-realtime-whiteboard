// Heavier concurrency check than sync.test.ts. Run against the docker stack to cross two sync instances:
//   API_URL=http://localhost:8080 SYNC_URL=http://localhost:8080 npx tsx --test test/stress.test.ts
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import WebSocket from 'ws';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

const API = process.env.API_URL ?? 'http://localhost:4000';
const SYNC = process.env.SYNC_URL ?? 'http://localhost:4001';
const H = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Client that can go offline and come back with the same Y.Doc (like a browser tab losing wifi). */
function client(boardId: string, token: string) {
  const doc = new Y.Doc();
  let ws: WebSocket | null = null;
  const send = (e: encoding.Encoder) => ws?.readyState === 1 && ws.send(encoding.toUint8Array(e));
  doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin === 'net') return; const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); syncProtocol.writeUpdate(e, u); send(e); });
  const connect = () => new Promise<void>((res) => {
    ws = new WebSocket(`${SYNC.replace('http', 'ws')}/sync/${boardId}?token=${token}`); ws.binaryType = 'arraybuffer';
    ws.on('open', () => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); syncProtocol.writeSyncStep1(e, doc); send(e); setTimeout(res, 300); });
    ws.on('message', (d: ArrayBuffer) => { const dec = decoding.createDecoder(new Uint8Array(d)); if (decoding.readVarUint(dec) !== 0) return; const r = encoding.createEncoder(); encoding.writeVarUint(r, 0); syncProtocol.readSyncMessage(dec, r, doc, 'net'); if (encoding.length(r) > 1) send(r); });
  });
  return { doc, connect, drop: () => ws?.close(), objects: () => doc.getMap<Y.Map<any>>('objects') };
}

test('12 editors + REST writers + clients dropping offline: nothing lost, everyone converges', async () => {
  const s = (await (await fetch(`${API}/api/eval/session`, { method: 'POST' })).json()) as any;
  // a shared object everyone edits concurrently (different field per editor) to stress field-level merging
  const { id: shared } = (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'rect', text: 'shared' }) })).json()) as any;

  const N = 12, PER = 30, REST_WRITERS = 4, REST_PER = 20;
  const cs = Array.from({ length: N }, () => client(s.board_id, s.editor_token));
  await Promise.all(cs.map((c) => c.connect()));

  const created = new Set<string>();
  await Promise.all([
    ...cs.map(async (c, i) => {
      for (let n = 0; n < PER; n++) {
        const id = `c${i}-${n}`; created.add(id);
        c.doc.transact(() => { const m = new Y.Map(); c.objects().set(id, m); m.set('id', id); m.set('type', 'sticky'); m.set('x', n); m.set('y', i); m.set('text', id); });
        c.objects().get(shared)?.set(`f${i}`, n); // own field on the shared object
        if (i % 4 === 0 && n === 10) { c.drop(); } // go offline mid-run, keep editing...
        if (i % 4 === 0 && n === 20) await c.connect(); // ...and reconnect: offline edits must merge
        if (n % 6 === 0) await sleep(5);
      }
    }),
    ...Array.from({ length: REST_WRITERS }, async (_, w) => {
      for (let n = 0; n < REST_PER; n++) {
        const r = await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { method: 'POST', headers: H(s.owner_token), body: JSON.stringify({ type: 'ellipse', text: `rest${w}-${n}` }) });
        assert.equal(r.status, 201); created.add(((await r.json()) as any).id);
      }
    }),
  ]);
  await sleep(2500); // settle

  const expected = created.size + 1;
  assert.equal(expected, N * PER + REST_WRITERS * REST_PER + 1);
  const rest = ((await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: H(s.viewer_token) })).json()) as any).objects as any[];
  assert.equal(rest.length, expected, 'server has every object: no lost edits');
  const sharedObj = rest.find((o) => o.id === shared);
  for (let i = 0; i < N; i++) assert.equal(sharedObj[`f${i}`], PER - 1, `editor ${i}'s field edit on the shared object survived`);
  for (const [i, c] of cs.entries()) {
    assert.equal(c.objects().size, expected, `client ${i} converged to the full board`);
    assert.deepEqual(Object.keys(Object.fromEntries(c.objects().entries())).sort(), rest.map((o) => o.id).sort(), `client ${i} has exactly the server's objects`);
  }
  cs.forEach((c) => c.drop());
});
after(() => setTimeout(() => process.exit(0), 100));
