import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { CHANGELOG } from '../src/config/changelog';

// Über-Dialog: Version aus package.json, Changelog der aktuellen Version, Drittanbieter-Liste
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8')) as { version: string };

test('Über-Dialog mit Version, Changelog und Drittanbieter-Bibliotheken', async ({ page }) => {
  await page.goto('/dashboard');
  await page.getByTitle('Über').click();
  await expect(page.getByRole('heading', { name: 'Über diese Anwendung' })).toBeVisible();

  // Changelog of the running version (first entry of changelog.ts)
  await page.getByRole('button', { name: `Version ${version}` }).click();
  expect(CHANGELOG[0].version).toBe(version);
  await expect(page.getByText(CHANGELOG[0].summary).first()).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Drittanbieter-Bibliotheken' }).click();
  await expect(page).toHaveURL(/\/third-party-licenses$/);
  await expect(page.getByRole('heading', { name: 'Verwendete Drittanbieter-Bibliotheken' })).toBeVisible();
  const bcrypt = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'bcryptjs' }) });
  await expect(bcrypt).toContainText('BSD-3-Clause');
  await expect(page.getByRole('row').filter({ hasText: 'React Aria' })).toContainText('enthalten über @headlessui/react');
});
