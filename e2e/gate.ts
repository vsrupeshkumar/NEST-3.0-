import { expect, type Page } from '@playwright/test';

/**
 * Start from a clean sandbox and walk through the gate into the dashboard:
 * landing → sign-in (with the view to open) → take a seat → dashboard.
 */
export async function enterApp(page: Page, view = 'overview', seat = 'Analyst') {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await page.goto(`/#/sign-in?next=${view}`);
  await page.getByRole('button', { name: new RegExp(`^Sit as ${seat}`) }).click();
  // The app shell is up (its shortcuts mount with it).
  await expect(page.getByRole('button', { name: 'Open command palette' })).toBeVisible();
}
