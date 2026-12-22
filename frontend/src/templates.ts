import type { Engine } from './engine';

export interface Template { id: string; name: string; description: string; build: (e: Engine, x: number, y: number) => string[] }

const col = (e: Engine, x: number, y: number, w: number, h: number, title: string, color: string, notes: string[]) => {
  const ids: string[] = [];
  const f = e.create('frame', x, y, w, h, { text: title });
  ids.push(f);
  notes.forEach((t, i) => ids.push(e.create('sticky', x + 24, y + 24 + i * 190, w - 48, 170, { text: t, color, parent: f })));
  return ids;
};

export const TEMPLATES: Template[] = [
  {
    id: 'retro', name: 'Sprint retrospective', description: 'Went well / To improve / Action items',
    build: (e, x, y) => [
      ...col(e, x, y, 360, 640, '😊 Went well', '#d4f7c5', ['What went well this sprint?', 'Click a note to edit it']),
      ...col(e, x + 400, y, 360, 640, '😕 To improve', '#ffc9de', ['What slowed us down?', 'Double-click empty space to add notes']),
      ...col(e, x + 800, y, 360, 640, '✅ Action items', '#fff3a3', ['One concrete next step, with an owner']),
    ],
  },
  {
    id: 'brainstorm', name: 'Brainstorm', description: 'A question in the middle, ideas around it',
    build: (e, x, y) => {
      const ids = [e.create('ellipse', x + 280, y + 220, 320, 180, { text: 'What problem are we solving?', color: '#e8eaff' })];
      const spots: [number, number, string][] = [[0, 0, '#fff3a3'], [350, 0, '#c9f0ff'], [700, 0, '#d4f7c5'], [0, 440, '#ffc9de'], [350, 440, '#e4d4ff'], [700, 440, '#fff3a3']];
      spots.forEach(([dx, dy, color], i) => ids.push(e.create('sticky', x + dx, y + dy, 180, 170, { text: i === 0 ? 'Add your first idea' : '', color })));
      return ids;
    },
  },
  {
    id: 'kanban', name: 'Kanban board', description: 'To do / Doing / Done',
    build: (e, x, y) => [
      ...col(e, x, y, 360, 640, 'To do', '#c9f0ff', ['Add a task', 'Drag it across as it moves']),
      ...col(e, x + 400, y, 360, 640, 'Doing', '#fff3a3', ['What is in progress?']),
      ...col(e, x + 800, y, 360, 640, 'Done', '#d4f7c5', ['Finished work goes here']),
    ],
  },
  {
    id: 'journey', name: 'User journey map', description: 'Five stages with actions, thoughts and pain points',
    build: (e, x, y) => {
      const stages = ['Awareness', 'Consideration', 'Purchase', 'Onboarding', 'Advocacy'];
      const rows: [string, string][] = [['Actions', '#c9f0ff'], ['Thoughts', '#fff3a3'], ['Pain points', '#ffc9de']];
      const ids: string[] = [];
      const W = 240, G = 20, rowH = 200;
      ids.push(e.create('frame', x, y, 140 + stages.length * (W + G), 90 + rows.length * rowH + 60, { text: 'User journey: <persona / goal>' }));
      stages.forEach((s, i) => ids.push(e.create('rect', x + 140 + i * (W + G), y + 20, W, 56, { text: s, color: '#e8eaff' })));
      rows.forEach(([r, color], ri) => {
        ids.push(e.create('text', x + 16, y + 100 + ri * rowH + 70, 110, 40, { text: r }));
        stages.forEach((_, i) => ids.push(e.create('sticky', x + 140 + i * (W + G), y + 100 + ri * rowH, W, rowH - 24, { text: '', color })));
      });
      return ids;
    },
  },
];

/** Insert a template in free space below the current content (or at the viewport on an empty board). */
export function applyTemplate(e: Engine, t: Template) {
  const shapes = e.all().filter((o) => o.type !== 'connector');
  const at = shapes.length ? { x: Math.min(...shapes.map((o) => o.x)), y: Math.max(...shapes.map((o) => o.y + o.h)) + 120 } : e.viewAnchor();
  let ids: string[] = [];
  e.runLocal(() => { ids = t.build(e, at.x, at.y); }); // one transaction = one undo step
  e.setSelection(ids);
  e.fit();
}

const starterKey = (boardId: string) => `mirro.starter.${boardId}`;
export const setStarter = (boardId: string, templateId: string) => sessionStorage.setItem(starterKey(boardId), templateId);
/** Read and forget the template chosen for a new board, so it is inserted only once. */
export function takeStarter(boardId: string) {
  const id = sessionStorage.getItem(starterKey(boardId));
  sessionStorage.removeItem(starterKey(boardId));
  return id;
}
