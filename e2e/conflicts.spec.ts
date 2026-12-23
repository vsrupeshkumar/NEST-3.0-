/**
 * Conflicts (0.12.0): a case groups its findings by disagreement, with each
 * side's answer and how many records state it, and drafts a fix per conflict.
 */
import { expect, test } from '@playwright/test';
import { enterApp } from './gate';

test('a case shows its findings grouped into conflicts', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterApp(page, 'overview');
  await page.getByLabel('Case id').fill('PAY-142');
  await page.getByRole('button', { name: 'Analyze', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Analyze', exact: true })).toBeEnabled({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Engine labs' }).click();
  await page.getByRole('button', { name: 'Cases', exact: true }).first().click();
  await page.getByRole('button', { name: 'Open case case-pay-142' }).click();

  const conflicts = page.getByRole('region', { name: 'Conflicts' });
  await expect(conflicts).toBeVisible();
  await expect(conflicts).toContainText(/grouped into 1 conflict/);
  const item = conflicts.locator('.conflict-item').first();
  await expect(item).toContainText('Yes');
  await expect(item).toContainText('No');
  await expect(item).toContainText(/stated in \d+ record/);
  await page.screenshot({ path: 'test-results/conflicts.png', fullPage: false });

  await item.getByRole('button', { name: 'Draft fix' }).click();
  const done = page.locator('.alert[role="status"]');
  await expect(done).toHaveText('Fix drafted. See Review.');
  await expect(done).toHaveClass(/\bok\b/);
  expect(errors).toEqual([]);
});
