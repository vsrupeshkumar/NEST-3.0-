// Renders each 3D asset to a transparent PNG: node render.cjs <outDir> [asset...]
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const types = { '.html': 'text/html', '.js': 'text/javascript' };
const server = http
  .createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
    if (!p.startsWith(root) || !fs.existsSync(p)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  })
  .listen(0);

(async () => {
  const out = process.argv[2];
  const assets = process.argv.slice(3);
  const port = server.address().port;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const a of assets) {
    const p = await b.newPage({ viewport: { width: 1000, height: 1000 } });
    p.on('pageerror', (e) => console.error(a, e.message));
    await p.goto(`http://localhost:${port}/scene.html?a=${a}&s=1000`);
    await p.waitForFunction(() => window.__done === true, null, { timeout: 120000 });
    const data = await p.evaluate(() => window.__png);
    fs.writeFileSync(path.join(out, `${a}.png`), Buffer.from(data.split(',')[1], 'base64'));
    console.log('rendered', a);
    await p.close();
  }
  await b.close();
  server.close();
})();
