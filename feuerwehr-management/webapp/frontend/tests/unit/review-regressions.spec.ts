import { test, expect } from '@playwright/test';
import { parseCsv } from '../../src/utils/csv';
import { safeRedirect } from '../../src/pages/auth/LoginPage';
import { speichereDownload } from '../../src/utils/s2';
import type { AxiosResponse } from 'axios';

test.describe('Frontend Review-Regressionstests (REVIEW-2026-12-02)', () => {
  test('parseCsv entfernt UTF-8-BOM und unterstützt eigene Exporte, Komma/Semikolon und mehrzeilige Felder', () => {
    // Exaktes Format aus exportInventoryCsv (inkl. UTF-8-BOM)
    const csvWithBom = '\uFEFF"name";"inventoryNumber";"description"\n"Strahlrohr C";"121001";"Zeile 1\nZeile 2 mit ""Anführungszeichen"""\n';
    const rows = parseCsv(csvWithBom);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      name: 'Strahlrohr C',
      inventoryNumber: '121001',
      description: 'Zeile 1\nZeile 2 mit "Anführungszeichen"',
    });

    // Komma-getrennte CSV ohne BOM
    const commaCsv = 'firstName,lastName,rank\nMax,Mustermann,FM\n';
    expect(parseCsv(commaCsv)).toEqual([{ firstName: 'Max', lastName: 'Mustermann', rank: 'FM' }]);

    // Leere oder reine Header-CSV
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\uFEFFname;inventoryNumber\n')).toEqual([]);
  });

  test('safeRedirect blockiert Open-Redirect-Varianten inkl. // und /\\', () => {
    expect(safeRedirect('/inventory')).toBe('/inventory');
    expect(safeRedirect('/s2/42?tab=karte')).toBe('/s2/42?tab=karte');

    expect(safeRedirect(null)).toBe('/dashboard');
    expect(safeRedirect('')).toBe('/dashboard');
    expect(safeRedirect('//evil.example')).toBe('/dashboard');
    expect(safeRedirect('/\\evil.example')).toBe('/dashboard');
    expect(safeRedirect('https://evil.example')).toBe('/dashboard');
    expect(safeRedirect('javascript:alert(1)')).toBe('/dashboard');
  });

  test('speichereDownload wirft bei fehlerhafter UTF-8-Kodierung im Header keinen URIError', () => {
    const origUrl = globalThis.URL;
    const origDoc = globalThis.document;
    let downloadedName = '';

    // Minimale Browser-Stubs für Node-Umgebung
    const fakeAnchor = {
      href: '',
      download: '',
      click: () => { downloadedName = fakeAnchor.download; },
      remove: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      createElement: () => fakeAnchor,
      body: { appendChild: () => {} },
    };
    const origCreate = origUrl.createObjectURL;
    const origRevoke = origUrl.revokeObjectURL;
    origUrl.createObjectURL = () => 'blob:test';
    origUrl.revokeObjectURL = () => {};

    try {
      const res = {
        headers: { 'content-disposition': "attachment; filename*=UTF-8''%E0%A4%A" },
        data: new Blob(['x']),
      } as unknown as AxiosResponse<Blob>;

      expect(() => speichereDownload(res, 'fallback.xlsx')).not.toThrow();
      expect(downloadedName).toBe('fallback.xlsx');
    } finally {
      origUrl.createObjectURL = origCreate;
      origUrl.revokeObjectURL = origRevoke;
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });
});
