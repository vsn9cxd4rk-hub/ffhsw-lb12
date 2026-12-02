import { test, expect } from '@playwright/test';
import {
  KARTE,
  AUSSCHNITT,
  utmToPx,
  pxToUtm,
  imAusschnitt,
  parseGitter,
  formatGitter,
  staerkeGesamt,
  fehlertext,
  istKonflikt,
} from '../../src/utils/s2';

test.describe('Frontend Utils: S2 Lage (UTM, Gitter, Stärke & Fehlerhandling)', () => {
  test('utmToPx und pxToUtm bilden Referenzpunkt exakt ab und invertieren sich', () => {
    const [x0, y0] = utmToPx([KARTE.e0, KARTE.n0]);
    expect(x0).toBe(KARTE.e0px);
    expect(y0).toBe(KARTE.n0px);

    const pt: [number, number] = [351200, 5466800];
    const roundtrip = pxToUtm(utmToPx(pt));
    expect(roundtrip).toEqual(pt);
  });

  test('imAusschnitt prüft Kartengrenzen Heusweiler korrekt', () => {
    expect(imAusschnitt([AUSSCHNITT.eMin, AUSSCHNITT.nMin])).toBe(true);
    expect(imAusschnitt([AUSSCHNITT.eMax, AUSSCHNITT.nMax])).toBe(true);
    expect(imAusschnitt([AUSSCHNITT.eMin - 1, AUSSCHNITT.nMin])).toBe(false);
    expect(imAusschnitt([AUSSCHNITT.eMax + 1, AUSSCHNITT.nMax])).toBe(false);
    expect(imAusschnitt([350000, AUSSCHNITT.nMin - 1])).toBe(false);
    expect(imAusschnitt([350000, AUSSCHNITT.nMax + 1])).toBe(false);
  });

  test('parseGitter und formatGitter verarbeiten verschiedene Trennzeichen und lehnen ungültige Werte ab', () => {
    expect(parseGitter('351,2/5466,8')).toEqual([351200, 5466800]);
    expect(parseGitter('351.25 ; 5466.85')).toEqual([351250, 5466850]);
    expect(parseGitter(' 350 5468 ')).toEqual([350000, 5468000]);
    expect(parseGitter('999,0/5466,8')).toBeNull(); // außerhalb Ausschnitt
    expect(parseGitter('ungueltig')).toBeNull();

    expect(formatGitter([351200, 5466800])).toBe('351,20 / 5466,80');
  });

  test('staerkeGesamt berechnet Gesamtstärke nach Feuerwehr-Schema', () => {
    expect(staerkeGesamt('1/8/9')).toBe(9);
    expect(staerkeGesamt('1/6')).toBe(7);
    expect(staerkeGesamt('2/5/24')).toBe(31);
    expect(staerkeGesamt('1/2/6/9')).toBe(9);
    expect(staerkeGesamt(' 12 ')).toBe(12);
    expect(staerkeGesamt('0/0/0')).toBe(0);

    expect(staerkeGesamt('')).toBeNull();
    expect(staerkeGesamt(null)).toBeNull();
    expect(staerkeGesamt(undefined)).toBeNull();
    expect(staerkeGesamt('ca. 10')).toBeNull();
    expect(staerkeGesamt('1/')).toBeNull();
  });

  test('fehlertext und istKonflikt werten JSON- und Blob-Antworten aus', async () => {
    expect(await fehlertext({ response: { data: { error: 'Konflikt' } } })).toBe('Konflikt');
    expect(await fehlertext({}, 'Standardfehler')).toBe('Standardfehler');

    const jsonBlob = new Blob([JSON.stringify({ error: 'Export fehlgeschlagen' })], { type: 'application/json' });
    expect(await fehlertext({ response: { data: jsonBlob } })).toBe('Export fehlgeschlagen');

    const invalidBlob = new Blob(['kein json'], { type: 'text/plain' });
    expect(await fehlertext({ response: { data: invalidBlob } }, 'Fallback')).toBe('Fallback');

    expect(istKonflikt({ response: { status: 409 } })).toBe(true);
    expect(istKonflikt({ response: { status: 400 } })).toBe(false);
    expect(istKonflikt(new Error('net'))).toBe(false);
  });
});
