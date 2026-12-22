export const getToken = () => localStorage.getItem('token');
export const setToken = (t: string | null) => (t ? localStorage.setItem('token', t) : localStorage.removeItem('token'));

/** Every request goes through here, so failures always reach the UI as an Error with a readable message. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(getToken() ? { authorization: `Bearer ${getToken()}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw Object.assign(new Error("Can't reach the server. Check your connection."), { status: 0 });
  }
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  if (r.status === 401 && getToken() && !path.startsWith('/api/auth/')) {
    // the saved session is no longer valid: go back to the login screen and say why
    setToken(null);
    sessionStorage.setItem('flash', 'Your session expired. Please log in again.');
    location.reload();
  }
  const message = data.error ?? (r.status >= 500 ? 'The server is not responding. Please try again.' : r.statusText);
  throw Object.assign(new Error(message), { status: r.status });
}

const COLORS = ['#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#6366f1', '#d946ef', '#84cc16', '#f97316'];
export const colorFor = (s: string) => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
