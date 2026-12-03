import { test, expect } from '@playwright/test';
import { parseCsv } from '../../src/utils/csv';
import { safeRedirect } from '../../src/pages/auth/LoginPage';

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
    expect(safeRedirect('/members/42?tab=ausbildung')).toBe('/members/42?tab=ausbildung');

    expect(safeRedirect(null)).toBe('/dashboard');
    expect(safeRedirect('')).toBe('/dashboard');
    expect(safeRedirect('//evil.example')).toBe('/dashboard');
    expect(safeRedirect('/\\evil.example')).toBe('/dashboard');
    expect(safeRedirect('https://evil.example')).toBe('/dashboard');
    expect(safeRedirect('javascript:alert(1)')).toBe('/dashboard');
  });

});
