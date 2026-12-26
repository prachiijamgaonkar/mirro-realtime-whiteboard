# Architecture

```
 Browser (React canvas)                              AI provider (Claude or Gemini)
   │  HTTPS                                                    ▲
   ▼                                                           │
 nginx ──► static frontend                                     │
   │                                                           │
   ├─ /sync/*  (WebSocket) ───────────┐                        │
   ├─ /api/boards/:id/objects|versions│                        │
   │                                  ▼                        │
   │                      sync1 ◄──Redis pub/sub──► sync2      │
   │                      (Yjs docs in memory)                 │
   │                           │ append updates / snapshots    │
   │                           ▼                               │
   └─ /api/*  ──► api ──► Postgres ◄── worker ─────────────────┘
                   │                     ▲
                   └── BullMQ queue (Redis) ┘   worker reads boards from sync over HTTP
```

| Service | Responsibility |
|---|---|
| `frontend` | Canvas rendering, tools, per-user undo, Yjs provider (reconnect + offline), UI |
| `backend/sync` | One in-memory `Y.Doc` per open board, WebSocket protocol, role enforcement on writes, persistence, version history, object REST hooks, internal endpoints for the worker |
| `backend/api` | Auth, workspaces, boards, roles, share links, comments, notifications, creating and polling AI jobs |
| `backend/worker` | Consumes AI jobs from BullMQ, calls the model, lays results out, hands them back |
| Postgres | Users, boards, roles, comments, jobs, and the board's updates and snapshots |
| Redis | Job queue, and fan-out of updates and cursors between sync instances |

## Data model

**Inside a board (the CRDT document).** `objects: Y.Map<objectId, Y.Map<field, value>>` with fields such as
`type, x, y, w, h, text, color, parent` (frame membership) and `from, to` (connectors). `aiBatches` records each AI edit.

**In Postgres** (`shared/src/schema.sql`):

```
users ─┬─< workspace_members >─ workspaces ─< boards ─┬─< board_members >─ users
       └─< auth_tokens                                ├─< board_updates    (append-only Yjs updates)
                                                      ├─< board_snapshots  (compact state, named versions)
                                                      ├─< comments         (on an object id; replies via parent_id)
                                                      ├─< notifications
                                                      └─< ai_jobs          (status, progress, result)
```

A person's role on a board comes from `workspace_members` and `board_members` (share links add the latter).

## 1. How the CRDT resolves a conflict

The board is a single Yjs document. `objects` is a `Y.Map<objectId, Y.Map<field, value>>`: every
object is its own nested map.

- **Different objects** never conflict. They are different keys.
- **Different fields of the same object** (one user moves it while another edits its text) both survive,
  because each field is a separate entry in the object's map. This is tested.
- **The same field set concurrently** (two users drag the same sticky): Yjs orders concurrent writes
  with a deterministic tie-break on the client id (the higher client id wins; checked in 200 randomised
  trials with updates merged in opposite orders: all converged), so every replica independently picks the
  *same* winner. There is no server arbitration and no round trip. Replicas converge regardless of the order
  updates arrive, because Yjs updates are commutative and idempotent.
- **Delete vs. edit:** removing the object's key removes its nested map; a concurrent field edit
  lands on a deleted map and is dropped. Delete wins.
- **Offline:** while disconnected the local `Y.Doc` keeps accepting edits. On reconnect the provider
  runs the sync handshake (state vector → missing updates in both directions), so offline edits and
  everything that happened meanwhile merge with no special code path. Tested.

Undo is per user: a `Y.UndoManager` tracks only transactions with this user's origin, so Ctrl+Z never
reverts somebody else's edit (tested against an edit made by another user over REST).

## 2. How snapshots and updates are stored

Postgres, two tables (`shared/src/schema.sql`):

- `board_updates(id, board_id, update bytea, created_at)`: every change the server applies is
  appended as one binary Yjs update. It is inserted **before** it is published to Redis.
- `board_snapshots(id, board_id, state bytea, up_to_update_id, kind, label, ...)`: `kind='compact'` is
  the full encoded document used to speed up loading; `kind='version'` is a user-visible named version.

**Loading** a board = latest `compact` snapshot, then replay `board_updates` newer than
`up_to_update_id`. A 2,000-object board loads in ~0.2–0.6 s end to end (measured on the production
build, localhost). On the live free-plan site it loaded in under 1 s (0.57–0.94 s, headless Chrome on one laptop).

On first open the browser downloads that state as one gzipped HTTP response (`GET /api/boards/:id/state`,
same role check), and the WebSocket handshake then exchanges only the difference. This matters behind
proxies that strip WebSocket compression (the Cloudflare tunnel does).

**Compaction:** after 200 updates, every 30 s for live boards, and when a board goes idle, the server
writes the current state as a new `compact` snapshot and deletes the updates it folded in. Only updates
older than 30 s are deleted. With several sync instances an update written by another instance may not
have reached this instance's copy yet, and deleting it would lose it. Because the snapshot is the full
state, replaying a few newer updates on top is harmless. Tested: counts drop, the rebuilt board equals
what clients see.

**Version history:** saving a version stores a snapshot with `kind='version'`. **Restore is itself a
normal CRDT edit:** the server diffs the live document against the snapshot and applies the difference in
one transaction, so every connected client sees it live. The pre-restore state is saved automatically,
so a restore can be reverted.

**Multiple instances:** each doc has a Redis channel. Instance B subscribes *before* reading Postgres and
A inserts *before* publishing, so an edit is always either in B's database read or arrives on its
subscription. A client's first WebSocket message can arrive while the server is still loading the board,
so it is queued and replayed (this was a real bug found by running the tests across two instances).

## 3. How the AI edit stays undoable for everyone

The AI never writes raw CRDT state. The worker produces a small declarative **op list**
(`shared/src/ops.ts`: create objects, update fields). One function, `applyAiOps`, applies it and runs in
two places:

1. **The requester's browser (normal path).** When the job is ready the browser claims it (an atomic
   `UPDATE ... WHERE status='ready'`, so exactly one claimer wins) and applies it as **one local
   transaction** with that user's undo origin. That makes it a single step in *their* `Y.UndoManager`:
   Ctrl+Z reverts the whole AI edit, and the undo is itself a CRDT edit that syncs to everyone.
2. **The server (fallback).** If the requester closed the tab, the worker claims the result 20 s later
   and applies it on the sync server with origin `ai`.

Either way the edit is an ordinary CRDT transaction: it syncs to all clients like any other edit.

**For everyone else:** `applyAiOps` also writes an `aiBatches` record into the document itself: the ids
it created and the previous value of every field it changed. Because that record is part of the CRDT,
every client sees it ("Recent AI edits") and **any editor can press Undo**: `undoAiBatch` deletes what
the batch created and restores what it changed, and leaves later edits by other people intact. The
`aiBatches` map is in the requester's UndoManager scope, so Ctrl+Z also removes the record.

Apply is idempotent (a batch id is applied once), and undo cannot run twice. All tested, including a peer
observing both the AI edit and its undo.

## Permissions

Roles are resolved on the server per request, never trusted from the client:

- REST: every object, version, comment and AI route checks the caller's role.
- WebSocket: the role is resolved at connect time; for viewers and commenters the server **drops**
  sync step 2 / update messages, so even a modified client cannot write. Awareness (cursors) is allowed.
- AI: editors run canvas-editing jobs; commenters may request the critique (it only writes comments).

## Performance

Rendering is a single `<canvas>` with viewport culling; text and shadows are skipped at low zoom.
Measured at 2,000 objects: ~0.3–5 ms per frame, ~0.6 ms while panning at 100%.

**Role changes on open sockets:** when a member is removed, a role changes or a board is deleted, the API
publishes a notice on Redis (`mirro:access`). Each sync server re-checks the affected connections at once and,
if access changed, stops accepting their writes and closes them (code 4003); the client reloads with the new
permissions. A re-check every 10 s is the backstop for a missed notice.

**Errors:** every HTTP error is `{ "error": "message" }` (`shared/src/errors.ts`); unexpected ones are logged on the server
and replaced by a generic message. In the browser, `api()` turns every failure into a readable `Error`; form
mistakes show under the form, other failures and successes are toasts, destructive actions ask first (`ui.tsx`).

**Limits:** 10 failed logins per email per 15 minutes, and 10 AI requests per user per minute (`AI_PER_MINUTE`), counted in Redis.

**Frontend layout:** `frontend/src/pages/` has one file per screen and panel, built with MUI components and one theme (`theme.ts`).
The canvas is not MUI: `engine.ts` draws it on an HTML canvas, and `provider.ts` syncs it. React only renders the controls around it.

**Email links:** password reset (1 hour) and address confirmation (2 days) use random single-use tokens; only their SHA-256 hash is stored.
Links are built from `PUBLIC_URL`, never from request headers. A password change ends every older session. Confirmation is a reminder and blocks nothing, so automated signups keep working. Without `SMTP_URL` these features are hidden.

**Read after write across instances:** the object REST hooks reply only after the change is in Postgres and published,
so the next request sees it even if it lands on the other sync instance.

## Trade-offs

| Choice | What it gives | What it costs |
|---|---|---|
| Yjs rather than a custom protocol | proven merging, offline support | the stored format is binary, not queryable by SQL |
| Whole board held in memory by each sync instance | fast reads and writes | memory grows with the number of open boards |
| Append updates, compact later | cheap writes, fast loads | a compaction step with a 30 s safety window |
| Own Canvas2D renderer | 2,000 objects stay smooth | text editing and hit-testing are our own code |
| AI returns a list of operations, our code does layout | undoable, predictable, survives bad model output | the model cannot control exact placement |
| Comments and notifications poll | simple | up to 4 s delay |
| Redis notice on access changes, plus a 10 s re-check | removed people are cut off at once | if a notice is missed, up to 10 s |
| Roles checked in Postgres on every request | changes apply at once | one extra query per request |

**Batched writes:** edits that arrive while a database write is running are merged into one update row and one Redis message.
