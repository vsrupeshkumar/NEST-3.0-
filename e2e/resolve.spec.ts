import { expect, test } from '@playwright/test';
import { enterApp } from './gate';

/**
 * Resolve, in the sandbox, on the real engine: rule → a second person
 * approves → apply (correct the requirement) → re-hearing says RESOLVED →
 * a teammate re-asserts the old claim → REOPENED. And: an edit to a cited
 * source after approval refuses the write.
 */
test('rule, approve, correct, re-hear, reopen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterApp(page, 'resolve');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Settle it');

  await page.getByRole('button', { name: 'Hear the case' }).click();
  const findings = page.getByRole('region', { name: 'Findings' });
  await expect(findings).toContainText('verified contradiction');
  await expect(findings).toContainText('Recommendation');
  await expect(findings.getByText('recommended', { exact: true })).toBeVisible();
  await findings.getByRole('radio', { name: /Correct the requirement in the issue description/ }).check();
  await findings.getByRole('textbox', { name: /Why/ }).fill('Security owns export controls.');
  await findings.getByRole('button', { name: 'Put the ruling to a second person' }).click();
  await expect(page.locator('.resolve-message')).toContainText('waits for a second person');

  const rulings = page.getByRole('region', { name: 'Rulings' });
  await expect(rulings).toContainText('pending approval');
  await rulings.getByRole('button', { name: 'Approve as the Reviewer' }).click();
  await rulings.getByRole('button', { name: 'Apply as the Reviewer' }).click();
  await expect(rulings.locator('.resolve-cert .pill').getByText('Resolved', { exact: true })).toBeVisible();
  await expect(rulings).toContainText('the source was corrected');
  await expect(rulings).toContainText('Write read back: VERIFIED');
  await expect(page.getByText(/description now/)).toContainText('Data exports require security approval.');

  await page.getByRole('button', { name: 'A teammate re-asserts the old claim' }).click();
  await expect(rulings.locator('.resolve-cert .pill').getByText('Reopened', { exact: true })).toBeVisible();
  await expect(rulings).toContainText('Resolved → Reopened');
  expect(errors).toEqual([]);
});

test('an edit to a cited source after approval writes nothing', async ({ page }) => {
  await enterApp(page, 'resolve');
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('button', { name: 'Hear the case' }).click();
  const findings = page.getByRole('region', { name: 'Findings' });
  await findings.getByRole('textbox', { name: /Why/ }).fill('Security owns export controls.');
  await findings.getByRole('button', { name: 'Put the ruling to a second person' }).click();
  const rulings = page.getByRole('region', { name: 'Rulings' });
  await rulings.getByRole('button', { name: 'Approve as the Reviewer' }).click();
  await page.getByRole('button', { name: 'Someone edits the decision page' }).click();
  await rulings.getByRole('button', { name: 'Apply as the Reviewer' }).click();
  await expect(page.locator('.resolve-message')).toContainText('Nothing was written');
  await expect(rulings).toContainText('execution failed');
});
