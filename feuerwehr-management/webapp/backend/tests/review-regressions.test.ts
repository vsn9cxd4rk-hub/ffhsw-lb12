import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';
import request from 'supertest';
import PizZip from 'pizzip';
import app from '../src/app';
import { prisma } from '../src/config/database';
import { signAccessToken } from '../src/config/jwt';
import { BIT_EQUIPMENT } from '../src/config/permissionBits';
import { resolveUploadPath } from '../src/utils/files';
import { authService } from '../src/services/auth.service';
import { mail } from '../src/services/s2/export';
import { erzeugeLagekarte } from '../src/services/s2/lagekarte';
import { authHeader } from './setup';

// Regressionstests für sämtliche im Review (REVIEW-2026-12-02.md) behobenen Fehler:
// errorHandler-Durchleitung, Parent-Ownership, Prüfbuch-Kriterien & Schedule, Training-Quali-Sync,
// DeviceClass-Cascade-Delete, verwaiste Uploads, Dashboard-RBAC, CORS, Fahrtenbuch, S2, Auth & Backup-Skripte.

const SUFFIX = `${process.pid}-${Date.now()}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const VALID_PDF = Buffer.from('%PDF-1.4\n% Vitest Regression PDF\n%%EOF\n');

let plainGroupId: number;
let eqCustomGroupId: number;
let plainUserId: number;
let eqUserId: number;
let plainToken: string;
let member1Id: number;
let member2Id: number;
let eqMemberId: number;
let veh1Id: number;
let veh2Id: number;
let op1Id: number;
let op2Id: number;
let event1Id: number;
let event2Id: number;
let art1Id: number;
let art2Id: number;
let warehouseId: number;
let inspTypeId: number;
let s2LageId: number;

describe('Review-Regressionstests (REVIEW-2026-12-02)', () => {
  beforeAll(async () => {
    plainGroupId = (await prisma.permissionGroup.create({ data: { name: `vitest-reg-plain-${SUFFIX}` } })).id;
    // bewusst ohne "Gerätewart" im Gruppennamen, aber mit BIT_EQUIPMENT (br3)
    eqCustomGroupId = (await prisma.permissionGroup.create({
      data: { name: `vitest-reg-technik-${SUFFIX}`, [BIT_EQUIPMENT]: true },
    })).id;

    member1Id = (await prisma.member.create({ data: { firstName: 'Reg1', lastName: `Member-${SUFFIX}` } })).id;
    member2Id = (await prisma.member.create({ data: { firstName: 'Reg2', lastName: `Member-${SUFFIX}` } })).id;
    eqMemberId = (await prisma.member.create({ data: { firstName: 'Pruefer', lastName: `Technik-${SUFFIX}` } })).id;

    const u1 = await prisma.user.create({
      data: { username: `vitest-reg-plain-${SUFFIX}`, password: 'x', groupId: plainGroupId },
    });
    const u2 = await prisma.user.create({
      data: { username: `vitest-reg-eq-${SUFFIX}`, password: 'x', groupId: eqCustomGroupId, memberId: eqMemberId },
    });
    plainUserId = u1.id;
    eqUserId = u2.id;
    plainToken = signAccessToken({ userId: u1.id, username: u1.username, isAdmin: false, groupId: plainGroupId });

    veh1Id = (await prisma.vehicle.create({ data: { name: `Vitest-RegVeh1-${SUFFIX}` } })).id;
    veh2Id = (await prisma.vehicle.create({ data: { name: `Vitest-RegVeh2-${SUFFIX}` } })).id;
    op1Id = (await prisma.operation.create({
      data: { operationNumber: `RG1-${SUFFIX.slice(-6)}`, date: new Date('2026-06-01'), keyword: 'TH', location: 'A' },
    })).id;
    op2Id = (await prisma.operation.create({
      data: { operationNumber: `RG2-${SUFFIX.slice(-6)}`, date: new Date('2026-06-02'), keyword: 'TH', location: 'B' },
    })).id;
    event1Id = (await prisma.event.create({ data: { name: `Vitest-RegEv1-${SUFFIX}`, date: new Date('2026-06-01'), category: 2 } })).id;
    event2Id = (await prisma.event.create({ data: { name: `Vitest-RegEv2-${SUFFIX}`, date: new Date('2026-06-02'), category: 2 } })).id;
    warehouseId = (await prisma.warehouse.create({ data: { name: `Vitest-RegWh-${SUFFIX}` } })).id;
    art1Id = (await prisma.article.create({ data: { name: `Vitest-RegArt1-${SUFFIX}`, warehouseId, inspectionInterval: 12 } })).id;
    art2Id = (await prisma.article.create({ data: { name: `Vitest-RegArt2-${SUFFIX}`, warehouseId, inspectionInterval: 12 } })).id;
    inspTypeId = (await prisma.inspectionType.create({ data: { name: `Vitest-RegType-${SUFFIX}` } })).id;
  });

  afterAll(async () => {
    if (s2LageId) await prisma.s2Lage.deleteMany({ where: { id: s2LageId } });
    await prisma.article.deleteMany({ where: { id: { in: [art1Id, art2Id] } } });
    await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
    await prisma.inspectionType.deleteMany({ where: { id: inspTypeId } });
    await prisma.event.deleteMany({ where: { id: { in: [event1Id, event2Id] } } });
    await prisma.operation.deleteMany({ where: { id: { in: [op1Id, op2Id] } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [veh1Id, veh2Id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [plainUserId, eqUserId] } } });
    await prisma.member.deleteMany({ where: { id: { in: [member1Id, member2Id, eqMemberId] } } });
    await prisma.permissionGroup.deleteMany({ where: { id: { in: [plainGroupId, eqCustomGroupId] } } });
  });

  it('Zentraler errorHandler: ungültige ID -> 400, P2025 -> 404, P2002 -> 409, P2003 -> 409, ungültiges Datum -> 400', async () => {
    // ValidationError (NaN ID)
    expect((await request(app).get('/api/vehicles/abc').set(authHeader())).status).toBe(400);

    // P2025 (nicht gefunden)
    expect((await request(app).put('/api/vehicles/2147483000').set(authHeader()).send({ name: 'X' })).status).toBe(404);

    // P2002 (Unique-Konflikt)
    const dup = await request(app).post('/api/settings/inspection-types').set(authHeader())
      .send({ name: `Vitest-RegType-${SUFFIX}` });
    expect(dup.status).toBe(409);

    // P2003 (Foreign Key beim Löschen einer verwendeten Kategorie)
    const cat = await prisma.courseCategory.create({ data: { name: `Vitest-RegFK-${SUFFIX}` } });
    const course = await prisma.course.create({ data: { memberId: member1Id, categoryId: cat.id } });
    try {
      const fkRes = await request(app).delete(`/api/training/categories/${cat.id}`).set(authHeader());
      expect(fkRes.status).toBe(409);
    } finally {
      await prisma.course.deleteMany({ where: { id: course.id } });
      await prisma.courseCategory.deleteMany({ where: { id: cat.id } });
    }

    // Ungültiges Datum in convertDates -> 400
    const badDate = await request(app).post('/api/events').set(authHeader())
      .send({ name: `Vitest-BadDate-${SUFFIX}`, date: 'kein-datum', category: 2 });
    expect(badDate.status).toBe(400);
  });

  it('Parent-Ownership: Cross-Parent-Zugriffe auf Sub-Ressourcen liefern 404', async () => {
    // Event-Dokument gehört zu event1, Zugriff über event2 -> 404
    const evUp = await request(app).post(`/api/events/${event1Id}/documents`).set(authHeader())
      .attach('file', VALID_PDF, { filename: 'ev.pdf', contentType: 'application/pdf' });
    expect(evUp.status).toBe(201);
    const evDocId = evUp.body.data.id;
    expect((await request(app).get(`/api/events/${event2Id}/documents/${evDocId}/download`).set(authHeader())).status).toBe(404);
    expect((await request(app).delete(`/api/events/${event2Id}/documents/${evDocId}`).set(authHeader())).status).toBe(404);
    expect((await request(app).delete(`/api/events/${event1Id}/documents/${evDocId}`).set(authHeader())).status).toBe(200);

    // Operation time/personnel gehört zu op1, Zugriff über op2 -> 404
    const t = await prisma.operationTime.create({ data: { operationId: op1Id, vehicleName: 'HLF', leaderCount: 1, memberCount: 5 } });
    expect((await request(app).put(`/api/operations/${op2Id}/times/${t.id}`).set(authHeader()).send({ memberCount: 9 })).status).toBe(404);
    expect((await request(app).delete(`/api/operations/${op2Id}/times/${t.id}`).set(authHeader())).status).toBe(404);
    await prisma.operationTime.delete({ where: { id: t.id } });

    const p = await prisma.operationPersonnel.create({ data: { operationId: op1Id, memberId: member1Id, function: 'GF', vehicleName: 'HLF' } });
    expect((await request(app).put(`/api/operations/${op2Id}/personnel/${p.id}`).set(authHeader()).send({ function: 'MA' })).status).toBe(404);
    expect((await request(app).delete(`/api/operations/${op2Id}/personnel/${p.id}`).set(authHeader())).status).toBe(404);
    await prisma.operationPersonnel.delete({ where: { id: p.id } });

    // Assignment gehört zu art1, Zugriff über art2 -> 404
    const a = await prisma.articleAssignment.create({ data: { articleId: art1Id, warehouseId, quantity: 1 } });
    expect((await request(app).put(`/api/inventory/articles/${art2Id}/assignments/${a.id}`).set(authHeader()).send({ quantity: 5 })).status).toBe(404);
    expect((await request(app).delete(`/api/inventory/articles/${art2Id}/assignments/${a.id}`).set(authHeader())).status).toBe(404);
    await prisma.articleAssignment.delete({ where: { id: a.id } });

    // Member Family/Absence gehört zu member1, Zugriff über member2 -> 404
    const fam = await prisma.memberFamily.create({ data: { memberId: member1Id, name: 'Test' } });
    expect((await request(app).put(`/api/members/${member2Id}/family/${fam.id}`).set(authHeader()).send({ name: 'X' })).status).toBe(404);
    expect((await request(app).delete(`/api/members/${member2Id}/family/${fam.id}`).set(authHeader())).status).toBe(404);
    await prisma.memberFamily.delete({ where: { id: fam.id } });

    // Vehicle Logbook gehört zu veh1, Zugriff über veh2 -> 404
    const lb = await prisma.logbookEntry.create({
      data: { vehicleId: veh1Id, date: new Date('2026-06-01'), driver: 'A', purpose: 'Test', startMileage: 10, endMileage: 20 },
    });
    expect((await request(app).put(`/api/vehicles/${veh2Id}/logbook/${lb.id}`).set(authHeader()).send({ driver: 'B' })).status).toBe(404);
    await prisma.logbookEntry.delete({ where: { id: lb.id } });
  });

  it('Prüfbuch: leeres criterionResults [] wird abgelehnt, updateInspection nutzt Schedule, decommissionedDate ausgeblendet, getInspectors nutzt br3', async () => {
    const dc = await prisma.deviceClass.create({
      data: {
        name: `Vitest-RegDC-${SUFFIX}`,
        subclasses: {
          create: { name: 'Sub', criteria: { create: [{ name: 'K1' }] } },
        },
      },
      include: { subclasses: { include: { criteria: true } } },
    });
    const sub = dc.subclasses[0];
    const critId = sub.criteria[0].id;
    const art = await prisma.article.create({
      data: { name: `Vitest-RegInspArt-${SUFFIX}`, inspectionInterval: 12, deviceSubclassId: sub.id },
    });
    await prisma.articleInspectionSchedule.create({ data: { articleId: art.id, inspectionTypeId: inspTypeId, intervalMonths: 6 } });

    try {
      // Leeres Array darf Kriterienpflicht nicht umgehen
      const bypass = await request(app).post('/api/inspections').set(authHeader()).send({
        articleId: art.id,
        inspectedAt: '2026-01-15',
        inspectedBy: 'Vitest',
        criterionResults: [],
      });
      expect(bypass.status).toBe(400);

      // Prüfung mit Kriterium anlegen, dann über PUT auf Prüfart mit 6-Monats-Schedule umstellen
      const created = await request(app).post('/api/inspections').set(authHeader()).send({
        articleId: art.id,
        inspectedAt: '2026-01-15',
        inspectedBy: 'Vitest',
        criterionResults: [{ criterionId: critId, result: 'io' }],
      });
      expect(created.status).toBe(201);
      expect(new Date(created.body.data.nextDueDate).toISOString().slice(0, 10)).toBe('2027-01-15');

      const updated = await request(app).put(`/api/inspections/${created.body.data.id}`).set(authHeader()).send({
        inspectionTypeId: inspTypeId,
      });
      expect(updated.status).toBe(200);
      expect(new Date(updated.body.data.nextDueDate).toISOString().slice(0, 10)).toBe('2026-07-15');

      // Artikel mit decommissionedDate erscheint nicht in /due
      await prisma.article.update({ where: { id: art.id }, data: { decommissionedDate: new Date('2025-01-01') } });
      const due = await request(app).get('/api/inspections/due').set(authHeader()).query({ search: `Vitest-RegInspArt-${SUFFIX}` });
      expect(due.status).toBe(200);
      expect(due.body.data).toHaveLength(0);

      // DeviceClass mit existierenden InspectionCriterionResults sauber löschbar (kein P2003!)
      const delDc = await request(app).delete(`/api/settings/device-classes/${dc.id}`).set(authHeader());
      expect(delDc.status).toBe(200);

      // getInspectors findet Benutzer mit br3 auch ohne "Gerätewart" im Gruppennamen
      const inspList = await request(app).get('/api/inspections/inspectors').set(authHeader());
      expect(inspList.status).toBe(200);
      expect(inspList.body.data.some((m: { id: number }) => m.id === eqMemberId)).toBe(true);
    } finally {
      await prisma.article.deleteMany({ where: { id: art.id } });
      await prisma.deviceClass.deleteMany({ where: { id: dc.id } });
    }
  });

  it('Training-Controller synchronisiert Qualifikation bei Abschluss eines Lehrgangs', async () => {
    const cat = await prisma.courseCategory.create({
      data: { name: `Vitest-RegQual-${SUFFIX}`, qualificationField: 'qualTH1' },
    });
    const m = await prisma.member.create({ data: { firstName: 'Qual', lastName: `Sync-${SUFFIX}` } });
    try {
      const created = await request(app).post('/api/training/courses').set(authHeader()).send({
        memberId: m.id,
        categoryId: cat.id,
        status: 'pending',
      });
      expect(created.status).toBe(201);
      expect((await prisma.member.findUniqueOrThrow({ where: { id: m.id } })).qualTH1).toBe(false);

      const upd = await request(app).put(`/api/training/courses/${created.body.data.id}`).set(authHeader()).send({
        status: 'completed',
      });
      expect(upd.status).toBe(200);
      expect((await prisma.member.findUniqueOrThrow({ where: { id: m.id } })).qualTH1).toBe(true);
    } finally {
      await prisma.course.deleteMany({ where: { memberId: m.id } });
      await prisma.member.deleteMany({ where: { id: m.id } });
      await prisma.courseCategory.deleteMany({ where: { id: cat.id } });
    }
  });

  it('Löschen von Event, Einsatz, Artikel und Lehrgang entfernt zugehörige Upload-Dateien von der Festplatte', async () => {
    // Event + Doc
    const ev = await prisma.event.create({ data: { name: `Vitest-OrphanEv-${SUFFIX}`, date: new Date('2026-06-01'), category: 2 } });
    const evUp = await request(app).post(`/api/events/${ev.id}/documents`).set(authHeader())
      .attach('file', VALID_PDF, { filename: 'o1.pdf', contentType: 'application/pdf' });
    const evFile = resolveUploadPath(evUp.body.data.filePath)!;
    expect(fs.existsSync(evFile)).toBe(true);
    expect((await request(app).delete(`/api/events/${ev.id}`).set(authHeader())).status).toBe(200);
    expect(fs.existsSync(evFile)).toBe(false);

    // Operation + Doc
    const op = await prisma.operation.create({
      data: { operationNumber: `ORP-${SUFFIX.slice(-6)}`, date: new Date('2026-06-01'), keyword: 'TH', location: 'X' },
    });
    const opUp = await request(app).post(`/api/operations/${op.id}/documents`).set(authHeader())
      .attach('file', VALID_PDF, { filename: 'o2.pdf', contentType: 'application/pdf' });
    const opFile = resolveUploadPath(opUp.body.data.filePath)!;
    expect(fs.existsSync(opFile)).toBe(true);
    expect((await request(app).delete(`/api/operations/${op.id}`).set(authHeader())).status).toBe(200);
    expect(fs.existsSync(opFile)).toBe(false);

    // Article + Doc
    const art = await prisma.article.create({ data: { name: `Vitest-OrphanArt-${SUFFIX}`, warehouseId } });
    const artUp = await request(app).post(`/api/inventory/articles/${art.id}/documents`).set(authHeader())
      .attach('file', VALID_PDF, { filename: 'o3.pdf', contentType: 'application/pdf' });
    const artFile = resolveUploadPath(artUp.body.data.filePath)!;
    expect(fs.existsSync(artFile)).toBe(true);
    expect((await request(app).delete(`/api/inventory/articles/${art.id}`).set(authHeader())).status).toBe(200);
    expect(fs.existsSync(artFile)).toBe(false);

    // Course + Certificate
    const cat = await prisma.courseCategory.create({ data: { name: `Vitest-OrphanCat-${SUFFIX}` } });
    const c = await prisma.course.create({ data: { memberId: member1Id, categoryId: cat.id } });
    const cUp = await request(app).post(`/api/training/courses/${c.id}/certificate`).set(authHeader())
      .attach('certificate', VALID_PDF, { filename: 'o4.pdf', contentType: 'application/pdf' });
    const cFile = resolveUploadPath(cUp.body.data.certificatePath)!;
    expect(fs.existsSync(cFile)).toBe(true);
    expect((await request(app).delete(`/api/training/courses/${c.id}`).set(authHeader())).status).toBe(200);
    expect(fs.existsSync(cFile)).toBe(false);
    await prisma.courseCategory.deleteMany({ where: { id: cat.id } });
  });

  it('Dashboard-RBAC, Statistik-Jahr-Validierung, CORS, Fahrtenbuch-Validierung und Defect/Repair-Datum', async () => {
    // Nicht-berechtigter Benutzer sieht keine Einsatz-/Fahrzeug-/Gerätedetails im Dashboard
    const stats = await request(app).get('/api/dashboard/stats').set(bearer(plainToken));
    expect(stats.status).toBe(200);
    expect(stats.body.data.recentOperations).toEqual([]);
    expect(stats.body.data.upcomingInspections).toEqual([]);

    const notifs = await request(app).get('/api/dashboard/notifications').set(bearer(plainToken));
    expect(notifs.status).toBe(200);
    expect(notifs.body.data).toEqual([]);

    // Ungültiges Statistik-Jahr -> 400
    expect((await request(app).get('/api/dashboard/statistics/operations').set(authHeader()).query({ year: 'abc' })).status).toBe(400);

    // CORS: unbekannte Origin gibt keinen 500-Error und keinen Allow-Origin-Header
    const corsRes = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(corsRes.status).toBe(200);
    expect(corsRes.headers['access-control-allow-origin']).toBeUndefined();

    // Fahrtenbuch: negative page -> clamped auf 1; negative/NaN km -> 400
    const negPage = await request(app).get(`/api/vehicles/${veh1Id}/logbook`).set(authHeader()).query({ page: '-5' });
    expect(negPage.status).toBe(200);
    expect(negPage.body.data.page).toBe(1);

    const badKm = await request(app).post(`/api/vehicles/${veh1Id}/logbook`).set(authHeader())
      .send({ date: '2026-06-01', driver: 'X', purpose: 'Test', startMileage: -10, endMileage: 20 });
    expect(badKm.status).toBe(400);

    // Mangel & Reparatur Update mit leerem Datum stürzt nicht mit NOT NULL Fehler ab
    const def = await prisma.articleDefect.create({
      data: { articleId: art1Id, description: 'Test', severity: 'low', status: 'open', reportedBy: 'Vitest', reportedAt: new Date('2026-06-01') },
    });
    const rep = await prisma.articleRepair.create({
      data: { articleId: art1Id, description: 'Rep', repairedBy: 'Vitest', repairedAt: new Date('2026-06-02') },
    });
    try {
      expect((await request(app).put(`/api/inventory/defects/${def.id}`).set(authHeader()).send({ reportedAt: '', notes: 'ok' })).status).toBe(200);
      expect((await request(app).put(`/api/inventory/repairs/${rep.id}`).set(authHeader()).send({ repairedAt: '', notes: 'ok' })).status).toBe(200);
    } finally {
      await prisma.articleRepair.deleteMany({ where: { id: rep.id } });
      await prisma.articleDefect.deleteMany({ where: { id: def.id } });
    }
  });

  it('S2: Mail-EA-Abgleich ohne EA1/EA10-Verwechslung, PPTX-XML sicher gegen $-Muster & deleteBericht mit ?version=409', async () => {
    const m = mail(
      { name: 'Test', kommune: 'Gemeinde Heusweiler', isExercise: false, recipient: 'r@example.invalid', contact: null },
      { lfdNr: 1, zeit: '011200dec26', bearbeiter: 'S2', karteAlsFoto: false, data: { kurzfassung: 'Allgemein: Starkregen.\nEA 10: Nebenabschnitt.\nEA 1: Schwerpunkt Nord.' } },
      [{ nr: 1, name: 'Nord', schwerpunkt: true, flaeche: null }],
    );
    expect(m.text).toContain('EA 1: Schwerpunkt Nord.');
    expect(m.text).not.toContain('EA 10: Nebenabschnitt.');

    // PPTX-Export mit $-Sondersequenzen im Text bleibt wohlgeformtes XML
    const { buffer } = erzeugeLagekarte({
      bearbeiter: 'S2 $& $1',
      takt_zeit: '011200dec26',
      symbole: [{ id: 'BRAND_01', utm: [350000, 5467000], text: 'Einsatzstelle $& $1 $`' }],
    });
    const zip = new PizZip(buffer);
    const slideXml = zip.file('ppt/slides/slide1.xml')!.asText();
    expect(slideXml).toContain('Einsatzstelle $&amp; $1 $`');
    expect(slideXml.match(/<\/p:spTree>/g)?.length).toBe(1);

    // deleteBericht mit veralteter ?version= liefert 409
    const lage = await request(app).post('/api/s2/lagen').set(authHeader())
      .send({ name: `Vitest-RegS2-${SUFFIX}`, kommune: 'Gemeinde Heusweiler', isExercise: true });
    s2LageId = lage.body.data.id;
    const b = await request(app).post(`/api/s2/lagen/${s2LageId}/berichte`).set(authHeader()).send({});
    const berichtId = b.body.data.id;
    const conflict = await request(app).delete(`/api/s2/berichte/${berichtId}?version=999`).set(authHeader());
    expect(conflict.status).toBe(409);
    const ok = await request(app).delete(`/api/s2/berichte/${berichtId}?version=${b.body.data.version}`).set(authHeader());
    expect(ok.status).toBe(200);
  });

  it('AuthService.refreshToken lehnt ab, wenn der Token parallel gelöscht wurde (updateMany count === 0)', async () => {
    const tokenVal = `vitest-race-${SUFFIX}`;
    const stored = await prisma.refreshToken.create({
      data: {
        token: (await import('../src/services/auth.service')).hashRefreshToken(tokenVal),
        userId: plainUserId,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const spy = vi.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValueOnce({ count: 0 });
    try {
      await expect(authService.refreshToken(tokenVal)).rejects.toThrow(/ungültig oder abgelaufen/);
    } finally {
      spy.mockRestore();
      await prisma.refreshToken.deleteMany({ where: { id: stored.id } });
    }
  });

  // 1.5.2: Die Skripte selbst prüfen (nicht eine Kopie des Codes): parse_database_url aus jedem
  // Skript laden und ausführen; kein fest eingetragenes Passwort mehr.
  it.each(['deploy/scripts/backup.sh', 'deploy/scripts/restore.sh', 'deploy/scripts/restore-auto.sh'])(
    '%s liest die DB-Zugangsdaten nur aus DATABASE_URL (URL-kodiert, ohne festes Passwort)',
    (rel) => {
      const file = path.join(path.resolve(__dirname, '../../..'), rel);
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/DB_PASS="[^$]/);
      expect(content).not.toMatch(/DB_PASS:-/);
      const parse = (url: string) =>
        execFileSync('bash', [
          '-c',
          'source <(sed -n "/^ *parse_database_url() {/,/^ *}/p" "$1"); DATABASE_URL="$2"; ' +
            'if parse_database_url; then printf "%s|%s|%s|%s|%s" "$DB_USER" "$DB_PASS" "$DB_HOST" "$DB_PORT" "$DB_NAME"; else printf FAIL; fi',
          '_',
          file,
          url,
        ], { encoding: 'utf8' });
      expect(parse('mysql://ffw:Sec%23Pass%2126@localhost:3306/db')).toBe('ffw|Sec#Pass!26|localhost|3306|db');
      expect(parse('mysql://ffw:p%40ss@db.local/fwm?connection_limit=5')).toBe('ffw|p@ss|db.local|3306|fwm');
      expect(parse('mariadb://u:x@127.0.0.1:3307/n')).toBe('u|x|127.0.0.1|3307|n');
      expect(parse('')).toBe('FAIL');
      expect(parse('postgres://u:p@h:5432/d')).toBe('FAIL');
    },
  );
});
