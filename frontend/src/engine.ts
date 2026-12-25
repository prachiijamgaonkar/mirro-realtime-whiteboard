import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import { Provider, type Status } from './provider';
import { applyAiOps, undoAiBatch, aiBatchesMap, type AiOps, type AiBatch } from '@mirro/shared/ops';

export type Tool = 'select' | 'hand' | 'sticky' | 'rect' | 'ellipse' | 'text' | 'connector' | 'frame';
export interface Obj {
  id: string; type: 'sticky' | 'rect' | 'ellipse' | 'text' | 'connector' | 'frame';
  x: number; y: number; w: number; h: number; text: string;
  color?: string; from?: string; to?: string; parent?: string; z?: number; [k: string]: any;
}
export interface Peer { clientId: number; name: string; color: string; x?: number; y?: number }

const LOCAL = 'local-user'; // transaction origin tracked by this user's UndoManager
const STICKY_COLORS = ['#fff3a3', '#ffc9de', '#c9f0ff', '#d4f7c5', '#ffd9a8', '#e4d4ff'];
const DEFAULTS: Record<string, [number, number]> = { sticky: [180, 180], rect: [200, 120], ellipse: [200, 120], text: [200, 40], frame: [480, 320] };
const MIN = 24;

type Handle = 'nw' | 'ne' | 'sw' | 'se';
type Drag =
  | { k: 'pan'; sx: number; sy: number; ox: number; oy: number }
  | { k: 'move'; wx: number; wy: number; start: Map<string, [number, number]> }
  | { k: 'resize'; id: string; handle: Handle; ax: number; ay: number }
  | { k: 'marquee'; wx: number; wy: number; additive: boolean }
  | { k: 'draw'; id: string; wx: number; wy: number }
  | { k: 'connect'; from: string; wx: number; wy: number };

export class Engine {
  doc = new Y.Doc();
  awareness = new awarenessProtocol.Awareness(this.doc);
  provider: Provider;
  objects = this.doc.getMap<Y.Map<any>>('objects');
  aiBatches = aiBatchesMap(this.doc);
  // the aiBatches record is in scope too, so Ctrl+Z on an AI edit also removes its record
  undo = new Y.UndoManager([this.objects, this.aiBatches], { trackedOrigins: new Set([LOCAL]), captureTimeout: 600 });

  // view
  zoom = 1; px = 0; py = 0;
  tool: Tool = 'select';
  selection = new Set<string>();
  editable = true;
  user = { name: 'Guest', color: '#6366f1' };

  // callbacks to React
  onChange: () => void = () => {};
  onStatus: (s: Status) => void = () => {};
  onTool: (t: Tool) => void = () => {};
  onPeers: (p: Peer[]) => void = () => {};
  onViewport: () => void = () => {};
  onOpenComments: (id: string) => void = () => {};
  commentCounts = new Map<string, number>(); // open (unresolved) comments per object id, filled by the UI

  private list: Obj[] = [];
  private byId = new Map<string, Obj>();
  private dirtyObjs = true;
  private raf = 0;
  private needsDraw = true;
  private drag: Drag | null = null;
  private touches = new Map<number, [number, number]>(); // fingers on the canvas, in screen coordinates
  private pinching = false;
  private stackAtDown = 0;
  private ctx: CanvasRenderingContext2D;
  private cursor = { x: 0, y: 0, sx: 0, sy: 0 };
  private marquee: [number, number, number, number] | null = null;
  private connectPreview: [number, number] | null = null;
  private spaceDown = false;
  private editor: HTMLTextAreaElement | null = null;
  private dpr = window.devicePixelRatio || 1;
  private ro: ResizeObserver;
  private cleanup: Array<() => void> = [];
  stats = { visible: 0, total: 0, ms: 0 };
  /** ms from engine creation until the first full sync from the server (load-time metric). */
  loadMs: number | null = null;
  /** ms since navigation start when the board first became fully loaded (what a user perceives). */
  readyAtMs: number | null = null;
  private t0 = performance.now();

  constructor(private canvas: HTMLCanvasElement, private host: HTMLElement, boardId: string, token: string, user: { name: string; color: string }) {
    this.user = user;
    this.ctx = canvas.getContext('2d')!;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.provider = new Provider(() => `${proto}://${location.host}/sync/${boardId}?token=${encodeURIComponent(token)}`, this.doc, this.awareness, async () => {
      const r = await fetch(`/api/boards/${boardId}/state`, { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    });
    this.provider.onStatus = (s) => this.onStatus(s);
    this.provider.onSynced = () => { if (this.loadMs == null) { this.refresh(); this.loadMs = Math.round(performance.now() - this.t0); this.readyAtMs = Math.round(performance.now()); } };
    this.awareness.setLocalStateField('user', user);

    this.objects.observeDeep(() => { this.dirtyObjs = true; this.refresh(); this.invalidate(); this.onChange(); });
    this.aiBatches.observe(() => this.onChange());
    this.awareness.on('change', () => { this.invalidate(); this.onPeers(this.peers()); });

    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, ev: string, fn: (e: any) => void, opts?: any) => {
      el.addEventListener(ev, fn, opts);
      this.cleanup.push(() => el.removeEventListener(ev, fn, opts));
    };
    on(canvas, 'pointerdown', this.onDown);
    on(window, 'pointermove', this.onMove);
    on(window, 'pointerup', this.onUp);
    on(window, 'pointercancel', this.onUp);
    on(canvas, 'wheel', this.onWheel, { passive: false });
    on(canvas, 'dblclick', this.onDbl);
    on(window, 'keydown', this.onKey);
    on(window, 'keyup', (e: KeyboardEvent) => { if (e.code === 'Space') this.spaceDown = false; });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    const loop = () => { this.raf = requestAnimationFrame(loop); if (this.needsDraw) { this.needsDraw = false; this.draw(); } };
    loop();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.ro.disconnect();
    this.provider.destroy();
    this.doc.destroy();
  }

  // ------------------------------------------------------------ data
  private invalidate() { this.needsDraw = true; }

  private refresh() {
    if (!this.dirtyObjs) return;
    this.dirtyObjs = false;
    const out: Obj[] = [];
    this.objects.forEach((m) => out.push(Object.fromEntries(m.entries()) as Obj));
    // frames first (behind), then by z; connectors drawn separately on top of shapes
    out.sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || (a.z ?? 0) - (b.z ?? 0));
    this.list = out;
    this.byId = new Map(out.map((o) => [o.id, o]));
    for (const id of [...this.selection]) if (!this.byId.has(id)) this.selection.delete(id);
    this.stats.total = out.length;
  }
  all(): Obj[] { this.refresh(); return this.list; }
  get(id: string) { this.refresh(); return this.byId.get(id); }
  selected(): Obj[] { this.refresh(); return [...this.selection].map((i) => this.byId.get(i)!).filter(Boolean); }

  private tx(fn: () => void) { if (this.editable) this.doc.transact(fn, LOCAL); }
  private nextZ() { let z = 0; this.objects.forEach((m) => { z = Math.max(z, m.get('z') ?? 0); }); return z + 1; }

  create(type: Obj['type'], x: number, y: number, w: number, h: number, extra: Record<string, any> = {}) {
    const id = crypto.randomUUID();
    this.tx(() => {
      const m = new Y.Map<any>();
      this.objects.set(id, m);
      const fields: Record<string, any> = { id, type, x, y, w, h, text: '', z: this.nextZ(), ...extra };
      if (type === 'sticky' && !fields.color) fields.color = STICKY_COLORS[Math.floor(Math.random() * STICKY_COLORS.length)];
      for (const [k, v] of Object.entries(fields)) m.set(k, v);
    });
    return id;
  }
  set(id: string, f: Record<string, any>) {
    this.tx(() => { const m = this.objects.get(id); if (m) for (const [k, v] of Object.entries(f)) m.set(k, v); });
  }
  remove(ids: string[]) {
    this.tx(() => {
      const gone = new Set(ids);
      this.refresh();
      for (const o of this.list) if (o.type === 'connector' && (gone.has(o.from!) || gone.has(o.to!))) gone.add(o.id);
      gone.forEach((i) => this.objects.delete(i));
    });
    this.selection.clear();
  }
  deleteSelection() { if (this.selection.size) this.remove([...this.selection]); }
  /** Recolour every selected shape or note as one undo step. */
  recolor(color: string) {
    this.runLocal(() => { for (const o of this.selected()) if (o.type === 'sticky' || o.type === 'rect' || o.type === 'ellipse') this.set(o.id, { color }); });
  }
  /** Copy the selection slightly offset; connectors are copied when both of their ends are. */
  duplicateSelection() {
    const sel = this.selected();
    const copies = new Map<string, string>();
    this.runLocal(() => {
      for (const { id, type, x, y, w, h, z, parent, ...rest } of sel) {
        if (type === 'connector') continue;
        copies.set(id, this.create(type, x + 24, y + 24, w, h, rest));
      }
      for (const o of this.all().filter((c) => c.type === 'connector')) {
        const from = copies.get(o.from!), to = copies.get(o.to!);
        if (from && to) this.create('connector', 0, 0, 0, 0, { from, to, text: o.text });
      }
    });
    if (copies.size) this.setSelection([...copies.values()]);
  }
  undoOp() { this.undo.stopCapturing(); this.undo.undo(); }
  redoOp() { this.undo.stopCapturing(); this.undo.redo(); }
  setSelection(ids: string[]) { this.selection = new Set(ids); this.invalidate(); this.onChange(); }
  setTool(t: Tool) { this.tool = t; this.onTool(t); this.canvas.style.cursor = t === 'select' ? 'default' : t === 'hand' ? 'grab' : 'crosshair'; }

  // ------------------------------------------------------------ export / templates helpers
  /** Run several edits as ONE local transaction (one undo step). */
  runLocal(fn: () => void) { this.undo.stopCapturing(); this.tx(fn); this.undo.stopCapturing(); }
  wrapText(text: string, maxW: number, size = 16) { this.ctx.save(); this.ctx.font = `${size}px system-ui, sans-serif`; const r = wrap(this.ctx, text, maxW); this.ctx.restore(); return r; }
  edgeBetween(a: Obj, b: Obj): [number, number, number, number] {
    const p = edgePoint(a, [b.x + b.w / 2, b.y + b.h / 2]), q = edgePoint(b, [a.x + a.w / 2, a.y + a.h / 2]);
    return [p[0], p[1], q[0], q[1]];
  }
  /** Draw the whole board (not just the viewport) into a fresh canvas, reusing the on-screen renderer. */
  renderExport(b: { x1: number; y1: number; w: number; h: number }, scale: number): HTMLCanvasElement {
    this.refresh();
    const cv = document.createElement('canvas'); cv.width = Math.ceil(b.w * scale); cv.height = Math.ceil(b.h * scale);
    const c = cv.getContext('2d')!; c.fillStyle = '#f7f7fa'; c.fillRect(0, 0, cv.width, cv.height);
    c.setTransform(scale, 0, 0, scale, -b.x1 * scale, -b.y1 * scale);
    for (const o of this.list) if (o.type !== 'connector') this.drawObject(c, o, 1, false);
    for (const o of this.list) if (o.type === 'connector') { const sg = this.connectorSeg(o); if (sg) this.drawConnector(c, sg, false, 1, o.text); }
    return cv;
  }

  /** Add a sticky in the first free slot of a grid starting at the viewport (used by voice input). */
  addNote(text: string): string {
    const a = this.viewAnchor(); const W = 180, H = 180, G = 20; const objs = this.all().filter((o) => o.type !== 'connector');
    const free = (x: number, y: number) => !objs.some((o) => o.x < x + W && o.x + o.w > x && o.y < y + H && o.y + o.h > y);
    let k = 0, x = a.x, y = a.y;
    // as many columns as the screen can show (a phone fits one), at most four
    const cols = Math.min(4, Math.max(1, Math.floor(((this.canvas.clientWidth - 110 - this.rightInset) / this.zoom + G) / (W + G))));
    for (; k < 400; k++) { x = a.x + (k % cols) * (W + G); y = a.y + Math.floor(k / cols) * (H + G); if (free(x, y)) break; }
    this.undo.stopCapturing();
    const id = this.create('sticky', x, y, W, H, { text });
    this.undo.stopCapturing();
    this.keepVisible(x, y, W, H);
    return id;
  }
  /** Scroll just enough that a newly added object is not off screen. */
  private keepVisible(x: number, y: number, w: number, h: number) {
    const over = (y + h) * this.zoom + this.py - (this.canvas.clientHeight - 140); // 140: bottom bars
    const right = (x + w) * this.zoom + this.px - (this.canvas.clientWidth - this.rightInset - 8);
    if (over <= 0 && right <= 0) return;
    this.py -= Math.max(0, over); this.px -= Math.max(0, right);
    this.invalidate(); this.onViewport();
  }

  // ------------------------------------------------------------ AI edits
  /** Apply an AI result as ONE local transaction: a single undo step for this user, synced to all. */
  applyAi(jobId: string, ops: AiOps, by: { id: string; name: string }) {
    if (!this.editable) return;
    this.undo.stopCapturing();
    applyAiOps(this.doc, jobId, ops, by, LOCAL);
    this.undo.stopCapturing();
  }
  /** Any editor can undo any AI batch from the UI; it is itself an undoable local edit. */
  undoAiBatch(jobId: string) {
    if (!this.editable) return;
    this.undo.stopCapturing();
    undoAiBatch(this.doc, jobId, LOCAL);
    this.undo.stopCapturing();
  }
  batches(): AiBatch[] { return [...this.aiBatches.values()].sort((a, b) => b.ts - a.ts); }
  /** Top-left of what the user is looking at, in world coordinates (where new AI content lands). */
  viewAnchor() { const [x, y] = this.toWorld(110, 90); return { x, y }; }
  selectedStickyIds() { return this.selected().filter((o) => o.type === 'sticky').map((o) => o.id); }

  peers(): Peer[] {
    const out: Peer[] = [];
    this.awareness.getStates().forEach((s: any, id) => {
      if (id !== this.doc.clientID && s.user) out.push({ clientId: id, ...s.user, x: s.cursor?.x, y: s.cursor?.y });
    });
    return out;
  }

  // ------------------------------------------------------------ view math
  toWorld(sx: number, sy: number): [number, number] { return [(sx - this.px) / this.zoom, (sy - this.py) / this.zoom]; }
  private pt(e: PointerEvent | MouseEvent | WheelEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  zoomAt(sx: number, sy: number, factor: number) {
    const nz = Math.min(8, Math.max(0.05, this.zoom * factor));
    const [wx, wy] = this.toWorld(sx, sy);
    this.zoom = nz; this.px = sx - wx * nz; this.py = sy - wy * nz;
    this.invalidate(); this.onViewport();
  }
  zoomBy(f: number) { this.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, f); }
  rightInset = 0; // width covered by an open side panel, so fit() keeps content visible
  fit() {
    const objs = this.all().filter((o) => o.type !== 'connector');
    if (!objs.length) { this.zoom = 1; this.px = 80; this.py = 80; this.invalidate(); this.onViewport(); return; }
    const x1 = Math.min(...objs.map((o) => o.x)), y1 = Math.min(...objs.map((o) => o.y));
    const x2 = Math.max(...objs.map((o) => o.x + o.w)), y2 = Math.max(...objs.map((o) => o.y + o.h));
    const W = this.canvas.clientWidth - this.rightInset, H = this.canvas.clientHeight, pad = 60, L = 90; // L: room for the toolbar
    this.zoom = Math.min(2, Math.max(0.05, Math.min((W - L - pad * 2) / (x2 - x1 || 1), (H - pad * 2) / (y2 - y1 || 1))));
    this.px = L + (W - L - (x2 - x1) * this.zoom) / 2 - x1 * this.zoom;
    this.py = (H - (y2 - y1) * this.zoom) / 2 - y1 * this.zoom;
    this.invalidate(); this.onViewport();
  }
  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.canvas.width = w * this.dpr; this.canvas.height = h * this.dpr;
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.invalidate();
  }

  // ------------------------------------------------------------ hit testing
  private hitObject(wx: number, wy: number, skipConnectors = false): Obj | null {
    this.refresh();
    const tol = 6 / this.zoom;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const o = this.list[i];
      if (o.type === 'connector') {
        if (skipConnectors) continue;
        const s = this.connectorSeg(o);
        if (s && distSeg(wx, wy, s) < tol) return o;
        continue;
      }
      if (o.type === 'frame') {
        // frames: only hit the title bar or border, so objects inside stay clickable
        const onTitle = wx >= o.x && wx <= o.x + o.w && wy >= o.y - 26 / this.zoom && wy <= o.y;
        const onEdge = wx >= o.x - tol && wx <= o.x + o.w + tol && wy >= o.y - tol && wy <= o.y + o.h + tol &&
          !(wx > o.x + tol && wx < o.x + o.w - tol && wy > o.y + tol && wy < o.y + o.h - tol);
        if (onTitle || onEdge) return o;
        continue;
      }
      if (wx >= o.x && wx <= o.x + o.w && wy >= o.y && wy <= o.y + o.h) return o;
    }
    return null;
  }
  private badgeAt(sx: number, sy: number): string | null {
    for (const [id, n] of this.commentCounts) {
      const o = this.byId.get(id); if (!o || !n || o.type === 'connector') continue;
      if (Math.hypot(sx - (o.x + o.w) * this.zoom - this.px, sy - o.y * this.zoom - this.py) <= 12) return id;
    }
    return null;
  }
  setCommentCounts(m: Map<string, number>) { this.commentCounts = m; this.invalidate(); }
  private handleAt(sx: number, sy: number): { id: string; handle: Handle } | null {
    if (this.selection.size !== 1 || !this.editable) return null;
    const o = this.get([...this.selection][0]);
    if (!o || o.type === 'connector') return null;
    const hs: [Handle, number, number][] = [['nw', o.x, o.y], ['ne', o.x + o.w, o.y], ['sw', o.x, o.y + o.h], ['se', o.x + o.w, o.y + o.h]];
    for (const [h, wx, wy] of hs) {
      if (Math.abs(wx * this.zoom + this.px - sx) <= 8 && Math.abs(wy * this.zoom + this.py - sy) <= 8) return { id: o.id, handle: h };
    }
    return null;
  }
  private connectorSeg(o: Obj): [number, number, number, number] | null {
    const a = o.from ? this.byId.get(o.from) : null, b = o.to ? this.byId.get(o.to) : null;
    if (!a || !b) return null;
    const ac: [number, number] = [a.x + a.w / 2, a.y + a.h / 2], bc: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
    const p = edgePoint(a, bc), q = edgePoint(b, ac);
    return [p[0], p[1], q[0], q[1]];
  }

  // ------------------------------------------------------------ input
  private onDown = (e: PointerEvent) => {
    this.commitEdit();
    const [sx, sy] = this.pt(e); const [wx, wy] = this.toWorld(sx, sy);
    this.canvas.setPointerCapture?.(e.pointerId);
    this.undo.stopCapturing();
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, [sx, sy]);
      if (this.touches.size === 2) return this.beginPinch();
      if (this.pinching) return;
    }
    this.stackAtDown = this.undo.undoStack.length;
    if (e.button === 1 || this.spaceDown || this.tool === 'hand') {
      this.drag = { k: 'pan', sx, sy, ox: this.px, oy: this.py }; this.canvas.style.cursor = 'grabbing'; return;
    }
    if (e.button !== 0) return;

    if (this.tool === 'select') {
      const badge = this.badgeAt(sx, sy);
      if (badge) { this.selection = new Set([badge]); this.invalidate(); this.onChange(); this.onOpenComments(badge); return; }
      const h = this.handleAt(sx, sy);
      if (h) {
        const o = this.get(h.id)!;
        const ax = h.handle.includes('w') ? o.x + o.w : o.x, ay = h.handle.includes('n') ? o.y + o.h : o.y;
        this.drag = { k: 'resize', id: h.id, handle: h.handle, ax, ay }; return;
      }
      const hit = this.hitObject(wx, wy);
      if (hit) {
        if (e.shiftKey) { this.selection.has(hit.id) ? this.selection.delete(hit.id) : this.selection.add(hit.id); }
        else if (!this.selection.has(hit.id)) this.selection = new Set([hit.id]);
        this.beginMove(wx, wy);
      } else {
        if (!e.shiftKey) this.selection.clear();
        this.drag = { k: 'marquee', wx, wy, additive: e.shiftKey };
      }
      this.invalidate(); this.onChange(); return;
    }
    if (!this.editable) return;
    if (this.tool === 'connector') {
      const hit = this.hitObject(wx, wy, true);
      if (hit) this.drag = { k: 'connect', from: hit.id, wx, wy };
      return;
    }
    // creation tools: click or drag-to-size
    const id = this.create(this.tool as any, wx, wy, 1, 1);
    this.selection = new Set([id]);
    this.drag = { k: 'draw', id, wx, wy };
  };

  /** A second finger turns the gesture into zoom/pan, so take back whatever the first finger started. */
  private beginPinch() {
    if (this.drag && this.undo.undoStack.length > this.stackAtDown) { this.undo.undo(); this.selection.clear(); }
    this.drag = null; this.marquee = null; this.connectPreview = null; this.pinching = true;
    this.invalidate(); this.onChange();
  }

  private pinch(id: number, sx: number, sy: number) {
    const fingers = () => { const [a, b] = [...this.touches.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, gap: Math.hypot(a[0] - b[0], a[1] - b[1]) }; };
    const before = fingers();
    this.touches.set(id, [sx, sy]);
    const now = fingers();
    this.px += now.x - before.x; this.py += now.y - before.y;
    this.zoomAt(now.x, now.y, before.gap > 0 ? now.gap / before.gap : 1);
  }

  private beginMove(wx: number, wy: number) {
    const start = new Map<string, [number, number]>();
    const add = (o: Obj) => start.set(o.id, [o.x, o.y]);
    for (const o of this.selected()) {
      if (o.type === 'connector') continue;
      add(o);
      if (o.type === 'frame') // dragging a frame carries the objects whose center lies inside it
        for (const c of this.list) if (c.type !== 'frame' && c.type !== 'connector' && c.x + c.w / 2 >= o.x && c.x + c.w / 2 <= o.x + o.w && c.y + c.h / 2 >= o.y && c.y + c.h / 2 <= o.y + o.h) add(c);
    }
    this.drag = { k: 'move', wx, wy, start };
  }

  private onMove = (e: PointerEvent) => {
    const [sx, sy] = this.pt(e); const [wx, wy] = this.toWorld(sx, sy);
    if (this.pinching) { if (this.touches.has(e.pointerId) && this.touches.size >= 2) this.pinch(e.pointerId, sx, sy); return; }
    this.cursor = { x: wx, y: wy, sx, sy };
    this.awareness.setLocalStateField('cursor', { x: wx, y: wy });
    const d = this.drag;
    if (!d) { if (this.tool === 'select') this.canvas.style.cursor = this.handleAt(sx, sy) ? 'nwse-resize' : 'default'; return; }
    if (d.k === 'pan') { this.px = d.ox + (sx - d.sx); this.py = d.oy + (sy - d.sy); this.onViewport(); }
    else if (d.k === 'move') {
      const dx = wx - d.wx, dy = wy - d.wy;
      this.tx(() => d.start.forEach(([x, y], id) => { const m = this.objects.get(id); if (m) { m.set('x', x + dx); m.set('y', y + dy); } }));
    } else if (d.k === 'resize') {
      const x = Math.min(d.ax, wx), y = Math.min(d.ay, wy);
      this.set(d.id, { x, y, w: Math.max(MIN, Math.abs(wx - d.ax)), h: Math.max(MIN, Math.abs(wy - d.ay)) });
    } else if (d.k === 'draw') {
      this.set(d.id, { x: Math.min(d.wx, wx), y: Math.min(d.wy, wy), w: Math.max(1, Math.abs(wx - d.wx)), h: Math.max(1, Math.abs(wy - d.wy)) });
    } else if (d.k === 'marquee') {
      this.marquee = [d.wx, d.wy, wx, wy];
      const [x1, y1, x2, y2] = [Math.min(d.wx, wx), Math.min(d.wy, wy), Math.max(d.wx, wx), Math.max(d.wy, wy)];
      const next = new Set(d.additive ? this.selection : []);
      for (const o of this.all()) if (o.type !== 'connector' && o.x < x2 && o.x + o.w > x1 && o.y < y2 && o.y + o.h > y1) next.add(o.id);
      this.selection = next; this.onChange();
    } else if (d.k === 'connect') this.connectPreview = [wx, wy];
    this.invalidate();
  };

  private onUp = (e: PointerEvent) => {
    this.touches.delete(e.pointerId);
    if (this.pinching) { this.pinching = this.touches.size > 0; return; }
    const d = this.drag; this.drag = null; this.marquee = null; this.connectPreview = null;
    if (!d) return;
    const [sx, sy] = this.pt(e); const [wx, wy] = this.toWorld(sx, sy);
    if (d.k === 'pan') this.canvas.style.cursor = this.tool === 'hand' ? 'grab' : 'default';
    if (d.k === 'draw') {
      const o = this.get(d.id);
      if (o && o.w < 8 && o.h < 8) { const [dw, dh] = DEFAULTS[o.type]; this.set(d.id, { w: dw, h: dh, x: o.x - (o.type === 'sticky' ? dw / 2 : 0), y: o.y - (o.type === 'sticky' ? dh / 2 : 0) }); }
      this.setTool('select');
      if (o && (o.type === 'sticky' || o.type === 'text')) this.beginEdit(d.id);
    }
    if (d.k === 'connect') {
      const hit = this.hitObject(wx, wy, true);
      if (hit && hit.id !== d.from) { const id = this.create('connector', 0, 0, 0, 0, { from: d.from, to: hit.id }); this.selection = new Set([id]); }
      this.setTool('select');
    }
    this.undo.stopCapturing();
    this.invalidate(); this.onChange();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const [sx, sy] = this.pt(e);
    if (e.ctrlKey || e.metaKey) this.zoomAt(sx, sy, Math.exp(-e.deltaY * 0.01));
    else { this.px -= e.deltaX; this.py -= e.deltaY; this.invalidate(); this.onViewport(); }
  };

  private onDbl = (e: MouseEvent) => {
    const [sx, sy] = this.pt(e); const [wx, wy] = this.toWorld(sx, sy);
    const hit = this.hitObject(wx, wy, true);
    if (hit) this.beginEdit(hit.id);
    else if (this.editable) { const [w, h] = DEFAULTS.sticky; const id = this.create('sticky', wx - w / 2, wy - h / 2, w, h); this.selection = new Set([id]); this.beginEdit(id); }
  };

  private onKey = (e: KeyboardEvent) => {
    if (document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]')) return; // keys belong to the popup, not the canvas
    if ((e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.code === 'Space') { this.spaceDown = true; e.preventDefault(); }
    else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redoOp() : this.undoOp(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.redoOp(); }
    else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); this.duplicateSelection(); }
    else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.setSelection(this.all().map((o) => o.id)); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelection(); }
    else if (e.key === 'Escape') { this.setSelection([]); this.setTool('select'); }
    else if (!mod) {
      const map: Record<string, Tool> = { v: 'select', h: 'hand', s: 'sticky', r: 'rect', o: 'ellipse', t: 'text', c: 'connector', f: 'frame' };
      const t = map[e.key.toLowerCase()];
      if (t && (t === 'select' || t === 'hand' || this.editable)) this.setTool(t);
    }
  };

  // ------------------------------------------------------------ text editing overlay
  beginEdit(id: string) {
    if (!this.editable) return;
    const o = this.get(id); if (!o || o.type === 'connector') return;
    this.commitEdit();
    const ta = document.createElement('textarea');
    ta.value = o.text ?? '';
    const s = this.zoom;
    const top = o.type === 'frame' ? o.y - 26 / s : o.y;
    Object.assign(ta.style, {
      position: 'absolute', left: o.x * s + this.px + 'px', top: top * s + this.py + 'px',
      width: o.w * s + 'px', height: (o.type === 'frame' ? 26 / s : o.h) * s + 'px', font: `${16 * s}px system-ui, sans-serif`,
      padding: '8px', border: '2px solid #6366f1', borderRadius: '6px', resize: 'none', outline: 'none',
      background: '#fff', color: '#111', zIndex: '5', boxSizing: 'border-box',
    } as CSSStyleDeclaration);
    ta.dataset.id = id;
    ta.addEventListener('blur', () => this.commitEdit());
    ta.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey))) { ev.preventDefault(); this.commitEdit(); } });
    this.host.appendChild(ta);
    this.editor = ta;
    ta.focus(); ta.select();
  }
  commitEdit() {
    const ta = this.editor; if (!ta) return;
    this.editor = null;
    const id = ta.dataset.id!;
    const text = ta.value;
    ta.remove();
    if (this.get(id) && this.get(id)!.text !== text) { this.undo.stopCapturing(); this.set(id, { text }); this.undo.stopCapturing(); }
  }

  // ------------------------------------------------------------ rendering
  private draw() {
    const t0 = performance.now();
    this.refresh();
    const c = this.ctx, W = this.canvas.clientWidth, H = this.canvas.clientHeight, z = this.zoom;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#f7f7fa'; c.fillRect(0, 0, W, H);
    this.drawGrid(c, W, H);
    c.setTransform(this.dpr * z, 0, 0, this.dpr * z, this.dpr * this.px, this.dpr * this.py);
    const vx1 = -this.px / z, vy1 = -this.py / z, vx2 = vx1 + W / z, vy2 = vy1 + H / z;
    let visible = 0;
    const lowDetail = z < 0.25; // skip text when it would be unreadable anyway
    for (const o of this.list) {
      if (o.type === 'connector') continue;
      if (o.x > vx2 || o.y > vy2 || o.x + o.w < vx1 || o.y + o.h + 30 < vy1) continue; // culling
      visible++;
      this.drawObject(c, o, z, lowDetail);
    }
    for (const o of this.list) if (o.type === 'connector') { const s = this.connectorSeg(o); if (s) { visible++; this.drawConnector(c, s, this.selection.has(o.id), z, o.text); } }

    // selection chrome
    c.lineWidth = 1.5 / z; c.strokeStyle = '#6366f1';
    for (const o of this.selected()) {
      if (o.type === 'connector') continue;
      c.strokeRect(o.x, o.y, o.w, o.h);
    }
    if (this.selection.size === 1 && this.editable) {
      const o = this.selected()[0];
      if (o && o.type !== 'connector') {
        const s = 9 / z; c.fillStyle = '#fff';
        for (const [x, y] of [[o.x, o.y], [o.x + o.w, o.y], [o.x, o.y + o.h], [o.x + o.w, o.y + o.h]]) { c.fillRect(x - s / 2, y - s / 2, s, s); c.strokeRect(x - s / 2, y - s / 2, s, s); }
      }
    }
    if (this.marquee) {
      const [a, b, x, y] = this.marquee; c.fillStyle = 'rgba(99,102,241,.08)'; c.strokeStyle = '#6366f1'; c.lineWidth = 1 / z;
      c.fillRect(Math.min(a, x), Math.min(b, y), Math.abs(x - a), Math.abs(y - b)); c.strokeRect(Math.min(a, x), Math.min(b, y), Math.abs(x - a), Math.abs(y - b));
    }
    if (this.drag?.k === 'connect' && this.connectPreview) {
      const f = this.byId.get(this.drag.from)!; const p = edgePoint(f, this.connectPreview);
      this.drawConnector(c, [p[0], p[1], this.connectPreview[0], this.connectPreview[1]], true, z);
    }
    // comment badges (screen space so they stay readable at any zoom)
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const [id, n] of this.commentCounts) {
      const o = this.byId.get(id); if (!o || !n || o.type === 'connector') continue;
      const bx = (o.x + o.w) * z + this.px, by = o.y * z + this.py;
      if (bx < -20 || by < -20 || bx > W + 20 || by > H + 20) continue;
      c.fillStyle = '#6366f1'; c.beginPath(); c.arc(bx, by, 11, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
      c.fillStyle = '#fff'; c.font = '600 12px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), bx, by + 0.5); c.textAlign = 'left';
    }
    // remote cursors
    for (const p of this.peers()) {
      if (p.x == null) continue;
      const x = p.x * z + this.px, y = p.y! * z + this.py;
      c.fillStyle = p.color; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 4, y + 16); c.lineTo(x + 9, y + 11); c.closePath(); c.fill();
      c.font = '12px system-ui'; const tw = c.measureText(p.name).width;
      c.fillRect(x + 10, y + 12, tw + 10, 18); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.fillText(p.name, x + 15, y + 21);
    }
    this.stats.visible = visible; this.stats.ms = performance.now() - t0;
  }

  private drawGrid(c: CanvasRenderingContext2D, W: number, H: number) {
    const step = 40 * this.zoom; if (step < 8) return;
    c.fillStyle = '#d4d4de';
    const ox = ((this.px % step) + step) % step, oy = ((this.py % step) + step) % step;
    for (let x = ox; x < W; x += step) for (let y = oy; y < H; y += step) c.fillRect(x, y, 1.5, 1.5);
  }

  private drawObject(c: CanvasRenderingContext2D, o: Obj, z: number, low: boolean) {
    c.lineWidth = 1.5; c.strokeStyle = '#9ca3af';
    if (o.type === 'frame') {
      c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(o.x, o.y, o.w, o.h);
      c.setLineDash([8, 6]); c.strokeStyle = '#8b8fa3'; c.strokeRect(o.x, o.y, o.w, o.h); c.setLineDash([]);
      if (!low) { c.fillStyle = '#4b5563'; c.font = '600 15px system-ui'; c.textBaseline = 'alphabetic'; c.fillText(clip(c, o.text || 'Frame', o.w - 8), o.x + 2, o.y - 8); }
      return;
    }
    if (o.type === 'sticky') {
      c.save(); c.shadowColor = 'rgba(0,0,0,.18)'; c.shadowBlur = 8 / (low ? 8 : 1); c.shadowOffsetY = 3;
      c.fillStyle = o.color || STICKY_COLORS[0]; c.fillRect(o.x, o.y, o.w, o.h); c.restore();
    } else if (o.type === 'rect') {
      c.fillStyle = o.color || '#fff'; c.fillRect(o.x, o.y, o.w, o.h); c.strokeStyle = '#4b5563'; c.strokeRect(o.x, o.y, o.w, o.h);
    } else if (o.type === 'ellipse') {
      c.fillStyle = o.color || '#fff'; c.beginPath(); c.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2); c.fill(); c.strokeStyle = '#4b5563'; c.stroke();
    }
    if (low || !o.text) return;
    c.fillStyle = '#1f2937'; c.font = `${o.type === 'text' ? 18 : 16}px system-ui, sans-serif`; c.textBaseline = 'top';
    const center = o.type === 'ellipse' || o.type === 'rect';
    const lines = wrap(c, o.text, o.w - 20);
    const lh = 21; const total = Math.min(lines.length, Math.floor((o.h - 12) / lh) || 1) * lh;
    let y = center ? o.y + (o.h - total) / 2 : o.y + 10;
    c.textAlign = center ? 'center' : 'left';
    const tx = center ? o.x + o.w / 2 : o.x + 10;
    for (const l of lines) { if (y + lh > o.y + o.h + 2 && o.type !== 'text') break; c.fillText(l, tx, y); y += lh; }
    c.textAlign = 'left';
  }

  private drawConnector(c: CanvasRenderingContext2D, [x1, y1, x2, y2]: number[], sel: boolean, z: number, label = '') {
    c.strokeStyle = sel ? '#6366f1' : '#4b5563'; c.fillStyle = c.strokeStyle; c.lineWidth = (sel ? 2.5 : 2);
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    const a = Math.atan2(y2 - y1, x2 - x1), s = 11;
    if (label) { c.font = '13px system-ui'; const tw = c.measureText(label).width; const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; c.fillStyle = '#f7f7fa'; c.fillRect(mx - tw / 2 - 4, my - 9, tw + 8, 18); c.fillStyle = '#374151'; c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(label, mx, my); c.textAlign = 'left'; c.fillStyle = c.strokeStyle; }
    c.beginPath(); c.moveTo(x2, y2); c.lineTo(x2 - s * Math.cos(a - 0.4), y2 - s * Math.sin(a - 0.4)); c.lineTo(x2 - s * Math.cos(a + 0.4), y2 - s * Math.sin(a + 0.4)); c.closePath(); c.fill();
  }
}

// ---------------------------------------------------------------- helpers
function edgePoint(o: Obj, toward: [number, number]): [number, number] {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, dx = toward[0] - cx, dy = toward[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const t = 1 / Math.max(Math.abs(dx) / (o.w / 2 || 1), Math.abs(dy) / (o.h / 2 || 1));
  return [cx + dx * t, cy + dy * t];
}
function distSeg(px: number, py: number, [x1, y1, x2, y2]: number[]) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function wrap(c: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (c.measureText(test).width > maxW && line) { out.push(line); line = word; } else line = test;
    }
    out.push(line);
  }
  return out;
}
function clip(c: CanvasRenderingContext2D, s: string, w: number) {
  if (c.measureText(s).width <= w) return s;
  while (s.length > 1 && c.measureText(s + '…').width > w) s = s.slice(0, -1);
  return s + '…';
}
