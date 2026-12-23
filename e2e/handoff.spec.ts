/**
 * Context Relay end to end in the production build (sandbox mode, real engine
 * and real passport code in the browser):
 *  sender: empty state → analyze → review (exclude, audience, note) → refuse
 *          to seal unreviewed → seal → download;
 *  recipient: open the file → seal intact, signed → trust the key → read;
 *          relabelled signer → signature broken; stripped → unsigned;
 *          tampered file → seal broken;
 *          encrypted file → wrong passphrase refused → right one opens it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { enterApp } from './gate';

async function openHandoff(page: Page) {
  await enterApp(page, 'handoff');
}

test('seal a reviewed passport, then open it as the recipient', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => {
    errors.push(`unexpected browser dialog: ${d.message()}`);
    void d.dismiss();
  });
  await openHandoff(page);

  // Empty state explains why and offers a real next step.
  await expect(page.getByText('No issue has been analyzed here yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Analyze DOC-7' }).click();
  await expect(page.getByRole('heading', { name: '2 · Review what will be shared' })).toBeVisible({
    timeout: 15_000,
  });

  // The draft cites both sides and the written reason.
  const draft = page.locator('.passport').first();
  await expect(draft).toContainText('Refunds over $500 require finance approval.');
  await expect(draft).toContainText('chargeback losses');
  await expect(draft).toContainText('Verified contradiction');

  // Sealing needs the review box.
  const seal = page.getByRole('button', { name: 'Seal passport' });
  await expect(seal).toBeDisabled();
  await page.getByLabel(/Someone outside the team/).check();
  await page.getByLabel(/Note to the recipient/).fill('Questions to ops@example.com please.');
  await page.getByLabel(/I read what will be shared/).check();
  await seal.click();

  await expect(page.getByText(/Seal intact/)).toBeVisible();
  const sealed = page.locator('.passport').first();
  await expect(sealed).not.toContainText('ops@example.com');
  await expect(sealed).toContainText('The sending team');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download passport (.json)' }).click();
  const file = info.outputPath('passport.json');
  await (await download).saveAs(file);
  const json = readFileSync(file, 'utf8');
  expect(json).toContain('"kind": "contextcourt.context-passport"');
  expect(json).not.toContain('sandbox-reviewer');

  // Recipient: intact, and signed with a key the recipient has not confirmed yet.
  await page.getByRole('tab', { name: 'Open a passport I received' }).click();
  await page.getByLabel(/Choose a passport file/).setInputFiles(file);
  await expect(page.getByText(/Seal intact/)).toBeVisible();
  await expect(page.locator('.passport')).toContainText('Refunds over $500 require finance approval.');
  await expect(page.locator('[data-signature="unconfirmed"]')).toContainText('ContextCourt local engine');
  await page.getByRole('button', { name: 'trust this key' }).click();
  await expect(page.locator('[data-signature="trusted"]')).toContainText('a key you confirmed earlier');

  // Recipient: a relabelled signer breaks the signature; a stripped one reads as unsigned.
  const relabelled = info.outputPath('relabelled.json');
  const parsed = JSON.parse(json) as { signature: { signer: string } };
  writeFileSync(
    relabelled,
    JSON.stringify({ ...parsed, signature: { ...parsed.signature, signer: 'Finance team' } }),
  );
  await page.getByLabel(/Choose a passport file/).setInputFiles(relabelled);
  await expect(page.getByText(/signature does not match/)).toBeVisible();
  const stripped = info.outputPath('stripped.json');
  writeFileSync(stripped, JSON.stringify({ ...parsed, signature: undefined }));
  await page.getByLabel(/Choose a passport file/).setInputFiles(stripped);
  await expect(page.getByText(/Unsigned/)).toBeVisible();

  // Recipient: tampered.
  const tampered = info.outputPath('tampered.json');
  writeFileSync(tampered, json.replace('"VERIFIED_CONTRADICTION"', '"CONSISTENT"'));
  await page.getByLabel(/Choose a passport file/).setInputFiles(tampered);
  await expect(page.getByText(/Seal broken/)).toBeVisible();

  // Not a passport.
  await page.getByLabel('…or paste it').fill('{"hello": "world"}');
  await page.getByRole('button', { name: 'Open pasted passport' }).click();
  await expect(page.getByRole('alert')).toContainText('not a ContextCourt passport');

  expect(errors).toEqual([]);
});

test('encrypt with a passphrase; only the right passphrase opens it', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await openHandoff(page);
  await page.getByRole('button', { name: 'Analyze PAY-142' }).click();
  await page.getByLabel(/I read what will be shared/).check({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Seal passport' }).click();
  await expect(page.getByText(/Seal intact/)).toBeVisible();

  const encrypt = page.getByRole('button', { name: 'Encrypt and download' });
  await page.getByLabel('Passphrase').fill('too short');
  await expect(encrypt).toBeDisabled();
  await page.getByLabel('Passphrase').fill('correct horse battery staple');
  const download = page.waitForEvent('download');
  await encrypt.click();
  const file = info.outputPath('passport.ccpass.json');
  await (await download).saveAs(file);
  expect(readFileSync(file, 'utf8')).not.toContain('approval');

  await page.getByRole('tab', { name: 'Open a passport I received' }).click();
  await page.getByLabel(/Choose a passport file/).setInputFiles(file);
  await page.getByLabel('Passphrase').fill('wrong horse battery staple');
  await page.getByRole('button', { name: 'Decrypt' }).click();
  await expect(page.getByRole('alert')).toContainText('wrong passphrase', { timeout: 30_000 });
  await page.getByLabel('Passphrase').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Decrypt' }).click();
  await expect(page.getByText(/Seal intact/)).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('the Courtroom hands an analyzed issue straight to Handoff', async ({ page }) => {
  await enterApp(page, 'overview');
  await page
    .getByRole('button', { name: /PAY-150/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Hand this decision off →' }).click({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: '2 · Review what will be shared' })).toBeVisible();
  // A consistent decision says so, and asks for the missing reason instead of inventing one.
  await expect(page.locator('.passport').first()).toContainText('Consistent');
  await expect(page.locator('.passport').first()).toContainText('Ask the decision owner');
});
