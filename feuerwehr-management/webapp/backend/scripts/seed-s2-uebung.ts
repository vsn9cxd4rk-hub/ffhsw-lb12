import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { prisma } from '../src/config/database';
import { Prisma } from '../src/generated/prisma/client';
import { erzeugeLagebericht } from '../src/services/s2/lagebericht';
import { erzeugeLagekarte } from '../src/services/s2/lagekarte';
import { berichtDaten, lageKarte, pruefung } from '../src/services/s2/export';
import { kraefteUebersicht } from '../src/services/s2/common';

/**
 * Test data for the S2 module from the exercise export of the S2 skill
 * (Uebung_Flaechenlage_Heusweiler_2026-11-14.json): one Lage with Meldungen, Einsatzabschnitte,
 * Kräfte (state at the end of the exercise), the Lagekarte of report no. 5 and reports no. 1-5.
 *
 *   npm run seed:s2-uebung -- <path to the json>
 *
 * Re-running replaces the Lage of the same name. The exercise data stays outside the repo
 * (addresses of the Einsatzstellen); refuses to run with NODE_ENV=production.
 */

type Pt = [number, number];

interface Uebung {
  lage: { name: string; datum: string; kommune: string; uebungsbeginn: string; erreichbarkeit_tel: { funk_fuehrungsgruppe?: string | null } };
  meldungen: { lfd: number; zeit: string | null; absender: string | null; ort: string | null; inhalt: string }[];
  abschnitte: { nr: number; name: string; schwerpunkt: boolean; lagebeschreibung: string; eckpunkte_utm: Pt[] }[];
  kraefte: {
    einheiten: {
      org: string; formation: string | null; rufname: string; typ: string | null; staerke: string | null;
      bemerkung: string | null; status_uebungsende: string; ea_uebungsende: number[] | null;
    }[];
  };
  objekte: { lagekarten: { zu_bericht: number; zeichen: { id: string; utm: Pt; text: string | null; darstellung: string }[] }[] };
  berichte: { lfd_nr: number; takt_zeit: string; versand_bestaetigt: boolean; bemerkung: string | null; bericht: Record<string, unknown> }[];
}

const USER = 'Testdaten Übung';
// Meldungen ab dieser Uhrzeit bleiben offen, damit der Meldungseingang beide Zustände zeigt
const OFFEN_AB = '13:30';

/** Clock time of the exercise day in German local time (November: CET, UTC+1). */
function zeitpunkt(datum: string, hhmm: string): Date {
  return new Date(`${datum}T${hhmm}:00+01:00`);
}

const kurz = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function org(o: string): string {
  if (o.startsWith('FW')) return 'FW';
  if (o.startsWith('THW')) return 'THW';
  throw new Error(`Organisation "${o}" nicht zugeordnet`);
}

/** Formation as listed in the RV template; Fachberater and single vehicles have none. */
function formation(f: string | null): string | null {
  if (!f) return null;
  if (/^LB \d+/.test(f) || f === 'Fremdkräfte Grundschutz') return 'Löschbezirk';
  if (f.startsWith('TZ')) return 'TZ (Technischer Zug)';
  return null;
}

function status(s: string): string {
  if (s.startsWith('Einsatz') || s === 'TEL') return 'einsatz';
  if (s.startsWith('Grundschutz')) return 'grundschutz';
  if (s.startsWith('frei')) return 'bereitschaft';
  if (s.startsWith('abgestellt')) return 'entlassen'; // DLK nach Riegelsberg, zählt nicht mehr mit
  throw new Error(`Status "${s}" nicht zugeordnet`);
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Testdaten nicht in Produktion einspielen');
  const datei = process.argv[2];
  if (!datei) throw new Error('Pfad zur JSON-Datei der Übung fehlt: npm run seed:s2-uebung -- <datei.json>');
  const u = JSON.parse(fs.readFileSync(path.resolve(datei), 'utf8')) as Uebung;
  const tag = u.lage.datum;

  const alt = await prisma.s2Lage.deleteMany({ where: { name: u.lage.name } });
  if (alt.count) console.log(`${alt.count} vorhandene Lage(n) „${u.lage.name}“ ersetzt`);

  const lage = await prisma.s2Lage.create({
    data: {
      name: u.lage.name,
      kommune: u.lage.kommune,
      isExercise: true,
      contact: u.lage.erreichbarkeit_tel.funk_fuehrungsgruppe ? kurz(`Funk ${u.lage.erreichbarkeit_tel.funk_fuehrungsgruppe}`, 200) : null,
      startedAt: zeitpunkt(tag, u.lage.uebungsbeginn),
      createdBy: USER,
      updatedBy: USER,
    },
  });

  const eaIds = new Map<number, number>();
  for (const a of u.abschnitte) {
    const row = await prisma.s2Abschnitt.create({
      data: { lageId: lage.id, nr: a.nr, name: a.name, lage: a.lagebeschreibung, schwerpunkt: a.schwerpunkt, flaeche: a.eckpunkte_utm, updatedBy: USER },
    });
    eaIds.set(a.nr, row.id);
  }

  await prisma.s2Kraft.createMany({
    data: u.kraefte.einheiten.map((e) => ({
      lageId: lage.id,
      abschnittId: e.ea_uebungsende?.length ? eaIds.get(e.ea_uebungsende[0]) ?? null : null,
      org: org(e.org),
      formation: formation(e.formation),
      bezeichnung: kurz(e.rufname, 100),
      staerke: e.staerke,
      status: status(e.status_uebungsende),
      bemerkung: kurz([e.typ, e.status_uebungsende, e.bemerkung].filter(Boolean).join('; '), 255) || null,
      updatedBy: USER,
    })),
  });

  let letzteZeit = u.lage.uebungsbeginn;
  await prisma.s2Meldung.createMany({
    data: u.meldungen.map((m) => {
      const zeit = m.zeit ?? letzteZeit; // "Übung beendet" kam ohne Uhrzeit
      letzteZeit = zeit;
      return {
        lageId: lage.id,
        nr: String(m.lfd),
        eingangAt: zeitpunkt(tag, zeit),
        absender: m.absender ? kurz(m.absender, 100) : null,
        ort: m.ort ? kurz(m.ort, 200) : null,
        inhalt: m.inhalt,
        erledigt: zeit < OFFEN_AB,
        updatedBy: USER,
      };
    }),
  });

  // Lagekarte = Stand des letzten Berichts; EA-Kästchen entstehen aus den EA-Grenzen
  const karte = u.objekte.lagekarten.reduce((a, b) => (b.zu_bericht > a.zu_bericht ? b : a));
  await prisma.s2Objekt.createMany({
    data: karte.zeichen.filter((z) => !/^EA_\d+$/.test(z.id)).map((z) => ({
      lageId: lage.id,
      art: 'zeichen',
      typ: z.id,
      punkte: [z.utm],
      text: z.text ? kurz(z.text, 100) : null,
      randkaestchen: /randk/i.test(z.darstellung),
      updatedBy: USER,
    })),
  });

  const letzte = Math.max(...u.berichte.map((b) => b.lfd_nr));
  for (const b of u.berichte) {
    // Kopf und EA kommen aus den Spalten bzw. den Abschnitten der Lage
    const data = Object.fromEntries(Object.entries(b.bericht).filter(([k]) => !['kommune', 'zeit', 'lfd_nr', 'raeume'].includes(k)));
    await prisma.s2Bericht.create({
      data: {
        lageId: lage.id,
        lfdNr: b.lfd_nr,
        zeit: b.takt_zeit,
        bearbeiter: 'S2',
        karteAlsFoto: b.lfd_nr === 1, // Nr. 1 ging mit dem Foto der Wandkarte raus
        status: b.lfd_nr === letzte ? 'entwurf' : 'versendet',
        data: data as Prisma.InputJsonValue,
        createdBy: USER,
        updatedBy: USER,
      },
    });
  }

  // Selbsttest: jeder Bericht lässt sich exportieren, Stärke wie im letzten Bericht
  const [berichte, abschnitte, objekte, kraefte] = await Promise.all([
    prisma.s2Bericht.findMany({ where: { lageId: lage.id }, orderBy: { lfdNr: 'asc' } }),
    prisma.s2Abschnitt.findMany({ where: { lageId: lage.id } }),
    prisma.s2Objekt.findMany({ where: { lageId: lage.id }, orderBy: { id: 'asc' } }),
    prisma.s2Kraft.findMany({ where: { lageId: lage.id } }),
  ]);
  for (const [i, b] of berichte.entries()) {
    erzeugeLagebericht(berichtDaten(lage, b, abschnitte));
    erzeugeLagekarte(lageKarte(b, abschnitte, objekte), { nurFolie1: true });
    const warn = pruefung(lage, b, abschnitte, objekte, berichte[i - 1] ?? null);
    console.log(`Lagebericht Nr. ${b.lfdNr} (${b.zeit}, ${b.status}): Export ok${warn.length ? `, Hinweise: ${warn.join('; ')}` : ''}`);
  }
  const ue = kraefteUebersicht(kraefte);
  console.log(`Lage ${lage.id} „${lage.name}“: ${abschnitte.length} EA, ${kraefte.length} Kräfte (Stärke ${ue.staerkeGesamt}, `
    + `ohne Stärke: ${ue.ohneStaerke.join(', ') || '–'}), ${u.meldungen.length} Meldungen, ${objekte.length} Kartenobjekte, ${berichte.length} Berichte`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
