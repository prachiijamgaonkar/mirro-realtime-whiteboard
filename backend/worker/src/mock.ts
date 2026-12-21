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

export function mockCritique(nodes: { id: string; text: string; type: string }[], edges: { from: string; to: string }[]) {
  const has = (re: RegExp) => nodes.some((n) => re.test(n.text));
  const find = (re: RegExp) => nodes.find((n) => re.test(n.text));
  const out: { object_id: string; severity: 'high' | 'medium' | 'low'; comment: string }[] = [];
  const db = find(/postgres|mysql|database|db\b|mongo/i), api = find(/api|service|server|backend/i), lb = find(/load balancer|nginx|gateway/i);
  if (db && !has(/replica|standby|backup/i)) out.push({ object_id: db.id, severity: 'high', comment: 'Single point of failure: add a replica or standby and automated backups.' });
  if (api && !has(/cache|redis|memcache/i)) out.push({ object_id: api.id, severity: 'medium', comment: 'No cache in the read path; hot reads will hit the database directly.' });
  if (api && !has(/auth|oauth|jwt|identity/i)) out.push({ object_id: api.id, severity: 'medium', comment: 'Authentication and authorization are not shown; where are they enforced?' });
  if (!has(/monitor|metrics|logging|observab|prometheus|grafana/i) && nodes[0]) out.push({ object_id: (api ?? nodes[0]).id, severity: 'low', comment: 'No monitoring or alerting component; add metrics, logs and tracing.' });
  if (!lb && api) out.push({ object_id: api.id, severity: 'medium', comment: 'No load balancer in front of the service; it cannot scale horizontally or fail over.' });
  const fanIn = new Map<string, number>(); for (const e of edges) fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
  const hot = [...fanIn].sort((a, b) => b[1] - a[1])[0];
  if (hot && hot[1] >= 3) out.push({ object_id: hot[0], severity: 'medium', comment: `${hot[1]} components depend on this directly; consider isolating or partitioning it.` });
  return out.length ? out : nodes.slice(0, 1).map((n) => ({ object_id: n.id, severity: 'low' as const, comment: 'Add more detail (failure modes, data volumes, latency targets) so this design can be reviewed.' }));
}
