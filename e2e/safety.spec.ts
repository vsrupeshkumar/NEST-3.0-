/** Safety cases: open to anyone, checked in the page, played or stepped. */
import { expect, test } from '@playwright/test';

test('plays one case from its narrative to the question for the reporter', async ({ page }) => {
  await page.goto('/#/app/safety');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('The case is still wrong');
  const step = page.locator('.pr-step');
  await expect(step).toContainText('admitted to the medical ward');
  await page.getByRole('button', { name: 'Play the check' }).click();
  await expect(step).toContainText('The case could be finalised like this', { timeout: 8000 });
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible({ timeout: 8000 });
  await expect(step).toContainText('Please confirm');
});

test('a correction is checked again, and each case has a link', async ({ page }) => {
  await page.goto('/#/app/safety');
  await page.getByRole('button', { name: /^Ten times the dose/ }).click();
  await expect(page).toHaveURL(/#\/app\/safety\/dose$/);
  await page.reload();
  await page.getByRole('button', { name: /^The ruling/ }).click();
  const ruling = page.locator('.pr-ruling');
  await expect(ruling).toContainText('Stop');
  await page.getByRole('button', { name: 'Apply the corrections and check again' }).click();
  await expect(ruling).toContainText('Clear');
});

test('a case typed in is checked as it is typed', async ({ page }) => {
  await page.goto('/#/app/safety/trap');
  const out = page.locator('.pr-try-out');
  await expect(out).toContainText('Hospitalisation is not ticked');
  await page
    .getByLabel('The narrative')
    .fill(
      'A 58-year-old man took metformin 500 mg twice daily by mouth from 4 May 2026. He had severe vomiting from 1 June. Metformin was stopped and he recovered.',
    );
  await expect(out).toContainText('Clear');
  await page.getByLabel('The fields').fill('{');
  await expect(out).toContainText('not valid JSON');
});
