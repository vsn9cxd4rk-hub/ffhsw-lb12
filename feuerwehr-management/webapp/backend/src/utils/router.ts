import { Router, Request, Response, NextFunction } from 'express';

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

/**
 * Express 4 does not pass a rejected promise of an async handler on to the error middleware
 * (Express 5 does): the request would hang and Node reports an unhandled rejection. The
 * controllers (same code as in 1.5.x) let errors propagate to the central errorHandler, so
 * every handler registered through createRouter() gets a .catch(next).
 */
function wrap(handler: unknown): unknown {
  if (Array.isArray(handler)) return handler.map(wrap);
  if (typeof handler !== 'function') return handler; // path argument
  // Error middleware is recognized by its arity (4), nested routers have their own handle()
  if (handler.length >= 4 || typeof (handler as { handle?: unknown }).handle === 'function') return handler;
  const fn = handler as Handler;
  return function asyncSafe(req: Request, res: Response, next: NextFunction) {
    const result = fn(req, res, next);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).catch(next);
    }
  };
}

const METHODS = ['all', 'get', 'post', 'put', 'patch', 'delete', 'use'] as const;

/** Router whose handlers may be async and throw (forwarded to next(err), as in Express 5). */
export function createRouter(): Router {
  const router = Router();
  const methods = router as unknown as Record<string, (...args: unknown[]) => Router>;
  for (const m of METHODS) {
    const original = methods[m].bind(router);
    methods[m] = (...args: unknown[]) => original(...args.map(wrap));
  }
  return router;
}
