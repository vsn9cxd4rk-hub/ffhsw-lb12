import path from 'path';
import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import PizZip from 'pizzip';
import ExcelJS from 'exceljs';
import Docxtemplater from 'docxtemplater';
import { prisma } from '../config/database';
import { pathToFileURL } from 'url';
import { logger } from '../utils/logger';
import { categoryUploadDir, recordUploadDir, resolveUploadPath, toStoredPath } from '../utils/files';

function getTempDir(): string {
  const dir = categoryUploadDir('temp');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function ensureTempDir() {
  getTempDir();
}

const execFileAsync = promisify(execFile);

const LIBREOFFICE_CANDIDATES = [
  'libreoffice',
  'soffice',
  '/usr/bin/libreoffice',
  '/usr/bin/soffice',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
];

// The lookup spawns up to six processes, so its result is cached. A miss is re-checked
// after a minute, so installing LibreOffice later works without a backend restart.
let libreOfficeLookup: { path: string | null; at: number } | null = null;

async function findLibreOffice(): Promise<string | null> {
  if (libreOfficeLookup && (libreOfficeLookup.path || Date.now() - libreOfficeLookup.at < 60_000)) {
    return libreOfficeLookup.path;
  }
  let found: string | null = null;
  for (const cmd of LIBREOFFICE_CANDIDATES) {
    try {
      await execFileAsync(cmd, ['--version'], { timeout: 15_000, windowsHide: true });
      found = cmd;
      break;
    } catch {
      // not found, try next
    }
  }
  libreOfficeLookup = { path: found, at: Date.now() };
  return found;
}

// LibreOffice instances sharing one user profile interfere with each other, so
// conversions run one at a time (previously execSync serialised them implicitly).
let conversionQueue: Promise<unknown> = Promise.resolve();

/**
 * Converts an office file to PDF next to the input file. Runs asynchronously (the event
 * loop stays free during the up to 60 s conversion) and without a shell – paths are passed
 * as arguments, so nothing in them is ever interpreted.
 */
export async function convertToPdf(inputPath: string): Promise<string> {
  const run = async (): Promise<string> => {
    const libre = await findLibreOffice();
    if (!libre) {
      throw new Error('LibreOffice nicht gefunden. Bitte LibreOffice installieren für PDF-Konvertierung.');
    }

    const outDir = path.dirname(inputPath);
    const profileDir = path.join(outDir, `.lo-profile-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    try {
      await execFileAsync(
        libre,
        [`-env:UserInstallation=${pathToFileURL(profileDir).href}`, '--headless', '--convert-to', 'pdf', '--outdir', outDir, inputPath],
        {
          timeout: 60_000,
          windowsHide: true,
        },
      );
    } catch (err) {
      throw new Error(`PDF-Konvertierung fehlgeschlagen: ${(err as Error).message}`);
    } finally {
      fs.rmSync(profileDir, { recursive: true, force: true });
    }

    const pdfPath = inputPath.replace(/\.[^.]+$/, '.pdf');
    if (!fs.existsSync(pdfPath)) {
      throw new Error('PDF wurde nicht erzeugt');
    }
    return pdfPath;
  };

  const result = conversionQueue.then(run, run);
  conversionQueue = result.catch(() => undefined);
  return result;
}

async function getTemplateByName(name: string): Promise<string> {
  const template = await prisma.template.findFirst({
    where: { name: { contains: name } },
  });
  if (!template) {
    throw new Error(`Template "${name}" nicht gefunden. Bitte in Einstellungen → Templates hochladen.`);
  }
  const file = resolveUploadPath(template.filePath);
  if (!file || !fs.existsSync(file)) {
    throw new Error(`Template-Datei nicht gefunden: ${template.filePath}`);
  }
  return file;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Fills Word Content Controls by finding the SDT with matching w:tag,
 * then replacing all <w:t> text within its <w:sdtContent> with the new value.
 * Preserves the XML structure (tables, cells, formatting) completely.
 */
function fillContentControls(xml: string, data: Record<string, string>, _placeholders: Record<string, string>): string {
  // Step 1: Remove all showingPlcHdr flags so Word shows actual content
  xml = xml.replace(/<w:showingPlcHdr\s*\/>/g, '');

  // Step 2: Remove all red/pink placeholder shadings (FF9x, FFAx tones)
  xml = xml.replace(/<w:shd[^>]*w:fill="FF[9A-Fa-f][0-9A-Fa-f][9A-Fa-f][0-9A-Fa-f]"[^>]*\/>/g, '');

  // Step 3: Remove PlaceholderText character style
  xml = xml.replace(/<w:rStyle w:val="PlaceholderText"\/>/g, '');

  // Step 2: For each tag, find its SDT block and replace all <w:t> text in sdtContent
  for (const [tag, value] of Object.entries(data)) {
    const escaped = escapeXml(value);
    // Find the SDT that contains this specific tag, then replace text in its sdtContent
    const pattern = new RegExp(
      `(<w:tag\\s+w:val="${escapeForRegex(tag)}"[^/]*/>.*?<w:sdtContent>)(.*?)(</w:sdtContent>)`,
      's'
    );
    const match = xml.match(pattern);
    if (!match) continue;

    const sdtContentOrig = match[2];
    // Replace all <w:t>...</w:t> text content with empty, then put value in the first one
    let firstReplaced = false;
    const sdtContentNew = sdtContentOrig.replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, () => {
      if (!firstReplaced) {
        firstReplaced = true;
        return `<w:t>${escaped}</w:t>`;
      }
      return '<w:t></w:t>';
    });

    xml = xml.replace(match[0], () => match[1] + sdtContentNew + match[3]);
  }

  return xml;
}

function escapeForRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface TimeEntry {
  vehicleName: string;
  leaderCount: number;
  memberCount: number;
  departureTime: string | null;
  arrivalTime: string | null;
  returnTime: string | null;
}

export function calcDurationMinutes(start: string | null, end: string | null): number {
  if (!start || !end) return 0;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  let diff = (eh * 60 + em) - (sh * 60 + sm);
  // Einsatz über Mitternacht: die Endzeit liegt am Folgetag, daher 24 h addieren.
  if (diff < 0) diff += 24 * 60;
  return diff;
}

export function formatDuration(minutes: number): string {
  if (minutes <= 0) return '00:00';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// Einsatzbericht shows the strength as total head count (e.g. 9). The GF/FM split
// (1/8/9) is still entered per vehicle and used in the Kräftenachweis.
export function reportStrength(leaderCount: number, memberCount: number): string {
  return String(leaderCount + memberCount);
}

export function replaceOleWithVehicleTable(xml: string, times: TimeEntry[]): string {
  // Find and remove the paragraph containing the OLE object using indexOf (regex-free)
  const objStart = xml.indexOf('<w:object');
  if (objStart === -1) return xml;

  const pStart = xml.lastIndexOf('<w:p ', objStart);
  const objEnd = xml.indexOf('</w:object>', objStart);
  const pEnd = xml.indexOf('</w:p>', objEnd) + 6;

  // Build a Word table with vehicle times
  const headerRow = `<w:tr>
    <w:tc><w:tcPr><w:tcW w:w="1400" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Ausgerückt</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="1400" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Eingetroffen</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="1400" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Eingerückt</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Fahrzeug</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="1000" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Stärke</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="1400" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Einsatzzeit</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="1400" w:type="dxa"/><w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/></w:rPr><w:t>Gesamtzeit</w:t></w:r></w:p></w:tc>
  </w:tr>`;

  const makeCell = (text: string) =>
    `<w:tc><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="16"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="16"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p></w:tc>`;

  let dataRows = '';
  for (const t of times) {
    const gesamt = t.leaderCount + t.memberCount;
    const staerkeStr = reportStrength(t.leaderCount, t.memberCount);
    const einsatzMinutes = calcDurationMinutes(t.departureTime, t.returnTime);
    const einsatzzeit = formatDuration(einsatzMinutes);
    const gesamtMinutes = einsatzMinutes * gesamt;
    const gesamtzeit = formatDuration(gesamtMinutes);
    dataRows += `<w:tr>${makeCell(t.departureTime || '')}${makeCell(t.arrivalTime || '')}${makeCell(t.returnTime || '')}${makeCell(t.vehicleName)}${makeCell(staerkeStr)}${makeCell(einsatzzeit)}${makeCell(gesamtzeit)}</w:tr>`;
  }

  const table = `<w:tbl><w:tblPr><w:tblpPr w:leftFromText="142" w:rightFromText="142" w:vertAnchor="text" w:tblpY="1"/><w:tblOverlap w:val="never"/><w:tblW w:w="10000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="1400"/><w:gridCol w:w="1400"/><w:gridCol w:w="1400"/><w:gridCol w:w="2000"/><w:gridCol w:w="1000"/><w:gridCol w:w="1400"/><w:gridCol w:w="1400"/></w:tblGrid>${headerRow}${dataRows}</w:tbl>`;

  // Replace OLE paragraph with our table, with empty paragraphs before/after for spacing.
  // Two leading paragraphs: the floating table's vertAnchor="text" consumes/collapses the
  // paragraph immediately preceding it as its anchor line, so a single blank paragraph there
  // renders with zero height; the extra one keeps a visible gap.
  xml = xml.substring(0, pStart) + '<w:p/><w:p/>' + table + '<w:p/>' + xml.substring(pEnd);

  return xml;
}

// Mapping of tag names to their placeholder texts as they appear in the template
const EINSATZBERICHT_PLACEHOLDERS: Record<string, string> = {
  'Art des Berichtes': 'Wählen Sie aus: Einsatzbericht oder Tätigkeitsbericht',
  'Einsatzleiter': 'Hier Name des Einsatzleiters eingeben.',
  'Einsatzstichwort': 'Wählen Sie ein Einsatzstichwort aus.',
  'Auftragsnummer': 'Auftragsnummer der ILS eingeben.',
  'Einsatzadresse': 'Hier Adresse des Einsatzortes eingeben.',
  'Einsatzdatum': 'Hier Einsatzdatum eingeben.',
  'Alarmzeit': 'Alarm-Uhrzeit',
  'Meldender': 'Hier Name und Erreichbarkeiten des Meldenden/Notrufenden eingeben.',
  'Einsatzangaben': 'Hier sonstige Einsatzangaben (Patientennamen, etc.) eingeben.',
  'Polizei': 'Hier Polizeiinspektion und Namen eintragen.',
  'Lage': 'Hier die Lage bei Eintreffen beschreiben. Insbesondere Menschenlage und Gefahrenlage.',
  'Maßnahmen': 'Hier die durchgeführten Maßnahmen beschreiben. Im Falle eines Einsatzberichtes insbesondere Befehle an untergeordnete Führer. Maßnahmen zur Menschenrettung und deren Erfolgszeit sind möglichst genau zu dokumentieren.',
  'Einsatzmittel': 'Hier die verbrauchten Einsatzmittel angeben welche von der Gemeinde Heusweiler ersatzbeschafft werden müssen.',
  'Ersteller': 'Hier Name des Erstellers eingeben',
  'Menschen gerettet': 'Zahl',
  'FW verletzt': 'Zahl',
  'Menschen tot': 'Zahl',
  'FW tot': 'Zahl',
};

function formatDateForFileName(date: Date): string {
  const d = new Date(date);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}${mm}${d.getFullYear()}`;
}

function sanitizeFileNamePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '').trim();
}

/**
 * Dateinamensschema: Einsatzdatum(ohne Punkte)_Einsatznummer_Einsatzstichwort_
 * ErstellerName(ohne Leerzeichen)_Löschbezirk_ArtDesBerichtes
 */
function buildReportFileName(
  op: { date: Date; operationNumber: string | null; keyword: string | null; createdByName: string | null },
  operationId: number,
  art: 'Einsatzbericht' | 'Kraeftenachweis'
): string {
  const parts = [
    formatDateForFileName(op.date),
    sanitizeFileNamePart(op.operationNumber || String(operationId)),
    sanitizeFileNamePart(op.keyword || ''),
    sanitizeFileNamePart(op.createdByName || '').replace(/\s+/g, ''),
    'LB12',
    art,
  ].filter(Boolean);
  return parts.join('_');
}

export const AUTHOR_ROLE_COMMANDER = 'Einsatzleiter';

/**
 * Prefixes a free-text name ("Vorname Nachname") with the member's rank. Only an exact
 * first + last name match counts: matching either part alone would put a namesake's rank
 * into the report.
 */
export async function withRank(name: string | null | undefined): Promise<string> {
  const trimmed = (name || '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2) return trimmed;
  const member = await prisma.member.findFirst({
    where: { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] },
    select: { rank: true },
  });
  return member?.rank ? `${member.rank} ${trimmed}` : trimmed;
}

/**
 * Einsatzleiter field of the report: the author when they led the operation themselves,
 * otherwise the separately entered commander (author was only Einheitenführer).
 */
export async function reportCommander(op: {
  authorRole: string | null;
  createdByName: string | null;
  commanderName: string | null;
  commanderId: number | null;
}): Promise<string> {
  if ((op.authorRole || AUTHOR_ROLE_COMMANDER) === AUTHOR_ROLE_COMMANDER) {
    return withRank(op.createdByName);
  }
  if (op.commanderName?.trim()) return withRank(op.commanderName);
  // Data from before 1.4.0 may still reference a member
  if (op.commanderId) {
    const commander = await prisma.member.findUnique({ where: { id: op.commanderId } });
    if (commander) return [commander.rank, commander.firstName, commander.lastName].filter(Boolean).join(' ');
  }
  return '';
}

export async function generateOperationReport(operationId: number): Promise<{ filePath: string; fileName: string }> {
  ensureTempDir();

  const op = await prisma.operation.findUnique({
    where: { id: operationId },
    include: { times: true },
  });
  if (!op) throw new Error('Einsatz nicht gefunden');

  const commanderName = await reportCommander(op);
  const creatorWithRank = await withRank(op.createdByName);

  const templatePath = await getTemplateByName('Einsatzbericht');
  const content = fs.readFileSync(templatePath);
  const zip = new PizZip(content);

  const docXml = zip.file('word/document.xml');
  if (!docXml) throw new Error('document.xml nicht im Template gefunden');

  let xmlContent = docXml.asText();

  const tagData: Record<string, string> = {
    'Art des Berichtes': op.reportType || 'Einsatzbericht',
    'Einsatzleiter': commanderName,
    'Einsatzstichwort': op.keyword || '',
    'Auftragsnummer': op.ilsOrderNumber || '',
    'Einsatzadresse': op.location,
    'Einsatzdatum': new Date(op.date).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }),
    'Alarmzeit': op.alarmTime || '',
    'Meldender': op.callerInfo || '',
    'Einsatzangaben': op.description || '',
    'Polizei': op.policeInfo || '',
    'Lage': op.situationOnArrival || '',
    'Maßnahmen': op.actionsTaken || '',
    'Einsatzmittel': op.resourcesUsed || '',
    'Ersteller': creatorWithRank,
    'Menschen gerettet': String(op.rescuedPersons || 0),
    'FW verletzt': String(op.injuredFirefighters || 0),
    'Menschen tot': String(op.deceasedPersons || 0),
    'FW tot': String(op.deceasedFirefighters || 0),
  };

  xmlContent = fillContentControls(xmlContent, tagData, EINSATZBERICHT_PLACEHOLDERS);

  // Check operation type checkboxes (14 checkboxes in order)
  const CHECKBOX_IDS = [
    '688269389', '-2102946991', '-286048790', '1035474428',
    '2013181942', '568161255', '-310714979', '905566519',
    '407583285', '-1214344209', '-364292920', '528689115',
    '1839644798', '1499931159',
  ];
  const CHECKBOX_TYPES = [
    'Kleinbrand a', 'Kleinbrand b', 'Mittelbrand', 'Grossbrand',
    'Katastr.-Einsatz', 'Techn. Hilfeleist.', 'Tiere/Insekten',
    'NAW Einsatz', 'RTW Einsatz', 'Kranken-Transport',
    'Sonstiger Einsatz', 'Blinder Alarm', 'Boeswilliger Alarm', 'Brandmelde Anlage',
  ];
  const selectedTypes = (op.operationType || '').split(',').map(t => t.trim());
  for (let i = 0; i < CHECKBOX_IDS.length; i++) {
    if (selectedTypes.includes(CHECKBOX_TYPES[i])) {
      // Set checked state: change w14:val="0" to w14:val="1" for this checkbox
      const cbPattern = new RegExp(
        `(<w:id\\s+w:val="${escapeForRegex(CHECKBOX_IDS[i])}"\\/>\\s*<w14:checkbox>\\s*<w14:checked\\s+w14:val=")0(")`
      );
      xmlContent = xmlContent.replace(cbPattern, '$11$2');
      // Also change the displayed character from ☐ (2610) to ☒ (2612)
      const charPattern = new RegExp(
        `(<w:id\\s+w:val="${escapeForRegex(CHECKBOX_IDS[i])}"[\\s\\S]*?<w:sdtContent>[\\s\\S]*?<w:t>)\\u2610(<\\/w:t>)`,
        's'
      );
      xmlContent = xmlContent.replace(charPattern, '$1☒$2');
    }
  }

  // Fill the "Ersteller-Rolle" dropdown (ID 1404645901)
  // For dropdowns we replace the entire sdtContent with a simple run
  const authorRole = op.authorRole || AUTHOR_ROLE_COMMANDER;
  const rolePattern = /(<w:id\s+w:val="1404645901"[\s\S]*?<w:sdtContent>)([\s\S]*?)(<\/w:sdtContent>)/s;
  xmlContent = xmlContent.replace(rolePattern, (_m, g1, _g2, g3) => `${g1}<w:r><w:t>${escapeXml(authorRole)}</w:t></w:r>${g3}`);

  // Replace the embedded OLE Excel object with a proper Word table containing vehicle times
  xmlContent = replaceOleWithVehicleTable(xmlContent, op.times);

  // Remove the WMF image paragraph (the "Bericht als PDF abspeichern" macro button)
  const wmfPicStart = xmlContent.indexOf('<w:pict ');
  if (wmfPicStart !== -1) {
    const pStart = xmlContent.lastIndexOf('<w:p ', wmfPicStart);
    const picEnd = xmlContent.indexOf('</w:pict>', wmfPicStart);
    const pEnd = xmlContent.indexOf('</w:p>', picEnd) + 6;
    if (pStart !== -1 && pEnd > pStart) {
      xmlContent = xmlContent.substring(0, pStart) + xmlContent.substring(pEnd);
    }
  }

  // Write back the modified document.xml (after ALL modifications)
  zip.file('word/document.xml', xmlContent);

  // Remove orphaned OLE-related files and the macro button image
  zip.remove('word/embeddings/Microsoft_Excel_Macro-Enabled_Worksheet.xlsm');
  zip.remove('word/media/image3.emf');
  zip.remove('word/media/image2.wmf');

  // Clean up relationships: remove rIds that reference deleted files
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    let relsXml = relsFile.asText();
    relsXml = relsXml.replace(/<Relationship[^>]*Target="media\/image3\.emf"[^>]*\/>/g, '');
    relsXml = relsXml.replace(/<Relationship[^>]*Target="media\/image2\.wmf"[^>]*\/>/g, '');
    relsXml = relsXml.replace(/<Relationship[^>]*Target="embeddings\/Microsoft_Excel_Macro-Enabled_Worksheet\.xlsm"[^>]*\/>/g, '');
    zip.file('word/_rels/document.xml.rels', relsXml);
  }

  // Clean up [Content_Types].xml: remove Default entries for file types we deleted
  const ctFile = zip.file('[Content_Types].xml');
  if (ctFile) {
    let ctXml = ctFile.asText();
    ctXml = ctXml.replace(/<Default Extension="emf"[^>]*\/>/g, '');
    ctXml = ctXml.replace(/<Default Extension="wmf"[^>]*\/>/g, '');
    ctXml = ctXml.replace(/<Default Extension="xlsm"[^>]*\/>/g, '');
    zip.file('[Content_Types].xml', ctXml);
  }

  // Generate with DEFLATE compression
  const buf = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
  const timestamp = Date.now();
  const docxPath = path.join(getTempDir(), `einsatzbericht_${operationId}_${timestamp}.docx`);
  fs.writeFileSync(docxPath, buf);

  let finalPath: string;
  let fileName: string;

  const baseFileName = buildReportFileName(op, operationId, 'Einsatzbericht');
  try {
    finalPath = await convertToPdf(docxPath);
    fileName = `${baseFileName}.pdf`;
  } catch (err) {
    logger.warn(`PDF-Konvertierung fehlgeschlagen, liefere docx: ${(err as Error).message}`);
    finalPath = docxPath;
    fileName = `${baseFileName}.docx`;
  }

  const destDir = recordUploadDir('operations', String(operationId));
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, `${timestamp}-${fileName}`);
  fs.renameSync(finalPath, destPath);

  if (finalPath !== docxPath && fs.existsSync(docxPath)) {
    fs.unlinkSync(docxPath);
  }

  const stat = fs.statSync(destPath);
  const storedPath = toStoredPath(destPath);
  await prisma.operationDocument.create({
    data: {
      operationId,
      fileName,
      filePath: storedPath,
      fileSize: stat.size,
      mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      uploadedBy: 'System (Generiert)',
    },
  });

  return { filePath: storedPath, fileName };
}

// Rows per section (ausgerückt / Verstärkung) on the Kräftenachweis form
const PERSONNEL_ROWS_PER_SHEET = 9;

/**
 * Erzeugt den Kräftenachweis für ein Fahrzeug (oder ohne Filter für den ganzen Einsatz).
 * Das Formular hat je Abschnitt 9 Zeilen; weitere Kräfte kommen auf Folgeblätter (eigene
 * Dateien mit dem Zusatz _Blatt2, _Blatt3, ...), statt stillschweigend zu entfallen.
 */
export async function generatePersonnelSheet(operationId: number, vehicleFilter?: string): Promise<{ filePath: string; fileName: string }[]> {
  ensureTempDir();

  const op = await prisma.operation.findUnique({
    where: { id: operationId },
    include: {
      personnel: {
        orderBy: { id: 'asc' },
        include: {
          member: {
            select: {
              id: true, firstName: true, lastName: true,
              qualAGT: true, qualGruppenfuehrer: true, qualZugfuehrer: true,
              qualLicenseC: true, qualLicenseB: true,
            },
          },
        },
      },
    },
  });
  if (!op) throw new Error('Einsatz nicht gefunden');

  const templatePath = await getTemplateByName('Kräftenachweis');

  let personnel = op.personnel;
  if (vehicleFilter !== undefined) {
    personnel = personnel.filter(p => (p.vehicleName?.trim() || '') === vehicleFilter);
  }

  const deployed = personnel.filter(p => p.section === 'deployed');
  const reinforcement = personnel.filter(p => p.section === 'reinforcement');
  const sheetCount = Math.max(
    1,
    Math.ceil(deployed.length / PERSONNEL_ROWS_PER_SHEET),
    Math.ceil(reinforcement.length / PERSONNEL_ROWS_PER_SHEET),
  );

  const results: { filePath: string; fileName: string }[] = [];
  for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex++) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(templatePath);

    const sheet = workbook.getWorksheet(1);
    if (!sheet) throw new Error('Arbeitsblatt nicht gefunden');

    sheet.getCell('B5').value = vehicleFilter !== undefined ? (vehicleFilter || 'ohne Fahrzeug') : (op.vehicles || '');
    sheet.getCell('B7').value = `${op.keyword || ''} ${op.location}`.trim();
    sheet.getCell('B8').value = `${new Date(op.date).toLocaleDateString('de-DE')} ${op.alarmTime || ''}`.trim();

    const offset = sheetIndex * PERSONNEL_ROWS_PER_SHEET;
    const sections = [
      { firstRow: 12, entries: deployed.slice(offset, offset + PERSONNEL_ROWS_PER_SHEET) },
      { firstRow: 24, entries: reinforcement.slice(offset, offset + PERSONNEL_ROWS_PER_SHEET) },
    ];
    for (const { firstRow, entries } of sections) {
      entries.forEach((p, i) => {
        const row = firstRow + i;
        sheet.getCell(`A${row}`).value = p.function;
        sheet.getCell(`B${row}`).value = `${p.member.lastName}, ${p.member.firstName}`;
        if (p.member.qualAGT) sheet.getCell(`D${row}`).value = 'X';
        if (p.member.qualGruppenfuehrer) sheet.getCell(`E${row}`).value = 'X';
        if (p.member.qualZugfuehrer) sheet.getCell(`F${row}`).value = 'X';
        if (p.member.qualLicenseC) sheet.getCell(`G${row}`).value = 'X';
        if (p.member.qualLicenseB) sheet.getCell(`H${row}`).value = 'X';
      });
    }

    // Alles auf eine Seitenbreite skalieren (Template hat sonst fitToPage=false,
    // wodurch die letzten Spalten auf eine zusätzliche Seite umbrechen)
    sheet.pageSetup = {
      ...sheet.pageSetup,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    };

    // Dropdown-Hilfsblätter (Fahrzeuge/Funktion/Mannschaft) ausblenden, damit sie
    // beim PDF-Export nicht als zusätzliche Seiten mit ausgegeben werden
    workbook.eachSheet(s => {
      if (s !== sheet) s.state = 'hidden';
    });

    const timestamp = Date.now();
    const xlsxPath = path.join(getTempDir(), `kraeftenachweis_${operationId}_${timestamp}_${sheetIndex + 1}.xlsx`);
    await workbook.xlsx.writeFile(xlsxPath);

    let finalPath: string;
    let fileName: string;

    const vehicleSuffix = vehicleFilter !== undefined ? `_${sanitizeFileNamePart(vehicleFilter || 'ohne-Fahrzeug').replace(/\s+/g, '')}` : '';
    const sheetSuffix = sheetIndex > 0 ? `_Blatt${sheetIndex + 1}` : '';
    const baseFileName = `${buildReportFileName(op, operationId, 'Kraeftenachweis')}${vehicleSuffix}${sheetSuffix}`;
    try {
      finalPath = await convertToPdf(xlsxPath);
      fileName = `${baseFileName}.pdf`;
    } catch (err) {
      logger.warn(`PDF-Konvertierung fehlgeschlagen, liefere xlsx: ${(err as Error).message}`);
      finalPath = xlsxPath;
      fileName = `${baseFileName}.xlsx`;
    }

    const destDir = recordUploadDir('operations', String(operationId));
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, `${timestamp}-${fileName}`);
    fs.renameSync(finalPath, destPath);

    if (finalPath !== xlsxPath && fs.existsSync(xlsxPath)) {
      fs.unlinkSync(xlsxPath);
    }

    const stat = fs.statSync(destPath);
    const storedPath = toStoredPath(destPath);
    await prisma.operationDocument.create({
      data: {
        operationId,
        fileName,
        filePath: storedPath,
        fileSize: stat.size,
        mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        uploadedBy: 'System (Generiert)',
      },
    });

    results.push({ filePath: storedPath, fileName });
  }

  return results;
}

/**
 * Erzeugt einen Kräftenachweis je tatsächlich zugeordnetem Fahrzeug (Operation.personnel.vehicleName),
 * da das Vorlagen-Formular pro Blatt nur ein Fahrzeug abbildet. Ohne Personal-Fahrzeugzuordnungen
 * fällt dies auf einen einzelnen Nachweis mit dem allgemeinen Operation.vehicles-Textfeld zurück.
 */
export async function generatePersonnelSheets(operationId: number): Promise<{ filePath: string; fileName: string }[]> {
  const personnel = await prisma.operationPersonnel.findMany({
    where: { operationId },
    orderBy: { id: 'asc' },
    select: { vehicleName: true },
  });

  const normalized = personnel.map(p => p.vehicleName?.trim() || '');
  const vehicleNames = [...new Set(normalized.filter(v => v !== ''))];
  const hasUnassigned = normalized.some(v => v === '');

  if (vehicleNames.length === 0) {
    return generatePersonnelSheet(operationId);
  }

  const results: { filePath: string; fileName: string }[] = [];
  for (const vehicleName of vehicleNames) {
    results.push(...await generatePersonnelSheet(operationId, vehicleName));
  }
  if (hasUnassigned) {
    results.push(...await generatePersonnelSheet(operationId, ''));
  }
  return results;
}

// ==================== Brandsicherheitswache (Checkliste + Bericht) ====================

export interface BswData {
  checklist?: Record<string, 'ja' | 'nein' | null>; // Schlüssel: item1..item18
  bemerkungen?: string;
  veranstaltungsort?: string;
  artDerVeranstaltung?: string;
  beginnDatum?: string;
  beginnUhrzeit?: string;
  ansprechpartner?: string;
  dienstantrittDatum?: string;
  dienstantrittUhrzeit?: string;
  dienstendeDatum?: string;
  dienstendeUhrzeit?: string;
  wachhabender?: string;
  wachposten1?: string;
  wachposten2?: string;
  wachposten3?: string;
  maengel?: string;
  vorkommnisse?: string;
}

function formatDeDate(value: string | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return d.toLocaleDateString('de-DE');
}

async function fillDocxTemplate(templateName: string, tags: Record<string, unknown>): Promise<Buffer> {
  const templatePath = await getTemplateByName(templateName);
  const content = fs.readFileSync(templatePath, 'binary');
  const zip = new PizZip(content);
  const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
  doc.render(tags);
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
}

async function saveGeneratedEventDocument(
  eventId: number,
  buf: Buffer,
  baseFileName: string
): Promise<{ filePath: string; fileName: string }> {
  ensureTempDir();
  const timestamp = Date.now();
  // The temp file is handed to LibreOffice: build its name from IDs only, never from the
  // (user-editable) event name that goes into baseFileName.
  const docxPath = path.join(getTempDir(), `event_${eventId}_${timestamp}.docx`);
  fs.writeFileSync(docxPath, buf);

  let finalPath: string;
  let fileName: string;
  try {
    finalPath = await convertToPdf(docxPath);
    fileName = `${baseFileName}.pdf`;
  } catch (err) {
    logger.warn(`PDF-Konvertierung fehlgeschlagen, liefere docx: ${(err as Error).message}`);
    finalPath = docxPath;
    fileName = `${baseFileName}.docx`;
  }

  const destDir = recordUploadDir('events', String(eventId));
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, `${timestamp}-${fileName}`);
  fs.renameSync(finalPath, destPath);

  if (finalPath !== docxPath && fs.existsSync(docxPath)) {
    fs.unlinkSync(docxPath);
  }

  const stat = fs.statSync(destPath);
  const storedPath = toStoredPath(destPath);
  await prisma.eventDocument.create({
    data: {
      eventId,
      fileName,
      filePath: storedPath,
      fileSize: stat.size,
      mimeType: fileName.endsWith('.pdf')
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      uploadedBy: 'System (Generiert)',
    },
  });

  return { filePath: storedPath, fileName };
}

function buildEventReportFileName(event: { date: Date; name: string }, eventId: number, art: string): string {
  const parts = [
    formatDateForFileName(event.date),
    sanitizeFileNamePart(event.name || String(eventId)),
    'LB12',
    art,
  ].filter(Boolean);
  return parts.join('_');
}

export async function generateBswChecklist(eventId: number): Promise<{ filePath: string; fileName: string }> {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw new Error('Veranstaltung nicht gefunden');

  const data = (event.bswData as unknown as BswData) ?? {};
  const checklist = data.checklist ?? {};

  const tags: Record<string, string> = { bemerkungen: data.bemerkungen || '' };
  for (let i = 1; i <= 18; i++) {
    const value = checklist[`item${i}`];
    tags[`item${i}Ja`] = value === 'ja' ? 'X' : '';
    tags[`item${i}Nein`] = value === 'nein' ? 'X' : '';
  }

  const buf = await fillDocxTemplate('Checkliste Brandsicherheitswache', tags);
  const baseFileName = buildEventReportFileName(event, eventId, 'ChecklisteBSW');
  return saveGeneratedEventDocument(eventId, buf, baseFileName);
}

export async function generateBswReport(eventId: number): Promise<{ filePath: string; fileName: string }> {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw new Error('Veranstaltung nicht gefunden');

  const data = (event.bswData as unknown as BswData) ?? {};
  const tags: Record<string, string> = {
    veranstaltungsort: data.veranstaltungsort || '',
    artDerVeranstaltung: data.artDerVeranstaltung || '',
    beginnDatum: formatDeDate(data.beginnDatum),
    beginnUhrzeit: data.beginnUhrzeit || '',
    ansprechpartner: data.ansprechpartner || '',
    dienstantrittDatum: formatDeDate(data.dienstantrittDatum),
    dienstantrittUhrzeit: data.dienstantrittUhrzeit || '',
    dienstendeDatum: formatDeDate(data.dienstendeDatum),
    dienstendeUhrzeit: data.dienstendeUhrzeit || '',
    wachhabender: data.wachhabender || '',
    wachposten1: data.wachposten1 || '',
    wachposten2: data.wachposten2 || '',
    wachposten3: data.wachposten3 || '',
    maengel: data.maengel || '',
    vorkommnisse: data.vorkommnisse || '',
  };

  const buf = await fillDocxTemplate('Bericht Brandsicherheitswache', tags);
  const baseFileName = buildEventReportFileName(event, eventId, 'BerichtBSW');
  return saveGeneratedEventDocument(eventId, buf, baseFileName);
}

// ==================== Übungen (Nachweis Übungsteilnahme) ====================

const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  present: 'Anwesend',
  absent: 'Abwesend',
  excused: 'Entschuldigt',
};

export async function generateExerciseAttendance(eventId: number): Promise<{ filePath: string; fileName: string }> {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw new Error('Veranstaltung nicht gefunden');

  const members = await prisma.member.findMany({
    where: { isInactive: false, deletedAt: null, group: { name: 'Einsatzabteilung' } },
    select: { id: true, firstName: true, lastName: true, rank: true },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
  });

  const attendance = await prisma.attendance.findMany({ where: { eventId } });
  const statusByMember = new Map(attendance.map(a => [a.memberId, a.status]));

  const memberRows = members.map((m, i) => {
    const status = statusByMember.get(m.id);
    return {
      nr: i + 1,
      name: `${m.lastName}, ${m.firstName}`,
      rank: m.rank || '',
      status: status ? (ATTENDANCE_STATUS_LABELS[status] || status) : '-',
    };
  });

  const presentCount = memberRows.filter(m => m.status === 'Anwesend').length;
  const absentCount = memberRows.filter(m => m.status === 'Abwesend').length;
  const excusedCount = memberRows.filter(m => m.status === 'Entschuldigt').length;

  const tags = {
    eventName: event.name,
    eventTheme: event.name2 || '',
    eventDate: formatDeDate(event.date.toISOString()),
    agtExercise: event.isAgtExercise ? 'Ja' : 'Nein',
    members: memberRows,
    presentCount: String(presentCount),
    absentCount: String(absentCount),
    excusedCount: String(excusedCount),
    totalCount: String(memberRows.length),
  };

  const buf = await fillDocxTemplate('Übungsbesuch', tags);
  const baseFileName = buildEventReportFileName(event, eventId, 'Uebungsbesuch');
  return saveGeneratedEventDocument(eventId, buf, baseFileName);
}
