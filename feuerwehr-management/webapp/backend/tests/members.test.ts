import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { BIT_OPERATIONS, BIT_VEHICLES } from '../src/config/permissionBits';
import { authHeader } from './setup';

// Mitgliederverwaltung: Stammdaten-CRUD, Historie, Sub-Ressourcen (Angehörige, Arbeitgeber,
// Bank, Untersuchungen, Verfügbarkeit, Lehrgänge inkl. Qualifikations-Sync, AGT, Abwesenheiten),
// Gruppen und Berechtigungsprüfung (Admin vs. Picker vs. ohne Recht).

const SUFFIX = `${process.pid}-${Date.now()}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let memberGroupId: number;
let courseCategoryId: number;
let noPermGroupId: number;
let opsGroupId: number;
let noPermUserId: number;
let opsUserId: number;
let noPermToken: string;
let opsToken: string;
let memberId: number;

describe('Mitgliederverwaltung (CRUD, Sub-Ressourcen & RBAC)', () => {
  beforeAll(async () => {
    memberGroupId = (await prisma.memberGroup.create({
      data: { name: `Vitest-Gruppe-${SUFFIX}` },
    })).id;

    courseCategoryId = (await prisma.courseCategory.create({
      data: { name: `Vitest-AGT-${SUFFIX}`, qualificationField: 'qualAGT' },
    })).id;

    noPermGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-mem-noperm-${SUFFIX}`, [BIT_VEHICLES]: true },
    })).id;
    opsGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-mem-ops-${SUFFIX}`, [BIT_OPERATIONS]: true },
    })).id;

    const u1 = await prisma.user.create({
      data: { username: `vitest-mem-u1-${SUFFIX}`, password: 'x', groupId: noPermGroupId },
    });
    const u2 = await prisma.user.create({
      data: { username: `vitest-mem-u2-${SUFFIX}`, password: 'x', groupId: opsGroupId },
    });
    noPermUserId = u1.id;
    opsUserId = u2.id;
    noPermToken = signAccessToken({ userId: u1.id, username: u1.username, isAdmin: false, groupId: noPermGroupId });
    opsToken = signAccessToken({ userId: u2.id, username: u2.username, isAdmin: false, groupId: opsGroupId });
  });

  afterAll(async () => {
    if (memberId) {
      await prisma.member.deleteMany({ where: { id: memberId } });
    }
    await prisma.memberGroup.deleteMany({ where: { name: { startsWith: `Vitest-Gruppe-${SUFFIX}` } } });
    await prisma.courseCategory.deleteMany({ where: { id: courseCategoryId } });
    await prisma.user.deleteMany({ where: { id: { in: [noPermUserId, opsUserId] } } });
    await prisma.permissionGroup.deleteMany({ where: { id: { in: [noPermGroupId, opsGroupId] } } });
  });

  it('Gruppen: Admin kann Mitgliedergruppen lesen, anlegen und aktualisieren', async () => {
    const list = await request(app).get('/api/members/groups').set(authHeader());
    expect(list.status).toBe(200);
    expect(list.body.data.some((g: { id: number }) => g.id === memberGroupId)).toBe(true);

    const created = await request(app).post('/api/members/groups').set(authHeader())
      .send({ name: `Vitest-Gruppe-${SUFFIX}-Neu` });
    expect(created.status).toBe(201);
    const newGroupId = created.body.data.id;

    const updated = await request(app).put(`/api/members/groups/${newGroupId}`).set(authHeader())
      .send({ name: `Vitest-Gruppe-${SUFFIX}-Geaendert` });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe(`Vitest-Gruppe-${SUFFIX}-Geaendert`);

    await prisma.memberGroup.deleteMany({ where: { id: newGroupId } });
  });

  it('RBAC: Ohne BIT_OPERATIONS/BIT_TRAINING ist selbst die Mitgliederliste verboten (403)', async () => {
    const resList = await request(app).get('/api/members').set(bearer(noPermToken));
    expect(resList.status).toBe(403);

    const resGroups = await request(app).get('/api/members/groups').set(bearer(noPermToken));
    expect(resGroups.status).toBe(403);
  });

  it('Stammdaten CRUD & Änderungshistorie', async () => {
    const created = await request(app).post('/api/members').set(authHeader()).send({
      firstName: 'Max',
      lastName: `Mustermann-${SUFFIX}`,
      rank: 'Feuerwehrmann',
      groupId: memberGroupId,
      email: `max-${SUFFIX}@example.invalid`,
      birthDate: '1992-05-10',
      qualFirstAid: true,
    });
    expect(created.status).toBe(201);
    memberId = created.body.data.id;
    expect(created.body.data.firstName).toBe('Max');
    expect(created.body.data.qualFirstAid).toBe(true);

    // Filterung & Suche auf Liste
    const filtered = await request(app).get('/api/members').set(authHeader())
      .query({ search: `Mustermann-${SUFFIX}`, groupId: memberGroupId, rank: 'Feuerwehrmann', isInactive: 'false' });
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].id).toBe(memberId);

    // Einzelabruf
    const single = await request(app).get(`/api/members/${memberId}`).set(authHeader());
    expect(single.status).toBe(200);
    expect(single.body.data.email).toBe(`max-${SUFFIX}@example.invalid`);

    // 404 für unbekannte ID
    const missing = await request(app).get('/api/members/2147483000').set(authHeader());
    expect(missing.status).toBe(404);

    // Update erzeugt Historien-Eintrag
    const updated = await request(app).put(`/api/members/${memberId}`).set(authHeader())
      .send({ rank: 'Oberfeuerwehrmann', qualMachinist: true });
    expect(updated.status).toBe(200);
    expect(updated.body.data.rank).toBe('Oberfeuerwehrmann');

    const history = await request(app).get(`/api/members/${memberId}/history`).set(authHeader());
    expect(history.status).toBe(200);
    const fields = history.body.data.map((h: { field: string }) => h.field);
    expect(fields).toContain('Angelegt');
    expect(fields).toContain('Dienstgrad');
    expect(fields).toContain('Maschinist');
  });

  it('RBAC: Mit BIT_OPERATIONS kein Detail-, Schreib- oder Sub-Ressourcen-Zugriff (403)', async () => {
    const h = bearer(opsToken);
    const list = await request(app).get('/api/members').set(h).query({ search: `Mustermann-${SUFFIX}` });
    expect(list.status).toBe(200);
    expect(list.body.data[0].email).toBeUndefined();

    expect((await request(app).get(`/api/members/${memberId}`).set(h)).status).toBe(403);
    expect((await request(app).get(`/api/members/${memberId}/history`).set(h)).status).toBe(403);
    expect((await request(app).post('/api/members').set(h).send({ firstName: 'A', lastName: 'B' })).status).toBe(403);
    expect((await request(app).put(`/api/members/${memberId}`).set(h).send({ rank: 'X' })).status).toBe(403);
    expect((await request(app).put(`/api/members/${memberId}/bank`).set(h).send({ iban: 'DE00' })).status).toBe(403);
    expect((await request(app).delete(`/api/members/${memberId}`).set(h)).status).toBe(403);
  });

  it('Angehörige (Family) CRUD', async () => {
    const created = await request(app).post(`/api/members/${memberId}/family`).set(authHeader())
      .send({ name: 'Erika Mustermann', phone: '0170-12345', relationship: 'Ehepartnerin' });
    expect(created.status).toBe(201);
    const familyId = created.body.data.id;

    const updated = await request(app).put(`/api/members/${memberId}/family/${familyId}`).set(authHeader())
      .send({ phone: '0170-99999' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.phone).toBe('0170-99999');

    const del = await request(app).delete(`/api/members/${memberId}/family/${familyId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect(await prisma.memberFamily.count({ where: { id: familyId } })).toBe(0);
  });

  it('Arbeitgeber, Bank, Untersuchung und Verfügbarkeit (Upsert & Create)', async () => {
    const work = await request(app).put(`/api/members/${memberId}/work`).set(authHeader())
      .send({ employer: 'Muster GmbH', city: 'Heusweiler' });
    expect(work.status).toBe(200);
    expect(work.body.data.employer).toBe('Muster GmbH');

    const workUpdate = await request(app).put(`/api/members/${memberId}/work`).set(authHeader())
      .send({ employer: 'Muster AG' });
    expect(workUpdate.status).toBe(200);
    expect(workUpdate.body.data.employer).toBe('Muster AG');

    const bank = await request(app).put(`/api/members/${memberId}/bank`).set(authHeader())
      .send({ iban: 'DE89370400440532013000', bic: 'COBADEFFXXX', bankName: 'Testbank' });
    expect(bank.status).toBe(200);
    expect(bank.body.data.iban).toBe('DE89370400440532013000');

    const exam = await request(app).put(`/api/members/${memberId}/examination`).set(authHeader())
      .send({ g26Date: '2028-06-01', notifyG26: true });
    expect(exam.status).toBe(200);
    expect(exam.body.data.notifyG26).toBe(true);

    const av = await request(app).post(`/api/members/${memberId}/availability`).set(authHeader())
      .send({ status: 'verfuegbar', validFrom: '2026-01-01', notes: 'Tagsüber' });
    expect(av.status).toBe(201);
    expect(av.body.data.status).toBe('verfuegbar');
  });

  it('Lehrgänge am Mitglied synchronisieren Qualifikation bei Abschluss', async () => {
    const created = await request(app).post(`/api/members/${memberId}/courses`).set(authHeader())
      .send({ categoryId: courseCategoryId, status: 'pending', startDate: '2026-03-01' });
    expect(created.status).toBe(201);
    const courseId = created.body.data.id;

    let m = await prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    expect(m.qualAGT).toBe(false);

    const updated = await request(app).put(`/api/members/${memberId}/courses/${courseId}`).set(authHeader())
      .send({ status: 'completed', endDate: '2026-03-05' });
    expect(updated.status).toBe(200);

    m = await prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    expect(m.qualAGT).toBe(true);

    const courses = await request(app).get(`/api/members/${memberId}/courses`).set(authHeader());
    expect(courses.status).toBe(200);
    expect(courses.body.data.some((c: { id: number }) => c.id === courseId)).toBe(true);
  });

  it('AGT-Nachweise und Abwesenheiten CRUD', async () => {
    const agt = await request(app).post(`/api/members/${memberId}/agt-records`).set(authHeader())
      .send({ type: 'strecke', date: '2026-02-15', result: 'bestanden', notes: 'Strecke Sulzbach' });
    expect(agt.status).toBe(201);
    const recordId = agt.body.data.id;

    const agtList = await request(app).get(`/api/members/${memberId}/agt-records`).set(authHeader());
    expect(agtList.status).toBe(200);
    expect(agtList.body.data.some((r: { id: number }) => r.id === recordId)).toBe(true);

    const agtDel = await request(app).delete(`/api/members/${memberId}/agt-records/${recordId}`).set(authHeader());
    expect(agtDel.status).toBe(200);

    const abs = await request(app).post(`/api/members/${memberId}/absences`).set(authHeader())
      .send({ date: '2026-04-01', reason: 1, notes: 'Osterferien' });
    expect(abs.status).toBe(201);
    const absenceId = abs.body.data.id;

    const absUpd = await request(app).put(`/api/members/${memberId}/absences/${absenceId}`).set(authHeader())
      .send({ notes: 'Geändert' });
    expect(absUpd.status).toBe(200);
    expect(absUpd.body.data.notes).toBe('Geändert');

    const absDel = await request(app).delete(`/api/members/${memberId}/absences/${absenceId}`).set(authHeader());
    expect(absDel.status).toBe(200);
  });

  it('Soft-Delete markiert Mitglied als gelöscht und verbirgt es beim Einzelabruf (404)', async () => {
    const del = await request(app).delete(`/api/members/${memberId}`).set(authHeader());
    expect(del.status).toBe(200);

    const after = await request(app).get(`/api/members/${memberId}`).set(authHeader());
    expect(after.status).toBe(404);

    const row = await prisma.member.findUniqueOrThrow({ where: { id: memberId } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.isInactive).toBe(true);
  });
});
