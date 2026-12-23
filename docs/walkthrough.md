# Walkthrough prep

A 20-minute code walkthrough. Know these files; every answer points at real code. Read
[ARCHITECTURE.md](../ARCHITECTURE.md) first: it is the long-form answer to the three guaranteed questions.

## The map (what to open, in order)

| # | File | One-line purpose |
|---|---|---|
| 1 | `shared/src/index.ts` | roles (`atLeast`, `boardRole`), tokens, and the object model: each object is its own `Y.Map` |
| 2 | `backend/sync/src/index.ts` | WebSocket protocol, role enforcement on writes, object REST hooks, version restore |
| 3 | `backend/sync/src/docs.ts` | load, persist (insert then publish), compaction, Redis fan-out |
| 4 | `frontend/src/provider.ts` | client side of the protocol; reconnect and offline merge |
| 5 | `frontend/src/engine.ts` | canvas rendering, hit-testing, tools, per-user `Y.UndoManager` |
| 6 | `shared/src/ops.ts` | AI edits: `applyAiOps` and `undoAiBatch` |
| 7 | `backend/worker/src/index.ts`, `layout.ts`, `llm.ts` | job pipeline, deterministic layouts, structured model calls |
| 8 | `backend/api/src/index.ts` | auth, roles, comments, notifications, AI job routes |

## The three guaranteed questions (30-second answers)

**How does the CRDT resolve a conflict?** Yjs. The board is `objects: Y.Map<id, Y.Map<field,value>>`.
Different objects or different fields never conflict. The same field written concurrently is decided by a
deterministic tie-break on client id (higher wins), so every replica picks the same winner with no server
arbitration. Delete beats a concurrent edit. Updates are commutative and idempotent, so order of arrival
doesn't matter. Offline edits merge through the normal sync handshake. *(Show: `docs.ts` / `engine.ts`
`create`/`set`; test "concurrent edits to different fields...".)*

**How are snapshots and updates stored?** Two Postgres tables: `board_updates` (append-only binary Yjs
updates) and `board_snapshots` (`compact` = full state, `version` = named version). Load = newest compact
snapshot + newer updates. Compaction folds updates older than 30 s into a snapshot and deletes them
(30 s because other sync instances may still be delivering recent ones). Restore is a diff applied as a
normal CRDT edit. *(Show: `docs.ts` `load` and `compact`; `persistence.test.ts`.)*

**How does the AI edit stay undoable for everyone?** The worker returns declarative ops, not CRDT state.
`applyAiOps` applies them as one transaction. In the requester's browser that transaction uses the user's
undo origin, so Ctrl+Z reverts it in one step. It also writes an `aiBatches` record (ids created, old field
values) into the doc, so any editor can press Undo (`undoAiBatch`), which leaves later edits by others
intact. If the requester left, the server applies it after 20 s; an atomic claim makes it happen once.
*(Show: `ops.ts`; `ai.test.ts`.)*

## Other likely questions

**Where are roles enforced?** Server-side only: REST handlers call `boardRole`; on the WebSocket the role is
resolved at connect, and for viewers/commenters `sync step 2 / update` messages are dropped in
`backend/sync/src/index.ts`. The UI only hides buttons. *(Test: "roles are enforced...", viewer writes over
websocket are dropped.)*

**Why a separate sync service and API?** Different scaling and failure profiles: the sync service holds
live in-memory documents and long-lived sockets; the API is stateless request/response. The brief also
asks for it. Object REST hooks live in sync because they must mutate the same in-memory doc.

**How does it scale past one sync server?** Each board has a Redis channel; every instance publishes the
updates it persists and applies those it receives. nginx can send a board's clients to any instance.
Correctness rule: insert into Postgres **before** publishing, and subscribe **before** reading Postgres on
load. *(Show: comment above `load` in `docs.ts`; the early-message queue in `onConnection`.)*

**What was the hardest bug?** Running the sync tests through nginx across two instances exposed that a
client's first message could arrive while the server was still loading the board, and was dropped, so that
client never saw existing objects. Fixed by attaching the handler first and queueing messages.

**What else broke?** Creating an object over REST and reading it at once sometimes returned old data (about 3 in
200): the reply went out before the change was saved and published to the other sync instance. Fixed by awaiting
the write before replying (`backend/sync/src/index.ts`); 0 in 200 afterwards.

**How is 2,000-object performance achieved?** One `<canvas>`, viewport culling, text/shadows skipped at low
zoom, a cached sorted object list rebuilt only when the doc changes. ~0.3–5 ms per frame; a cold load of a
2,000-object board is ~0.2–0.6 s (localhost, production build).

**Why does comment/notification delivery poll?** Simplicity: comments are low volume and not part of the
CRDT. Trade-off: up to 4 s delay. Improvement: push via the existing Redis/WebSocket path.

**What if the model returns garbage?** Structured output through a forced tool call; the layout code is
deterministic and defensive (unknown ids dropped, every note kept, cycles tolerated in diagram layout), and
failed jobs surface a message instead of hanging. *(Tests: clustering keeps every note; empty board fails
clearly.)*

**What would you improve with more time?** Push-based comments; per-object z-order editing UI; image
objects; presence-aware locking hints; end-to-end browser tests (Playwright).

## Demo script (≈5 min)

1. Two browsers, two users, one board: drag, type, watch cursors move.
2. Drop one browser offline (DevTools → Offline), edit in both, go online: both edits merge.
3. Select stickies → **Group into themes** → **Ctrl+Z** → everything reverts; peer sees it.
4. Text to diagram: "draw the architecture of a URL shortener" → **Review design** → comments appear.
5. History → save a version, wreck the board, **Restore**.
6. Share link as viewer: shows read-only, server rejects writes.
