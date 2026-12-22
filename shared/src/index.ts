import pg from 'pg';
import jwt from 'jsonwebtoken';
import * as Y from 'yjs';

// ---------- config ----------
export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://localhost:5432/mirro',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret',
  enableEval: process.env.ENABLE_EVAL === '1',
  apiPort: Number(process.env.API_PORT ?? 4000),
  syncPort: Number(process.env.SYNC_PORT ?? 4001),
  syncInternalUrl: process.env.SYNC_INTERNAL_URL ?? `http://localhost:${process.env.SYNC_PORT ?? 4001}`,
  internalKey: process.env.INTERNAL_KEY ?? 'dev-internal-key',
};

// ---------- db ----------
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });

// ---------- roles ----------
export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';
const rank: Record<Role, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 };
export const atLeast = (role: Role | null | undefined, min: Role) => !!role && rank[role] >= rank[min];
export const canEdit = (r: Role | null | undefined) => atLeast(r, 'editor');
export const canComment = (r: Role | null | undefined) => atLeast(r, 'commenter');

/** Effective role of a user on a board: explicit board role, else workspace role. */
export async function boardRole(userId: string, boardId: string): Promise<Role | null> {
  const { rows } = await pool.query(
    `SELECT COALESCE(bm.role, wm.role) AS role
       FROM boards b
       LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = $1
       LEFT JOIN workspace_members wm ON wm.workspace_id = b.workspace_id AND wm.user_id = $1
      WHERE b.id = $2`,
    [userId, boardId],
  );
  return (rows[0]?.role as Role) ?? null;
}

// ---------- auth tokens ----------
export const signToken = (userId: string) => jwt.sign({ uid: userId }, config.jwtSecret, { expiresIn: '7d' });
/** The signed-in user for a session token, or null. Sessions older than the last password change are dead. */
export async function verifyToken(token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  let claim: { uid: string; iat: number };
  try {
    claim = jwt.verify(token, config.jwtSecret) as typeof claim;
  } catch {
    return null;
  }
  const { rowCount } = await pool.query(
    'SELECT 1 FROM users WHERE id=$1 AND (password_changed_at IS NULL OR password_changed_at <= to_timestamp($2))',
    [claim.uid, claim.iat],
  );
  return rowCount ? claim.uid : null;
}
export const bearer = (header?: string) => (header?.startsWith('Bearer ') ? header.slice(7) : null);

// ---------- board object model (shared by canvas, REST hooks and AI worker) ----------
// The board is one Y.Doc. `objects` is a Y.Map<id, Y.Map<field, value>>.
// Each object is its own Y.Map so concurrent edits to *different fields* of the same
// object both survive (field-level last-writer-wins), and edits to different objects never conflict.
export const OBJECT_TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];

export interface BoardObject {
  id: string;
  type: ObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
  from?: string; // connector: source object id
  to?: string; // connector: target object id
  parent?: string; // frame id this object belongs to
  [k: string]: unknown;
}

export const objectsMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('objects');

export function readObject(m: Y.Map<unknown>): BoardObject {
  return Object.fromEntries(m.entries()) as BoardObject;
}
export function listObjects(doc: Y.Doc): BoardObject[] {
  const out: BoardObject[] = [];
  objectsMap(doc).forEach((m) => out.push(readObject(m)));
  return out;
}

const NUMERIC = new Set(['x', 'y', 'w', 'h']);
export function writeObject(doc: Y.Doc, id: string, fields: Record<string, unknown>, origin: unknown = 'api') {
  doc.transact(() => {
    const map = objectsMap(doc);
    let m = map.get(id);
    if (!m) {
      m = new Y.Map();
      map.set(id, m);
      m.set('id', id);
    }
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'id' || v === undefined) continue;
      m.set(k, NUMERIC.has(k) ? Number(v) : v);
    }
  }, origin);
}
