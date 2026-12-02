import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { Prisma } from '../src/generated/prisma/client';
import { errorHandler } from '../src/middleware/error.middleware';
import {
  requireAdmin,
  requirePermission,
  requireAnyPermission,
  requirePermissionForWrite,
} from '../src/middleware/permission.middleware';
import { getPagination } from '../src/utils/pagination';
import { param } from '../src/utils/params';
import { convertDates } from '../src/utils/dates';
import { getRefreshTokenExpiry } from '../src/config/jwt';
import { sendSuccess, sendError, sendPaginated } from '../src/utils/response';

// Unit-Tests für zentrale Middleware und Hilfsfunktionen:
// errorHandler, Berechtigungs-Middleware, Pagination, Params, convertDates, JWT-Expiry & Response-Helper.

function mockRes() {
  const res: Record<string, unknown> = {};
  res.statusCode = 200;
  res.body = undefined;
  res.status = vi.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = vi.fn((payload: unknown) => {
    res.body = payload;
    return res;
  });
  return res as unknown as Response & { statusCode: number; body: Record<string, unknown> };
}

describe('Middleware & Utilities (Unit-Tests)', () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origRefreshExp = process.env.JWT_REFRESH_EXPIRES;

  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
    if (origRefreshExp === undefined) delete process.env.JWT_REFRESH_EXPIRES;
    else process.env.JWT_REFRESH_EXPIRES = origRefreshExp;
  });

  describe('errorHandler', () => {
    const req = {} as Request;
    const next = vi.fn() as unknown as NextFunction;

    it('mappt Prisma P2002 auf 409 und P2025 auf 404', () => {
      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: '7.0.0' });
      const res1 = mockRes();
      errorHandler(p2002, req, res1, next);
      expect(res1.statusCode).toBe(409);
      expect(res1.body.success).toBe(false);

      const p2025 = new Prisma.PrismaClientKnownRequestError('NotFound', { code: 'P2025', clientVersion: '7.0.0' });
      const res2 = mockRes();
      errorHandler(p2025, req, res2, next);
      expect(res2.statusCode).toBe(404);

      const other = new Prisma.PrismaClientKnownRequestError('FK', { code: 'P2003', clientVersion: '7.0.0' });
      const res3 = mockRes();
      errorHandler(other, req, res3, next);
      expect(res3.statusCode).toBe(409);

      const unknown = new Prisma.PrismaClientKnownRequestError('Other', { code: 'P2011', clientVersion: '7.0.0' });
      const res4 = mockRes();
      errorHandler(unknown, req, res4, next);
      expect(res4.statusCode).toBe(400);
      expect(String(res4.body.error)).toContain('P2011');
    });

    it('mappt PrismaClientValidationError auf 400 und JWT-Fehler auf 401', () => {
      const valErr = new Prisma.PrismaClientValidationError('Bad query', { clientVersion: '7.0.0' });
      const res1 = mockRes();
      errorHandler(valErr, req, res1, next);
      expect(res1.statusCode).toBe(400);

      const jwtErr = Object.assign(new Error('invalid signature'), { name: 'JsonWebTokenError' });
      const res2 = mockRes();
      errorHandler(jwtErr, req, res2, next);
      expect(res2.statusCode).toBe(401);

      const expErr = Object.assign(new Error('jwt expired'), { name: 'TokenExpiredError' });
      const res3 = mockRes();
      errorHandler(expErr, req, res3, next);
      expect(res3.statusCode).toBe(401);
    });

    it('respektiert statusCode und maskiert 500-Fehlermeldungen in production', () => {
      const custom = Object.assign(new Error('Ungültige ID'), { statusCode: 400 });
      const res1 = mockRes();
      errorHandler(custom, req, res1, next);
      expect(res1.statusCode).toBe(400);
      expect(res1.body.error).toBe('Ungültige ID');

      process.env.NODE_ENV = 'production';
      const internal = new Error('sensible DB-Details');
      const res2 = mockRes();
      errorHandler(internal, req, res2, next);
      expect(res2.statusCode).toBe(500);
      expect(res2.body.error).toBe('Interner Serverfehler');
    });
  });

  describe('permission.middleware', () => {
    const makeUser = (isAdmin: boolean, permissions: Record<string, boolean>) => ({
      id: 1, username: 'u', email: null, name: 'U', isAdmin, groupId: 1, memberId: null, permissions,
    });

    it('requireAdmin erlaubt nur Admins', () => {
      const next = vi.fn();
      const res1 = mockRes();
      requireAdmin({ user: makeUser(false, {}) } as Request, res1, next);
      expect(res1.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();

      requireAdmin({ user: makeUser(true, {}) } as Request, mockRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('requirePermission und requireAnyPermission prüfen 401, Admin-Bypass und Bits', () => {
      const res401 = mockRes();
      requirePermission('br1')({} as Request, res401, vi.fn());
      expect(res401.statusCode).toBe(401);

      const next1 = vi.fn();
      requireAnyPermission('br2', 'br5')({ user: makeUser(false, { br5: true }) } as Request, mockRes(), next1);
      expect(next1).toHaveBeenCalledTimes(1);

      const res403 = mockRes();
      requireAnyPermission('br2', 'br5')({ user: makeUser(false, { br1: true }) } as Request, res403, vi.fn());
      expect(res403.statusCode).toBe(403);
    });

    it('requirePermissionForWrite lässt GET/HEAD/OPTIONS durch und schützt POST/PUT/DELETE', () => {
      const mw = requirePermissionForWrite('br4');
      const reader = { user: makeUser(false, {}) };

      const nextGet = vi.fn();
      mw({ ...reader, method: 'GET' } as Request, mockRes(), nextGet);
      expect(nextGet).toHaveBeenCalledTimes(1);

      const resPost = mockRes();
      const nextPost = vi.fn();
      mw({ ...reader, method: 'POST' } as Request, resPost, nextPost);
      expect(resPost.statusCode).toBe(403);
      expect(nextPost).not.toHaveBeenCalled();

      const nextWriter = vi.fn();
      mw({ user: makeUser(false, { br4: true }), method: 'DELETE' } as Request, mockRes(), nextWriter);
      expect(nextWriter).toHaveBeenCalledTimes(1);
    });
  });

  describe('getPagination, param, convertDates, getRefreshTokenExpiry & response-Helper', () => {
    it('getPagination begrenzt page >= 1 und limit zwischen 1 und 10000', () => {
      expect(getPagination({ query: {} } as unknown as Request)).toEqual({ skip: 0, take: 20, page: 1, limit: 20 });
      expect(getPagination({ query: { page: '3', limit: '50' } } as unknown as Request)).toEqual({ skip: 100, take: 50, page: 3, limit: 50 });
      expect(getPagination({ query: { page: '-5', limit: '999999' } } as unknown as Request)).toEqual({ skip: 0, take: 10000, page: 1, limit: 10000 });
      expect(getPagination({ query: { page: 'abc', limit: '0' } } as unknown as Request)).toEqual({ skip: 0, take: 20, page: 1, limit: 20 });
    });

    it('param behandelt Einzelstrings und Arrays', () => {
      expect(param({ params: { id: '42' } } as unknown as Request, 'id')).toBe('42');
      expect(param({ params: { path: ['a', 'b'] } } as unknown as Request, 'path')).toBe('a/b');
    });

    it('convertDates wandelt YYYY-MM-DD in ISO-Datum um und lässt leere Strings / volle ISO-Daten unverändert', () => {
      const res = convertDates(
        { date: '2026-03-15', empty: '', iso: '2026-03-15T12:00:00.000Z', other: 'text' },
        ['date', 'empty', 'iso'],
      );
      expect(res.date).toBe('2026-03-15T00:00:00.000Z');
      expect(res.empty).toBe('');
      expect(res.iso).toBe('2026-03-15T12:00:00.000Z');
      expect(res.other).toBe('text');
    });

    it('getRefreshTokenExpiry berechnet Zukunftswert anhand JWT_REFRESH_EXPIRES (Standard 7 Tage)', () => {
      const now = Date.now();
      const exp = getRefreshTokenExpiry().getTime();
      const expectedDays = parseInt((process.env.JWT_REFRESH_EXPIRES || '7d').replace('d', ''), 10) || 7;
      const diffDays = (exp - now) / (24 * 60 * 60 * 1000);
      expect(diffDays).toBeGreaterThan(expectedDays - 0.1);
      expect(diffDays).toBeLessThan(expectedDays + 0.1);
    });

    it('sendSuccess, sendError und sendPaginated liefern konsistentes JSON-Format', () => {
      const r1 = mockRes();
      sendSuccess(r1, { ok: 1 }, 201);
      expect(r1.statusCode).toBe(201);
      expect(r1.body).toEqual({ success: true, data: { ok: 1 } });

      const r2 = mockRes();
      sendError(r2, 'Fehler', 400);
      expect(r2.statusCode).toBe(400);
      expect(r2.body).toEqual({ success: false, error: 'Fehler' });

      const r3 = mockRes();
      sendPaginated(r3, [1, 2], 45, 2, 20);
      expect(r3.body).toEqual({
        success: true,
        data: [1, 2],
        pagination: { total: 45, page: 2, limit: 20, pages: 3 },
      });
    });
  });
});
