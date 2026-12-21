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

/** Nodes/edges -> layered left-to-right layout with connectors. */
export function diagramOps(d: Diagram, anchor: { x: number; y: number }): AiOps {
  const ids = new Set(d.nodes.map((n) => n.id));
  const edges = d.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const rank = new Map(d.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < d.nodes.length; pass++) { // longest-path ranking; bounded passes tolerate cycles
    let changed = false;
    for (const e of edges) if (rank.get(e.to)! < rank.get(e.from)! + 1 && rank.get(e.from)! < d.nodes.length) { rank.set(e.to, rank.get(e.from)! + 1); changed = true; }
    if (!changed) break;
  }
  const layers = new Map<number, string[]>();
  for (const n of d.nodes) layers.set(rank.get(n.id)!, [...(layers.get(rank.get(n.id)!) ?? []), n.id]);
  const W = 200, H = 80, GX = 130, GY = 50;
  const tallest = Math.max(...[...layers.values()].map((l) => l.length));
  const create: AiCreate[] = [];
  for (const [r, list] of layers) {
    const colH = list.length * H + (list.length - 1) * GY, full = tallest * H + (tallest - 1) * GY;
    list.forEach((id, i) => {
      const n = d.nodes.find((x) => x.id === id)!;
      create.push({ tempId: id, type: n.shape === 'ellipse' ? 'ellipse' : 'rect', x: anchor.x + r * (W + GX), y: anchor.y + (full - colH) / 2 + i * (H + GY), w: W, h: H, text: n.label, color: '#e8eaff' });
    });
  }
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
