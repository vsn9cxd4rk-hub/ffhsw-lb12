import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { BIT_VEHICLES } from '../src/config/permissionBits';
import { authHeader } from './setup';

// Fahrzeuge: CRUD, Filter isRetired, Fahrzeugprüfungen (TÜV/SP/Service),
// Fahrtenbuch-Abruf, Fahrzeug-Geräteprüfungen und RBAC (BIT_VEHICLES).

const SUFFIX = `${process.pid}-${Date.now()}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let noVehGroupId: number;
let vehGroupId: number;
let noVehUserId: number;
let vehUserId: number;
let noVehToken: string;
let vehToken: string;
let vehicleId: number;

describe('Fahrzeugverwaltung (CRUD, Prüfungen, Fahrtenbuch & RBAC)', () => {
  beforeAll(async () => {
    noVehGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-noveh-${SUFFIX}` },
    })).id;
    vehGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-veh-${SUFFIX}`, [BIT_VEHICLES]: true },
    })).id;

    const u1 = await prisma.user.create({
      data: { username: `vitest-noveh-${SUFFIX}`, password: 'x', groupId: noVehGroupId },
    });
    const u2 = await prisma.user.create({
      data: { username: `vitest-veh-${SUFFIX}`, password: 'x', groupId: vehGroupId },
    });
    noVehUserId = u1.id;
    vehUserId = u2.id;
    noVehToken = signAccessToken({ userId: u1.id, username: u1.username, isAdmin: false, groupId: noVehGroupId });
    vehToken = signAccessToken({ userId: u2.id, username: u2.username, isAdmin: false, groupId: vehGroupId });
  });

  afterAll(async () => {
    if (vehicleId) {
      await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [noVehUserId, vehUserId] } } });
    await prisma.permissionGroup.deleteMany({ where: { id: { in: [noVehGroupId, vehGroupId] } } });
  });

  it('RBAC: Ohne BIT_VEHICLES ist Zugriff auf Fahrzeuge verboten (403)', async () => {
    expect((await request(app).get('/api/vehicles').set(bearer(noVehToken))).status).toBe(403);
    expect((await request(app).post('/api/vehicles').set(bearer(noVehToken)).send({ name: 'X' })).status).toBe(403);
  });

  it('Fahrzeug anlegen, lesen, filtern und aktualisieren (mit BIT_VEHICLES)', async () => {
    const h = bearer(vehToken);
    const created = await request(app).post('/api/vehicles').set(h).send({
      name: `Vitest-HLF-${SUFFIX}`,
      callSign: `12/46-${SUFFIX.slice(-4)}`,
      licensePlate: 'SB-FW-999',
      isRetired: false,
      sortOrder: 99,
    });
    expect(created.status).toBe(201);
    vehicleId = created.body.data.id;

    const active = await request(app).get('/api/vehicles').set(h).query({ isRetired: 'false' });
    expect(active.status).toBe(200);
    expect(active.body.data.some((v: { id: number }) => v.id === vehicleId)).toBe(true);

    const retired = await request(app).get('/api/vehicles').set(h).query({ isRetired: 'true' });
    expect(retired.status).toBe(200);
    expect(retired.body.data.some((v: { id: number }) => v.id === vehicleId)).toBe(false);

    const single = await request(app).get(`/api/vehicles/${vehicleId}`).set(h);
    expect(single.status).toBe(200);
    expect(single.body.data.name).toBe(`Vitest-HLF-${SUFFIX}`);

    expect((await request(app).get('/api/vehicles/2147483000').set(h)).status).toBe(404);

    const updated = await request(app).put(`/api/vehicles/${vehicleId}`).set(h)
      .send({ licensePlate: 'SB-FW-112', isRetired: true });
    expect(updated.status).toBe(200);
    expect(updated.body.data.licensePlate).toBe('SB-FW-112');
    expect(updated.body.data.isRetired).toBe(true);
  });

  it('Fahrzeugprüfungen (TÜV/SP/Service) anlegen und aktualisieren (Upsert)', async () => {
    const first = await request(app).put(`/api/vehicles/${vehicleId}/inspection`).set(authHeader()).send({
      tuevDate: '2027-06-01',
      spDate: '2026-12-01',
      notifyTuev: true,
      notes: 'Erstprüfung',
    });
    expect(first.status).toBe(200);
    expect(first.body.data.notifyTuev).toBe(true);
    expect(first.body.data.notes).toBe('Erstprüfung');

    const second = await request(app).put(`/api/vehicles/${vehicleId}/inspection`).set(authHeader()).send({
      serviceDate: '2027-01-15',
      spDate: null,
      notes: 'Aktualisiert',
    });
    expect(second.status).toBe(200);
    expect(second.body.data.spDate).toBeNull();
    expect(second.body.data.notes).toBe('Aktualisiert');
  });

  it('Fahrtenbuch-Liste liefert Einträge paginiert und absteigend sortiert', async () => {
    await request(app).post(`/api/vehicles/${vehicleId}/logbook`).set(authHeader()).send({
      date: '2026-03-01', driver: 'Fahrer A', purpose: 'Übungsfahrt', startMileage: 1000, endMileage: 1020,
    });
    await request(app).post(`/api/vehicles/${vehicleId}/logbook`).set(authHeader()).send({
      date: '2026-03-10', driver: 'Fahrer B', purpose: 'Einsatzfahrt', startMileage: 1020, endMileage: 1050,
    });

    const res = await request(app).get(`/api/vehicles/${vehicleId}/logbook`).set(authHeader()).query({ page: '1' });
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(2);
    expect(res.body.data.page).toBe(1);
    expect(res.body.data.data[0].driver).toBe('Fahrer B');
    expect(res.body.data.data[1].driver).toBe('Fahrer A');
  });

  it('Geräteprüfungen am Fahrzeug: anlegen, abrufen und aktualisieren', async () => {
    const created = await request(app).post(`/api/vehicles/${vehicleId}/equipment-inspections`).set(authHeader()).send({
      type: 'Steckleiter',
      lastInspection: '2026-01-10',
      nextInspection: '2027-01-10',
      notes: 'ohne Mängel',
    });
    expect(created.status).toBe(201);
    const inspId = created.body.data.id;

    const list = await request(app).get(`/api/vehicles/${vehicleId}/equipment-inspections`).set(authHeader());
    expect(list.status).toBe(200);
    expect(list.body.data.some((i: { id: number }) => i.id === inspId)).toBe(true);

    const updated = await request(app).put(`/api/vehicles/${vehicleId}/equipment-inspections/${inspId}`).set(authHeader()).send({
      notes: 'Nachprüfung io',
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.notes).toBe('Nachprüfung io');
  });

  it('Fahrzeug löschen entfernt Datensatz vollständig', async () => {
    const del = await request(app).delete(`/api/vehicles/${vehicleId}`).set(authHeader());
    expect(del.status).toBe(200);
    expect(await prisma.vehicle.count({ where: { id: vehicleId } })).toBe(0);
    vehicleId = 0;
  });
});
