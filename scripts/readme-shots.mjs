/**
 * Retakes the README's pictures from the running app, so they never show an
 * old screen. Nothing is drawn or staged: every verdict in them is ruled on by
 * the engine in the page while the picture is taken.
 *
 *   npm run preview                 # in one terminal
 *   node scripts/readme-shots.mjs   # in another; needs ffmpeg
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const URL = process.env.README_URL ?? 'http://localhost:4173';
const OUT = 'docs/images/readme';
const PLAN = 'The approval threshold for refund is $25,000.';
// Bars that float over the page would cover part of a picture taken of one block.
const NO_BARS = 'footer, .masthead-wrap, .status-rail, .live-ticker, .help-fab { display: none !important }';

const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : undefined,
);
const open = async (path, viewport, scale = 2) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${URL}/${path}`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(900);
  return page;
};
const clear = (page) => page.addStyleTag({ content: NO_BARS });
/** The smallest box around these blocks, with a little air. */
const around = async (page, blocks, pad = 14) => {
  const boxes = await Promise.all(blocks.map((b) => b.boundingBox()));
  const y0 = await page.evaluate('scrollY');
  const x = Math.min(...boxes.map((b) => b.x)) - pad;
  const y = Math.min(...boxes.map((b) => b.y)) + y0 - pad;
  return {
    x: Math.max(0, x),
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) + pad - Math.max(0, x),
    height: Math.max(...boxes.map((b) => b.y + b.height)) + y0 + pad - y,
  };
};
const ffmpeg = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
const dir = mkdtempSync(join(tmpdir(), 'readme-shots-'));
const shoot = async (page, name, blocks) => {
  const path = join(dir, `${name}.png`);
  await page.screenshot({ path, ...(blocks ? { fullPage: true, clip: await around(page, blocks) } : {}) });
  ffmpeg(['-i', path, '-c:v', 'libwebp', '-quality', '90', `${OUT}/${name}.webp`]);
};

try {
  const desk = { width: 1280, height: 800 };
  await shoot(await open('', desk), 'landing');

  let page = await open('#/app/meko', desk);
  await clear(page);
  let cards = page.locator('.card.bench');
  await page.getByRole('textbox', { name: 'Your plan' }).fill(PLAN);
  await page.getByRole('button', { name: 'Rule on it' }).click();
  await page.getByRole('status', { name: 'Your ruling' }).getByText('A way through').waitFor();
  await shoot(page, 'stop-and-way-through', [cards.nth(0)]);
  await page.getByRole('button', { name: 'See what flips' }).click();
  await page.getByText('past rulings would flip').waitFor();
  await shoot(page, 'recall', [cards.nth(1)]);

  await page.getByRole('button', { name: 'Why plan_02: Stop' }).click();
  await page.waitForTimeout(400);
  const why = page.getByRole('complementary');
  await shoot(page, 'docket', [
    page.getByRole('region', { name: 'Run summary' }),
    page.locator('.meko-table-card'),
  ]);
  await page.addStyleTag({
    content: '.why-panel { max-height: none !important; overflow: visible !important }',
  });
  await shoot(page, 'why', [
    why.getByRole('region', { name: 'The conflict, both sides' }),
    why.getByRole('region', { name: 'What would change it' }),
    why.getByRole('region', { name: /^Trace/ }),
  ]);
  await page.getByRole('button', { name: /Maths and physics/ }).click();
  await page.getByRole('button', { name: 'Why sci_plan_01: Stop' }).click();
  const history = why.getByRole('region', { name: 'How the ruling changed over time' });
  await history.waitFor();
  await page.waitForTimeout(400);
  await shoot(page, 'history', [history]);

  page = await open('#/verify', { width: 1280, height: 1640 });
  await page.getByRole('button', { name: 'Run the check' }).click();
  await page.getByRole('button', { name: /^Approve/ }).click();
  await page.getByRole('button', { name: /Download report/ }).waitFor();
  await page.waitForTimeout(500);
  await shoot(page, 'verify');
  page = await open('#/app/meko', { width: 390, height: 844 });
  await shoot(page, 'phone');

  // The walkthrough: the same page used step by step, one picture per step.
  page = await open('#/app/meko', { width: 1280, height: 1400 }, 1);
  await clear(page);
  cards = page.locator('.card.bench');
  const clip = { ...(await around(page, [cards.nth(0), cards.nth(1)])), height: 650 };
  const frames = [];
  const frame = async (seconds) => {
    const file = join(dir, `${String(frames.length).padStart(3, '0')}.png`);
    await page.screenshot({ path: file, clip });
    frames.push(`file '${file}'\nduration ${seconds}`);
  };
  const box = page.getByRole('textbox', { name: 'Your plan' });
  await box.fill('');
  await frame(0.6);
  for (let i = 5; i < PLAN.length + 5; i += 5) {
    await box.fill(PLAN.slice(0, i));
    await frame(0.12);
  }
  await page.getByRole('button', { name: 'Rule on it' }).hover();
  await frame(0.6);
  await page.getByRole('button', { name: 'Rule on it' }).click();
  await page.getByText('A way through').first().waitFor();
  await page.waitForTimeout(500);
  await frame(3.4);
  await page.getByRole('button', { name: 'Rule on this plan' }).hover();
  await frame(0.7);
  await page.getByRole('button', { name: 'Rule on this plan' }).click();
  await page.getByText(/Agrees with DEC-102/).waitFor();
  await page.waitForTimeout(500);
  await frame(2.6);
  await page.getByRole('button', { name: 'See what flips' }).hover();
  await frame(0.7);
  await page.getByRole('button', { name: 'See what flips' }).click();
  await page.getByText('past rulings would flip').waitFor();
  await page.waitForTimeout(500);
  await frame(4);
  const list = join(dir, 'frames.txt');
  writeFileSync(list, `${frames.join('\n')}\n${frames.at(-1).split('\n')[0]}\n`);
  ffmpeg([
    ...['-f', 'concat', '-safe', '0', '-i', list],
    ...['-fps_mode', 'vfr', '-c:v', 'libwebp_anim', '-quality', '82', '-loop', '0'],
    `${OUT}/walkthrough.webp`,
  ]);
} finally {
  rmSync(dir, { recursive: true });
  await browser.close();
}
