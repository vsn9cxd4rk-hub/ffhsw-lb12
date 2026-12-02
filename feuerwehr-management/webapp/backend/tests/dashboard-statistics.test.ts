import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { BIT_OPERATIONS } from '../src/config/permissionBits';
import { authHeader } from './setup';

// Dashboard-Statistiken (/api/dashboard/statistics/:type) & Benachrichtigungen:
// Aggregationslogik für Einsätze (Monate, Stichworte, Ortsteile, Ergebnis, Tageszeit/Risiko,
// Wochentage, Personalpositionen), Mitglieder, Ausbildung, ungültiger Typ und RBAC.

const SUFFIX = `${process.pid}-${Date.now()}`;
const TEST_YEAR = 2095;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let noOpsGroupId: number;
let opsGroupId: number;
let noOpsUserId: number;
let opsUserId: number;
let noOpsToken: string;
let opsToken: string;
let memberId: number;
let courseCategoryId: number;
let courseId: number;
let op1Id: number;
let op2Id: number;

describe('Dashboard-Statistiken & Benachrichtigungen', () => {
  beforeAll(async () => {
    noOpsGroupId = (await prisma.permissionGroup.create({ data: { name: `vitest-stat-noops-${SUFFIX}` } })).id;
    opsGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-stat-ops-${SUFFIX}`, [BIT_OPERATIONS]: true },
    })).id;

    const u1 = await prisma.user.create({
      data: { username: `vitest-stat-u1-${SUFFIX}`, password: 'x', groupId: noOpsGroupId },
    });
    const u2 = await prisma.user.create({
      data: { username: `vitest-stat-u2-${SUFFIX}`, password: 'x', groupId: opsGroupId },
    });
    noOpsUserId = u1.id;
    opsUserId = u2.id;
    noOpsToken = signAccessToken({ userId: u1.id, username: u1.username, isAdmin: false, groupId: noOpsGroupId });
    opsToken = signAccessToken({ userId: u2.id, username: u2.username, isAdmin: false, groupId: opsGroupId });

    memberId = (await prisma.member.create({
      data: { firstName: 'Stat', lastName: `Tester-${SUFFIX}` },
    })).id;

    courseCategoryId = (await prisma.courseCategory.create({
      data: { name: `Vitest-StatCat-${SUFFIX}` },
    })).id;
    courseId = (await prisma.course.create({
      data: { memberId, categoryId: courseCategoryId, status: 'completed' },
    })).id;

    // Zwei Einsätze im isolierten Testjahr 2095:
    // 1) Früh (08:30), 1+3 = 4 Kräfte -> KRITISCH (<6), Realeinsatz, aktiv beteiligt
    // 2) Mittag (16:15), 2+8 = 10 Kräfte -> KEIN RISIKO (>8), Fehlalarm, nicht aktiv beteiligt
    op1Id = (await prisma.operation.create({
      data: {
        operationNumber: `STAT1-${SUFFIX.slice(-6)}`,
        date: new Date(`${TEST_YEAR}-03-10T08:30:00Z`),
        keyword: 'Brand 2',
        location: 'Hauptstraße 1',
        district: 'Wahlschied',
        alarmTime: '08:30',
        operationResult: 'Realeinsatz',
        wasActivelyInvolved: true,
        leaderCount: 1,
        memberCount: 3,
      },
    })).id;

    op2Id = (await prisma.operation.create({
      data: {
        operationNumber: `STAT2-${SUFFIX.slice(-6)}`,
        date: new Date(`${TEST_YEAR}-07-15T16:15:00Z`),
        keyword: 'BMA',
        location: 'Industrieweg 2',
        district: 'Heusweiler',
        alarmTime: '16:15',
        operationResult: 'Fehlalarm',
        wasActivelyInvolved: false,
        leaderCount: 2,
        memberCount: 8,
      },
    })).id;

    await prisma.operationPersonnel.createMany({
      data: [
        { operationId: op1Id, memberId, function: 'Gruppenführer', vehicleName: 'HLF 20' },
        { operationId: op2Id, memberId, function: 'Maschinist', vehicleName: 'HLF 20' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.operation.deleteMany({ where: { id: { in: [op1Id, op2Id] } } });
    await prisma.course.deleteMany({ where: { id: courseId } });
    await prisma.courseCategory.deleteMany({ where: { id: courseCategoryId } });
    await prisma.member.deleteMany({ where: { id: memberId } });
    await prisma.user.deleteMany({ where: { id: { in: [noOpsUserId, opsUserId] } } });
    await prisma.permissionGroup.deleteMany({ where: { id: { in: [noOpsGroupId, opsGroupId] } } });
  });

  it('RBAC: Statistik-Endpunkt erfordert BIT_OPERATIONS (403 ohne, 200 mit)', async () => {
    expect((await request(app).get('/api/dashboard/statistics/operations').set(bearer(noOpsToken))).status).toBe(403);
    expect((await request(app).get('/api/dashboard/statistics/operations').set(bearer(opsToken)).query({ year: TEST_YEAR })).status).toBe(200);
  });

  it('GET /api/dashboard/statistics/operations aggregiert Monate, Stichworte, Tageszeiten, Risiko & Personal', async () => {
    const res = await request(app).get('/api/dashboard/statistics/operations')
      .set(authHeader())
      .query({ year: String(TEST_YEAR) });
    expect(res.status).toBe(200);
    const d = res.body.data;

    expect(d.total).toBe(2);
    expect(d.totalReal).toBe(1);
    expect(d.totalFalse).toBe(1);
    expect(d.activeInvolved).toEqual({ yes: 1, no: 1 });
    expect(d.byMonth).toHaveLength(12);
    expect(d.byMonth[2]).toBe(1); // März (0-basiert)
    expect(d.byMonth[6]).toBe(1); // Juli

    expect(d.byKeyword).toEqual(expect.arrayContaining([
      { keyword: 'Brand 2', count: 1 },
      { keyword: 'BMA', count: 1 },
    ]));
    expect(d.byDistrict).toEqual(expect.arrayContaining([
      { district: 'Wahlschied', count: 1, percent: 50 },
      { district: 'Heusweiler', count: 1, percent: 50 },
    ]));

    const frueh = d.byTimeOfDay.find((t: { interval: string }) => t.interval === 'FRUEH');
    const mittag = d.byTimeOfDay.find((t: { interval: string }) => t.interval === 'MITTAG');
    expect(frueh).toEqual({ interval: 'FRUEH', count: 1, avgPersonnel: 4, risk: 'KRITISCH' });
    expect(mittag).toEqual({ interval: 'MITTAG', count: 1, avgPersonnel: 10, risk: 'KEIN RISIKO' });

    expect(d.byDayOfWeek).toHaveLength(7);
    const person = d.byPersonnel.find((p: { name: string }) => p.name === `Stat Tester-${SUFFIX}`);
    expect(person).toBeDefined();
    expect(person.total).toBe(2);
    expect(person.positions.GF).toBe(1);
    expect(person.positions.MA).toBe(1);
  });

  it('GET /api/dashboard/statistics/members liefert Gruppen-, Dienstgrad- und Aktiv/Inaktiv-Zahlen', async () => {
    const res = await request(app).get('/api/dashboard/statistics/members').set(authHeader());
    expect(res.status).toBe(200);
    expect(typeof res.body.data.totalActive).toBe('number');
    expect(typeof res.body.data.totalInactive).toBe('number');
    expect(Array.isArray(res.body.data.byGroup)).toBe(true);
    expect(Array.isArray(res.body.data.byRank)).toBe(true);
  });

  it('GET /api/dashboard/statistics/training aggregiert Lehrgänge nach Kategorie', async () => {
    const res = await request(app).get('/api/dashboard/statistics/training').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBeGreaterThanOrEqual(1);
    const cat = res.body.data.byCategory.find((c: { name: string }) => c.name === `Vitest-StatCat-${SUFFIX}`);
    expect(cat).toEqual({ name: `Vitest-StatCat-${SUFFIX}`, total: 1, completed: 1 });
  });

  it('Unbekannter Statistiktyp wird mit 400 abgelehnt', async () => {
    const res = await request(app).get('/api/dashboard/statistics/gibtsnicht').set(authHeader());
    expect(res.status).toBe(400);
  });

  it('GET /api/dashboard/notifications liefert Liste für Admin und blendet Medical für Nicht-Admins aus', async () => {
    const adminRes = await request(app).get('/api/dashboard/notifications').set(authHeader());
    expect(adminRes.status).toBe(200);
    expect(Array.isArray(adminRes.body.data)).toBe(true);

    const nonAdminRes = await request(app).get('/api/dashboard/notifications').set(bearer(noOpsToken));
    expect(nonAdminRes.status).toBe(200);
    expect(Array.isArray(nonAdminRes.body.data)).toBe(true);
    const types = nonAdminRes.body.data.map((i: { type: string }) => i.type);
    expect(types).not.toContain('medical');
  });
});
