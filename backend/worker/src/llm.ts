import type { Diagram, Theme } from './layout.ts';
import { mockCluster, mockDiagram, mockSummary, mockCritique } from './mock.ts';

const KEY = () => process.env.ANTHROPIC_API_KEY;
const MODEL = () => process.env.AI_MODEL || 'claude-sonnet-5-5';
const GEMINI_KEY = () => process.env.GEMINI_API_KEY;
// lite first: ~1 s per answer vs 7-20 s for the full flash model when measured, which matters for a live board
const GEMINI_MODELS = () => [...new Set([process.env.GEMINI_MODEL || 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-flash-latest'])];
export const usingMock = () => !KEY() && !GEMINI_KEY();
export const providerName = () => (KEY() ? `Claude (${MODEL()})` : GEMINI_KEY() ? `Gemini (${GEMINI_MODELS()[0]})` : 'offline heuristic mode: no model API key');

type Tool = { name: string; description: string; input_schema: object };

/**
 * Same idea as the Claude path: force the model to answer through one declared function.
 * Free-tier keys hit rate limits and busy models, so try the next model on 429, 5xx or a timeout.
 */
async function callGemini<T>(system: string, user: string, tool: Tool): Promise<T> {
  let failure = '';
  for (const model of GEMINI_MODELS()) {
    let r: Response;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY()! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        tools: [{ functionDeclarations: [{ name: tool.name, description: tool.description, parameters: tool.input_schema }] }],
        toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [tool.name] } },
      }),
      signal: AbortSignal.timeout(25_000),
      });
    } catch (e: any) {
      failure = `model API unreachable: ${e.message}`;
      continue;
    }
    if (r.ok) {
      const data: any = await r.json();
      const call = data.candidates?.[0]?.content?.parts?.find((p: any) => p.functionCall)?.functionCall;
      if (call) return call.args as T;
      failure = 'model returned no structured result';
    } else {
      failure = `model API ${r.status}: ${(await r.text()).slice(0, 200)}`;
      if (r.status !== 429 && r.status < 500) break; // bad key or bad request: retrying will not help
    }
  }
  throw new Error(failure);
}

/** Ask the configured model for a structured answer through a single forced tool. */
async function callTool<T>(system: string, user: string, tool: Tool): Promise<T> {
  if (!KEY()) return callGemini<T>(system, user, tool);
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY()!, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: 4096, system, messages: [{ role: 'user', content: user }], tools: [tool], tool_choice: { type: 'tool', name: tool.name } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`model API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const data: any = await r.json();
  const block = data.content?.find((b: any) => b.type === 'tool_use');
  if (!block) throw new Error('model returned no structured result');
  return block.input as T;
}

export async function clusterNotes(notes: { id: string; text: string }[]): Promise<Theme[]> {
  if (usingMock()) return mockCluster(notes);
  const out = await callTool<{ themes: Theme[] }>(
    'You are a workshop facilitator. Group sticky notes into 2-7 coherent themes with short (1-4 word) labels. Every note id must appear in exactly one theme.',
    `Sticky notes (JSON):\n${JSON.stringify(notes)}`,
    { name: 'cluster_notes', description: 'Return themes with the note ids belonging to each.', input_schema: { type: 'object', properties: { themes: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, note_ids: { type: 'array', items: { type: 'string' } } }, required: ['label', 'note_ids'] } } }, required: ['themes'] } },
  );
  return out.themes;
}

export async function drawDiagram(prompt: string): Promise<Diagram> {
  if (usingMock()) return mockDiagram(prompt);
  return callTool<Diagram>(
    'You design clear software/process diagrams. Use 4-12 nodes with short labels (max 4 words), unique ids, and directed edges that reflect data/control flow. Use "ellipse" only for start/end or external actors/users, otherwise "rect".',
    `Create a diagram for: ${prompt}`,
    { name: 'draw_diagram', description: 'Return diagram nodes and directed edges.', input_schema: { type: 'object', properties: { nodes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' }, shape: { type: 'string', enum: ['rect', 'ellipse'] } }, required: ['id', 'label'] } }, edges: { type: 'array', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] } } }, required: ['nodes', 'edges'] } },
  );
}

export async function summarizeBoard(items: { type: string; text: string }[]): Promise<{ summary: string; actions: string[] }> {
  if (usingMock()) return mockSummary(items);
  return callTool(
    'You summarise whiteboard sessions. Write a concise summary (3-6 sentences) and concrete, actionable follow-up items (each under 14 words).',
    `Board contents (JSON; frames are group titles):\n${JSON.stringify(items)}`,
    { name: 'summarize_board', description: 'Return a summary and action items.', input_schema: { type: 'object', properties: { summary: { type: 'string' }, actions: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'actions'] } },
  );
}

export interface Finding { object_id: string; severity: 'high' | 'medium' | 'low'; comment: string }
export async function critiqueDesign(nodes: { id: string; text: string; type: string }[], edges: { from: string; to: string }[]): Promise<Finding[]> {
  if (usingMock()) return mockCritique(nodes, edges);
  const out = await callTool<{ findings: Finding[] }>(
    'You are a staff engineer reviewing a system design drawn on a whiteboard. Give 3-8 specific, actionable findings about scalability, reliability (single points of failure), security, data consistency, observability and cost. Each finding must be attached to the id of the ONE object it is about, and be at most 2 sentences. Do not praise; do not repeat the diagram back.',
    `Components (JSON): ${JSON.stringify(nodes)}\nConnections (from -> to): ${JSON.stringify(edges)}`,
    { name: 'critique_design', description: 'Return review findings, each attached to an object id.', input_schema: { type: 'object', properties: { findings: { type: 'array', items: { type: 'object', properties: { object_id: { type: 'string' }, severity: { type: 'string', enum: ['high', 'medium', 'low'] }, comment: { type: 'string' } }, required: ['object_id', 'severity', 'comment'] } } }, required: ['findings'] } },
  );
  return out.findings;
}
