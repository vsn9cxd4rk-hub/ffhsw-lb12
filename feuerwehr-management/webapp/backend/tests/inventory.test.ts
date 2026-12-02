import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { BIT_EQUIPMENT } from '../src/config/permissionBits';
import { resolveUploadPath } from '../src/utils/files';
import { authHeader } from './setup';

// Bestandsverwaltung: Lagerorte, Artikel, Zuweisungen, Prüfnormen, Prüfpläne,
// Artikel-Dokumente (PDF Upload/Download/Delete inkl. Dateisystem-Cleanup),
// Mängel (mit & ohne Artikel) und Reparaturen sowie RBAC (BIT_EQUIPMENT).

const SUFFIX = `${process.pid}-${Date.now()}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const VALID_PDF = Buffer.from('%PDF-1.4\n% Vitest Article Document\n%%EOF\n');

let noEqGroupId: number;
let eqGroupId: number;
let noEqUserId: number;
let eqUserId: number;
let noEqToken: string;
let eqToken: string;
let warehouseId: number;
let secondWarehouseId: number;
let inspectionTypeId: number;
let articleId: number;

describe('Bestandsverwaltung (Lager, Artikel, Dokumente, Mängel & Reparaturen)', () => {
  beforeAll(async () => {
    noEqGroupId = (await prisma.permissionGroup.create({ data: { name: `vitest-noeq-${SUFFIX}` } })).id;
    eqGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-eq-${SUFFIX}`, [BIT_EQUIPMENT]: true },
    })).id;

    const u1 = await prisma.user.create({
      data: { username: `vitest-noeq-${SUFFIX}`, password: 'x', groupId: noEqGroupId },
    });
    const u2 = await prisma.user.create({
      data: { username: `vitest-eq-${SUFFIX}`, password: 'x', groupId: eqGroupId },
    });
    noEqUserId = u1.id;
    eqUserId = u2.id;
    noEqToken = signAccessToken({ userId: u1.id, username: u1.username, isAdmin: false, groupId: noEqGroupId });
    eqToken = signAccessToken({ userId: u2.id, username: u2.username, isAdmin: false, groupId: eqGroupId });

    inspectionTypeId = (await prisma.inspectionType.create({
      data: { name: `Vitest-InvType-${SUFFIX}` },
    })).id;
  });

  afterAll(async () => {
    if (articleId) await prisma.article.deleteMany({ where: { id: articleId } });
    await prisma.articleRepair.deleteMany({ where: { subject: { contains: SUFFIX } } });
    await prisma.articleDefect.deleteMany({ where: { subject: { contains: SUFFIX } } });
    if (warehouseId) await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
    if (secondWarehouseId) await prisma.warehouse.deleteMany({ where: { id: secondWarehouseId } });
    await prisma.inspectionType.deleteMany({ where: { id: inspectionTypeId } });
    await prisma.user.deleteMany({ where: { id: { in: [noEqUserId, eqUserId] } } });
    await prisma.permissionGroup.deleteMany({ where: { id: { in: [noEqGroupId, eqGroupId] } } });
  });

  it('RBAC: Ohne BIT_EQUIPMENT kein Zugriff auf Lager, Artikel, Mängel oder Reparaturen (403)', async () => {
    const h = bearer(noEqToken);
    expect((await request(app).get('/api/inventory/warehouses').set(h)).status).toBe(403);
    expect((await request(app).get('/api/inventory/articles').set(h)).status).toBe(403);
    expect((await request(app).get('/api/inventory/defects').set(h)).status).toBe(403);
    expect((await request(app).get('/api/inventory/repairs').set(h)).status).toBe(403);
  });

  it('Lagerorte CRUD (mit BIT_EQUIPMENT)', async () => {
    const h = bearer(eqToken);
    const created = await request(app).post('/api/inventory/warehouses').set(h)
      .send({ name: `Vitest-Lager-${SUFFIX}`, description: 'Regal A' });
    expect(created.status).toBe(201);
    warehouseId = created.body.data.id;

    secondWarehouseId = (await request(app).post('/api/inventory/warehouses').set(h)
      .send({ name: `Vitest-Lager2-${SUFFIX}` })).body.data.id;

    const list = await request(app).get('/api/inventory/warehouses').set(h);
    expect(list.status).toBe(200);
    expect(list.body.data.some((w: { id: number }) => w.id === warehouseId)).toBe(true);

    const updated = await request(app).put(`/api/inventory/warehouses/${warehouseId}`).set(h)
      .send({ description: 'Regal B' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.description).toBe('Regal B');

    const tempWh = await request(app).post('/api/inventory/warehouses').set(h)
      .send({ name: `Vitest-TempLager-${SUFFIX}` });
    const del = await request(app).delete(`/api/inventory/warehouses/${tempWh.body.data.id}`).set(h);
    expect(del.status).toBe(200);
  });

  it('Artikel CRUD, Suche, Filter und Sortierung', async () => {
    const h = bearer(eqToken);
    const created = await request(app).post('/api/inventory/articles').set(h).send({
      name: `Vitest-Strahlrohr-${SUFFIX}`,
      inventoryNumber: `VT-${SUFFIX.slice(-6)}`,
      manufacturer: 'AWG',
      warehouseId,
      inspectionInterval: 12,
      value: 249.5,
      din: 'DIN 14365',
    });
    expect(created.status).toBe(201);
    articleId = created.body.data.id;

    const filtered = await request(app).get('/api/inventory/articles').set(h)
      .query({ warehouseId, search: `Strahlrohr-${SUFFIX}`, sortBy: 'name', sortDir: 'asc' });
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].id).toBe(articleId);

    const single = await request(app).get(`/api/inventory/articles/${articleId}`).set(h);
    expect(single.status).toBe(200);
    expect(single.body.data.manufacturer).toBe('AWG');

    expect((await request(app).get('/api/inventory/articles/2147483000').set(h)).status).toBe(404);

    const updated = await request(app).put(`/api/inventory/articles/${articleId}`).set(h)
      .send({ manufacturer: 'Rosenbauer', inspectionInterval: 6 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.manufacturer).toBe('Rosenbauer');
    expect(updated.body.data.inspectionInterval).toBe(6);
  });

  it('Artikel-Zuweisungen, Prüfnormen und Prüfpläne CRUD', async () => {
    const h = bearer(eqToken);
    // Assignment
    const assign = await request(app).post(`/api/inventory/articles/${articleId}/assign`).set(h)
      .send({ warehouseId: secondWarehouseId, quantity: 2, notes: 'Geräteraum 2' });
    expect(assign.status).toBe(201);
    const assignId = assign.body.data.id;

    const updAssign = await request(app).put(`/api/inventory/articles/${articleId}/assignments/${assignId}`).set(h)
      .send({ quantity: 3 });
    expect(updAssign.status).toBe(200);
    expect(updAssign.body.data.quantity).toBe(3);

    expect((await request(app).delete(`/api/inventory/articles/${articleId}/assignments/${assignId}`).set(h)).status).toBe(200);

    // Standards
    const std = await request(app).post(`/api/inventory/articles/${articleId}/standards`).set(h)
      .send({ name: 'DGUV 305-002', description: 'Sicht- und Funktionsprüfung' });
    expect(std.status).toBe(201);
    const stdId = std.body.data.id;

    const stdList = await request(app).get(`/api/inventory/articles/${articleId}/standards`).set(h);
    expect(stdList.status).toBe(200);
    expect(stdList.body.data.some((s: { id: number }) => s.id === stdId)).toBe(true);

    const stdUpd = await request(app).put(`/api/inventory/articles/standards/${stdId}`).set(h)
      .send({ description: 'Aktualisiert' });
    expect(stdUpd.status).toBe(200);
    expect(stdUpd.body.data.description).toBe('Aktualisiert');

    expect((await request(app).delete(`/api/inventory/articles/standards/${stdId}`).set(h)).status).toBe(200);

    // Schedules
    const sched = await request(app).post(`/api/inventory/articles/${articleId}/schedules`).set(h)
      .send({ inspectionTypeId, intervalMonths: 24 });
    expect(sched.status).toBe(201);
    const schedId = sched.body.data.id;

    const schedList = await request(app).get(`/api/inventory/articles/${articleId}/schedules`).set(h);
    expect(schedList.status).toBe(200);
    expect(schedList.body.data.some((s: { id: number }) => s.id === schedId)).toBe(true);

    const schedUpd = await request(app).put(`/api/inventory/articles/schedules/${schedId}`).set(h)
      .send({ intervalMonths: 36 });
    expect(schedUpd.status).toBe(200);
    expect(schedUpd.body.data.intervalMonths).toBe(36);

    expect((await request(app).delete(`/api/inventory/articles/schedules/${schedId}`).set(h)).status).toBe(200);
  });

  it('Artikel-Dokumente: PDF hochladen, auflisten, herunterladen und sauber löschen', async () => {
    const h = bearer(eqToken);
    const up = await request(app).post(`/api/inventory/articles/${articleId}/documents`).set(h)
      .attach('file', VALID_PDF, { filename: 'Anleitung.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const docId = up.body.data.id;
    const diskPath = resolveUploadPath(up.body.data.filePath);
    expect(diskPath && fs.existsSync(diskPath)).toBe(true);

    const list = await request(app).get(`/api/inventory/articles/${articleId}/documents`).set(h);
    expect(list.status).toBe(200);
    expect(list.body.data.some((d: { id: number }) => d.id === docId)).toBe(true);

    const dl = await request(app).get(`/api/inventory/articles/documents/${docId}/download`).set(h);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toContain('application/pdf');

    const del = await request(app).delete(`/api/inventory/articles/documents/${docId}`).set(h);
    expect(del.status).toBe(200);
    expect(diskPath && fs.existsSync(diskPath)).toBe(false);

    // Upload auf unbekannten Artikel gibt 404
    const notFound = await request(app).post('/api/inventory/articles/2147483000/documents').set(h)
      .attach('file', VALID_PDF, { filename: 'x.pdf', contentType: 'application/pdf' });
    expect(notFound.status).toBe(404);
  });

  it('Mängel und Reparaturen CRUD (Artikel-bezogen und frei via subject)', async () => {
    const h = bearer(eqToken);
    // Mangel an Artikel
    const def = await request(app).post('/api/inventory/defects').set(h).send({
      articleId,
      description: 'Dichtung undicht',
      severity: 'high',
      status: 'open',
      reportedBy: 'Vitest',
      reportedAt: '2026-04-01',
    });
    expect(def.status).toBe(201);
    const defectId = def.body.data.id;

    // Freier Mangel ohne Artikel (z.B. Fahrzeug / Sonstige)
    const freeDef = await request(app).post('/api/inventory/defects').set(h).send({
      subject: `Gerätehaus Tor ${SUFFIX}`,
      description: 'Lichtschranke gestört',
      severity: 'medium',
      status: 'open',
      reportedBy: 'Vitest',
    });
    expect(freeDef.status).toBe(201);
    expect(freeDef.body.data.articleId).toBeNull();
    expect(freeDef.body.data.subject).toBe(`Gerätehaus Tor ${SUFFIX}`);

    const defList = await request(app).get('/api/inventory/defects').set(h)
      .query({ articleId, status: 'open', severity: 'high' });
    expect(defList.status).toBe(200);
    expect(defList.body.data.some((d: { id: number }) => d.id === defectId)).toBe(true);

    const defSingle = await request(app).get(`/api/inventory/defects/${defectId}`).set(h);
    expect(defSingle.status).toBe(200);
    expect(defSingle.body.data.description).toBe('Dichtung undicht');

    expect((await request(app).get('/api/inventory/defects/2147483000').set(h)).status).toBe(404);

    // Reparatur zu diesem Mangel
    const rep = await request(app).post('/api/inventory/repairs').set(h).send({
      articleId,
      defectId,
      description: 'Dichtung ersetzt',
      repairedBy: 'Gerätewart',
      cost: 18.5,
      repairedAt: '2026-04-02',
    });
    expect(rep.status).toBe(201);
    const repairId = rep.body.data.id;

    const repList = await request(app).get('/api/inventory/repairs').set(h).query({ articleId });
    expect(repList.status).toBe(200);
    expect(repList.body.data.some((r: { id: number }) => r.id === repairId)).toBe(true);

    const repUpd = await request(app).put(`/api/inventory/repairs/${repairId}`).set(h)
      .send({ cost: 22.0, notes: 'inkl. Versand' });
    expect(repUpd.status).toBe(200);
    expect(Number(repUpd.body.data.cost)).toBe(22);

    const defUpd = await request(app).put(`/api/inventory/defects/${defectId}`).set(h)
      .send({ status: 'resolved', resolvedBy: 'Gerätewart', resolvedAt: '2026-04-02' });
    expect(defUpd.status).toBe(200);
    expect(defUpd.body.data.status).toBe('resolved');

    expect((await request(app).delete(`/api/inventory/repairs/${repairId}`).set(h)).status).toBe(200);
    expect((await request(app).delete(`/api/inventory/defects/${defectId}`).set(h)).status).toBe(200);
    expect((await request(app).delete(`/api/inventory/defects/${freeDef.body.data.id}`).set(h)).status).toBe(200);
  });

  it('Artikel löschen entfernt Artikel aus der DB', async () => {
    const del = await request(app).delete(`/api/inventory/articles/${articleId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect(await prisma.article.count({ where: { id: articleId } })).toBe(0);
    articleId = 0;
  });
});
