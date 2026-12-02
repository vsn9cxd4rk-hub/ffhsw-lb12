import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { resolveUploadPath } from '../src/utils/files';
import { authHeader } from './setup';

// Schließt gezielt Lücken in Veranstaltungen (Anwesenheit-Happy-Path, FireWatch),
// Ausbildung (Detail, Delete, Urkunden-Upload/Download/Delete, Kategorien-CRUD),
// Einsätze (Zeiten Update/Delete, Dokumente Upload/Download/Delete, RBAC),
// Benutzer/Gruppen (List, Detail, Delete, Gruppen-CRUD) und S2 (Geo-Route, Statuswechsel).

const SUFFIX = `${process.pid}-${Date.now()}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const VALID_PDF = Buffer.from('%PDF-1.4\n% Vitest Extended Test\n%%EOF\n');

let plainGroupId: number;
let plainUserId: number;
let plainToken: string;
let memberId: number;
let eventId: number;
let operationId: number;
let categoryId: number;
let courseId: number;
let s2LageId: number;

describe('Erweiterte API-Abdeckung (Events, Training, Operations, Users/Groups, S2)', () => {
  beforeAll(async () => {
    plainGroupId = (await prisma.permissionGroup.create({ data: { name: `vitest-ext-plain-${SUFFIX}` } })).id;
    const u = await prisma.user.create({
      data: { username: `vitest-ext-plain-${SUFFIX}`, password: 'x', groupId: plainGroupId },
    });
    plainUserId = u.id;
    plainToken = signAccessToken({ userId: u.id, username: u.username, isAdmin: false, groupId: plainGroupId });

    memberId = (await prisma.member.create({
      data: { firstName: 'Ext', lastName: `Member-${SUFFIX}` },
    })).id;

    eventId = (await prisma.event.create({
      data: { name: `Vitest-ExtEvent-${SUFFIX}`, date: new Date('2026-05-01'), category: 2 },
    })).id;

    operationId = (await prisma.operation.create({
      data: { operationNumber: `EXT-${SUFFIX.slice(-6)}`, date: new Date('2026-05-02'), keyword: 'TH 1', location: 'Testweg' },
    })).id;
  });

  afterAll(async () => {
    if (courseId) await prisma.course.deleteMany({ where: { id: courseId } });
    if (categoryId) await prisma.courseCategory.deleteMany({ where: { id: categoryId } });
    if (s2LageId) await prisma.s2Lage.deleteMany({ where: { id: s2LageId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
    await prisma.operation.deleteMany({ where: { id: operationId } });
    await prisma.member.deleteMany({ where: { id: memberId } });
    await prisma.user.deleteMany({ where: { id: plainUserId } });
    await prisma.permissionGroup.deleteMany({ where: { id: plainGroupId } });
  });

  it('Veranstaltungen: Anwesenheit speichern (Upsert) & erneut abrufen', async () => {
    const save = await request(app).post(`/api/events/${eventId}/attendance`).set(authHeader()).send({
      records: [{ memberId, status: 'anwesend' }],
    });
    expect(save.status).toBe(200);

    const get1 = await request(app).get(`/api/events/${eventId}/attendance`).set(authHeader());
    expect(get1.status).toBe(200);
    const entry1 = get1.body.data.members.find((m: { memberId: number }) => m.memberId === memberId);
    expect(entry1?.status).toBe('anwesend');

    // Aktualisierung auf entschuldigt
    const upd = await request(app).post(`/api/events/${eventId}/attendance`).set(authHeader()).send({
      records: [{ memberId, status: 'entschuldigt' }],
    });
    expect(upd.status).toBe(200);

    const get2 = await request(app).get(`/api/events/${eventId}/attendance`).set(authHeader());
    const entry2 = get2.body.data.members.find((m: { memberId: number }) => m.memberId === memberId);
    expect(entry2?.status).toBe('entschuldigt');

    // Ungültiges Payload wird abgelehnt
    expect((await request(app).post(`/api/events/${eventId}/attendance`).set(authHeader()).send({ records: 'nope' })).status).toBe(400);
  });

  it('Veranstaltungen: FireWatch-Endpunkte CRUD', async () => {
    const created = await request(app).post('/api/events/firewatches').set(authHeader()).send({
      name: `Vitest-FW-${SUFFIX}`,
      date: '2026-06-20',
      location: 'Kulturhalle',
      notes: 'Abendveranstaltung',
    });
    expect(created.status).toBe(201);
    const fwId = created.body.data.id;

    const list = await request(app).get('/api/events/firewatches').set(authHeader()).query({ year: '2026' });
    expect(list.status).toBe(200);
    expect(list.body.data.some((f: { id: number }) => f.id === fwId)).toBe(true);

    const single = await request(app).get(`/api/events/firewatches/${fwId}`).set(authHeader());
    expect(single.status).toBe(200);
    expect(single.body.data.location).toBe('Kulturhalle');

    const upd = await request(app).put(`/api/events/firewatches/${fwId}`).set(authHeader()).send({ notes: 'Erledigt' });
    expect(upd.status).toBe(200);
    expect(upd.body.data.notes).toBe('Erledigt');

    const del = await request(app).delete(`/api/events/firewatches/${fwId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect((await request(app).get(`/api/events/firewatches/${fwId}`).set(authHeader())).status).toBe(404);
  });

  it('Ausbildung: Kategorien-CRUD, Lehrgang-Detail, Urkunden-Upload/Download/Delete & Lehrgang-Delete', async () => {
    const cat = await request(app).post('/api/training/categories').set(authHeader())
      .send({ name: `Vitest-Cat-${SUFFIX}`, description: 'Grundlehrgang' });
    expect(cat.status).toBe(201);
    categoryId = cat.body.data.id;

    const catUpd = await request(app).put(`/api/training/categories/${categoryId}`).set(authHeader())
      .send({ description: 'Aktualisiert' });
    expect(catUpd.status).toBe(200);

    const course = await request(app).post('/api/training/courses').set(authHeader()).send({
      memberId,
      categoryId,
      status: 'completed',
      startDate: '2026-03-01',
      endDate: '2026-03-02',
    });
    expect(course.status).toBe(201);
    courseId = course.body.data.id;

    const single = await request(app).get(`/api/training/courses/${courseId}`).set(authHeader());
    expect(single.status).toBe(200);
    expect(single.body.data.id).toBe(courseId);

    // Urkunde hochladen, herunterladen, löschen
    const up = await request(app).post(`/api/training/courses/${courseId}/certificate`).set(authHeader())
      .attach('certificate', VALID_PDF, { filename: 'Urkunde.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(200);
    const certDiskPath = resolveUploadPath(up.body.data.certificatePath);
    expect(certDiskPath && fs.existsSync(certDiskPath)).toBe(true);

    const dl = await request(app).get(`/api/training/courses/${courseId}/certificate`).set(authHeader());
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toContain('Urkunde');

    const delCert = await request(app).delete(`/api/training/courses/${courseId}/certificate`).set(authHeader());
    expect(delCert.status).toBe(200);
    expect(certDiskPath && fs.existsSync(certDiskPath)).toBe(false);

    // Lehrgang & Kategorie löschen
    expect((await request(app).delete(`/api/training/courses/${courseId}`).set(authHeader())).status).toBe(200);
    courseId = 0;
    expect((await request(app).delete(`/api/training/categories/${categoryId}`).set(authHeader())).status).toBe(200);
    categoryId = 0;
  });

  it('Einsätze: RBAC ohne BIT_OPERATIONS, Fahrzeugzeiten Update/Delete & Dokumente Upload/Download/Delete', async () => {
    expect((await request(app).get('/api/operations').set(bearer(plainToken))).status).toBe(403);

    const tCreate = await request(app).post(`/api/operations/${operationId}/times`).set(authHeader()).send({
      vehicleName: 'HLF 20',
      alarmTime: '10:00',
      departureTime: '10:03',
      arrivalTime: '10:10',
      returnTime: '11:00',
      leaderCount: 1,
      memberCount: 5,
    });
    expect(tCreate.status).toBe(201);
    const timeId = tCreate.body.data.id;

    const tUpd = await request(app).put(`/api/operations/${operationId}/times/${timeId}`).set(authHeader())
      .send({ memberCount: 8, returnTime: '11:30' });
    expect(tUpd.status).toBe(200);
    expect(tUpd.body.data.memberCount).toBe(8);

    const tDel = await request(app).delete(`/api/operations/${operationId}/times/${timeId}`).set(authHeader());
    expect(tDel.status).toBe(200);

    // Dokument Upload, Download, Delete
    const up = await request(app).post(`/api/operations/${operationId}/documents`).set(authHeader())
      .attach('file', VALID_PDF, { filename: 'Lageplan.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const docId = up.body.data.id;
    const diskPath = resolveUploadPath(up.body.data.filePath);
    expect(diskPath && fs.existsSync(diskPath)).toBe(true);

    const dl = await request(app).get(`/api/operations/${operationId}/documents/${docId}/download`).set(authHeader());
    expect(dl.status).toBe(200);

    const del = await request(app).delete(`/api/operations/${operationId}/documents/${docId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect(diskPath && fs.existsSync(diskPath)).toBe(false);
  });

  it('Benutzer & Berechtigungsgruppen: Liste, Detail, Delete, Gruppen-CRUD & Nicht-Admin 403', async () => {
    expect((await request(app).get('/api/users').set(bearer(plainToken))).status).toBe(403);
    expect((await request(app).post('/api/users/groups').set(bearer(plainToken)).send({ name: 'X' })).status).toBe(403);

    const grp = await request(app).post('/api/users/groups').set(authHeader())
      .send({ name: `Vitest-PG-${SUFFIX}`, description: 'Testgruppe', br1: true });
    expect(grp.status).toBe(201);
    const grpId = grp.body.data.id;

    const grpList = await request(app).get('/api/users/groups').set(authHeader());
    expect(grpList.status).toBe(200);
    expect(grpList.body.data.some((g: { id: number }) => g.id === grpId)).toBe(true);

    const grpUpd = await request(app).put(`/api/users/groups/${grpId}`).set(authHeader())
      .send({ br2: true, description: 'Geändert' });
    expect(grpUpd.status).toBe(200);
    expect(grpUpd.body.data.br2).toBe(true);

    // Benutzer anlegen, listen, einzeln abrufen, löschen
    const uCreate = await request(app).post('/api/users').set(authHeader()).send({
      username: `vitest-deluser-${SUFFIX}`,
      password: 'ValidPassword1',
      name: 'Temp User',
      groupId: grpId,
    });
    expect(uCreate.status).toBe(201);
    const uid = uCreate.body.data.id;

    try {
      const uList = await request(app).get('/api/users').set(authHeader())
        .query({ search: `vitest-deluser-${SUFFIX}` });
      expect(uList.status).toBe(200);
      expect(uList.body.data.some((u: { id: number }) => u.id === uid)).toBe(true);

      const uGet = await request(app).get(`/api/users/${uid}`).set(authHeader());
      expect(uGet.status).toBe(200);
      expect(uGet.body.data.username).toBe(`vitest-deluser-${SUFFIX}`);
      expect(uGet.body.data.password).toBeUndefined();

      expect((await request(app).delete(`/api/users/${uid}`).set(authHeader())).status).toBe(200);
      expect((await request(app).delete(`/api/users/groups/${grpId}`).set(authHeader())).status).toBe(200);
    } finally {
      await prisma.user.deleteMany({ where: { id: uid } });
      await prisma.permissionGroup.deleteMany({ where: { id: grpId } });
    }
  });

  it('S2 Lage: Geo-Route, Bericht-Detail, Lage beenden/reaktivieren & Schutz versendeter Berichte', async () => {
    const geoMissing = await request(app).get('/api/s2/geo').set(authHeader());
    expect(geoMissing.status).toBe(400);

    const geoOk = await request(app).get('/api/s2/geo').set(authHeader()).query({ q: 'Trierer Straße' });
    expect(geoOk.status).toBe(200);
    expect(Array.isArray(geoOk.body.data)).toBe(true);

    const lage = await request(app).post('/api/s2/lagen').set(authHeader()).send({
      name: `Vitest-ExtS2-${SUFFIX}`,
      kommune: 'Gemeinde Heusweiler',
      isExercise: true,
    });
    expect(lage.status).toBe(201);
    s2LageId = lage.body.data.id;

    // Status beendet setzt endedAt; aktiv löscht endedAt
    const ended = await request(app).put(`/api/s2/lagen/${s2LageId}`).set(authHeader())
      .send({ version: lage.body.data.version, status: 'beendet' });
    expect(ended.status).toBe(200);
    expect(ended.body.data.endedAt).not.toBeNull();

    const reopened = await request(app).put(`/api/s2/lagen/${s2LageId}`).set(authHeader())
      .send({ version: ended.body.data.version, status: 'aktiv' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data.endedAt).toBeNull();

    // Bericht erstellen, abrufen, als versendet markieren -> Löschen verboten (400)
    const b = await request(app).post(`/api/s2/lagen/${s2LageId}/berichte`).set(authHeader()).send({});
    expect(b.status).toBe(201);
    const berichtId = b.body.data.id;

    const bGet = await request(app).get(`/api/s2/berichte/${berichtId}`).set(authHeader());
    expect(bGet.status).toBe(200);
    expect(bGet.body.data.lfdNr).toBe(1);

    const sent = await request(app).put(`/api/s2/berichte/${berichtId}`).set(authHeader())
      .send({ version: b.body.data.version, status: 'versendet' });
    expect(sent.status).toBe(200);

    const delSent = await request(app).delete(`/api/s2/berichte/${berichtId}`).set(authHeader());
    expect(delSent.status).toBe(400);
  });
});
