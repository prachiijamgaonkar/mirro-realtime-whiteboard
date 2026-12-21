import type { Diagram, Theme } from './layout.ts';

// Offline heuristics used ONLY when ANTHROPIC_API_KEY is not set (local dev / CI).
const STOP = new Set('the a an and or of to in on for with is are be we our it this that as at by from not no can should could will have has more less than'.split(' '));
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

export function mockCluster(notes: { id: string; text: string }[]): Theme[] {
  const freq = new Map<string, number>();
  for (const n of notes) for (const w of new Set(words(n.text))) freq.set(w, (freq.get(w) ?? 0) + 1);
  const keys = [...freq].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).map(([w]) => w);
  const themes = new Map<string, string[]>();
  for (const n of notes) {
    const k = keys.find((w) => words(n.text).includes(w)) ?? 'other';
    themes.set(k, [...(themes.get(k) ?? []), n.id]);
  }
  return [...themes].map(([k, ids]) => ({ label: k === 'other' ? 'Other' : k[0].toUpperCase() + k.slice(1), note_ids: ids }));
}

export function mockDiagram(prompt: string): Diagram {
  if (/url|shorten/i.test(prompt)) {
    return {
      nodes: [{ id: 'u', label: 'User', shape: 'ellipse' }, { id: 'lb', label: 'Load Balancer' }, { id: 'api', label: 'Shortener API' }, { id: 'cache', label: 'Redis Cache' }, { id: 'db', label: 'Postgres' }, { id: 'id', label: 'ID Generator' }],
      edges: [{ from: 'u', to: 'lb' }, { from: 'lb', to: 'api' }, { from: 'api', to: 'id', label: 'new id' }, { from: 'api', to: 'cache', label: 'lookup' }, { from: 'api', to: 'db', label: 'persist' }],
    };
  }
  const parts = prompt.replace(/draw|the|architecture|diagram|of|a|an/gi, ' ').split(/,| and |->|→/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const labels = parts.length > 1 ? parts : ['Client', 'Service', 'Database'];
  return { nodes: labels.map((l, i) => ({ id: `n${i}`, label: l })), edges: labels.slice(1).map((_, i) => ({ from: `n${i}`, to: `n${i + 1}` })) };
}

export function mockSummary(items: { type: string; text: string }[]): { summary: string; actions: string[] } {
  const texts = items.filter((i) => i.text.trim()).map((i) => i.text.trim());
  const actions = texts.filter((t) => /\b(todo|should|need|must|fix|add|improve|follow up|schedule)\b/i.test(t)).slice(0, 6);
  const groups = items.filter((i) => i.type === 'frame').map((i) => i.text).filter(Boolean);
  return {
    summary: `The board has ${texts.length} items${groups.length ? ` across ${groups.length} groups (${groups.slice(0, 4).join(', ')})` : ''}. Key topics: ${[...new Set(texts.flatMap(words))].slice(0, 6).join(', ') || 'none yet'}.`,
    actions: actions.length ? actions : texts.slice(0, 3).map((t) => `Follow up on: ${t.slice(0, 60)}`),
  };
}
