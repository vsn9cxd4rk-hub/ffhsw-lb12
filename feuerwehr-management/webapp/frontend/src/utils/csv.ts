/**
 * Parses CSV text (semicolon or comma delimited) into row objects keyed by header name.
 * Strips a leading UTF-8 BOM (written by Excel and our own exports) and handles quoted
 * fields including escaped double quotes ("") and embedded newlines.
 */
export function parseCsv(text: string): Array<Record<string, string>> {
  const clean = text.replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];

  // Detect delimiter from the first line (outside quotes)
  const firstLineEnd = clean.search(/\r?\n/);
  const headerSample = firstLineEnd === -1 ? clean : clean.slice(0, firstLineEnd);
  const delimiter = headerSample.includes(';') ? ';' : ',';

  const matrix: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(current.trim());
      current = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(current.trim());
      current = '';
      if (row.some((v) => v !== '')) matrix.push(row);
      row = [];
    } else {
      current += ch;
    }
  }
  row.push(current.trim());
  if (row.some((v) => v !== '')) matrix.push(row);

  if (matrix.length < 2) return [];
  const headers = matrix[0];
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < matrix.length; i++) {
    const values = matrix[i];
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h && values[idx] !== undefined && values[idx] !== '') obj[h] = values[idx];
    });
    if (Object.keys(obj).length > 0) rows.push(obj);
  }

  return rows;
}
