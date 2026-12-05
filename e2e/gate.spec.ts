/**
 * Landing → sign-in → dashboard in the production build (sandbox mode). The
 * dashboard opens only with a seat; the seat is who the engine acts as.
 */
import { expect, test } from '@playwright/test';
import { enterApp } from './gate';

test('landing has no dashboard; a dashboard link without a seat goes to sign-in', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('navigation', { name: 'ContextCourt sections' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Status ticker' })).toHaveCount(0);

  // A deep link is refused and remembered.
  await page.goto('/#/app/web');
  await expect(page).toHaveURL(/#\/sign-in\?next=web$/);
  await expect(page.getByRole('heading', { name: 'Take a seat.' })).toBeVisible();
  await expect(page.getByText('Sign in to open')).toContainText('web');

  // Taking a seat opens the view it was headed to.
  await page.getByRole('button', { name: /^Sit as Reviewer/ }).click();
  await expect(page).toHaveURL(/#\/app\/web$/);
  await expect(page.getByRole('button', { name: 'Signed in as Reviewer. Switch seat' })).toBeVisible();

  // Navigation is in the URL: Back works, reload keeps the seat and the view.
  await page.getByRole('button', { name: 'Audit', exact: true }).first().click();
  await expect(page).toHaveURL(/#\/app\/audit$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/app\/web$/);
  await expect(page.locator('main[data-view="web"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('main[data-view="web"]')).toBeVisible();

  // Sign out: back to the landing page, and the dashboard is closed again.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.goto('/#/app/review');
  await expect(page).toHaveURL(/#\/sign-in\?next=review$/);
  expect(errors).toEqual([]);
});

test('landing → Sign in → seat; the seat is who acts, everywhere', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/#\/sign-in$/);
  // The lead administers the operating loop, so it starts on Operate.
  await page.getByRole('button', { name: /^Sit as Lead/ }).click();
  await expect(page).toHaveURL(/#\/app\/operate$/);

  // The "Acting as" picker is the seat: switching it switches the masthead too.
  const picker = page.getByLabel('Sandbox persona').first();
  await expect(picker).toHaveValue('sandbox-lead');
  await picker.selectOption('sandbox-analyst');
  await expect(page.getByRole('button', { name: 'Signed in as Analyst. Switch seat' })).toBeVisible();

  // Switching seat from the masthead returns to the same view.
  await page.getByRole('button', { name: 'Signed in as Analyst. Switch seat' }).click();
  await expect(page).toHaveURL(/#\/sign-in\?next=operate$/);
  await expect(page.getByRole('button', { name: 'Sit as Analyst (current seat)' })).toBeVisible();
  await page.getByRole('button', { name: /^Sit as Reviewer/ }).click();
  await expect(page).toHaveURL(/#\/app\/operate$/);
  await expect(page.getByLabel('Sandbox persona').first()).toHaveValue('sandbox-reviewer');
});

test('the command palette signs out', async ({ page }) => {
  await enterApp(page, 'overview');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Command' }).fill('sign out');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});
