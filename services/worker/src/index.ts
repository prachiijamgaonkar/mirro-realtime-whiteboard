import { pathToFileURL } from 'node:url';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { config, pool } from '@mirro/shared';
import { clusterNotes, drawDiagram, summarizeBoard, usingMock } from './llm.ts';
import { clusterOps, diagramOps, summaryOps, type Obj } from './layout.ts';

const H = { 'x-internal-key': config.internalKey, 'content-type': 'application/json' };
const progress = (id: string, pct: number, message: string, status = 'running') =>
  pool.query('UPDATE ai_jobs SET progress=$2, message=$3, status=$4 WHERE id=$1', [id, pct, message, status]);

async function boardObjects(boardId: string): Promise<Obj[]> {
  const r = await fetch(`${config.syncInternalUrl}/internal/boards/${boardId}/objects`, { headers: H });
  if (!r.ok) throw new Error(`sync service ${r.status}`);
  return ((await r.json()) as any).objects;
}

export async function runJob(jobId: string) {
  const { rows } = await pool.query('SELECT * FROM ai_jobs WHERE id=$1', [jobId]);
  const job = rows[0];
  if (!job || job.status === 'applied') return;
  const input = job.input ?? {};
  await progress(jobId, 10, 'Reading the board…');
  const objs = await boardObjects(job.board_id);
  let ops;
  if (job.kind === 'cluster') {
    const notes = objs.filter((o) => o.type === 'sticky' && (input.ids ?? []).includes(o.id));
    if (notes.length < 2) throw new Error('need at least 2 sticky notes still on the board');
    await progress(jobId, 30, `Grouping ${notes.length} notes${usingMock() ? ' (offline heuristic)' : ''}…`);
    const themes = await clusterNotes(notes.map((n) => ({ id: n.id, text: n.text ?? '' })));
    await progress(jobId, 75, 'Arranging themes on the canvas…');
    ops = clusterOps(notes, themes);
  } else if (job.kind === 'diagram') {
    await progress(jobId, 30, `Designing diagram${usingMock() ? ' (offline heuristic)' : ''}…`);
    const d = await drawDiagram(String(input.prompt));
    await progress(jobId, 75, 'Laying out shapes and connectors…');
    const shapes = objs.filter((o) => o.type !== 'connector');
    // land in free space below existing content; fall back to the user's viewport on an empty board
    const anchor = shapes.length ? { x: Math.min(...shapes.map((o) => o.x)), y: Math.max(...shapes.map((o) => o.y + o.h)) + 120 } : (input.anchor ?? { x: 0, y: 0 });
    ops = diagramOps(d, anchor);
  } else if (job.kind === 'summary') {
    await progress(jobId, 30, `Summarising${usingMock() ? ' (offline heuristic)' : ''}…`);
    const items = objs.filter((o) => o.type !== 'connector' && (o.text ?? '').trim()).map((o) => ({ type: o.type, text: o.text! }));
    if (!items.length) throw new Error('the board has no text to summarise');
    const s = await summarizeBoard(items);
    await progress(jobId, 75, 'Writing the result to the board…');
    ops = summaryOps(s.summary, s.actions, objs.filter((o) => o.type !== 'connector'));
  } else throw new Error(`unsupported kind ${job.kind}`);
  await pool.query(`UPDATE ai_jobs SET status='ready', progress=100, message=$2, result=$3, ready_at=now() WHERE id=$1`, [jobId, ops.label, JSON.stringify({ ops })]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const w = new Worker('ai', async (j) => runJob(j.data.jobId), { connection: new Redis(config.redisUrl, { maxRetriesPerRequest: null }), concurrency: 4 });
  w.on('failed', async (j, e) => {
    console.error('job failed', j?.data, e.message);
    if (j && j.attemptsMade >= (j.opts.attempts ?? 1)) await progress(j.data.jobId, 0, e.message, 'failed');
  });

  // Fallback: if the requester's browser never claimed a ready result, apply it server-side.
  setInterval(async () => {
    const { rows } = await pool.query(
      `UPDATE ai_jobs SET status='applied', applied_by='server' WHERE status='ready' AND ready_at < now() - interval '20 seconds' RETURNING id, board_id, user_id, result`,
    );
    for (const j of rows) {
      const u = (await pool.query('SELECT id,name FROM users WHERE id=$1', [j.user_id])).rows[0];
      const r = await fetch(`${config.syncInternalUrl}/internal/boards/${j.board_id}/apply-ops`, { method: 'POST', headers: H, body: JSON.stringify({ jobId: j.id, ops: j.result.ops, by: u }) });
      if (!r.ok) await pool.query(`UPDATE ai_jobs SET status='ready', applied_by=NULL WHERE id=$1`, [j.id]); // retry next tick
    }
  }, 5000);
  console.log(`ai worker running (${usingMock() ? 'offline heuristic mode: no ANTHROPIC_API_KEY' : 'model ' + (process.env.AI_MODEL ?? 'claude-sonnet-5-5')})`);
}
