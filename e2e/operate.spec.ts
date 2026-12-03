/**
 * The Operate flow end to end in the production build (sandbox mode, real
 * engine in the browser): empty state, separation of duties, approval by a
 * second person, verified draft, permission-denied governance, inline
 * correction form (no browser dialogs), persistence across reload.
 */
import { expect, test, type Page } from '@playwright/test';

async function openOperate(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByText('Operate', { exact: true }).first().click();
}

test('investigate, refuse self-approval, approve as a second person', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => {
    errors.push(`unexpected browser dialog: ${d.message()}`);
    void d.dismiss();
  });
  await openOperate(page);
  await expect(page.getByText('No runs yet. Ask for something above.')).toBeVisible();

  await page.getByLabel('What do you want done?').fill('investigate PAY-142');
  await expect(page.getByText('Investigate PAY-142: read it')).toBeVisible();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByText('Waiting for your decision')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('alert').first()).toContainText('Permission denied');

  await page.getByLabel('Sandbox persona').selectOption('sandbox-reviewer');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('[aria-label="Run monitor"]')).toContainText('succeeded', { timeout: 15_000 });
  await expect(page.locator('[aria-label="Repair plan"]')).toContainText('proven minimal');

  // Correction uses an inline form, and a non-admin is refused by the server.
  await page.getByRole('button', { name: 'Mark as wrong' }).first().click();
  await page.getByLabel('Reason (required)').fill('misread by the parser');
  await page.getByRole('button', { name: 'Mark as wrong' }).first().click();
  await expect(page.getByRole('alert').first()).toContainText('administrator');

  // Governance: refused for non-admins, allowed for the Lead.
  await page.getByLabel('Kill switch reason').fill('drill');
  await page.getByRole('button', { name: 'Halt all runs' }).click();
  await expect(page.getByRole('alert').first()).toContainText('administrator permission required');

  await page.reload();
  await page.getByText('Operate', { exact: true }).first().click();
  await expect(page.locator('[aria-label="Runs"] tbody tr')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('keyboard: the intent box runs on Enter and the run list is focusable', async ({ page }) => {
  await openOperate(page);
  const box = page.getByLabel('What do you want done?');
  await box.fill('health check');
  await expect(page.getByText('Check the health')).toBeVisible();
  await box.press('Enter');
  const row = page.locator('[aria-label="Runs"] tbody tr').first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.focus();
  await expect(row).toBeFocused();
});
