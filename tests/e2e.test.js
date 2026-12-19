// End-to-end browser tests (Playwright + Chromium). Run: npm run test:e2e
// Uses the game's deterministic stepping hook (window.__crease.advance) so results don't depend on GPU speed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startServer } from '../tools/serve.js';

const PORT = 8131, URL = `http://localhost:${PORT}/index.html`;
const SHOTS = path.resolve('tests/screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
let srv, browser;
const openContexts = new Set();

test.before(async () => {
  srv = await startServer(path.resolve('src'), PORT);
  browser = await chromium.launch({ ...(exe ? { executablePath: exe } : {}), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});
test.after(async () => { await browser?.close(); srv?.close(); });
// Always close pages, even when a test fails (a leftover WebGL page would starve later tests of CPU).
test.afterEach(async () => { for (const c of openContexts) await c.close().catch(() => {}); openContexts.clear(); });

async function open(viewport = { width: 1280, height: 720 }, opts = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: !!opts.touch, isMobile: !!opts.touch, deviceScaleFactor: opts.dpr || 1 });
  openContexts.add(ctx);
  const page = await ctx.newPage();
  const errors = [], failed = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
  await page.addInitScript((pre) => { window.__testMode = true; if (pre) for (const [k, v] of Object.entries(pre)) localStorage.setItem(k, v); }, opts.storage || null);
  await page.goto(URL);
  await page.waitForSelector('#menu:not(.hidden)', { timeout: 30000 });
  return { ctx, page, errors, failed };
}
const startMode = async (page, mode, setup = {}) => {
  await page.click(`[data-mode="${mode}"]`);
  for (const [sel, v] of Object.entries(setup)) await page.selectOption(sel, v);
  await page.click('#bStart');
  await page.waitForFunction(() => window.__crease.sim && window.__crease.view && document.querySelector('#loading').classList.contains('hidden'), null, { timeout: 120000 });
};
/** Poll a page predicate from Node (each check is its own task, so it can't be starved). */
async function until(page, fn, timeout = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await page.evaluate(fn)) return; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error('condition not met within ' + timeout + ' ms: ' + fn);
}
const state = (page) => page.evaluate(() => ({ phase: window.__crease.sim && window.__crease.sim.phase, paused: window.__crease.paused, m: window.__crease.sim && JSON.parse(JSON.stringify(window.__crease.sim.match)) }));
/** Step to the moment `lead` seconds before the ball reaches the drive contact plane. */
const toPressPoint = (page, lead = 0.26) => page.evaluate(async (L) => {
  const { predictAtZ } = await import('./js/physics/ball.js');
  const a = window.__crease;
  a.advance(12, (s) => !(s.phase === 'live' && s.ball && (() => { const p = predictAtZ(s.ball, -1.88); return p && p.t - s.ball.t <= L; })()));
  return a.sim.phase;
}, lead);

test('E2E-1 boots to the menu with no console errors or failed requests', async () => {
  const { ctx, page, errors, failed } = await open();
  await page.screenshot({ path: `${SHOTS}/menu.png` });
  assert.deepEqual(errors, []); assert.deepEqual(failed, []);
  await ctx.close();
});

test('E2E-2 every menu button works (tutorial, settings, stats, setup, back)', async () => {
  const { ctx, page, errors } = await open();
  await page.click('#menu [data-go="tutorial"]'); assert.ok(await page.isVisible('#tutorial'));
  for (let i = 0; i < 5; i++) await page.click('#bTutNext');
  assert.equal(await page.textContent('#bTutNext'), 'Done');
  await page.click('#bTutPrev'); await page.click('#bTutClose'); assert.ok(await page.isVisible('#menu'));
  await page.click('#menu [data-go="settings"]'); assert.ok(await page.isVisible('#settings')); await page.click('#bSettingsBack');
  await page.click('#menu [data-go="stats"]'); assert.ok(await page.isVisible('#stats')); await page.click('#bStatsReset'); await page.click('#stats [data-go="menu"]');
  for (const mode of ['quick', 't20', 'odi', 'custom', 'practice']) {
    await page.click(`[data-mode="${mode}"]`); assert.ok(await page.isVisible('#setup'), mode);
    assert.equal(await page.isVisible('#sOvers'), mode === 'custom'); assert.equal(await page.isVisible('#sBowler'), mode === 'practice');
    await page.click('#setup [data-go="menu"]');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-3 settings persist across reloads; key remapping changes the controls', async () => {
  const { ctx, page } = await open();
  await page.click('#menu [data-go="settings"]');
  await page.selectOption('#oQuality', 'low'); await page.selectOption('#oCamera', 'batter');
  await page.$eval('#oScale', (e) => { e.value = 120; e.dispatchEvent(new Event('input')); });
  await page.$eval('#oVolCrowd', (e) => { e.value = 10; e.dispatchEvent(new Event('input')); });
  await page.click('#keys [data-key="stroke"]'); await page.keyboard.press('KeyX');
  assert.match(await page.textContent('#keys [data-key="stroke"]'), /X/);
  await page.reload(); await page.waitForSelector('#menu:not(.hidden)');
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem('crease3d.settings')));
  assert.equal(s.quality, 'low'); assert.equal(s.camera, 'batter'); assert.equal(s.scale, 120); assert.equal(s.volCrowd, 10); assert.deepEqual(s.keys.stroke, ['KeyX']);
  // The remapped key plays a shot.
  await startMode(page, 'practice', { '#sDiff': 'easy', '#sFocus': 'full' });
  await toPressPoint(page);
  await page.keyboard.press('KeyX');
  assert.ok(await page.evaluate(() => !!window.__crease.sim.shot), 'shot played with remapped key');
  await ctx.close();
});

test('E2E-4 every mode starts with the right match length', async () => {
  const { ctx, page, errors } = await open();
  const expect = { quick: '0.0/2', t20: '0.0/20', odi: '0.0/50', custom: '0.0/5', practice: '0.0 ov' };
  for (const [mode, overs] of Object.entries(expect)) {
    await startMode(page, mode, mode === 'quick' || mode === 'practice' ? {} : { '#sToss': '0' });
    await page.evaluate(() => window.__crease.advance(0.1));
    assert.equal(await page.textContent('#sbOvers'), overs, mode);
    await page.evaluate(() => { window.__crease.manualOff(); });
    await page.keyboard.press('Escape'); assert.ok(await page.isVisible('#pause'));
    await page.click('#bQuit'); assert.ok(await page.isVisible('#menu'));
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-5 keyboard batting: a well-timed J connects; timing feedback shown; outcome comes from physics', async () => {
  const { ctx, page, errors } = await open();
  await startMode(page, 'practice', { '#sDiff': 'easy', '#sFocus': 'full', '#sBowler': 'pace' });
  await toPressPoint(page);
  const t0 = Date.now();
  await page.keyboard.press('KeyJ');
  const latency = await page.evaluate(() => window.__crease.lastInputLatency);
  await page.evaluate(() => window.__crease.advance(0.4));
  await page.screenshot({ path: `${SHOTS}/contact-broadcast.png` });
  const r = await page.evaluate(() => ({ contact: window.__crease.sim.ballState.contact, shot: window.__crease.sim.shot, timing: document.querySelector('#timing').textContent }));
  assert.ok(r.shot, 'shot registered'); assert.ok(r.contact, 'bat met ball'); assert.match(r.timing, /Perfect|Good|Early|Late/);
  assert.ok(latency < 16, 'input handled within one frame: ' + latency);
  void t0;
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-6 a full quick match can be completed; results screen; play again and menu work', async () => {
  const { ctx, page, errors } = await open();
  await startMode(page, 'quick', { '#sDiff': 'easy', '#sToss': '0' });
  const res = await page.evaluate(async () => {
    const { predictAtZ } = await import('./js/physics/ball.js');
    const a = window.__crease; a.sim.cfg.autoRun = true; let pressed = null;
    for (let k = 0; k < 400 && a.sim.phase !== 'over'; k++) {
      a.advance(1, (s) => {
        if (a.breakOpen) { a.breakOpen = false; document.querySelector('#bBreak').click(); }
        if (s.phase === 'live' && s.ball && !s.ballState.hit && pressed !== s.ballState.released) { const p = predictAtZ(s.ball, -1.88); if (p && p.t - s.ball.t <= 0.26) { pressed = s.ballState.released; a.press('attack'); } }
        return s.phase !== 'over';
      });
      if (document.querySelector('#break:not(.hidden)')) document.querySelector('#bBreak').click();
    }
    return { phase: a.sim.phase, result: a.sim.match.result };
  });
  assert.equal(res.phase, 'over'); assert.ok(res.result && res.result.text);
  // Poll on an interval (rAF polling crawls under software rendering).
  // Poll from Node: in-page timers can be starved by the software-rendered frame loop in CI.
  await until(page, () => !document.querySelector('#results').classList.contains('hidden'));
  await page.screenshot({ path: `${SHOTS}/results.png` });
  assert.match(await page.textContent('#resText'), /won|tied/);
  await page.click('#bAgain');
  await until(page, () => !!window.__crease.sim && window.__crease.sim.match.innings.length >= 1 && document.querySelector('#results').classList.contains('hidden'), 120000);
  await page.evaluate(() => window.__crease.manualOff());
  await page.keyboard.press('Escape'); await page.click('#bQuit');
  assert.ok(await page.isVisible('#menu'));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-7 pause/resume, restart, save & continue', async () => {
  const { ctx, page } = await open();
  await startMode(page, 'quick', { '#sDiff': 'easy', '#sToss': '0' });
  await page.evaluate(() => window.__crease.advance(25, (s) => !(s.phase === 'between' && s.innings.balls >= 2)));
  const before = await state(page);
  await page.evaluate(() => window.__crease.manualOff());
  await page.click('#bPause'); assert.ok((await state(page)).paused);
  await page.waitForTimeout(500);
  assert.equal(JSON.stringify((await state(page)).m.innings), JSON.stringify(before.m.innings), 'nothing changes while paused');
  await page.click('#bResume'); assert.equal((await state(page)).paused, false);
  await page.keyboard.press('Escape'); await page.click('#bQuit');
  assert.ok(await page.isVisible('#bContinue'), 'continue offered');
  await page.click('#bContinue');
  await page.waitForFunction(() => window.__crease.sim && document.querySelector('#loading').classList.contains('hidden'));
  const after = await state(page);
  assert.equal(after.m.innings[0].balls, before.m.innings[0].balls, 'resumed at the same ball');
  await page.keyboard.press('Escape'); await page.click('#bRestart');
  await page.waitForFunction(() => window.__crease.sim && document.querySelector('#loading').classList.contains('hidden'));
  assert.equal((await state(page)).m.innings[0].balls, 0, 'restart resets the match');
  await ctx.close();
});

const VIEWPORTS = [
  { name: 'desktop-1920', width: 1920, height: 1080 },
  { name: 'laptop-1366', width: 1366, height: 768 },
  { name: 'phone-landscape', width: 844, height: 390, touch: true, dpr: 2 },
  { name: 'tablet-portrait', width: 768, height: 1024, touch: true, dpr: 2 },
];
for (const vp of VIEWPORTS) {
  test(`E2E-8 layout ${vp.name}: HUD, radar, buttons and touch controls fit without overlap`, async () => {
    const { ctx, page, errors } = await open({ width: vp.width, height: vp.height }, vp);
    await page.screenshot({ path: `${SHOTS}/menu-${vp.name}.png` });
    await startMode(page, 'quick', { '#sDiff': 'easy', '#sToss': '0' });
    await page.evaluate(() => window.__crease.advance(4, (s) => s.phase !== 'runup' || s.phaseT < 1.5));
    await page.screenshot({ path: `${SHOTS}/play-${vp.name}.png` });
    const L = await page.evaluate(() => {
      const r = (sel) => { const e = document.querySelector(sel); if (!e || e.classList.contains('hidden')) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
      const btns = [...document.querySelectorAll('#touch .tb')].filter((e) => e.offsetParent !== null).map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; });
      const dirs = r('#touch .dirs');
      if (dirs) btns.push(dirs);
      return { hud: r('.sb'), radar: r('#radar'), top: r('#topbar'), touch: r('#touch'), btns, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, W: innerWidth, H: innerHeight };
    });
    const inside = (b) => b.l >= -1 && b.t >= -1 && b.r <= L.W + 1 && b.b <= L.H + 1;
    const overlap = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    for (const k of ['hud', 'radar', 'top']) assert.ok(L[k] && inside(L[k]), k + ' inside viewport');
    assert.ok(!overlap(L.hud, L.radar) && !overlap(L.hud, L.top) && !overlap(L.radar, L.top), 'HUD elements do not overlap');
    assert.ok(L.sw <= L.W && L.sh <= L.H, 'no page scroll');
    if (vp.touch) {
      assert.ok(L.touch, 'touch controls shown on touch devices');
      for (const b of L.btns) { assert.ok(inside(b), 'touch button on screen'); assert.ok(b.w >= 40 && b.h >= 36, 'touch target size'); assert.ok(!overlap(b, L.hud), 'button clear of scoreboard'); }
      for (let i = 0; i < L.btns.length; i++) for (let j = i + 1; j < L.btns.length; j++) assert.ok(!overlap(L.btns[i], L.btns[j]), 'touch buttons do not overlap');
    } else assert.equal(L.touch, null, 'no touch controls on desktop');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('E2E-9 touch: tapping HIT plays a shot; RUN calls a run after contact; replay plays', async () => {
  const { ctx, page, errors } = await open({ width: 844, height: 390 }, { touch: true, dpr: 2 });
  await startMode(page, 'practice', { '#sDiff': 'easy', '#sFocus': 'full', '#sBowler': 'pace' });
  await toPressPoint(page);
  await page.tap('#touch .dir[data-dir="1"]');
  assert.equal(await page.evaluate(() => window.__crease.shotDir), 1, 'OFF direction selected');
  assert.ok(await page.isVisible('#touch .dir.on[data-dir="1"]'));
  await page.tap('#touch [data-act="stroke"]');
  assert.ok(await page.evaluate(() => !!window.__crease.sim.shot), 'STROKE button played an automatic shot');
  await page.evaluate(() => window.__crease.advance(0.5));
  const hit = await page.evaluate(() => !!(window.__crease.sim.ballState && window.__crease.sim.ballState.hit));
  if (hit) {
    await page.tap('#touch [data-act="run"]');
    assert.ok(await page.evaluate(() => window.__crease.sim.run.active || window.__crease.sim.run.runs > 0 || window.__crease.sim.ballState.boundary), 'RUN registered');
  }
  await page.evaluate(() => window.__crease.advance(12, (s) => s.phase !== 'dead'));
  await page.evaluate(() => window.__crease.manualOff());
  await page.click('#bReplay');
  assert.ok(await page.evaluate(() => window.__crease.replaying), 'replay started');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/replay-mobile.png` });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-12 pitch preview ring is shown during the run-up, and can be turned off', async () => {
  const { ctx, page, errors } = await open();
  await startMode(page, 'practice', { '#sDiff': 'easy' });
  const st = await page.evaluate(() => { const a = window.__crease; a.advance(6, (s) => !(s.phase === 'runup' && s.phaseT > 0.4)); return { phase: a.sim.phase, vis: a.view.pitchMark.visible, mark: a.view.pitchMark.position.toArray(), pb: a.sim.predictedBounce }; });
  assert.equal(st.phase, 'runup'); assert.ok(st.vis, 'ring visible before release');
  assert.ok(Math.abs(st.mark[0] - st.pb.x) < 1e-6 && Math.abs(st.mark[2] - st.pb.z) < 1e-6, 'ring at the predicted pitch point');
  await page.screenshot({ path: `${SHOTS}/pitch-preview.png` });
  const off = await page.evaluate(() => { const a = window.__crease; a.view.opts.previewPitch = false; a.advance(0.1); return a.view.pitchMark.visible; });
  assert.equal(off, false, 'hidden when the setting is off');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-10 corrupted saved data is handled gracefully', async () => {
  const { ctx, page, errors } = await open(undefined, { storage: { 'crease3d.settings': '{"quality":"ultra","scale":"x","keys":{"attack":5}}', 'crease3d.save': '{"cfg":{},"match":"{broken"}' } });
  await page.click('#bContinue');
  await page.waitForSelector('#menu:not(.hidden)');
  assert.equal(await page.evaluate(() => localStorage.getItem('crease3d.save')), null, 'bad save discarded');
  await startMode(page, 'quick');
  assert.ok(await page.evaluate(() => !!window.__crease.sim));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('E2E-11 camera modes, floodlit night and evening render without errors', async () => {
  const { ctx, page, errors } = await open();
  for (const time of ['night', 'evening']) {
    await startMode(page, 'practice', { '#sTime': time, '#sBowler': 'spin' });
    for (const cam of ['broadcast', 'batter', 'bowler', 'side']) {
      await page.evaluate((c) => { window.__crease.view.setCameraMode(c); window.__crease.view.snapCamera(); window.__crease.advance(2.2, (s) => s.phase !== 'live'); }, cam);
      await page.screenshot({ path: `${SHOTS}/${time}-${cam}.png` });
    }
    await page.evaluate(() => window.__crease.manualOff());
    await page.keyboard.press('Escape'); await page.click('#bQuit');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
