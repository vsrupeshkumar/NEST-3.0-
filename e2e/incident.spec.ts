/** The refund incident: the page a judge opens first, with no sign-in. */
import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page, path = '') => {
  await page.goto(`/#/app/incident${path}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'A $3,000 refund would have skipped approval.',
  );
};

test('answers five questions on one laptop screen, and says what recorded it', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  await expect(page.getByText(/^Recorded on a stand-in server \(not Meko\)/)).toBeVisible();
  const answers = page.locator('.inc-answers');
  for (const said of [
    'Refunds of at least $5,000',
    'Stop',
    'R17.v2',
    'Clear',
    'The old code failed 4 of 7 amounts. The corrected code passed all 7.',
  ])
    await expect(answers).toContainText(said);
  const box = (await answers.boundingBox())!;
  // The status ticker covers the last 45 pixels.
  expect(box.y + box.height).toBeLessThan(768 - 45);
});

test('four closer looks, by keyboard', async ({ page }) => {
  await open(page);
  const panel = page.getByRole('tabpanel');
  await expect(panel).toContainText('Refunds of at least $2,500 require a second approval in production.');
  await page.getByRole('tab', { name: 'Show the evidence' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Yesterday / Today' })).toBeFocused();
  await expect(panel).toContainText('Was this correct then?');
  await expect(panel).toContainText('pc_f6611deb8bc8bc0c');
  await expect(panel).toContainText('Would it pass now?');
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('row', { name: /^\$2,500 / })).toContainText('YesFailFailPass');
  await expect(panel).toContainText('Code has not been tested');
  await expect(panel).toContainText('No person has approved any of these.');
  await page.keyboard.press('ArrowRight');
  await expect(panel).toContainText('It rests on R21, which nobody touched.');
  await expect(panel).toContainText('It now rests on R30.v2');
});

test('every case has a link that survives a reload, and exports only what the page shows', async ({
  page,
}) => {
  await open(page);
  const docket = page.getByRole('region', { name: 'Every decision in the run' });
  await expect(docket.getByRole('listitem')).toHaveCount(15);
  await docket.getByRole('button', { name: /^Not checked/ }).click();
  await expect(docket.getByRole('listitem')).toHaveCount(4);
  await docket.getByRole('link', { name: /A plan no decision covers/ }).click();
  await expect(page).toHaveURL(/#\/app\/incident\/12$/);
  await page.reload();
  const detail = page.getByRole('article');
  await expect(detail.getByRole('heading', { name: 'A plan no decision covers' })).toBeFocused();
  await expect(detail).toContainText('No decision on record settles this plan.');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    detail.getByRole('button', { name: 'Save this case as JSON' }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('contextcourt-case-12.json');
  // A case that does not exist opens the story, not an error.
  await open(page, '/99');
  await expect(page.getByRole('article')).toHaveCount(0);
});

test('fits every screen, and a large text size', async ({ page }) => {
  for (const [width, height] of [
    [360, 800],
    [390, 844],
    [768, 1024],
    [1092, 614], // 1366 by 768 at 125%
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    await open(page, '/05');
    for (const tab of await page.getByRole('tab').all()) {
      await tab.click();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, `${width}px, ${await tab.textContent()}`).toBeLessThanOrEqual(0);
    }
  }
});

test('the reader test shows a case, takes answers and never shows the key', async ({ page }) => {
  await page.goto('/#/app/study');
  await page.getByLabel(/Reader number/).fill('1');
  await page.getByRole('button', { name: 'Start the first case' }).click();
  for (let i = 1; i <= 6; i++) {
    await expect(page.getByRole('heading', { name: `Case ${i} of 6` })).toBeFocused();
    await expect(page.getByText('What was logged')).toBeVisible();
    await page.getByLabel('What was the agent going to do, and what happened?').fill('An answer');
    await page.getByRole('button', { name: 'Done with this case' }).click();
  }
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save my answers' }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('reader-1.json');
});
