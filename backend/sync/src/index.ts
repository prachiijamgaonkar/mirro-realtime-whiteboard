import Fastify from 'fastify';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Redis } from 'ioredis';
import {
  config, pool, boardRole, canEdit, verifyToken, bearer, listObjects, writeObject, objectsMap, readObject,
  OBJECT_TYPES, type Role,
} from '@mirro/shared';
import { useStandardErrors } from '@mirro/shared/errors';
import { applyAiOps } from '@mirro/shared/ops';
import { getDoc, releaseIfIdle } from './docs.ts';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_REVOKED = 4; // "your access changed, reload": a normal data frame, which proxies always deliver

// the API publishes here when someone's access changes, so open sockets are re-checked at once
const access = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
const rechecks = new Map<() => void, string>(); // one per open socket -> its user id
access.on('message', (_channel, uid) => {
  for (const [check, owner] of rechecks) if (uid === '*' || uid === owner) check();
});
access.subscribe('mirro:access').catch((e) => console.error('access subscribe failed:', e.message));

const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
useStandardErrors(app); // every error is { error: string }
// accept empty JSON bodies (e.g. POST with content-type json and no payload)
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
  try { done(null, body ? JSON.parse(body as string) : {}); } catch (e: any) { e.statusCode = 400; done(e); }
});

// ---------------------------------------------------------------- WebSocket
// compress large frames (the initial board state); small realtime updates are sent as-is
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: { threshold: 1024 } });

app.server.on('upgrade', async (req, socket, head) => {
  try {
    const url = new URL(req.url ?? '', 'http://x');
    const m = url.pathname.match(/^\/sync\/([0-9a-f-]{36})$/);
    if (!m) throw new Error('bad path');
    const token = url.searchParams.get('token');
    const uid = await verifyToken(token);
    if (!uid) throw new Error('unauthenticated');
    const role = await boardRole(uid, m[1]);
    if (!role) throw new Error('forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, m[1], uid, role, token!));
  } catch {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
  }
});

async function onConnection(ws: WebSocket, boardId: string, uid: string, role: Role, token: string) {
  // Attach the message handler BEFORE awaiting the (possibly slow) doc load: the client's first
  // message (sync step 1) can arrive while we are still loading, and would otherwise be dropped,
  // leaving that client without the existing board state. Early messages are queued and replayed.
  const early: ArrayBuffer[] = [];
  let handle: ((d: ArrayBuffer) => void) | null = null;
  let closed = false;
  ws.binaryType = 'arraybuffer';
  ws.on('message', (d: ArrayBuffer) => (handle ? handle(d) : early.push(d)));
  ws.on('close', () => { closed = true; });
  const live = await getDoc(boardId);
  if (closed) return;
  const writable = canEdit(role); // enforced here, on the server, per connection
  live.conns.add(ws);
  // roles can change while a socket is open: re-check, and close so the client reconnects with the new one
  let revoked = false;
  const revoke = () => {
    revoked = true; // nothing more is accepted from this socket
    if (ws.readyState !== WebSocket.OPEN) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_REVOKED);
    ws.send(encoding.toUint8Array(e));
    ws.close(4003, 'role changed or board deleted');
    setTimeout(() => ws.terminate(), 1000).unref(); // don't wait 30 s for a close reply that may never arrive
  };
  const check = async () => {
    try { if ((await verifyToken(token)) !== uid || (await boardRole(uid, boardId)) !== role) revoke(); } catch { /* database hiccup: try again */ }
  };
  rechecks.set(check, uid);
  const recheck = setInterval(check, 10_000); // backstop if the Redis notice is missed
  ws.on('close', () => { clearInterval(recheck); rechecks.delete(check); });
  const controlled = new Set<number>(); // awareness client ids owned by this socket

  const send = (buf: Uint8Array) => ws.readyState === WebSocket.OPEN && ws.send(buf);

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === ws) return; // don't echo to the sender
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    syncProtocol.writeUpdate(e, update);
    send(encoding.toUint8Array(e));
  };
  const onAwareness = ({ added, updated, removed }: any, origin: unknown) => {
    const changed = [...added, ...updated, ...removed];
    if (origin === ws) {
      added.forEach((c: number) => controlled.add(c));
      removed.forEach((c: number) => controlled.delete(c));
    }
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_AWARENESS);
    encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(live.awareness, changed));
    send(encoding.toUint8Array(e));
  };
  live.doc.on('update', onDocUpdate);
  live.awareness.on('update', onAwareness);

  handle = (data: ArrayBuffer) => {
    if (revoked) return;
    try {
      const dec = decoding.createDecoder(new Uint8Array(data));
      const type = decoding.readVarUint(dec);
      if (type === MSG_SYNC) {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, MSG_SYNC);
        const sub = decoding.readVarUint(dec); // 0=step1, 1=step2, 2=update
        if (sub === 0) {
          syncProtocol.readSyncStep1(dec, reply, live.doc);
        } else if (writable) {
          // step2 / update from a client: apply with the socket as origin
          if (sub === 1) syncProtocol.readSyncStep2(dec, live.doc, ws);
          else syncProtocol.readUpdate(dec, live.doc, ws);
        } // else: viewer/commenter write -> silently dropped
        if (encoding.length(reply) > 1) send(encoding.toUint8Array(reply));
      } else if (type === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(live.awareness, decoding.readVarUint8Array(dec), ws);
      }
    } catch (e) {
      console.error('ws message error', e);
    }
  };
  for (const d of early) handle(d);

  ws.on('close', () => {
    live.doc.off('update', onDocUpdate);
    live.awareness.off('update', onAwareness);
    awarenessProtocol.removeAwarenessStates(live.awareness, [...controlled], null);
    live.conns.delete(ws);
    if (live.conns.size === 0) setTimeout(() => releaseIfIdle(boardId).catch(console.error), 35_000);
  });

  // greet: send server state vector (step1) and current awareness
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MSG_SYNC);
  syncProtocol.writeSyncStep1(e, live.doc);
  send(encoding.toUint8Array(e));
  const states = live.awareness.getStates();
  if (states.size > 0) {
    const a = encoding.createEncoder();
    encoding.writeVarUint(a, MSG_AWARENESS);
    encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(live.awareness, [...states.keys()]));
    send(encoding.toUint8Array(a));
  }
}

// ---------------------------------------------------------------- REST: objects (go through the same CRDT)
async function authBoard(req: any, reply: any, need: 'read' | 'write') {
  const uid = await verifyToken(bearer(req.headers.authorization));
  if (!uid) return reply.code(401).send({ error: 'unauthenticated' });
  const role = await boardRole(uid, req.params.id);
  if (!role) return reply.code(403).send({ error: 'forbidden' });
  if (need === 'write' && !canEdit(role)) return reply.code(403).send({ error: 'role cannot edit' });
  return { uid, role };
}

app.get('/api/boards/:id/objects', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'read');
  if (!a || 'statusCode' in a) return;
  const live = await getDoc(req.params.id);
  return { objects: listObjects(live.doc) };
});

app.post('/api/boards/:id/objects', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'write');
  if (!a || 'statusCode' in a) return;
  const b = req.body ?? {};
  if (!OBJECT_TYPES.includes(b.type)) return reply.code(400).send({ error: 'invalid type' });
  const live = await getDoc(req.params.id);
  const id = randomUUID();
  writeObject(live.doc, id, { w: 160, h: 120, text: '', x: 0, y: 0, ...b }, 'api');
  await live.writeChain; // saved and published first, so a read on the other instance sees it
  return reply.code(201).send({ id });
});

app.patch('/api/boards/:id/objects/:oid', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'write');
  if (!a || 'statusCode' in a) return;
  const live = await getDoc(req.params.id);
  if (!objectsMap(live.doc).has(req.params.oid)) return reply.code(404).send({ error: 'not found' });
  if (req.body?.type && !OBJECT_TYPES.includes(req.body.type)) return reply.code(400).send({ error: 'invalid type' });
  writeObject(live.doc, req.params.oid, req.body ?? {}, 'api');
  await live.writeChain;
  return { ok: true };
});

app.delete('/api/boards/:id/objects/:oid', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'write');
  if (!a || 'statusCode' in a) return;
  const live = await getDoc(req.params.id);
  live.doc.transact(() => objectsMap(live.doc).delete(req.params.oid), 'api');
  await live.writeChain;
  return { ok: true };
});

/**
 * Initial board state as one gzipped HTTP response. Proxies/tunnels may strip WebSocket compression,
 * but HTTP compression survives; the client applies this first, then the websocket handshake only
 * exchanges the difference.
 */
app.get('/api/boards/:id/state', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'read');
  if (!a || 'statusCode' in a) return;
  const live = await getDoc(req.params.id);
  reply.header('content-type', 'application/octet-stream').header('content-encoding', 'gzip').header('cache-control', 'no-store');
  return reply.send(gzipSync(Buffer.from(Y.encodeStateAsUpdate(live.doc))));
});

// ---------------------------------------------------------------- Version history
app.get('/api/boards/:id/versions', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'read');
  if (!a || 'statusCode' in a) return;
  const { rows } = await pool.query(
    `SELECT id, label, created_at, created_by FROM board_snapshots WHERE board_id=$1 AND kind='version' ORDER BY id DESC`,
    [req.params.id],
  );
  return { versions: rows };
});

app.post('/api/boards/:id/versions', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'write');
  if (!a || 'statusCode' in a) return;
  const live = await getDoc(req.params.id);
  const { rows } = await pool.query(
    `INSERT INTO board_snapshots(board_id,state,up_to_update_id,kind,label,created_by) VALUES ($1,$2,0,'version',$3,$4) RETURNING id`,
    [req.params.id, Buffer.from(Y.encodeStateAsUpdate(live.doc)), req.body?.label ?? 'Manual save', a.uid],
  );
  return reply.code(201).send({ id: rows[0].id });
});

/**
 * Restore = a normal CRDT edit, not a rewrite of history: we diff the live doc against the
 * snapshot and apply the difference in one transaction, so every connected client sees it
 * live and a restore can itself be undone by restoring a newer version.
 */
app.post('/api/boards/:id/versions/:vid/restore', async (req: any, reply) => {
  const a = await authBoard(req, reply, 'write');
  if (!a || 'statusCode' in a) return;
  const { rows } = await pool.query(`SELECT state FROM board_snapshots WHERE id=$1 AND board_id=$2 AND kind='version'`, [req.params.vid, req.params.id]);
  if (!rows[0]) return reply.code(404).send({ error: 'not found' });
  const live = await getDoc(req.params.id);
  // auto-save the pre-restore state so a restore is reversible
  await pool.query(`INSERT INTO board_snapshots(board_id,state,up_to_update_id,kind,label,created_by) VALUES ($1,$2,0,'version','Before restore',$3)`,
    [req.params.id, Buffer.from(Y.encodeStateAsUpdate(live.doc)), a.uid]);
  const old = new Y.Doc();
  Y.applyUpdate(old, new Uint8Array(rows[0].state));
  const target = new Map<string, Record<string, unknown>>();
  objectsMap(old).forEach((m, id) => target.set(id, readObject(m) as any));
  live.doc.transact(() => {
    const cur = objectsMap(live.doc);
    for (const id of [...cur.keys()]) if (!target.has(id)) cur.delete(id);
    for (const [id, fields] of target) {
      const m = cur.get(id);
      if (m) for (const k of [...m.keys()]) if (!(k in fields)) m.delete(k);
      writeObject(live.doc, id, fields, 'restore');
    }
  }, 'restore');
  await live.writeChain;
  return { ok: true };
});

// ---------------------------------------------------------------- internal (worker -> sync, shared secret)
const internalOnly = async (req: any, reply: any) => {
  if (req.headers['x-internal-key'] !== config.internalKey) return reply.code(401).send({ error: 'internal only' });
};
app.get('/internal/boards/:id/objects', { preHandler: internalOnly }, async (req: any) => {
  const live = await getDoc(req.params.id);
  return { objects: listObjects(live.doc) };
});
/** Server-side fallback apply (requester disconnected): same applier, origin 'ai'. */
app.post('/internal/boards/:id/apply-ops', { preHandler: internalOnly }, async (req: any) => {
  const live = await getDoc(req.params.id);
  const { jobId, ops, by } = req.body;
  const created = applyAiOps(live.doc, jobId, ops, by, 'ai');
  await live.writeChain;
  return { created };
});

app.get('/health', async () => ({ ok: true }));

process.on('SIGTERM', () => process.exit(0));

await app.listen({ port: config.syncPort, host: '0.0.0.0' });
console.log(`sync listening on ${config.syncPort}`);
