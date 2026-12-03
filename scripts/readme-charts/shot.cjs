// Renders the README charts (docs/images/chart-*.png) from charts.html: node scripts/readme-charts/shot.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ deviceScaleFactor: 2, viewport: { width: 1000, height: 1200 } });
  await p.goto('file://' + __dirname + '/charts.html'); await p.waitForTimeout(800);
  for (const id of ['bench', 'probe', 'sev', 'context']) await p.locator('#' + id).screenshot({ path: `${process.argv[2] || __dirname + '/../../docs/images'}/chart-${id}.png`, omitBackground: true });
  await b.close();
})();
