import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { authHeader } from './setup';

// The settings table also holds the markers of the one-time data migrations. The settings form
// sends back everything it loaded; those markers must neither show up nor be changeable there.

const KEY = `testSetting${Date.now()}`;

describe('Einstellungen: interne Migrations-Merker', () => {
  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: KEY } });
  });

  it('GET liefert keine migration.*-Schlüssel', async () => {
    const res = await request(app).get('/api/settings').set(authHeader());
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).filter((k) => k.startsWith('migration.'))).toEqual([]);
  });

  it('PUT ignoriert migration.*-Schlüssel und speichert den Rest', async () => {
    const marker = await prisma.setting.findUnique({ where: { key: 'migration.permissionBits.s2' } });
    const res = await request(app).put('/api/settings').set(authHeader())
      .send({ [KEY]: 'wert', 'migration.permissionBits.s2': 'manipuliert' });
    expect(res.status).toBe(200);
    expect((await prisma.setting.findUnique({ where: { key: KEY } }))?.value).toBe('wert');
    expect((await prisma.setting.findUnique({ where: { key: 'migration.permissionBits.s2' } }))?.value).toBe(marker?.value);
  });

  it('PUT lehnt ungültige Schlüssel und Werte ab', async () => {
    expect((await request(app).put('/api/settings').set(authHeader()).send({ 'a b': 'x' })).status).toBe(400);
    expect((await request(app).put('/api/settings').set(authHeader()).send({ [KEY]: { x: 1 } })).status).toBe(400);
    expect((await request(app).put('/api/settings').set(authHeader()).send([1, 2])).status).toBe(400);
  });
});
