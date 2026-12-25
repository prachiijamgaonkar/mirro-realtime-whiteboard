import type { AiOps, AiCreate, AiUpdate } from '@mirro/shared/ops';

export interface Obj { id: string; type: string; x: number; y: number; w: number; h: number; text?: string }
export interface Theme { label: string; note_ids: string[] }
export interface Diagram { nodes: { id: string; label: string; shape?: 'rect' | 'ellipse' }[]; edges: { from: string; to: string; label?: string }[] }

const bbox = (os: Obj[]) => ({
  x1: Math.min(...os.map((o) => o.x)), y1: Math.min(...os.map((o) => o.y)),
  x2: Math.max(...os.map((o) => o.x + o.w)), y2: Math.max(...os.map((o) => o.y + o.h)),
});

/** Themes -> one labelled frame per theme with its notes tidied into a grid inside it. */
export function clusterOps(notes: Obj[], themes: Theme[]): AiOps {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const groups = themes
    .map((t) => ({ label: t.label.trim() || 'Theme', ids: t.note_ids.filter((i) => byId.has(i) && !seen.has(i) && seen.add(i)) }))
    .filter((g) => g.ids.length);
  const rest = notes.filter((n) => !seen.has(n.id)).map((n) => n.id); // never drop a note
  if (rest.length) groups.push({ label: 'Other', ids: rest });

  const b = bbox(notes);
  const GAP = 20, PAD = 24, TITLE = 16, FGAP = 60, MAXROW = 2800;
  const create: AiCreate[] = [], update: AiUpdate[] = [];
  let cx = b.x1, cy = b.y2 + 120, rowH = 0;
  groups.forEach((g, gi) => {
    const items = g.ids.map((i) => byId.get(i)!);
    const cols = Math.min(3, Math.ceil(Math.sqrt(items.length)));
    const cw = Math.max(...items.map((o) => o.w)), ch = Math.max(...items.map((o) => o.h));
    const rows = Math.ceil(items.length / cols);
    const fw = PAD * 2 + cols * cw + (cols - 1) * GAP, fh = PAD * 2 + TITLE + rows * ch + (rows - 1) * GAP;
    if (cx > b.x1 && cx + fw > b.x1 + MAXROW) { cx = b.x1; cy += rowH + FGAP + 30; rowH = 0; }
    const tid = `f${gi}`;
    create.push({ tempId: tid, type: 'frame', x: cx, y: cy, w: fw, h: fh, text: g.label });
    items.forEach((o, k) => update.push({ id: o.id, fields: { x: cx + PAD + (k % cols) * (cw + GAP), y: cy + PAD + TITLE + Math.floor(k / cols) * (ch + GAP), parent: tid } }));
    cx += fw + FGAP; rowH = Math.max(rowH, fh);
  });
  return { kind: 'cluster', label: `Clustered ${notes.length} notes into ${groups.length} themes`, create, update };
}

/** Pick a row for each box so that no connector runs through another box. */
function placeRows(ids: string[], rank: Map<string, number>, edges: { from: string; to: string }[], stretch: number, bw: number, bh: number) {
  const row = new Map<string, number>();
  const used = new Map<number, number>();
  for (const id of ids) { const r = rank.get(id)!; row.set(id, used.get(r) ?? 0); used.set(r, (used.get(r) ?? 0) + 1); }
  // does the segment between two box centres pass through the box of a third?
  const hits = (e: { from: string; to: string }, id: string) => {
    if (id === e.from || id === e.to) return false;
    const x0 = rank.get(e.from)!, y0 = row.get(e.from)!, dx = rank.get(e.to)! - x0, dy = row.get(e.to)! - y0;
    let lo = 0, hi = 1;
    for (const [p, d, c, half] of [[x0, dx, rank.get(id)!, bw / 2], [y0, dy, row.get(id)!, bh / 2]]) {
      if (!d) { if (Math.abs(p - c) >= half) return false; continue; }
      const t1 = (c - half - p) / d, t2 = (c + half - p) / d;
      lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
    }
    return lo < hi;
  };
  const cost = () => {
    let total = 0;
    for (const e of edges) {
      for (const id of ids) if (hits(e, id)) total += 1000;
      total += Math.hypot((rank.get(e.to)! - rank.get(e.from)!) * stretch, row.get(e.to)! - row.get(e.from)!);
    }
    return total;
  };
  for (let pass = 0; pass < 6; pass++) {
    for (const id of ids) {
      let best = row.get(id)!, bestCost = cost();
      for (const slot of [0, 1, -1, 2, -2, 3, -3]) {
        if (ids.some((o) => o !== id && rank.get(o) === rank.get(id) && row.get(o) === slot)) continue;
        row.set(id, slot);
        const c = cost();
        if (c < bestCost) { best = slot; bestCost = c; }
      }
      row.set(id, best);
    }
  }
  return row;
}

/** Nodes/edges -> layered left-to-right layout with connectors. */
export function diagramOps(d: Diagram, anchor: { x: number; y: number }): AiOps {
  const ids = new Set(d.nodes.map((n) => n.id));
  const edges = d.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  // loop edges ("back to login") must not push columns further right, so rank without them
  const open = new Set<string>(), done = new Set<string>(), loops = new Set<object>();
  const walk = (id: string) => {
    open.add(id);
    for (const e of edges) if (e.from === id) { if (open.has(e.to)) loops.add(e); else if (!done.has(e.to)) walk(e.to); }
    open.delete(id); done.add(id);
  };
  for (const n of d.nodes) if (!done.has(n.id)) walk(n.id);
  const rank = new Map(d.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < d.nodes.length; pass++) { // longest-path ranking
    for (const e of edges) if (!loops.has(e)) rank.set(e.to, Math.max(rank.get(e.to)!, rank.get(e.from)! + 1));
  }
  const W = 200, H = 80, GX = 130, GY = 60;
  const row = placeRows(d.nodes.map((n) => n.id), rank, edges, (W + GX) / (H + GY), W / (W + GX), H / (H + GY));
  const top = Math.min(...row.values());
  const create: AiCreate[] = d.nodes.map((n) => ({ tempId: n.id, type: n.shape === 'ellipse' ? 'ellipse' : 'rect', x: anchor.x + rank.get(n.id)! * (W + GX), y: anchor.y + (row.get(n.id)! - top) * (H + GY), w: W, h: H, text: n.label, color: '#e8eaff' }));
  for (const [i, e] of edges.entries()) create.push({ tempId: `e${i}`, type: 'connector', x: 0, y: 0, w: 0, h: 0, from: e.from, to: e.to, text: e.label ?? '' });
  return { kind: 'diagram', label: `Diagram: ${d.nodes.length} nodes, ${edges.length} connections`, create, update: [] };
}

/** Summary + action items -> a frame placed to the right of the existing content. */
export function summaryOps(summary: string, actions: string[], all: Obj[]): AiOps {
  const b = all.length ? bbox(all) : { x1: 0, y1: 0, x2: 0, y2: 0 };
  const ox = b.x2 + 140, oy = b.y1, PAD = 24, FW = 800;
  const sh = Math.max(120, Math.ceil(summary.length / 80) * 21 + 40);
  const create: AiCreate[] = [{ tempId: 'sum', type: 'sticky', x: ox + PAD, y: oy + PAD + 16, w: FW - PAD * 2, h: sh, text: summary, color: '#c9f0ff' }];
  const cols = 3, cw = (FW - PAD * 2 - 20 * (cols - 1)) / cols, ch = 130;
  actions.forEach((a, i) => create.push({ tempId: `a${i}`, type: 'sticky', x: ox + PAD + (i % cols) * (cw + 20), y: oy + PAD + 16 + sh + 40 + Math.floor(i / cols) * (ch + 20), w: cw, h: ch, text: `☐ ${a}`, color: '#d4f7c5' }));
  const rows = Math.ceil(actions.length / cols);
  const fh = PAD * 2 + 16 + sh + (actions.length ? 40 + rows * ch + (rows - 1) * 20 : 0);
  create.unshift({ tempId: 'frame', type: 'frame', x: ox, y: oy, w: FW, h: fh, text: 'Board summary & action items' });
  create.forEach((c) => { if (c.tempId !== 'frame') c.parent = 'frame'; });
  return { kind: 'summary', label: `Summary with ${actions.length} action items`, create, update: [] };
}
