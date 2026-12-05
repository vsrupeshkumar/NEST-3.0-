/**
 * People web, Contrast lens and command palette in the production build
 * (sandbox mode, the real operating loop and knowledge graph in the browser).
 */
import { expect, test } from '@playwright/test';

test('map the web: people, clashes, contrast lens, person timeline, time travel', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Web', exact: true }).first().click();
  await expect(page.getByText('The graph is empty. Map an issue above.')).toBeVisible();

  await page.getByRole('button', { name: 'Map all' }).click();
  const totals = page.getByLabel('Web totals');
  await expect(totals).toContainText('5people', { timeout: 15_000 });
  await expect(totals).toContainText('4clashes');

  // The first clash opens in the Contrast lens, differing words marked.
  const lens = page.getByRole('group', { name: 'Contrast lens' }).first();
  await expect(lens).toContainText('yes vs no');
  await expect(lens.locator('mark')).not.toHaveCount(0);

  // Choosing a person lists what they said, in order.
  await page.getByRole('button', { name: /^person Ravi/ }).click();
  await expect(page.getByLabel('Details')).toContainText('Ravi');
  await expect(page.getByLabel('Details')).toContainText('3 statements');

  // Time travel: before the first comment, nothing clashes yet.
  const slider = page.getByLabel('As of date');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.web-when')).toContainText('as of 2026-10-02');
  await expect(totals).toContainText('0clashes');
  await page.keyboard.press('End');
  await expect(page.locator('.web-when')).toHaveText('now');
  await expect(totals).toContainText('4clashes');
  expect(errors).toEqual([]);
});

test('command palette: Ctrl+K, type, Enter runs the analysis', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  // Wait for the app shell before the shortcut (its listener mounts with it).
  await expect(page.getByRole('button', { name: 'Open command palette' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await expect(dialog).toBeVisible();
  await page.getByRole('combobox', { name: 'Command' }).fill('analyze pay-142');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.analysis-result')).toContainText('Verified contradiction', { timeout: 15_000 });

  // The masthead button opens it too; Escape closes it.
  await page.getByRole('button', { name: 'Open command palette' }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
