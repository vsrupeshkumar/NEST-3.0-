/**
 * Plan check (0.13.0): a plan is held against the record before work starts.
 * The four example plans for PAY-150 land on four different verdicts, each
 * computed by the real engine in the tab. On PAY-142, whose record disputes
 * itself, the same kind of plan is sent to REVIEW, never stopped.
 */
import { expect, test } from '@playwright/test';
import { enterApp } from './gate';

test('a plan that breaks a recorded decision is stopped, one that follows it is clear', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enterApp(page, 'plan');
  await expect(page.getByRole('heading', { name: /Check the plan/ })).toBeVisible();

  const result = page.locator('.plan-result');
  const check = page.getByRole('button', { name: 'Check plan' });
  const expected: Array<[string, string]> = [
    ['Breaks the rule', 'STOP'],
    ['Follows the rule', 'CLEAR'],
    ['Hedged', 'REVIEW'],
    ['Not on record', 'UNCHECKED'],
  ];
  for (const [example, verdict] of expected) {
    await page.getByRole('button', { name: example, exact: true }).click();
    await check.click();
    await expect(result).toHaveAttribute('data-verdict', verdict);
    if (verdict === 'STOP') {
      // Both sides quoted, the recorded one verbatim.
      await expect(result).toContainText(
        'Transfers above $10,000 must be additionally approved by the controller.',
      );
      await expect(result).toContainText(/receipt pc_[0-9a-f]{16}/);
      // A stopped claim is never also listed as following the record.
      await expect(result.getByRole('heading', { name: 'Follows', exact: true })).toHaveCount(0);
      await expect(result).toHaveCSS('opacity', '1'); // after the card's entrance animation
      await result.scrollIntoViewIfNeeded();
      await page.screenshot({ path: 'test-results/plan-check.png', fullPage: false });
    }
  }

  // A disputed record never yields a STOP.
  await page.getByLabel('Issue whose decisions apply').selectOption('PAY-142');
  await page.getByLabel('Plan text').fill('This high-value transfer does not require approval.');
  await check.click();
  await expect(result).toHaveAttribute('data-verdict', 'REVIEW');
  await expect(result).toContainText('The record disagrees with itself');
  expect(errors).toEqual([]);
});
