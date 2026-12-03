import { describe, it, expect } from 'vitest';
import express, { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { createRouter } from '../src/utils/router';

// Express 4 does not forward rejected promises of async handlers; createRouter() does it
// (as Express 5 would), so the controllers can let errors reach the error middleware.
function buildApp() {
  const router = createRouter();
  router.use(async (req: Request, _res: Response, next: NextFunction) => {
    if (req.path === '/middleware-fails') throw new Error('middleware');
    next();
  });
  router.get('/async-fails', async () => {
    throw new Error('async');
  });
  router.get('/sync-fails', () => {
    throw new Error('sync');
  });
  router.post('/chain', [
    (_req: Request, _res: Response, next: NextFunction) => next(),
    async () => { throw new Error('chain'); },
  ]);
  router.get('/middleware-fails', (_req: Request, res: Response) => { res.json({ ok: true }); });
  router.get('/ok', async (_req: Request, res: Response) => { res.json({ ok: true }); });

  const app = express();
  app.use('/', router);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });
  return app;
}

describe('createRouter (Express 4: async-Fehler an die Fehler-Middleware)', () => {
  const app = buildApp();

  it.each([
    ['get', '/async-fails', 'async'],
    ['get', '/sync-fails', 'sync'],
    ['post', '/chain', 'chain'],
    ['get', '/middleware-fails', 'middleware'],
  ] as const)('%s %s landet im errorHandler', async (method, url, message) => {
    const res = await request(app)[method](url).timeout(2000);
    expect(res.status).toBe(500);
    expect(res.body.error).toBe(message);
  });

  it('erfolgreiche async-Handler bleiben unverändert', async () => {
    const res = await request(app).get('/ok');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});
