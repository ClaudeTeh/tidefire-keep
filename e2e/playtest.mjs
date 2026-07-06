// Headless E2E playtest for Tidefire Keep.
// Run: npm run e2e   (expects `vite preview` build output; builds are the caller's job —
// `npm run verify` chains build → e2e). Starts its own preview server on :5199.
//
// Contract implemented by the game (src/game):
//   window.__tidefire = {
//     phase(): 'boot'|'menu'|'playing'|'won'|'lost'
//     selectMap(id: string): void                        // from menu
//     gold(): number; lives(): number
//     wave(): { current: number, total: number }
//     enemies(): { kind: string, hp: number }[]          // alive only
//     towers(): { id: number, kind: string, tier: number, col: number, row: number }[]
//     placeTower(kind, col, row): { ok, reason? }
//     upgradeTower(id): boolean
//     sellTower(id): void
//     callNextWave(): void
//     setSpeed(mult: number): void                       // test may exceed UI's 2x
//     backToMenu(): void
//   }
// HUD DOM test ids: map-<n>, hud-gold, hud-lives, hud-wave, build-fire,
// build-water, build-slash, call-wave, speed-toggle, pause-toggle, result-banner,
// retry, back-to-menu
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 5199;
// (renamed from URL: that shadowed the global URL constructor used below)
const BASE_URL = `http://localhost:${PORT}`;
const ART = new URL('./artifacts/', import.meta.url).pathname;
mkdirSync(ART, { recursive: true });

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failures++; console.error(`  FAIL ${label}`); }
};

// ---------- start preview server ----------
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: new URL('..', import.meta.url).pathname,
  stdio: 'pipe',
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('preview server timeout')), 15000);
  server.stdout.on('data', (d) => { if (String(d).includes('localhost')) { clearTimeout(t); resolve(); } });
  server.on('exit', (c) => reject(new Error(`preview exited ${c}`)));
});

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const tf = (expr) => page.evaluate(`window.__tidefire.${expr}`);
const waitPhase = async (want, ms = 30000) => {
  await page.waitForFunction(
    (w) => window.__tidefire && window.__tidefire.phase() === w, want, { timeout: ms },
  );
};

try {
  // ---------- boot → menu ----------
  console.log('boot → menu');
  await page.goto(BASE_URL);
  await page.waitForFunction(() => window.__tidefire !== undefined, { timeout: 20000 });
  await waitPhase('menu');
  check(await page.getByTestId('map-1').isVisible(), 'menu shows map 1');
  check(await page.getByTestId('map-3').isVisible(), 'menu shows map 3');
  await page.screenshot({ path: ART + '01-menu.png' });

  // ---------- start map 1, HUD present ----------
  console.log('map 1 start');
  await page.getByTestId('map-1').click();
  await waitPhase('playing');
  for (const id of ['hud-gold', 'hud-lives', 'hud-wave', 'build-fire', 'build-water', 'build-slash', 'call-wave']) {
    check(await page.getByTestId(id).isVisible(), `HUD has ${id}`);
  }
  const gold0 = await tf('gold()');
  check(gold0 > 0, `starting gold ${gold0}`);

  // ---------- one UI-driven placement (locator-rot guard) ----------
  console.log('UI-driven tower placement');
  await page.getByTestId('build-slash').click();
  const canvas = page.locator('canvas');
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + 5 * 64 + 32, box.y + 4 * 64 + 32); // cell 5,4
  await page.waitForTimeout(300);
  const towers1 = await tf('towers()');
  check(towers1.length === 1 && towers1[0].kind === 'slash', 'slash tower placed via UI click');
  check(await tf('gold()') < gold0, 'gold deducted');

  // ---------- invalid placements ----------
  // NOTE (2026-07-02): rewritten to fit map 1's economy. The original script
  // placed slash+fire+water (160g) then a 10-tower wall (400g) with only the
  // 150g starting gold and zero wave income at that point, so placements
  // silently failed and the assertions could never pass. Same behaviors are
  // exercised within budget: occupied + would-block-path rejection (by sealing
  // the spawn's three exits, 2 towers + 1 rejected instead of a 10-tower
  // wall), and all three tower kinds placed with wave income in between.
  console.log('placement validation');
  const rDup = await tf(`placeTower('fire', 5, 4)`);
  check(rDup.ok === false && rDup.reason === 'occupied', 'occupied rejected');
  const rBox1 = await tf(`placeTower('slash', 0, 3)`);
  const rBox2 = await tf(`placeTower('slash', 0, 5)`);
  check(rBox1.ok && rBox2.ok, 'spawn-box towers placed');
  const rSeal = await tf(`placeTower('slash', 1, 4)`);
  check(rSeal.ok === false && rSeal.reason === 'would-block-path', 'sealing the spawn rejected with would-block-path');
  // sell the box pieces (keep economy sane for the win run)
  await page.evaluate(() => {
    const tfh = window.__tidefire;
    for (const t of tfh.towers()) if (t.col === 0) tfh.sellTower(t.id);
  });
  check((await tf('towers()')).every((t) => t.col !== 0), 'spawn box sold off');

  // ---------- hook placements: all three kinds (wave income in between —
  // slash 40 + fire 50 + water 70 = 160g exceeds the 150g start) ----------
  await tf('setSpeed(8)');
  const runWaveToClear = async () => {
    await page.evaluate(() => window.__tidefire.callNextWave());
    // Wait for the wave to activate
    for (let i = 0; i < 20; i++) {
      if (await tf('waveActive()')) break;
      await page.waitForTimeout(50);
    }
    // Wait for the wave to finish/clear
    for (let i = 0; i < 300; i++) {
      if (!(await tf('waveActive()'))) break;
      await page.waitForTimeout(100);
    }
  };
  const rFire = await tf(`placeTower('fire', 6, 4)`);
  check(rFire.ok, 'fire tower placed');
  await runWaveToClear(); // wave 1 income
  console.log('GOLD BEFORE WATER:', await tf('gold()'));
  const rWater = await tf(`placeTower('water', 7, 4)`);
  console.log('rWater result:', rWater);
  check(rWater.ok, 'water tower placed');
  check((await tf('towers()')).length === 3, 'three towers active');

  // ---------- upgrade ----------
  await runWaveToClear(); // wave 2 income
  const fireId = (await tf('towers()')).find((t) => t.kind === 'fire').id;
  check(await tf(`upgradeTower(${fireId})`), 'fire tower upgraded to tier 2');

  // ---------- tier-3 branch choice UI (guards the HUD wiring against id rot) ----------
  console.log('tier-3 branch choice UI');
  await page.mouse.click(box.x + 6 * 64 + 32, box.y + 4 * 64 + 32); // select the fire tower
  await page.waitForTimeout(100);
  check(await page.getByTestId('branch-a').isVisible(), 'branch choice A visible at tier 2');
  check(await page.getByTestId('branch-b').isVisible(), 'branch choice B visible at tier 2');
  const branchAText = await page.getByTestId('branch-a').innerText();
  const branchBText = await page.getByTestId('branch-b').innerText();
  check(branchAText.includes('Inferno'), `branch A labeled correctly (got "${branchAText}")`);
  check(branchBText.includes('Wildfire'), `branch B labeled correctly (got "${branchBText}")`);

  // Directly exercise the branch upgrade through the same API path the HUD
  // button calls, on a fresh affordable tower (fire tower above may not have
  // enough gold banked yet at this point in the playthrough).
  const rSlashForBranch = await tf('placeTower(\'slash\', 10, 4)');
  if (rSlashForBranch.ok) {
    const slashId = (await tf('towers()')).find((t) => t.col === 10 && t.row === 4).id;
    await tf(`upgradeTower(${slashId})`);
    const branchOk = await tf(`upgradeTower(${slashId}, 'b')`);
    const slashAfter = (await tf('towers()')).find((t) => t.id === slashId);
    check(branchOk && slashAfter.tier === 3, 'branch upgrade reaches tier 3 via API');
  }

  // ---------- run to boss wave (5) and win map 1 ----------
  console.log('running waves to victory (speed 8x)');
  // reinforce: a lane of slash near the outpost approach, retried each pass
  // so the lane fills in as wave income allows (a single up-front pass could
  // not afford all six)
  const spots = [[8, 4], [9, 4], [8, 5], [9, 5], [11, 4], [12, 4]];
  let sawBoss = false;
  let guard = 0;
  while (guard++ < 400) {
    const phase = await tf('phase()');
    if (phase === 'won' || phase === 'lost') break;
    await page.evaluate((pts) => {
      const tfh = window.__tidefire;
      const have = new Set(tfh.towers().map((t) => `${t.col},${t.row}`));
      for (const [c, r] of pts) if (!have.has(`${c},${r}`)) tfh.placeTower('slash', c, r);
    }, spots);
    const enemies = await tf('enemies()');
    if (enemies.some((e) => e.kind.startsWith('boss-'))) {
      if (!sawBoss) {
        sawBoss = true;
        await page.screenshot({ path: ART + '02-boss-wave.png' });
      }
    }
    const wave = await tf('wave()');
    if (wave.current === 0 || (enemies.length === 0 && phase === 'playing')) {
      await page.evaluate(() => window.__tidefire.callNextWave());
    }
    // opportunistic upgrades with spare gold (first upgradable tower, so it
    // keeps helping after the first tower maxes out)
    await page.evaluate(() => {
      const tfh = window.__tidefire;
      if (tfh.gold() > 150) { for (const t of tfh.towers()) if (tfh.upgradeTower(t.id)) break; }
    });
    await page.waitForTimeout(500);
  }
  check(sawBoss, 'boss appeared on a 5th wave');
  check((await tf('phase()')) === 'won', `map 1 won (phase=${await tf('phase()')})`);
  await page.screenshot({ path: ART + '03-victory.png' });
  check(await page.getByTestId('result-banner').isVisible(), 'result banner shown');

  // ---------- lose flow: no towers on map 2 ----------
  console.log('lose flow (no towers)');
  await page.getByTestId('back-to-menu').click();
  await waitPhase('menu');
  await page.getByTestId('map-2').click();
  await waitPhase('playing');
  await tf('setSpeed(8)');
  guard = 0;
  while (guard++ < 240 && (await tf('phase()')) === 'playing') {
    const enemies = await tf('enemies()');
    if (enemies.length === 0) await page.evaluate(() => window.__tidefire.callNextWave());
    await page.waitForTimeout(500);
  }
  check((await tf('phase()')) === 'lost', 'undefended map 2 is lost');
  await page.screenshot({ path: ART + '04-defeat.png' });

  // ---------- map 3 loads and renders ----------
  console.log('map 3 smoke');
  await page.getByTestId('back-to-menu').click();
  await waitPhase('menu');
  await page.getByTestId('map-3').click();
  await waitPhase('playing');
  check((await tf('gold()')) > 0, 'map 3 started with gold');
  await page.waitForTimeout(400);
  await page.screenshot({ path: ART + '05-map3.png' });

  // ---------- console noise ----------
  check(consoleErrors.length === 0, `zero console/page errors${consoleErrors.length ? ':\n    ' + consoleErrors.slice(0, 5).join('\n    ') : ''}`);
} catch (err) {
  failures++;
  console.error('HARNESS ERROR:', err.message);
  await page.screenshot({ path: ART + 'error.png' }).catch(() => {});
} finally {
  await browser.close();
  server.kill();
}

if (failures > 0) { console.error(`\nPLAYTEST FAIL — ${failures} failure(s)`); process.exit(1); }
console.log('\nPLAYTEST PASS');
