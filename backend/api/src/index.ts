import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { config, pool, signToken, verifyToken, bearer, boardRole, atLeast, canEdit, type Role } from '@mirro/shared';
import { useStandardErrors } from '@mirro/shared/errors';
import { mailEnabled, publicUrl, sendMail } from './mail.ts';

const app = Fastify({ logger: false });
useStandardErrors(app); // every error is { error: string }
// accept empty JSON bodies (e.g. POST with content-type json and no payload)
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
  try { done(null, body ? JSON.parse(body as string) : {}); } catch (e: any) { e.statusCode = 400; done(e); }
});
await app.register(cors, { origin: true });

type Req = FastifyRequest & { uid?: string };

async function auth(req: Req, reply: FastifyReply) {
  const uid = await verifyToken(bearer(req.headers.authorization));
  if (!uid) return reply.code(401).send({ error: 'unauthenticated' });
  req.uid = uid;
}
const needAuth = { preHandler: auth };

// ---------------------------------------------------------------- limits (counters in Redis, shared by all API instances)
const limits = new Redis(config.redisUrl);
const LOGIN_MAX_FAILURES = 10; // per email per 15 minutes (not per IP: behind the proxy everyone shares one)
const AI_PER_MINUTE = Number(process.env.AI_PER_MINUTE ?? 10); // per user: protects the model quota
async function bump(key: string, seconds: number) {
  const n = await limits.incr(key);
  if (n === 1) await limits.expire(key, seconds);
  return n;
}

/** Tells every sync instance to re-check open sockets now ('*' = everyone), instead of waiting for its timer. */
const accessChanged = (uid: string) =>
  limits.publish('mirro:access', uid).catch((e) => console.error('access notice failed:', e.message));

// ---------------------------------------------------------------- emailed links (verify address, reset password)
type LinkKind = 'reset' | 'verify';
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const MAILS_PER_15_MIN = 3; // per address and kind, so nobody's inbox can be flooded

async function emailLink(userId: string, email: string, kind: LinkKind) {
  if (!mailEnabled || (await bump(`rl:mail:${kind}:${email}`, 900)) > MAILS_PER_15_MIN) return;
  const token = randomBytes(32).toString('hex');
  await pool.query('DELETE FROM auth_tokens WHERE user_id=$1 AND (kind=$2 OR expires_at<now())', [userId, kind]);
  await pool.query(`INSERT INTO auth_tokens VALUES ($1,$2,$3, now() + $4::interval)`, [hashToken(token), userId, kind, kind === 'reset' ? '1 hour' : '2 days']);
  const link = `${publicUrl}/#/${kind}/${token}`;
  if (kind === 'reset') sendMail(email, 'Reset your Mirro password', `Set a new password here (valid for 1 hour, works once):\n\n${link}\n\nIf you did not ask for this, ignore this email.`);
  else sendMail(email, 'Confirm your email for Mirro', `Confirm this address (valid for 2 days):\n\n${link}`);
}

/** A link works exactly once: using it deletes it. */
async function redeem(token: unknown, kind: LinkKind): Promise<string | null> {
  const { rows } = await pool.query('DELETE FROM auth_tokens WHERE token_hash=$1 AND kind=$2 AND expires_at>now() RETURNING user_id', [hashToken(String(token ?? '')), kind]);
  return rows[0]?.user_id ?? null;
}

app.get('/api/auth/config', async () => ({ mail: mailEnabled }));

app.post('/api/auth/forgot', async (req: any, reply) => {
  if (!mailEnabled) return reply.code(503).send({ error: 'password reset by email is not set up on this server' });
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!email) return reply.code(400).send({ error: 'email is required' });
  const { rows } = await pool.query('SELECT id FROM users WHERE email=$1', [email]);
  if (rows[0]) await emailLink(rows[0].id, email, 'reset');
  return { ok: true }; // same answer either way: do not reveal who has an account
});

app.post('/api/auth/reset', async (req: any, reply) => {
  const password = String(req.body?.password ?? '');
  if (password.length < 6) return reply.code(400).send({ error: 'password must be 6 characters or more' });
  const uid = await redeem(req.body?.token, 'reset');
  if (!uid) return reply.code(400).send({ error: 'this link is invalid or has expired' });
  // receiving the link also proves the address; older sessions stop working (see verifyToken)
  const { rows } = await pool.query(
    `UPDATE users SET password_hash=$1, email_verified=true, password_changed_at=date_trunc('second', now()) WHERE id=$2 RETURNING email`,
    [await bcrypt.hash(password, 10), uid],
  );
  await limits.del(`rl:login:${rows[0].email}`);
  return { ok: true };
});

app.post('/api/auth/verify', async (req: any, reply) => {
  const uid = await redeem(req.body?.token, 'verify');
  if (!uid) return reply.code(400).send({ error: 'this link is invalid or has expired' });
  await pool.query('UPDATE users SET email_verified=true WHERE id=$1', [uid]);
  return { ok: true };
});

app.post('/api/auth/verify/resend', needAuth, async (req: any) => {
  const { rows } = await pool.query('SELECT email, email_verified FROM users WHERE id=$1', [req.uid]);
  if (!rows[0].email_verified) await emailLink(req.uid, rows[0].email, 'verify');
  return { ok: true };
});

// ---------------------------------------------------------------- auth
app.post('/api/auth/signup', async (req: any, reply) => {
  const { email, name, password } = req.body ?? {};
  if (!email || !name || !password || password.length < 6) return reply.code(400).send({ error: 'email, name and password (6+) required' });
  const exists = await pool.query('SELECT 1 FROM users WHERE email=$1', [email.toLowerCase()]);
  if (exists.rowCount) return reply.code(409).send({ error: 'email already registered' });
  const { rows } = await pool.query('INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id,email,name', [
    email.toLowerCase(), name, await bcrypt.hash(password, 10),
  ]);
  // every user gets a personal workspace
  const ws = await pool.query('INSERT INTO workspaces(name,owner_id) VALUES ($1,$2) RETURNING id', [`${name}'s workspace`, rows[0].id]);
  await pool.query(`INSERT INTO workspace_members VALUES ($1,$2,'owner')`, [ws.rows[0].id, rows[0].id]);
  await emailLink(rows[0].id, rows[0].email, 'verify'); // a reminder only: nothing is blocked while unverified
  return { token: signToken(rows[0].id), user: rows[0] };
});

app.post('/api/auth/login', async (req: any, reply) => {
  const { email, password } = req.body ?? {};
  const key = `rl:login:${String(email ?? '').toLowerCase()}`;
  if (Number(await limits.get(key)) >= LOGIN_MAX_FAILURES) return reply.code(429).send({ error: 'too many failed attempts, try again in 15 minutes' });
  const { rows } = await pool.query('SELECT * FROM users WHERE email=$1', [String(email ?? '').toLowerCase()]);
  if (!rows[0] || !(await bcrypt.compare(password ?? '', rows[0].password_hash))) {
    await bump(key, 900);
    return reply.code(401).send({ error: 'invalid credentials' });
  }
  await limits.del(key);
  return { token: signToken(rows[0].id), user: { id: rows[0].id, email: rows[0].email, name: rows[0].name } };
});

app.get('/api/me', needAuth, async (req: Req) => {
  const { rows } = await pool.query('SELECT id,email,name,email_verified FROM users WHERE id=$1', [req.uid]);
  return { user: rows[0] };
});

// ---------------------------------------------------------------- workspaces & boards
app.get('/api/workspaces', needAuth, async (req: Req) => {
  const { rows } = await pool.query(
    `SELECT w.id, w.name, m.role FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=$1 ORDER BY (m.role='owner') DESC, w.created_at`,
    [req.uid],
  );
  return { workspaces: rows };
});

app.post('/api/workspaces', needAuth, async (req: any) => {
  const { rows } = await pool.query('INSERT INTO workspaces(name,owner_id) VALUES ($1,$2) RETURNING id,name', [req.body?.name ?? 'Untitled', req.uid]);
  await pool.query(`INSERT INTO workspace_members VALUES ($1,$2,'owner')`, [rows[0].id, req.uid]);
  return rows[0];
});

app.get('/api/workspaces/:id/members', needAuth, async (req: any, reply) => {
  const me = await pool.query('SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.id, req.uid]);
  if (!me.rowCount) return reply.code(403).send({ error: 'forbidden' });
  const { rows } = await pool.query(
    `SELECT u.id,u.name,u.email,m.role FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY (m.role='owner') DESC, u.name`,
    [req.params.id],
  );
  return { members: rows };
});

app.delete('/api/workspaces/:id/members/:uid', needAuth, async (req: any, reply) => {
  const { id, uid } = req.params;
  const roles = await pool.query('SELECT user_id, role FROM workspace_members WHERE workspace_id=$1', [id]);
  const roleOf = (u: string) => roles.rows.find((r) => r.user_id === u)?.role;
  if (roleOf(req.uid) !== 'owner') return reply.code(403).send({ error: 'only owners can remove members' });
  if (roleOf(uid) === 'owner') return reply.code(400).send({ error: 'an owner cannot be removed' });
  await pool.query('DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [id, uid]);
  // board-level grants inside this workspace go too, otherwise removal would not remove access
  await pool.query('DELETE FROM board_members WHERE user_id=$2 AND board_id IN (SELECT id FROM boards WHERE workspace_id=$1)', [id, uid]);
  await accessChanged(uid);
  return { ok: true };
});

app.post('/api/workspaces/:id/members', needAuth, async (req: any, reply) => {
  const me = await pool.query('SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.id, req.uid]);
  if (me.rows[0]?.role !== 'owner') return reply.code(403).send({ error: 'only owners can add members' });
  const u = await pool.query('SELECT id FROM users WHERE email=$1', [String(req.body?.email ?? '').toLowerCase()]);
  if (!u.rows[0]) return reply.code(404).send({ error: 'no such user' });
  const current = await pool.query('SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.id, u.rows[0].id]);
  if (current.rows[0]?.role === 'owner') return reply.code(400).send({ error: "an owner's role cannot be changed" });
  const role: Role = ['editor', 'commenter', 'viewer'].includes(req.body?.role) ? req.body.role : 'viewer';
  await pool.query(
    `INSERT INTO workspace_members VALUES ($1,$2,$3) ON CONFLICT (workspace_id,user_id) DO UPDATE SET role=EXCLUDED.role`,
    [req.params.id, u.rows[0].id, role],
  );
  // a new workspace role replaces older per-board grants, so lowering someone really lowers them
  await pool.query(`DELETE FROM board_members WHERE user_id=$2 AND role<>'owner' AND board_id IN (SELECT id FROM boards WHERE workspace_id=$1)`, [req.params.id, u.rows[0].id]);
  await accessChanged(u.rows[0].id);
  return { ok: true };
});

app.get('/api/workspaces/:id/boards', needAuth, async (req: any, reply) => {
  const m = await pool.query('SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.id, req.uid]);
  if (!m.rowCount) return reply.code(403).send({ error: 'forbidden' });
  const { rows } = await pool.query(
    `SELECT b.id,b.name,b.created_at,COALESCE(bm.role,wm.role) role FROM boards b
       JOIN workspace_members wm ON wm.workspace_id=b.workspace_id AND wm.user_id=$2
       LEFT JOIN board_members bm ON bm.board_id=b.id AND bm.user_id=$2
      WHERE b.workspace_id=$1 ORDER BY b.created_at DESC`,
    [req.params.id, req.uid],
  );
  return { boards: rows };
});

app.post('/api/workspaces/:id/boards', needAuth, async (req: any, reply) => {
  const m = await pool.query('SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [req.params.id, req.uid]);
  if (!atLeast(m.rows[0]?.role, 'editor')) return reply.code(403).send({ error: 'need editor role' });
  const { rows } = await pool.query('INSERT INTO boards(workspace_id,name,created_by) VALUES ($1,$2,$3) RETURNING id,name', [
    req.params.id, req.body?.name ?? 'Untitled board', req.uid,
  ]);
  await pool.query(`INSERT INTO board_members VALUES ($1,$2,'owner')`, [rows[0].id, req.uid]);
  return rows[0];
});

/** Boards someone shared with me by link: I am a board member but not in the workspace. */
app.get('/api/shared-boards', needAuth, async (req: any) => {
  const { rows } = await pool.query(
    `SELECT b.id,b.name,b.created_at,bm.role FROM board_members bm JOIN boards b ON b.id=bm.board_id
      WHERE bm.user_id=$1 AND NOT EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id=b.workspace_id AND wm.user_id=$1)
      ORDER BY b.created_at DESC`,
    [req.uid],
  );
  return { boards: rows };
});

app.patch('/api/boards/:id', needAuth, async (req: any, reply) => {
  if (!canEdit(await boardRole(req.uid, req.params.id))) return reply.code(403).send({ error: 'need editor role' });
  const name = String(req.body?.name ?? '').trim().slice(0, 120);
  if (!name) return reply.code(400).send({ error: 'name is required' });
  await pool.query('UPDATE boards SET name=$1 WHERE id=$2', [name, req.params.id]);
  return { id: req.params.id, name };
});

/** Deletes the board and, by cascade, its history and comments. Open sockets are closed by the sync role re-check. */
app.delete('/api/boards/:id', needAuth, async (req: any, reply) => {
  if ((await boardRole(req.uid, req.params.id)) !== 'owner') return reply.code(403).send({ error: 'only owners can delete a board' });
  await pool.query('DELETE FROM boards WHERE id=$1', [req.params.id]);
  await accessChanged('*');
  return { ok: true };
});

/** Remove one person's board-level access (someone who joined by link). */
app.delete('/api/boards/:id/members/:uid', needAuth, async (req: any, reply) => {
  if ((await boardRole(req.uid, req.params.id)) !== 'owner') return reply.code(403).send({ error: 'only owners can remove people' });
  const r = await pool.query(`DELETE FROM board_members WHERE board_id=$1 AND user_id=$2 AND role<>'owner'`, [req.params.id, req.params.uid]);
  if (!r.rowCount) return reply.code(404).send({ error: 'this person has no removable access to the board' });
  await accessChanged(req.params.uid);
  return { ok: true };
});

app.get('/api/boards/:id', needAuth, async (req: any, reply) => {
  const role = await boardRole(req.uid, req.params.id);
  if (!role) return reply.code(403).send({ error: 'forbidden' });
  const { rows } = await pool.query('SELECT id,name,workspace_id,share_token,share_role FROM boards WHERE id=$1', [req.params.id]);
  const b = rows[0];
  if (role !== 'owner') b.share_token = null; // only owners see the link
  return { board: b, role };
});

app.get('/api/boards/:id/members', needAuth, async (req: any, reply) => {
  if (!(await boardRole(req.uid, req.params.id))) return reply.code(403).send({ error: 'forbidden' });
  const { rows } = await pool.query(
    `SELECT u.id,u.name,u.email,COALESCE(bm.role,wm.role) role FROM boards b
       JOIN workspace_members wm ON wm.workspace_id=b.workspace_id
       JOIN users u ON u.id=wm.user_id
       LEFT JOIN board_members bm ON bm.board_id=b.id AND bm.user_id=u.id WHERE b.id=$1
     UNION SELECT u.id,u.name,u.email,bm.role FROM board_members bm JOIN users u ON u.id=bm.user_id WHERE bm.board_id=$1`,
    [req.params.id],
  );
  // "guest" = has access only through this board (joined by link), so it can be removed from the board
  const inWorkspace = await pool.query('SELECT wm.user_id FROM workspace_members wm JOIN boards b ON b.workspace_id=wm.workspace_id WHERE b.id=$1', [req.params.id]);
  const ws = new Set(inWorkspace.rows.map((r) => r.user_id));
  return { members: rows.map((m) => ({ ...m, guest: !ws.has(m.id) && m.role !== 'owner' })) };
});

// ---------------------------------------------------------------- share links
app.post('/api/boards/:id/share', needAuth, async (req: any, reply) => {
  if ((await boardRole(req.uid, req.params.id)) !== 'owner') return reply.code(403).send({ error: 'only owners can share' });
  const role = ['editor', 'commenter', 'viewer'].includes(req.body?.role) ? req.body.role : 'viewer';
  const token = randomBytes(18).toString('base64url');
  await pool.query('UPDATE boards SET share_token=$1, share_role=$2 WHERE id=$3', [token, role, req.params.id]);
  return { share_token: token, role };
});

app.delete('/api/boards/:id/share', needAuth, async (req: any, reply) => {
  if ((await boardRole(req.uid, req.params.id)) !== 'owner') return reply.code(403).send({ error: 'only owners can share' });
  await pool.query('UPDATE boards SET share_token=NULL, share_role=NULL WHERE id=$1', [req.params.id]);
  return { ok: true };
});

/** Redeem a share link: grants the link's role (never downgrades an existing higher role). */
app.post('/api/share/:token/join', needAuth, async (req: any, reply) => {
  const { rows } = await pool.query('SELECT id, share_role FROM boards WHERE share_token=$1', [req.params.token]);
  if (!rows[0]) return reply.code(404).send({ error: 'invalid or revoked link' });
  const existing = await boardRole(req.uid, rows[0].id);
  if (!atLeast(existing, rows[0].share_role)) {
    await pool.query(
      `INSERT INTO board_members VALUES ($1,$2,$3) ON CONFLICT (board_id,user_id) DO UPDATE SET role=EXCLUDED.role`,
      [rows[0].id, req.uid, rows[0].share_role],
    );
  }
  return { board_id: rows[0].id };
});


// ---------------------------------------------------------------- AI facilitator jobs
const aiQueue = new Queue('ai', { connection: new Redis(config.redisUrl, { maxRetriesPerRequest: null }) });
const AI_KINDS = ['cluster', 'diagram', 'summary', 'critique'];

app.post('/api/boards/:id/ai', needAuth, async (req: any, reply) => {
  const role = await boardRole(req.uid, req.params.id);
  const { kind, ids, prompt, anchor } = req.body ?? {};
  // critique only leaves comments (no canvas edit), so commenters may request it; the rest edit the canvas
  if (!atLeast(role, kind === 'critique' ? 'commenter' : 'editor')) return reply.code(403).send({ error: kind === 'critique' ? 'commenter role required' : 'editor role required for AI edits' });
  if (!AI_KINDS.includes(kind)) return reply.code(400).send({ error: 'unknown kind' });
  if (kind === 'cluster' && (!Array.isArray(ids) || ids.length < 2)) return reply.code(400).send({ error: 'select at least 2 sticky notes' });
  if (kind === 'diagram' && !String(prompt ?? '').trim()) return reply.code(400).send({ error: 'describe the diagram' });
  if ((await bump(`rl:ai:${req.uid}`, 60)) > AI_PER_MINUTE) return reply.code(429).send({ error: 'too many AI requests, wait a minute and try again' });
  const { rows } = await pool.query('INSERT INTO ai_jobs(board_id,user_id,kind,input) VALUES ($1,$2,$3,$4) RETURNING id', [
    req.params.id, req.uid, kind, JSON.stringify({ ids, prompt, anchor }),
  ]);
  await aiQueue.add('run', { jobId: rows[0].id }, { attempts: 2, backoff: { type: 'fixed', delay: 1500 }, removeOnComplete: 100, removeOnFail: 100 });
  return reply.code(202).send({ job_id: rows[0].id });
});

async function ownJob(req: any, reply: any) {
  const { rows } = await pool.query('SELECT * FROM ai_jobs WHERE id=$1', [req.params.jobId]);
  const job = rows[0];
  if (!job || !(await boardRole(req.uid, job.board_id))) { reply.code(404).send({ error: 'not found' }); return null; }
  return job;
}

app.get('/api/ai/jobs/:jobId', needAuth, async (req: any, reply) => {
  const job = await ownJob(req, reply); if (!job) return;
  return { id: job.id, kind: job.kind, status: job.status, progress: job.progress, message: job.message, error: job.status === 'failed' ? job.message : undefined };
});

/** Atomic claim: exactly one of {requesting browser, server fallback} gets to apply the result. */
app.post('/api/ai/jobs/:jobId/claim', needAuth, async (req: any, reply) => {
  const job = await ownJob(req, reply); if (!job) return;
  if (job.user_id !== req.uid) return reply.code(403).send({ error: 'only the requester can claim' });
  const { rows } = await pool.query(`UPDATE ai_jobs SET status='applied', applied_by='client' WHERE id=$1 AND status='ready' RETURNING result`, [job.id]);
  if (!rows[0]) return reply.code(409).send({ error: 'already applied or not ready' });
  return { ops: rows[0].result.ops };
});


// ---------------------------------------------------------------- comments, mentions, notifications
const snippet = (t: string) => (t.length > 80 ? t.slice(0, 80) + '…' : t);

app.get('/api/boards/:id/comments', needAuth, async (req: any, reply) => {
  if (!(await boardRole(req.uid, req.params.id))) return reply.code(403).send({ error: 'forbidden' });
  const { rows } = await pool.query(
    `SELECT c.id, c.object_id, c.parent_id, c.body, c.resolved, c.created_at, c.author_id, u.name AS author_name
       FROM comments c JOIN users u ON u.id=c.author_id WHERE c.board_id=$1 ORDER BY c.created_at`,
    [req.params.id],
  );
  return { comments: rows };
});

app.post('/api/boards/:id/comments', needAuth, async (req: any, reply) => {
  const role = await boardRole(req.uid, req.params.id);
  if (!atLeast(role, 'commenter')) return reply.code(403).send({ error: 'commenter role required' });
  const body = String(req.body?.body ?? '').trim();
  const objectId = String(req.body?.object_id ?? '');
  if (!body || body.length > 2000 || !objectId) return reply.code(400).send({ error: 'body (1-2000 chars) and object_id required' });
  let parent: string | null = null;
  if (req.body?.parent_id) {
    const p = await pool.query('SELECT id, object_id FROM comments WHERE id=$1 AND board_id=$2', [req.body.parent_id, req.params.id]);
    if (!p.rows[0] || p.rows[0].object_id !== objectId) return reply.code(400).send({ error: 'bad parent' });
    parent = p.rows[0].id;
  }
  const { rows } = await pool.query(
    'INSERT INTO comments(board_id,object_id,parent_id,author_id,body) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at',
    [req.params.id, objectId, parent, req.uid, body],
  );
  const me = (await pool.query('SELECT name FROM users WHERE id=$1', [req.uid])).rows[0];

  // mentions: only people who can actually see this board may be notified
  const wanted: string[] = Array.isArray(req.body?.mentions) ? req.body.mentions.filter((x: unknown) => typeof x === 'string') : [];
  const mentioned = new Set<string>();
  for (const uid of wanted) if (uid !== req.uid && (await boardRole(uid, req.params.id))) mentioned.add(uid);
  // everyone already in this thread gets a "reply" notification (unless they were mentioned)
  const thread = await pool.query(
    'SELECT DISTINCT author_id FROM comments WHERE board_id=$1 AND object_id=$2 AND author_id<>$3',
    [req.params.id, objectId, req.uid],
  );
  const payload = JSON.stringify({ comment_id: rows[0].id, object_id: objectId, by: me.name, snippet: snippet(body) });
  for (const uid of mentioned) await pool.query(`INSERT INTO notifications(user_id,board_id,kind,payload) VALUES ($1,$2,'mention',$3)`, [uid, req.params.id, payload]);
  for (const r of thread.rows) if (!mentioned.has(r.author_id)) await pool.query(`INSERT INTO notifications(user_id,board_id,kind,payload) VALUES ($1,$2,'reply',$3)`, [r.author_id, req.params.id, payload]);
  return reply.code(201).send({ id: rows[0].id, created_at: rows[0].created_at });
});

app.post('/api/comments/:cid/resolve', needAuth, async (req: any, reply) => {
  const c = (await pool.query('SELECT * FROM comments WHERE id=$1', [req.params.cid])).rows[0];
  if (!c) return reply.code(404).send({ error: 'not found' });
  const role = await boardRole(req.uid, c.board_id);
  if (!atLeast(role, 'commenter') || (c.author_id !== req.uid && !canEdit(role))) return reply.code(403).send({ error: 'only the author or an editor can resolve' });
  const resolved = req.body?.resolved !== false;
  await pool.query('UPDATE comments SET resolved=$2 WHERE id=$1', [c.id, resolved]);
  return { ok: true, resolved };
});

app.delete('/api/comments/:cid', needAuth, async (req: any, reply) => {
  const c = (await pool.query('SELECT * FROM comments WHERE id=$1', [req.params.cid])).rows[0];
  if (!c) return reply.code(404).send({ error: 'not found' });
  const role = await boardRole(req.uid, c.board_id);
  if (c.author_id !== req.uid && role !== 'owner') return reply.code(403).send({ error: 'only the author or the owner can delete' });
  await pool.query('DELETE FROM comments WHERE id=$1', [c.id]);
  return { ok: true };
});

app.get('/api/notifications', needAuth, async (req: Req) => {
  const { rows } = await pool.query(
    `SELECT n.id, n.board_id, n.kind, n.payload, n.read, n.created_at, b.name AS board_name
       FROM notifications n LEFT JOIN boards b ON b.id=n.board_id WHERE n.user_id=$1 ORDER BY n.created_at DESC LIMIT 30`,
    [req.uid],
  );
  return { notifications: rows, unread: rows.filter((r) => !r.read).length };
});

app.post('/api/notifications/read', needAuth, async (req: any) => {
  const ids: string[] | undefined = Array.isArray(req.body?.ids) ? req.body.ids : undefined;
  await pool.query(`UPDATE notifications SET read=true WHERE user_id=$1 ${ids ? 'AND id = ANY($2::uuid[])' : ''}`, ids ? [req.uid, ids] : [req.uid]);
  return { ok: true };
});

// ---------------------------------------------------------------- eval hook
if (config.enableEval) {
  app.post('/api/eval/session', async () => {
    const tag = randomBytes(4).toString('hex');
    const roles: Role[] = ['owner', 'editor', 'commenter', 'viewer'];
    const hash = await bcrypt.hash(randomBytes(8).toString('hex'), 4);
    const users: Record<string, string> = {};
    for (const r of roles) {
      const u = await pool.query('INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id', [`${r}-${tag}@eval.test`, `Eval ${r}`, hash]);
      users[r] = u.rows[0].id;
    }
    const ws = await pool.query('INSERT INTO workspaces(name,owner_id) VALUES ($1,$2) RETURNING id', [`Eval ${tag}`, users.owner]);
    const board = await pool.query('INSERT INTO boards(workspace_id,name,created_by) VALUES ($1,$2,$3) RETURNING id', [ws.rows[0].id, `Eval board ${tag}`, users.owner]);
    for (const r of roles) {
      await pool.query('INSERT INTO workspace_members VALUES ($1,$2,$3)', [ws.rows[0].id, users[r], r]);
      await pool.query('INSERT INTO board_members VALUES ($1,$2,$3)', [board.rows[0].id, users[r], r]);
    }
    return {
      board_id: board.rows[0].id,
      owner_token: signToken(users.owner),
      editor_token: signToken(users.editor),
      commenter_token: signToken(users.commenter),
      viewer_token: signToken(users.viewer),
    };
  });
}

app.get('/health', async () => ({ ok: true }));

await app.listen({ port: config.apiPort, host: '0.0.0.0' });
console.log(`api listening on ${config.apiPort}`);
