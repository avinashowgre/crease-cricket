// Renders front/side/rear frames of every shot at key moments into tests/screenshots/shots/.
import { chromium } from 'playwright';
import fs from 'node:fs';
import { startServer } from './serve.js';
const only = process.argv[2] ? process.argv[2].split(',') : null;
const times = (process.argv[3] || '-0.26,-0.1,0,0.12,0.45,1.2').split(',').map(Number);
const out = 'tests/screenshots/shots'; fs.mkdirSync(out, { recursive: true });
const srv = await startServer('src', 8123);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 420 } });
const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:8123/viewer.html');
await page.waitForFunction(() => window.viewer, null, { timeout: 60000 });
const ids = only || await page.evaluate(() => window.viewer.shots);
for (const id of ids) for (const t of times) {
  await page.evaluate(([i, tt]) => window.viewer.set(i, tt), [id, t]);
  await page.waitForTimeout(120);
  await page.locator('#ui').evaluate((e) => { e.style.display = 'none'; });
  await page.screenshot({ path: `${out}/${id}_${t.toFixed(2)}.png` });
}
console.log('errors:', errors.length ? errors : 'none');
await browser.close(); srv.close();
