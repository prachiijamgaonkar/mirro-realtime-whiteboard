/**
 * One error format for every HTTP service: `{ "error": "<message safe to show a user>" }`.
 * Client mistakes keep their message; anything unexpected is logged here and replaced by a generic one,
 * so database or stack details never reach the browser.
 */
export function useStandardErrors(app: any) {
  app.setErrorHandler((err: any, req: any, reply: any) => {
    if (err.code === '22P02') return reply.code(400).send({ error: 'invalid id' }); // Postgres: not a uuid
    if (err.code === '23503') return reply.code(404).send({ error: 'not found' }); // Postgres: referenced row is gone
    const status = err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) console.error(`${req.method} ${req.url.split('?')[0]} failed:`, err);
    const message = status === 500 ? 'something went wrong, please try again'
      : status === 413 ? 'request is too large'
      : err instanceof SyntaxError ? 'request body is not valid JSON'
      : err.message;
    return reply.code(status).send({ error: message });
  });
  app.setNotFoundHandler((_req: any, reply: any) => reply.code(404).send({ error: 'not found' }));
}
