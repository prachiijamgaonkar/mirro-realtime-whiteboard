/**
 * Password reset and email confirmation, end to end: this test runs its own API instance
 * pointed at a tiny in-process mail server and reads the links out of the "sent" mail.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { fileURLToPath } from 'node:url';

const PORT = 4310;
const API = `http://localhost:${PORT}`;
const inbox: string[] = [];
let smtp: Server, api: ChildProcess;

function fakeSmtp() {
  return createServer((sock) => {
    let buf = '', data = false;
    sock.write('220 test\r\n');
    sock.on('data', (d) => {
      buf += d.toString();
      for (;;) {
        const end = buf.indexOf(data ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const chunk = buf.slice(0, end);
        buf = buf.slice(end + (data ? 5 : 2));
        if (data) { // undo quoted-printable wrapping
          inbox.push(chunk.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
          data = false; sock.write('250 ok\r\n');
        } else if (chunk.startsWith('DATA')) { data = true; sock.write('354 go\r\n'); }
        else if (chunk.startsWith('QUIT')) sock.end('221 bye\r\n');
        else sock.write('250 ok\r\n');
      }
    });
  });
}

const until = async <T>(f: () => T | undefined | Promise<T | undefined>): Promise<T> => {
  for (let i = 0; i < 100; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('timed out');
};
const post = async (path: string, body: unknown, token?: string) => {
  const r = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
const me = (token: string) => fetch(`${API}/api/me`, { headers: { authorization: `Bearer ${token}` } });
const linkIn = (to: string, kind: string) => until(() => inbox.filter((m) => m.includes(`To: ${to}`)).map((m) => m.match(new RegExp(`https://mirro\\.example/#/${kind}/([0-9a-f]{64})`))?.[1]).filter(Boolean).at(-1));

before(async () => {
  smtp = fakeSmtp();
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  api = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'ignore',
    env: { ...process.env, API_PORT: String(PORT), SMTP_URL: `smtp://127.0.0.1:${(smtp.address() as any).port}`, PUBLIC_URL: 'https://mirro.example/', MAIL_FROM: 'Mirro <test@mirro.example>' },
  });
  await until(() => fetch(`${API}/health`).then((r) => r.ok || undefined, () => undefined));
});
after(() => { api.kill(); smtp.close(); setTimeout(() => process.exit(0), 200); });

test('email confirmation and password reset', async () => {
  const email = `acct${Date.now()}@test.local`;
  const signup = await post('/api/auth/signup', { email, name: 'Acct', password: 'Test-pass-123' });
  const session = signup.body.token as string;
  assert.equal(((await (await me(session)).json()) as any).user.email_verified, false, 'usable, but not confirmed yet');

  const verify = await linkIn(email, 'verify');
  assert.equal((await post('/api/auth/verify', { token: verify })).status, 200);
  assert.equal((await post('/api/auth/verify', { token: verify })).status, 400, 'a link works once');
  assert.equal(((await (await me(session)).json()) as any).user.email_verified, true);

  assert.deepEqual((await post('/api/auth/forgot', { email: 'nobody@test.local' })).body, { ok: true }, 'unknown addresses get the same answer');
  assert.deepEqual((await post('/api/auth/forgot', { email })).body, { ok: true });
  const reset = await linkIn(email, 'reset');
  assert.equal((await post('/api/auth/reset', { token: reset, password: '1' })).status, 400);
  await new Promise((r) => setTimeout(r, 1100)); // session times have one-second precision
  assert.equal((await post('/api/auth/reset', { token: reset, password: 'Fresh-pass-456' })).status, 200);
  assert.equal((await post('/api/auth/reset', { token: reset, password: 'Another-pass-789' })).status, 400, 'a link works once');
  assert.equal((await me(session)).status, 401, 'sessions from before the change are signed out');
  assert.equal((await post('/api/auth/login', { email, password: 'Test-pass-123' })).status, 401);
  const login = await post('/api/auth/login', { email, password: 'Fresh-pass-456' });
  assert.equal((await me(login.body.token)).status, 200);
});
