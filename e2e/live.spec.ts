import { expect, test } from '@playwright/test';
import { enterApp } from './gate';

/** The live layer: field, ticker, notes and status rail; decorative and controllable. */

test('home: the field animates, the ticker carries measured values and can be paused', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');

  const field = page.locator('canvas.hero-field');
  await expect(field).toHaveAttribute('aria-hidden', 'true');
  // The canvas is painted and keeps changing.
  const sample = () =>
    field.evaluate((c: HTMLCanvasElement) => c.toDataURL().length + ':' + c.toDataURL().slice(-64));
  const first = await sample();
  await page.waitForTimeout(600);
  expect(await sample()).not.toBe(first);

  // Measured values arrive in the ticker once the in-browser benchmark has run.
  const ticker = page.getByRole('region', { name: 'Measured in this tab' });
  await expect(ticker).toContainText(/False-alarm rate 0\.\d{3}/, { timeout: 15_000 });
  await ticker.getByRole('button', { name: 'Pause Measured in this tab' }).click();
  await expect(ticker.getByRole('button', { name: 'Play Measured in this tab' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(errors).toEqual([]);
});

test('dashboard: the status rail can be paused and names the engine', async ({ page }) => {
  await enterApp(page, 'overview');
  // Every ticker can be paused (WCAG 2.2.2).
  const rail = page.getByRole('region', { name: 'Status ticker' });
  await rail.getByRole('button', { name: 'Pause Status ticker' }).click();
  await expect(rail.getByRole('button', { name: 'Play Status ticker' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await rail.locator('.ticker-track').evaluate((el) => getComputedStyle(el).animationPlayState)).toBe(
    'paused',
  );

  await expect(page.getByRole('status').filter({ hasText: 'Engine online · local engine' })).toBeVisible();
});

test('every view gets its own field behind the header; the rail names the view', async ({ page }) => {
  await enterApp(page, 'overview');
  await expect(page.locator('canvas.view-field')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Status ticker' })).toContainText('View Courtroom');
  await page.getByRole('button', { name: 'Engine labs' }).click();
  await page.getByRole('button', { name: 'Audit', exact: true }).first().click();
  await expect(page.getByRole('region', { name: 'Status ticker' })).toContainText('View Audit');
  // Decorative layers never take clicks.
  expect(await page.locator('canvas.view-field').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe(
    'none',
  );
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('the field holds one still frame and tickers stand still', async ({ page }) => {
    await page.goto('/');
    const field = page.locator('canvas.hero-field');
    // The still frame is redrawn when the canvas is resized (fonts and layout
    // settling), so sample only once two reads a beat apart agree.
    await page.evaluate(() => document.fonts.ready);
    let a = '';
    await expect
      .poll(async () => {
        const prev = a;
        await page.waitForTimeout(150);
        a = await field.evaluate((c: HTMLCanvasElement) => c.toDataURL());
        return prev === a;
      })
      .toBe(true);
    await page.waitForTimeout(500);
    expect(await field.evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(a);
    await expect(page.locator('.ticker-toggle')).toHaveCount(0);
    await enterApp(page, 'overview');
    await expect(page.locator('.ticker-toggle')).toHaveCount(0);
    expect(
      await page.locator('.status-rail .ticker-track').evaluate((el) => getComputedStyle(el).animationName),
    ).toBe('none');
  });
});
