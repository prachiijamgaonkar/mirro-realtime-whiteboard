import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { applyAiOps, undoAiBatch } from '@mirro/shared/ops';
import { clusterOps, diagramOps, summaryOps } from '../src/layout.ts';
import { mockCluster, mockDiagram } from '../src/mock.ts';

const seed = (doc: Y.Doc, n: number) => {
  const m = doc.getMap<Y.Map<any>>('objects');
  const ids: string[] = [];
  for (let i = 0; i < n; i++) { const o = new Y.Map<any>(); const id = `n${i}`; m.set(id, o); Object.entries({ id, type: 'sticky', x: i * 50, y: 0, w: 100, h: 100, text: i < 3 ? `login bug ${i}` : `pricing idea ${i}`, z: i }).forEach(([k, v]) => o.set(k, v)); ids.push(id); }
  return ids;
};
const notes = (doc: Y.Doc) => [...doc.getMap<Y.Map<any>>('objects').values()].map((m) => Object.fromEntries(m.entries()) as any);

test('cluster: every note lands in exactly one labelled frame', () => {
  const doc = new Y.Doc(); const ids = seed(doc, 6);
  const objs = notes(doc);
  const ops = clusterOps(objs, mockCluster(objs.map((o: any) => ({ id: o.id, text: o.text }))));
  assert.equal(ops.update.length, 6, 'no note dropped');
  assert.ok(ops.create.every((c) => c.type === 'frame' && c.text));
  applyAiOps(doc, 'job1', ops, { id: 'u1', name: 'Ann' }, 'ai');
  const all = notes(doc);
  assert.equal(all.filter((o) => o.type === 'frame').length, ops.create.length);
  assert.ok(all.filter((o) => o.type === 'sticky').every((o) => o.parent && all.find((f) => f.id === o.parent)?.type === 'frame'), 'parent ids were remapped to real frame ids');
  assert.equal(ids.length, 6);
});

test('apply is idempotent and undo restores exactly the old state for any user', () => {
  const doc = new Y.Doc(); seed(doc, 5);
  const before = JSON.stringify(notes(doc).sort((a, b) => a.id.localeCompare(b.id)));
  const objs = notes(doc);
  const ops = clusterOps(objs, mockCluster(objs.map((o: any) => ({ id: o.id, text: o.text }))));
  applyAiOps(doc, 'j', ops, { id: 'u', name: 'A' }, 'ai');
  const afterOnce = notes(doc).length;
  applyAiOps(doc, 'j', ops, { id: 'u', name: 'A' }, 'ai'); // duplicate delivery
  assert.equal(notes(doc).length, afterOnce, 'second apply is a no-op');
  assert.equal(undoAiBatch(doc, 'j', 'someone-else'), true);
  assert.equal(undoAiBatch(doc, 'j', 'someone-else'), false, 'cannot undo twice');
  assert.equal(JSON.stringify(notes(doc).sort((a, b) => a.id.localeCompare(b.id))), before, 'board identical to before the AI edit');
});

test('undo keeps edits other users made after the AI edit', () => {
  const doc = new Y.Doc(); seed(doc, 4);
  const objs = notes(doc);
  applyAiOps(doc, 'j', clusterOps(objs, mockCluster(objs.map((o: any) => ({ id: o.id, text: o.text })))), { id: 'u', name: 'A' }, 'ai');
  doc.getMap<Y.Map<any>>('objects').get('n0')!.set('text', 'edited by Bob');
  const extra = new Y.Map<any>(); doc.getMap<Y.Map<any>>('objects').set('bobs', extra); extra.set('id', 'bobs'); extra.set('type', 'rect');
  undoAiBatch(doc, 'j', 'x');
  assert.equal(doc.getMap<Y.Map<any>>('objects').get('n0')!.get('text'), 'edited by Bob');
  assert.ok(doc.getMap<Y.Map<any>>('objects').has('bobs'));
  assert.equal(doc.getMap<Y.Map<any>>('objects').get('n0')!.has('parent'), false, 'parent field removed');
});

test('requester Y.UndoManager undoes the whole AI edit in one step and syncs to a peer', () => {
  const a = new Y.Doc(), b = new Y.Doc();
  a.on('update', (u) => Y.applyUpdate(b, u, 'net')); b.on('update', (u, o) => { if (o !== 'net') Y.applyUpdate(a, u, 'net'); });
  seed(a, 5);
  const um = new Y.UndoManager([a.getMap('objects'), a.getMap('aiBatches')], { trackedOrigins: new Set(['local']) });
  const objs = notes(a);
  applyAiOps(a, 'j', clusterOps(objs, mockCluster(objs.map((o: any) => ({ id: o.id, text: o.text })))), { id: 'u', name: 'A' }, 'local');
  assert.ok(notes(b).some((o) => o.type === 'frame'), 'peer sees AI edit');
  um.undo();
  assert.equal(notes(a).length, 5); assert.equal(notes(b).length, 5, 'peer sees the undo');
  assert.equal(a.getMap('aiBatches').size, 0);
  um.redo();
  assert.ok(notes(b).some((o) => o.type === 'frame'), 'redo works too');
});

test('diagram: connectors reference real node ids; layout is left-to-right', () => {
  const doc = new Y.Doc();
  const ops = diagramOps(mockDiagram('draw the architecture of a URL shortener'), { x: 0, y: 0 });
  applyAiOps(doc, 'd', ops, { id: 'u', name: 'A' }, 'ai');
  const all = notes(doc); const shapes = all.filter((o) => o.type !== 'connector'); const conns = all.filter((o) => o.type === 'connector');
  assert.ok(shapes.length >= 5 && conns.length >= 4);
  assert.ok(conns.every((c) => shapes.some((s) => s.id === c.from) && shapes.some((s) => s.id === c.to)));
  const x = (l: string) => shapes.find((s) => s.text === l).x;
  assert.ok(x('User') < x('Load Balancer') && x('Load Balancer') < x('Shortener API'));
  undoAiBatch(doc, 'd', 'x'); assert.equal(notes(doc).length, 0);
});

test('diagram: a flow with a loop stays compact and no connector runs through a box', () => {
  const labels = ['User', 'Login Page', 'Auth Service', 'Check Credentials', 'Dashboard', 'Login Error', 'Reset Request', 'Email Service', 'New Password Form'];
  const links = [[0, 1], [1, 2], [2, 3], [3, 4], [3, 5], [5, 6], [6, 7], [7, 8], [8, 1]];
  const ops = diagramOps({ nodes: labels.map((label, i) => ({ id: `${i}`, label })), edges: links.map(([a, b]) => ({ from: `${a}`, to: `${b}` })) }, { x: 0, y: 0 });
  const boxes = ops.create.filter((c) => c.type !== 'connector');
  assert.equal(boxes[1].x - boxes[0].x, boxes[2].x - boxes[1].x, 'the loop does not open a gap after the first node');
  for (const [a, b] of links) for (const [i, box] of boxes.entries()) {
    if (i === a || i === b) continue;
    for (let t = 0; t <= 1; t += 0.002) {
      const x = boxes[a].x! + 100 + (boxes[b].x! - boxes[a].x!) * t, y = boxes[a].y! + 40 + (boxes[b].y! - boxes[a].y!) * t;
      assert.ok(!(x > box.x! && x < box.x! + 200 && y > box.y! && y < box.y! + 80), `${labels[a]} -> ${labels[b]} runs through ${labels[i]}`);
    }
  }
});

test('summary: frame with summary and action stickies, all inside the frame', () => {
  const ops = summaryOps('Short summary.', ['Do A', 'Do B', 'Do C', 'Do D'], [{ id: 'a', type: 'sticky', x: 0, y: 0, w: 100, h: 100 }]);
  const frame = ops.create.find((c) => c.type === 'frame')!;
  assert.equal(ops.create.length, 6);
  for (const c of ops.create.filter((c) => c.type !== 'frame')) assert.ok(c.x >= frame.x && c.x + c.w <= frame.x + frame.w && c.y + c.h <= frame.y + frame.h, 'fits in frame');
});
