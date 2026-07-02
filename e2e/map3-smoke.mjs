// One-off smoke check for map 3 (Cave Depths): boots it, places towers,
// runs several waves at high speed, asserts no console errors and that the
// sim progresses. Not part of `npm run verify` (playtest.mjs covers maps 1-2).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 5199;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: new URL('..', import.meta.url).pathname, stdio: 'pipe',
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server timeout')), 15000);
  server.stdout.on('data', (d) => { if (String(d).includes('localhost')) { clearTimeout(t); res(); } });
});

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

let fail = 0;
try {
  await page.goto(`http://localhost:${PORT}`);
  await page.waitForFunction(() => window.__tidefire?.phase() === 'menu', { timeout: 20000 });
  await page.getByTestId('map-3').click();
  await page.waitForFunction(() => window.__tidefire.phase() === 'playing', { timeout: 10000 });
  await page.evaluate(() => {
    const tf = window.__tidefire;
    tf.setSpeed(8);
    for (const [c, r] of [[5, 4], [6, 4], [7, 4], [5, 5], [6, 5]]) tf.placeTower('slash', c, r);
  });
  let waves = 0;
  for (let i = 0; i < 120; i++) {
    const st = await page.evaluate(() => ({
      phase: window.__tidefire.phase(),
      wave: window.__tidefire.wave(),
      enemies: window.__tidefire.enemies().length,
    }));
    if (st.phase !== 'playing') break;
    if (st.enemies === 0) {
      await page.evaluate(() => window.__tidefire.callNextWave());
      waves = st.wave.current;
    }
    await page.waitForTimeout(400);
  }
  const wave = await page.evaluate(() => window.__tidefire.wave());
  console.log(`map 3 reached wave ${wave.current}/${wave.total}, phase ${await page.evaluate(() => window.__tidefire.phase())}`);
  if (wave.current < 5) { console.error('FAIL: did not progress past wave 5'); fail++; }
  await page.screenshot({ path: new URL('./artifacts/05-map3.png', import.meta.url).pathname });
  if (errors.length) { console.error('FAIL console errors:', errors.slice(0, 5)); fail++; }
  else console.log('zero console errors');
} catch (e) {
  console.error('HARNESS ERROR', e.message); fail++;
} finally {
  await browser.close(); server.kill();
}
process.exit(fail ? 1 : 0);
