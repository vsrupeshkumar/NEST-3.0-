/**
 * Meko Court: "why did the agent do that?" from the recorded court runs. The
 * landing hero opens it; a run can be switched; each plan explains its
 * verdict with both sides quoted, a receipt and a replay; the maths and
 * physics run shows how a ruling changed across dated eras of the record.
 */
import { expect, test } from '@playwright/test';
import { enterApp } from './gate';

test('the landing hero leads to the Meko Court', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('We show');
  await page.getByRole('button', { name: 'Ask why in the Meko Court' }).first().click();
  await expect(page).toHaveURL(/#\/sign-in\?next=meko$/);
  await page.getByRole('button', { name: /^Sit as Analyst/ }).click();
  await expect(page).toHaveURL(/#\/app\/meko$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Why did the agent');
});

test('Meko Court: summary, docket, a ruling explained, run switch, Planck timeline', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await enterApp(page, 'meko');

  // Summary of the team run.
  const summary = page.getByRole('region', { name: 'Run summary' });
  await expect(summary).toContainText(/\d+(\.\d)?k/);
  await expect(summary).toContainText('same verdict as baseline');
  await expect(summary).toContainText('replays match');
  const team = page.getByRole('button', { name: /Northwind team decisions/ });
  await expect(team).toHaveAttribute('aria-pressed', 'true');

  // The docket lists every plan with its verdict.
  const docket = page.getByRole('table');
  await expect(docket.locator('tbody tr')).toHaveCount(14);
  await expect(docket).toContainText('claude-code');

  // Open a REVIEW ruling: plain words, both sides, receipt, replay.
  await page.getByRole('button', { name: 'Why plan_10: Review' }).click();
  const why = page.getByRole('complementary');
  await expect(why.getByRole('heading', { name: /Why review/ })).toBeFocused();
  await expect(why).toContainText('claude-code proposed');
  const sides = why.getByRole('region', { name: 'The conflict, both sides' });
  await expect(sides).toContainText('The plan says');
  await expect(sides).toContainText('DEC-109');
  await expect(why.getByRole('region', { name: 'Receipt' })).toContainText('pc_77ac378e8a0f09d7');
  await expect(why.getByRole('status')).toContainText('Replayed from its trace');

  // Filter the docket to the stops only.
  await page.getByRole('button', { name: /^Stop 9$/ }).click();
  await expect(docket.locator('tbody tr')).toHaveCount(9);

  // Switch to the maths and physics run.
  await page.getByRole('button', { name: /Maths and physics/ }).click();
  await expect(page.getByRole('button', { name: /Maths and physics/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(docket.locator('tbody tr')).toHaveCount(20);
  await expect(docket).toContainText('Planck constant');

  // The Planck plan: stopped now, but clear while the 2014 value stood.
  await page.getByRole('button', { name: 'Why sci_plan_01: Stop' }).click();
  const history = why.getByRole('region', { name: 'How the ruling changed over time' });
  await expect(history).toBeVisible();
  await expect(history.getByRole('button', { name: /to now: Stop/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(history).toContainText('SCI-H-EXACT');
  await history.getByRole('button', { name: '2015 to 2019: Clear' }).click();
  await expect(history).toContainText('which is what decision SCI-H-2014 says');
  expect(errors).toEqual([]);
});
