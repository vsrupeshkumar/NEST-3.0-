/**
 * The public self-check in the production build: every claim run by the real
 * engine in the tab, the reader approves (or rejects), nothing runs alone.
 */
import { expect, test, type Page } from '@playwright/test';

async function openCheck(page: Page) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  // From the landing page, no sign-in needed.
  await page.getByRole('button', { name: 'Check it yourself' }).first().click();
  await expect(page).toHaveURL(/#\/verify$/);
  await page.getByRole('button', { name: 'Run the check' }).click();
  await expect(page.getByRole('group', { name: 'Your decision' })).toBeVisible({ timeout: 20_000 });
}

test('approve: all twelve claims hold, and the report downloads', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openCheck(page);
  // It waits for the reader: the steps after the decision have not run.
  await expect(page.locator('.vstep.idle')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Approve' })).toBeFocused();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.locator('.score-caption')).toContainText('All held', { timeout: 20_000 });
  await expect(page.locator('.vstep.pass')).toHaveCount(12);
  await expect(page.locator('.vstep.fail')).toHaveCount(0);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download report' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('contextcourt-self-check.json');

  // The trail it left is in the ledger, behind sign-in.
  await page.getByRole('button', { name: /See the trail/ }).click();
  await expect(page).toHaveURL(/#\/sign-in\?next=audit$/);
  expect(errors).toEqual([]);
});

test('reject: the fix never runs', async ({ page }) => {
  await openCheck(page);
  await page.getByRole('button', { name: 'Reject' }).click();
  await expect(page.locator('.score-caption')).toContainText('All held', { timeout: 20_000 });
  await expect(page.locator('.vstep.skipped')).toHaveCount(2);
  await expect(page.locator('.vstep.fail')).toHaveCount(0);
  // Step 8: the rejected fix was tried and refused, with no write.
  await expect(page.locator('.vstep').nth(7)).toContainText('refused · 0 writes');
});
