# Mirro

A realtime collaborative whiteboard with an AI facilitator. Many people edit one infinite canvas at the
same time without conflicts, offline edits merge cleanly, and an AI facilitator clusters sticky notes,
turns text into diagrams, summarises the board and reviews system designs.

- **Realtime:** Yjs CRDT over WebSockets, live cursors, reconnect and offline merge, sync across instances over Redis.
- **Canvas:** infinite pan/zoom, stickies, shapes, text, connectors, frames, per-user undo/redo, export (PNG/SVG/PDF), templates.
- **Teams:** accounts, workspaces, owner/editor/commenter/viewer roles enforced on the server, share links.
- **History:** snapshot compaction, named versions, restore.
- **Comments:** threads, @mentions, resolve, notifications.
- **AI:** cluster, text to diagram, summary (async, undoable CRDT edits), critique (leaves comments). Voice to sticky notes.

**Live demo:** https://mirro-ke6z.onrender.com (test logins below). It runs on a free plan with one sync
instance, so it can be slow under heavy load.

Docs: [architecture](ARCHITECTURE.md) · [deployment guide](docs/deployment.md).

## Layout

```
frontend/          React + Vite app: MUI screens (src/pages), canvas engine, Yjs provider
backend/api/       auth, workspaces, boards, roles, share links, comments, notifications, AI job API
backend/sync/      realtime sync server (Yjs), persistence, object REST hooks, version history
backend/worker/    async AI worker (BullMQ): LLM calls, layout, result delivery
shared/            schema.sql, roles, auth tokens, board object model, AI edit applier (ops.ts)
deploy/            Dockerfiles, nginx config, env template
docs/              deployment guide
docker-compose.yml full stack: postgres, redis, api, 2x sync, worker, nginx + built frontend
```

## Run locally (development)

Needs Node 22+, Postgres and Redis.

```bash
createdb mirro
cp .env.example .env          # defaults work for a local Postgres/Redis
npm install
npm run migrate
npm run dev:all               # api :4000, sync :4001, worker, web :5173
```

Open http://localhost:5173. The AI worker uses Claude (`ANTHROPIC_API_KEY`), or else Gemini (`GEMINI_API_KEY`, free tier).
With neither key it runs an offline keyword heuristic
(it says so in the progress message); set the key in `.env` to use the real model.

## Run the full stack with Docker (what production runs)

```bash
cp deploy/prod.env.example deploy/prod.env     # set JWT_SECRET, INTERNAL_KEY, POSTGRES_PASSWORD, and a model key
docker compose --env-file deploy/prod.env up -d --build
```

nginx on `WEB_PORT` (default 80) serves the frontend and routes `/sync/*` and the object/version
REST endpoints to the two sync instances, and everything else under `/api` to the API.

## Deploy on Render (free) with Neon

`render.yaml` creates one web service (nginx, API, sync and worker in one container, `deploy/Dockerfile.render`) and a
Key Value store for Redis. Create a Postgres project on [Neon](https://neon.com), then in Render choose **New → Blueprint**,
pick this repository, and paste the Neon connection string and a `GEMINI_API_KEY` when asked.

The free instance has very little processor, so it runs one sync server (`SYNC_INSTANCES=2` for two; `docker-compose.yml`
always runs two) and sleeps after 15 idle minutes unless something requests `/health`.

## Deploy to a server

`sudo bash deploy/setup-server.sh [domain]` on a fresh Ubuntu VPS. Full guide: [docs/deployment.md](docs/deployment.md).

## Evaluation test hooks

Enabled only when `ENABLE_EVAL=1`.

| Endpoint | Purpose |
|---|---|
| `POST /api/eval/session` | new board with four users: `{board_id, owner_token, editor_token, commenter_token, viewer_token}` |
| `GET /api/boards/{id}/objects` | `{"objects": [{id,type,x,y,w,h,text,...}]}` (any role) |
| `POST /api/boards/{id}/objects` | create (`type`: sticky, rect, ellipse, text, connector, frame); returns `{id}` (editor+) |
| `PATCH /api/boards/{id}/objects/{oid}` | update fields (editor+) |

Send `Authorization: Bearer <token>`. These go through the same in-memory Yjs document the browsers are
connected to, so every open browser sees the change live. Viewer and commenter writes return 403.

## Tests

```bash
npm test      # needs the api, sync and worker running (npm run dev:all, or the docker stack)
```

| Suite | What it proves |
|---|---|
| `backend/sync` | stress: 12 editors + REST writers + clients dropping offline, nothing lost and all converge (also across 2 sync instances); 6 concurrent editors lose no edits; different fields of one object both survive; roles enforced on REST and WebSocket; offline edits merge; version save/restore; snapshot compaction and exact restore |
| `backend/worker` | AI edit applies once, undo restores the exact prior state for any user, requester's `Y.UndoManager` undoes it in one step and syncs to a peer, server fallback applies it if the requester left, role checks, critique comments |
| `backend/api` | comment permissions, mention and reply notifications, resolve/delete rules, error format, board rename/delete, rate limits, password reset and email confirmation |

The sync suite can also be pointed at the docker stack (two sync instances behind nginx):
`API_URL=http://localhost:8080 SYNC_URL=http://localhost:8080 npx tsx --test backend/sync/test/sync.test.ts`

## Test logins

Created by `node scripts/seed-demo.mjs <app URL>`. All share one workspace with a sample board.
Password for all: `Mirro-demo-2026`

| Email | Role |
|---|---|
| `owner@demo.mirro` | owner |
| `editor@demo.mirro` | editor |
| `commenter@demo.mirro` | commenter |
| `viewer@demo.mirro` | viewer |

## Feature status

| Requirement | Status |
|---|---|
| M1 auth, workspaces, roles enforced on the server, share links | done |
| M2 infinite canvas, shapes, stickies, text, connectors, frames, per-user undo/redo | done |
| M3 CRDT sync, live cursors, concurrent editors, reconnect and offline merge | done |
| M4 snapshot compaction, version history and restore, 2,000-object load under 2 s | done (2,000 objects loaded in under 1 s on the live site, from one laptop) |
| M5 comments, mentions, notifications | done |
| M6 AI clustering, text to diagram, summary with action items; async, synced, undoable | done |
| G1 export PNG/SVG/PDF, templates | done |
| G2 smooth panning at 2,000 objects | done |
| Bonus: voice to sticky notes, AI design critique, 2 sync instances over Redis | done (2 instances run in the Docker setup; the live site runs 1) |
| Extra: password reset, email confirmation, pinch-to-zoom | done; email needs `SMTP_URL`, pinch only tested with simulated touches |

## AI usage log

**In the product:** Gemini or Claude does clustering, diagrams, summaries and design critique. It returns structured
data only; placement, undo and permissions are ordinary code.

**In building it:** the code was written with Claude Code (an AI coding agent), directed and tried out by me.

| Date | AI helped with | What I did and how it was checked |
|---|---|---|
| 21 Dec | sync server, API, canvas, AI worker, comments, export, restructure, Docker | chose the split into frontend, backend and shared folders; automated sync, worker and API tests |
| 22 Dec | deployment scripts, Gemini support, roles UI, error handling, move to MUI, password reset, pinch-to-zoom, templates | asked for a component library, standard errors and popups, and a fuller home page; screens checked in a browser |
| 23 Dec | read-after-write fix across the two sync instances, template timing fix | checked voice notes with a real microphone; end-to-end run of roles, share links, versions, AI and 2,000 objects |
| 25 Dec | Render deployment, email setup, disconnecting removed members, home page header and logout menu, phone layout, voice language, cursor labels, AI diagram layout | checked on the live site: email delivery, voice notes, two windows side by side, exported files, AI features |
| 26 Dec | checking the documents against the code and the live setup | removing a member closed their open connection at once (local servers) |

## Known limitations

- Comments and notifications refresh by polling (3–4 s), not push.
- Voice input uses the browser's SpeechRecognition (Chrome, Edge, Safari); it is not available in Firefox.
- Deleting an object while someone edits one of its fields: the delete wins (the field edit lands on a removed object).
- Comment threads are not part of version history; restoring a version restores canvas objects only.
