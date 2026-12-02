import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { BIT_EQUIPMENT } from '../src/config/permissionBits';
import { resolveUploadPath } from '../src/utils/files';
import { authHeader } from './setup';

// Prüfbuch (erweiterte Endpunkte): Liste & Filter, Artikel-Historie, Prüfkriterien,
// Prüfer-Liste, Report-Abfrage, Prüfungs-Update, PDF-Dokumente und RBAC (BIT_EQUIPMENT).

const SUFFIX = `${process.pid}-${Date.now()}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const VALID_PDF = Buffer.from('%PDF-1.4\n% Vitest Inspection Protocol\n%%EOF\n');

let noEqGroupId: number;
let noEqUserId: number;
let noEqToken: string;
let deviceClassId: number;
let criterionIds: number[];
let articleId: number;
let inspectionId: number;

describe('Prüfbuch erweitert (Liste, Update, Report, Dokumente & RBAC)', () => {
  beforeAll(async () => {
    noEqGroupId = (await prisma.permissionGroup.create({ data: { name: `vitest-insp-noeq-${SUFFIX}` } })).id;
    const u = await prisma.user.create({
      data: { username: `vitest-insp-noeq-${SUFFIX}`, password: 'x', groupId: noEqGroupId },
    });
    noEqUserId = u.id;
    noEqToken = signAccessToken({ userId: u.id, username: u.username, isAdmin: false, groupId: noEqGroupId });

    const dc = await prisma.deviceClass.create({
      data: {
        name: `Vitest-InspExt-Klasse-${SUFFIX}`,
        subclasses: {
          create: {
            name: 'Unterklasse',
            criteria: { create: [{ name: 'Gehäuse', sortOrder: 0 }, { name: 'Funktion', sortOrder: 1 }] },
          },
        },
      },
      include: { subclasses: { include: { criteria: { orderBy: { sortOrder: 'asc' } } } } },
    });
    deviceClassId = dc.id;
    const sub = dc.subclasses[0];
    criterionIds = sub.criteria.map(c => c.id);

    articleId = (await prisma.article.create({
      data: {
        name: `Vitest-InspExt-Artikel-${SUFFIX}`,
        inventoryNumber: `IE-${SUFFIX.slice(-6)}`,
        inspectionInterval: 12,
        deviceSubclassId: sub.id,
      },
    })).id;

    const created = await request(app).post('/api/inspections').set(authHeader()).send({
      articleId,
      inspectedAt: '2026-02-10',
      inspectedBy: 'Prüfer Test',
      notes: 'Erstprüfung',
      criterionResults: criterionIds.map(criterionId => ({ criterionId, result: 'io' })),
    });
    expect(created.status).toBe(201);
    inspectionId = created.body.data.id;
  });

  afterAll(async () => {
    await prisma.article.deleteMany({ where: { id: articleId } });
    await prisma.deviceClass.deleteMany({ where: { id: deviceClassId } });
    await prisma.user.deleteMany({ where: { id: noEqUserId } });
    await prisma.permissionGroup.deleteMany({ where: { id: noEqGroupId } });
  });

  it('RBAC: Ohne BIT_EQUIPMENT sind alle Prüfbuch-Endpunkte gesperrt (403)', async () => {
    const h = bearer(noEqToken);
    expect((await request(app).get('/api/inspections').set(h)).status).toBe(403);
    expect((await request(app).get('/api/inspections/due').set(h)).status).toBe(403);
    expect((await request(app).get('/api/inspections/inspectors').set(h)).status).toBe(403);
    expect((await request(app).get('/api/inspections/report').set(h)).status).toBe(403);
    expect((await request(app).get(`/api/inspections/article/${articleId}`).set(h)).status).toBe(403);
    expect((await request(app).get(`/api/inspections/criteria/${articleId}`).set(h)).status).toBe(403);
  });

  it('GET /api/inspections filtert nach Artikel, Ergebnis und Suchbegriff', async () => {
    const res = await request(app).get('/api/inspections').set(authHeader())
      .query({ articleId, result: 'passed', search: `InspExt-Artikel-${SUFFIX}` });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(inspectionId);
  });

  it('GET /api/inspections/article/:articleId liefert die Prüfhistorie des Artikels', async () => {
    const res = await request(app).get(`/api/inspections/article/${articleId}`).set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].criterionResults).toHaveLength(2);
  });

  it('GET /api/inspections/criteria/:articleId liefert Kriterien der Unterklasse und 404 bei unbekanntem Artikel', async () => {
    const res = await request(app).get(`/api/inspections/criteria/${articleId}`).set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.data.map((c: { name: string }) => c.name)).toEqual(['Gehäuse', 'Funktion']);

    expect((await request(app).get('/api/inspections/criteria/2147483000').set(authHeader())).status).toBe(404);
  });

  it('GET /api/inspections/inspectors liefert eine Liste möglicher Prüfer', async () => {
    const res = await request(app).get('/api/inspections/inspectors').set(authHeader());
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('PUT /api/inspections/:id aktualisiert Ergebnis, Notizen und nächste Fälligkeit', async () => {
    const upd = await request(app).put(`/api/inspections/${inspectionId}`).set(authHeader()).send({
      inspectedAt: '2026-03-15',
      inspectedBy: 'Prüfer Aktualisiert',
      notes: 'Ein Kriterium nio',
      criterionResults: [
        { criterionId: criterionIds[0], result: 'io' },
        { criterionId: criterionIds[1], result: 'nio' },
      ],
    });
    expect(upd.status).toBe(200);
    expect(upd.body.data.result).toBe('failed');
    expect(upd.body.data.notes).toBe('Ein Kriterium nio');
    expect(new Date(upd.body.data.nextDueDate).toISOString().slice(0, 10)).toBe('2027-03-15');

    expect((await request(app).put('/api/inspections/2147483000').set(authHeader()).send({ notes: 'x' })).status).toBe(404);
  });

  it('GET /api/inspections/report filtert nach Geräteklasse, Jahr und Suchbegriff', async () => {
    const res = await request(app).get('/api/inspections/report').set(authHeader())
      .query({ deviceClassId, year: '2026', search: `IE-${SUFFIX.slice(-6)}` });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(inspectionId);
    expect(res.body.data[0].article.deviceSubclass.deviceClass.id).toBe(deviceClassId);

    const otherYear = await request(app).get('/api/inspections/report').set(authHeader())
      .query({ deviceClassId, year: '2020' });
    expect(otherYear.status).toBe(200);
    expect(otherYear.body.data).toHaveLength(0);
  });

  it('Prüfungs-Dokumente: PDF hochladen, auflisten, herunterladen und löschen', async () => {
    const up = await request(app).post(`/api/inspections/${inspectionId}/documents`).set(authHeader())
      .attach('file', VALID_PDF, { filename: 'Pruefprotokoll.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const docId = up.body.data.id;
    const diskPath = resolveUploadPath(up.body.data.filePath);
    expect(diskPath && fs.existsSync(diskPath)).toBe(true);

    const list = await request(app).get(`/api/inspections/${inspectionId}/documents`).set(authHeader());
    expect(list.status).toBe(200);
    expect(list.body.data.some((d: { id: number }) => d.id === docId)).toBe(true);

    const dl = await request(app).get(`/api/inspections/documents/${docId}/download`).set(authHeader());
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toContain('application/pdf');

    const del = await request(app).delete(`/api/inspections/documents/${docId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect(diskPath && fs.existsSync(diskPath)).toBe(false);

    const notFound = await request(app).post('/api/inspections/2147483000/documents').set(authHeader())
      .attach('file', VALID_PDF, { filename: 'x.pdf', contentType: 'application/pdf' });
    expect(notFound.status).toBe(404);
  });
});
