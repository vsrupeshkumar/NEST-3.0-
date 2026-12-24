/** Real pull requests: open to anyone, ruled on in the page, played or stepped. */
import { expect, test } from '@playwright/test';

test('plays one real pull request from the rule to what really happened', async ({ page }) => {
  await page.goto('/#/app/pulls');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    '32 later pull requests broke it anyway',
  );
  const step = page.locator('.pr-step');
  await expect(step).toContainText('as they are generated');
  await page.getByRole('button', { name: 'Play the check' }).click();
  await expect(step).toContainText('Stop', { timeout: 8000 });
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible({ timeout: 8000 });
  await expect(step).toContainText('A maintainer on');
});

test('applying the fix is checked again, by the engine', async ({ page }) => {
  await page.goto('/#/app/pulls');
  await page.getByRole('button', { name: /^The ruling/ }).click();
  const step = page.locator('.pr-step');
  await expect(step).toContainText('Stop');
  await page.getByRole('button', { name: 'Apply the fix and check again' }).click();
  await expect(step).toContainText(/Clear|Not checked|Unchecked/);
  await expect(step).not.toContainText('Stop');
});

test('each problem has a link, and every pull request can be reached by keyboard', async ({ page }) => {
  await page.goto('/#/app/pulls');
  await page.getByRole('button', { name: /^Changes the lockfile/ }).click();
  await expect(page).toHaveURL(/#\/app\/pulls\/lockfile$/);
  await page.reload();
  await expect(page.getByText(/^10 of 254/)).toBeVisible();
  await expect(page.getByText(/yarn to npm/)).toBeVisible();
  const on = page.getByRole('radio', { checked: true });
  const first = await on.getAttribute('aria-label');
  await on.focus();
  await page.keyboard.press('ArrowRight');
  await expect(on).toBeFocused();
  expect(await on.getAttribute('aria-label')).not.toBe(first);
  await page.goto('/#/app/pulls/no-such-case');
  await expect(page.getByRole('button', { name: /^Edits generated files/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('a visitor can check a change of their own', async ({ page }) => {
  await page.goto('/#/app/pulls');
  const out = page.getByRole('region', { name: 'Try your own' }).getByRole('status');
  await expect(out).toContainText('Stop');
  await page.getByRole('textbox', { name: 'The rules' }).fill("Don't touch package-lock.json.");
  await expect(out).toContainText('Clear');
  await page.getByRole('textbox', { name: 'The rules' }).fill('Refunds need approval.');
  await expect(out).toContainText('stays with a person');

  // A whole instruction file: each rule is ruled on by itself, and what was not read is listed.
  await page
    .getByRole('textbox', { name: 'The rules' })
    .fill('# Rules\n\n- Do not edit `yarn.lock`.\n- Do not edit `go.sum`.\n- Always write good tests.');
  await expect(out.getByRole('listitem')).toHaveCount(2);
  await expect(out.getByRole('listitem').first()).toContainText('Stop');
  await expect(out.getByRole('listitem').last()).toContainText('Clear');
  await page.getByText('1 other instruction').click();
  await expect(page.getByText(/^Always write good tests\.?$/)).toBeVisible();
});

test('a step an agent is about to take is held to the written rules', async ({ page }) => {
  await page.goto('/#/app/pulls');
  const card = page.getByRole('region', { name: 'Stop it before it happens' });
  const steps = card.getByRole('listitem');
  await expect(steps).toHaveCount(5);
  await expect(steps.first()).toContainText('Line 1: Use pnpm, not npm or yarn. It installs with npm.');
  await expect(steps.last()).toContainText('Clear');
  await card.getByRole('textbox', { name: 'next steps' }).fill('cd web && git push origin HEAD:main');
  await expect(steps).toHaveCount(1);
  await expect(steps).toContainText('It pushes to main.');
});

test('with reduced motion the button takes one step at a time', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/app/pulls');
  await page.getByRole('button', { name: 'Play the check' }).click();
  await expect(page.getByRole('button', { name: /^The change/ })).toHaveAttribute('aria-current', 'step');
});

test('nothing scrolls sideways or is cut off', async ({ page }) => {
  await page.goto('/#/app/pulls/reversed');
  await expect(page.getByRole('heading', { name: 'How often it is right' })).toBeVisible();
  for (const width of [320, 375, 621, 768, 901, 1366]) {
    await page.setViewportSize({ width, height: 740 });
    const wide = await page.evaluate(() => [
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ...[...document.querySelectorAll('.pr-view .card, .pr-view table')].map(
        (e) => e.scrollWidth - e.clientWidth,
      ),
    ]);
    expect(Math.max(...wide), `${width}px`).toBeLessThanOrEqual(1);
  }
});
