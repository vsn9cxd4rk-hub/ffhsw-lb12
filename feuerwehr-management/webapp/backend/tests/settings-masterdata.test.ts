import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { resolveUploadPath } from '../src/utils/files';
import { authHeader } from './setup';

// Stammdaten in den Einstellungen: Dienstgrade, Abwesenheitsgründe, Jahre,
// Geräteklassen/Unterklassen/Prüfkriterien, Prüfungsarten, Templates (inkl. Upload,
// Ersetzen, Download, Historie, Delete) und Admin-RBAC.

const SUFFIX = `${process.pid}-${Date.now()}`;
const TEST_YEAR = 2098;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const VALID_PDF_1 = Buffer.from('%PDF-1.4\n% Vitest Template v1\n%%EOF\n');
const VALID_PDF_2 = Buffer.from('%PDF-1.4\n% Vitest Template v2 replaced\n%%EOF\n');

let nonAdminGroupId: number;
let nonAdminUserId: number;
let nonAdminToken: string;
let rankId: number;
let yearId: number;
let originalActiveYearIds: number[] = [];
let deviceClassId: number;
let inspectionTypeId: number;
let templateId: number;

describe('Einstellungen – Stammdaten & Templates (CRUD & RBAC)', () => {
  beforeAll(async () => {
    nonAdminGroupId = (await prisma.permissionGroup.create({ data: { name: `vitest-set-na-${SUFFIX}` } })).id;
    const u = await prisma.user.create({
      data: { username: `vitest-set-na-${SUFFIX}`, password: 'x', groupId: nonAdminGroupId },
    });
    nonAdminUserId = u.id;
    nonAdminToken = signAccessToken({ userId: u.id, username: u.username, isAdmin: false, groupId: nonAdminGroupId });

    originalActiveYearIds = (await prisma.year.findMany({ where: { isActive: true }, select: { id: true } })).map(y => y.id);
  });

  afterAll(async () => {
    if (rankId) await prisma.rank.deleteMany({ where: { id: rankId } });
    if (yearId) await prisma.year.deleteMany({ where: { id: yearId } });
    if (originalActiveYearIds.length > 0) {
      await prisma.year.updateMany({ where: { id: { in: originalActiveYearIds } }, data: { isActive: true } });
    }
    if (deviceClassId) await prisma.deviceClass.deleteMany({ where: { id: deviceClassId } });
    if (inspectionTypeId) await prisma.inspectionType.deleteMany({ where: { id: inspectionTypeId } });
    if (templateId) await prisma.template.deleteMany({ where: { id: templateId } });
    await prisma.user.deleteMany({ where: { id: nonAdminUserId } });
    await prisma.permissionGroup.deleteMany({ where: { id: nonAdminGroupId } });
  });

  it('RBAC: Nicht-Admin darf Stammdaten lesen, aber nichts anlegen/ändern/löschen (403)', async () => {
    const h = bearer(nonAdminToken);
    expect((await request(app).get('/api/settings/ranks').set(h)).status).toBe(200);
    expect((await request(app).get('/api/settings/absence-reasons').set(h)).status).toBe(200);
    expect((await request(app).get('/api/settings/years').set(h)).status).toBe(200);
    expect((await request(app).get('/api/settings/device-classes').set(h)).status).toBe(200);
    expect((await request(app).get('/api/settings/inspection-types').set(h)).status).toBe(200);
    expect((await request(app).get('/api/settings/templates').set(h)).status).toBe(200);

    expect((await request(app).post('/api/settings/ranks').set(h).send({ name: 'X' })).status).toBe(403);
    expect((await request(app).post('/api/settings/years').set(h).send({ year: 2097 })).status).toBe(403);
    expect((await request(app).post('/api/settings/device-classes').set(h).send({ name: 'X' })).status).toBe(403);
    expect((await request(app).post('/api/settings/inspection-types').set(h).send({ name: 'X' })).status).toBe(403);
  });

  it('Dienstgrade (Ranks) CRUD', async () => {
    const created = await request(app).post('/api/settings/ranks').set(authHeader())
      .send({ name: `Vitest-Rang-${SUFFIX}`, abbreviation: 'VR', sortOrder: 999 });
    expect(created.status).toBe(201);
    rankId = created.body.data.id;

    const updated = await request(app).put(`/api/settings/ranks/${rankId}`).set(authHeader())
      .send({ abbreviation: 'VR2' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.abbreviation).toBe('VR2');

    const del = await request(app).delete(`/api/settings/ranks/${rankId}`).set(authHeader());
    expect(del.status).toBe(200);
    rankId = 0;
  });

  it('Jahre (Years) anlegen und aktualisieren', async () => {
    const created = await request(app).post('/api/settings/years').set(authHeader())
      .send({ year: TEST_YEAR, isActive: false });
    expect(created.status).toBe(201);
    yearId = created.body.data.id;

    const updated = await request(app).put(`/api/settings/years/${yearId}`).set(authHeader())
      .send({ isActive: false });
    expect(updated.status).toBe(200);
    expect(updated.body.data.year).toBe(TEST_YEAR);

    const list = await request(app).get('/api/settings/years').set(authHeader());
    expect(list.status).toBe(200);
    expect(list.body.data.some((y: { id: number }) => y.id === yearId)).toBe(true);
  });

  it('Geräteklassen, Unterklassen und Prüfkriterien CRUD', async () => {
    const dc = await request(app).post('/api/settings/device-classes').set(authHeader())
      .send({ name: `Vitest-GK-${SUFFIX}`, sortOrder: 10 });
    expect(dc.status).toBe(201);
    deviceClassId = dc.body.data.id;

    const dcUpd = await request(app).put(`/api/settings/device-classes/${deviceClassId}`).set(authHeader())
      .send({ name: `Vitest-GK-Upd-${SUFFIX}` });
    expect(dcUpd.status).toBe(200);

    const sc = await request(app).post(`/api/settings/device-classes/${deviceClassId}/subclasses`).set(authHeader())
      .send({ name: 'Unterklasse A', sortOrder: 1 });
    expect(sc.status).toBe(201);
    const subclassId = sc.body.data.id;

    const scUpd = await request(app).put(`/api/settings/device-subclasses/${subclassId}`).set(authHeader())
      .send({ name: 'Unterklasse B' });
    expect(scUpd.status).toBe(200);

    const crit = await request(app).post(`/api/settings/device-subclasses/${subclassId}/criteria`).set(authHeader())
      .send({ name: 'Sichtkontrolle', sortOrder: 1 });
    expect(crit.status).toBe(201);
    const critId = crit.body.data.id;

    const critUpd = await request(app).put(`/api/settings/inspection-criteria/${critId}`).set(authHeader())
      .send({ name: 'Sicht- und Dichtheitskontrolle' });
    expect(critUpd.status).toBe(200);
    expect(critUpd.body.data.name).toBe('Sicht- und Dichtheitskontrolle');

    // Hierarchie lesen
    const tree = await request(app).get('/api/settings/device-classes').set(authHeader());
    const found = tree.body.data.find((c: { id: number }) => c.id === deviceClassId);
    expect(found.subclasses[0].criteria[0].id).toBe(critId);

    // Löschen von unten nach oben
    expect((await request(app).delete(`/api/settings/inspection-criteria/${critId}`).set(authHeader())).status).toBe(200);
    expect((await request(app).delete(`/api/settings/device-subclasses/${subclassId}`).set(authHeader())).status).toBe(200);
    expect((await request(app).delete(`/api/settings/device-classes/${deviceClassId}`).set(authHeader())).status).toBe(200);
    deviceClassId = 0;
  });

  it('Prüfungsarten (InspectionTypes) CRUD', async () => {
    const created = await request(app).post('/api/settings/inspection-types').set(authHeader())
      .send({ name: `Vitest-PA-${SUFFIX}`, description: 'Jahresprüfung' });
    expect(created.status).toBe(201);
    inspectionTypeId = created.body.data.id;

    const upd = await request(app).put(`/api/settings/inspection-types/${inspectionTypeId}`).set(authHeader())
      .send({ description: 'Halbjahresprüfung' });
    expect(upd.status).toBe(200);
    expect(upd.body.data.description).toBe('Halbjahresprüfung');

    expect((await request(app).delete(`/api/settings/inspection-types/${inspectionTypeId}`).set(authHeader())).status).toBe(200);
    inspectionTypeId = 0;
  });

  it('Templates: Hochladen, Ersetzen (entfernt alte Datei), Historie, Download und Löschen', async () => {
    const up = await request(app).post('/api/settings/templates').set(authHeader())
      .field('name', `Vitest-Template-${SUFFIX}`)
      .attach('file', VALID_PDF_1, { filename: 'Vorlage.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    templateId = up.body.data.id;
    const firstDiskPath = resolveUploadPath(up.body.data.filePath);
    expect(firstDiskPath && fs.existsSync(firstDiskPath)).toBe(true);

    const replaced = await request(app).put(`/api/settings/templates/${templateId}`).set(authHeader())
      .field('name', `Vitest-Template-v2-${SUFFIX}`)
      .attach('file', VALID_PDF_2, { filename: 'Vorlage2.pdf', contentType: 'application/pdf' });
    expect(replaced.status).toBe(200);
    const secondDiskPath = resolveUploadPath(replaced.body.data.filePath);
    expect(secondDiskPath && fs.existsSync(secondDiskPath)).toBe(true);
    expect(firstDiskPath && fs.existsSync(firstDiskPath)).toBe(false);

    const hist = await request(app).get(`/api/settings/templates/${templateId}/history`).set(authHeader());
    expect(hist.status).toBe(200);
    const actions = hist.body.data.map((h: { action: string }) => h.action);
    expect(actions).toContain('Erstellt');
    expect(actions).toContain('Datei ersetzt');

    const dl = await request(app).get(`/api/settings/templates/${templateId}/download`).set(authHeader());
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toContain('application/pdf');

    const del = await request(app).delete(`/api/settings/templates/${templateId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect(secondDiskPath && fs.existsSync(secondDiskPath)).toBe(false);
    templateId = 0;
  });
});
