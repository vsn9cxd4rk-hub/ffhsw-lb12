import { test, expect } from '@playwright/test';
import { escapeHtml } from '../../src/utils/html';
import {
  formatDate,
  toDateInputValue,
  formatDateTime,
  getEventCategoryLabel,
  getEventCategoryColor,
  getMemberFullName,
  getCourseStatusLabel,
  getCourseStatusColor,
  getAbsenceReasonColorClasses,
  formatMileage,
  formatCurrency,
} from '../../src/utils/format';
import { cn } from '../../src/utils/cn';

test.describe('Frontend Utils: html, format & cn', () => {
  test('escapeHtml neutralisiert XSS-Sonderzeichen und behandelt null/undefined', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(42)).toBe('42');
    expect(escapeHtml('<script>alert("x" & \'y\')</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
    );
  });

  test('formatDate, toDateInputValue und formatDateTime behandeln gültige, leere und ungültige Werte', () => {
    expect(formatDate(null)).toBe('-');
    expect(formatDate(undefined)).toBe('-');
    expect(formatDate('')).toBe('-');
    expect(formatDate('ungueltig')).toBe('-');
    expect(formatDate('2026-03-15T12:00:00Z')).toBe('15.03.2026');

    expect(toDateInputValue(null)).toBe('');
    expect(toDateInputValue('')).toBe('');
    expect(toDateInputValue('kein-datum')).toBe('');
    expect(toDateInputValue('2026-09-01')).toBe('2026-09-01');

    expect(formatDateTime(null)).toBe('-');
    expect(formatDateTime('ungueltig')).toBe('-');
    expect(formatDateTime('2026-03-15T14:30:00')).toBe('15.03.2026 14:30');
  });

  test('Event-Kategorien, Lehrgangsstatus und Abwesenheits-Farbklassen liefern korrekte Labels und Fallbacks', () => {
    expect(getEventCategoryLabel(1)).toBe('Einsatz');
    expect(getEventCategoryLabel(2)).toBe('Dienstabend');
    expect(getEventCategoryLabel(3)).toBe('BSW');
    expect(getEventCategoryLabel(4)).toBe('Sonstige');
    expect(getEventCategoryLabel(5)).toBe('Übung');
    expect(getEventCategoryLabel(99)).toBe('Unbekannt');
    expect(getEventCategoryColor(1)).toContain('red');
    expect(getEventCategoryColor(99)).toContain('gray');

    expect(getCourseStatusLabel('pending')).toBe('Geplant');
    expect(getCourseStatusLabel('active')).toBe('Laufend');
    expect(getCourseStatusLabel('completed')).toBe('Abgeschlossen');
    expect(getCourseStatusLabel('failed')).toBe('Nicht bestanden');
    expect(getCourseStatusLabel('custom')).toBe('custom');
    expect(getCourseStatusColor('completed')).toContain('green');
    expect(getCourseStatusColor('unknown')).toContain('gray');

    expect(getAbsenceReasonColorClasses('blue')).toContain('blue');
    expect(getAbsenceReasonColorClasses(null)).toContain('gray');
    expect(getAbsenceReasonColorClasses('unknown')).toContain('gray');
  });

  test('getMemberFullName, formatMileage, formatCurrency und cn', () => {
    expect(getMemberFullName({ firstName: 'Max', lastName: 'Mustermann' })).toBe('Mustermann, Max');
    expect(formatMileage(12345)).toBe('12.345 km');
    expect(formatCurrency(null)).toBe('-');
    expect(formatCurrency(undefined)).toBe('-');
    expect(formatCurrency(0)).toContain('0,00');
    expect(formatCurrency(1234.5)).toContain('1.234,50');
    expect(formatCurrency(1234.5)).toContain('€');

    expect(cn('px-2 py-1', 'px-4', false && 'hidden')).toBe('py-1 px-4');
  });
});
