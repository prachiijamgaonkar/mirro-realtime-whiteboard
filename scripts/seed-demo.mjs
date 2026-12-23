// Creates the demo accounts listed in README.md, one per role, sharing one workspace with a sample board.
// Safe to run again. Usage: node scripts/seed-demo.mjs [base URL, default http://localhost:8080]
const BASE = process.argv[2] ?? 'http://localhost:8080';
const PASSWORD = 'Mirro-demo-2026';

async function call(path, body, token) {
  const r = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status} ${json.error ?? ''}`), { status: r.status });
  return json;
}

const account = async (role) => {
  const email = `${role}@demo.mirro`;
  try {
    return (await call('/api/auth/signup', { email, password: PASSWORD, name: `Demo ${role}` })).token;
  } catch (e) {
    if (e.status !== 409 && e.status !== 400) throw e;
    return (await call('/api/auth/login', { email, password: PASSWORD })).token;
  }
};

const owner = await account('owner');
const ws = (await call('/api/workspaces', null, owner)).workspaces.find((w) => w.role === 'owner').id;
for (const role of ['editor', 'commenter', 'viewer']) {
  await account(role);
  await call(`/api/workspaces/${ws}/members`, { email: `${role}@demo.mirro`, role }, owner);
}
if (!(await call(`/api/workspaces/${ws}/boards`, null, owner)).boards.length) {
  const board = await call(`/api/workspaces/${ws}/boards`, { name: 'Demo: sprint ideas' }, owner);
  const ideas = ['Login is slow', 'Password reset is confusing', 'Dashboard takes long to load', 'Add dark mode', 'Export to PDF', 'Sign-up has too many steps'];
  for (const [i, text] of ideas.entries()) {
    await call(`/api/boards/${board.id}/objects`, { type: 'sticky', x: (i % 3) * 220, y: Math.floor(i / 3) * 200, w: 180, h: 170, text }, owner);
  }
}
console.log('demo accounts ready');
