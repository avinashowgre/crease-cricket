// End-to-end browser tests (Playwright + Chromium/Chrome).
// Run: node --test tests/e2e.test.js     (needs the `playwright` package and a Chromium-based browser)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { /* handled below */ }

const URL = 'file://' + path.resolve(__dirname, '../src/index.html');
const SHOTS = path.resolve(__dirname, 'screenshots');
const executablePath = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));

const skip = !chromium ? 'playwright not installed' : false;

test.describe('Browser (e2e)', { skip }, () => {
  let browser;
  test.before(async () => {
    browser = await chromium.launch(executablePath ? { executablePath } : {});
    fs.mkdirSync(SHOTS, { recursive: true });
  });
  test.after(async () => { if (browser) await browser.close(); });

  async function open(viewport, opts) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: (opts && opts.dpr) || 1, hasTouch: !!(opts && opts.touch), isMobile: !!(opts && opts.touch) });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(URL);
    await page.waitForFunction(() => !!window.cricketGame);
    return { page, context, errors };
  }
  const state = (page) => page.evaluate(() => window.cricketGame.state());
  const waitPhase = (page, phase, timeout) => page.waitForFunction((p) => window.cricketGame.state().phase === p, phase, { timeout: timeout || 8000 });

  test('TC-E1 loads with no errors and shows the menu', async () => {
    const { page, context, errors } = await open({ width: 1280, height: 720 });
    assert.equal((await state(page)).screen, 'menu');
    assert.ok(await page.isVisible('#menu'));
    assert.ok(await page.isHidden('#controls'));
    await page.screenshot({ path: path.join(SHOTS, 'menu-1280x720.png') });
    assert.deepEqual(errors, []);
    await context.close();
  });

  const viewports = [
    { name: 'phone-portrait', width: 360, height: 640, touch: true, dpr: 2 },
    { name: 'phone-landscape', width: 740, height: 360, touch: true, dpr: 2 },
    { name: 'tablet', width: 768, height: 1024, touch: true, dpr: 2 },
    { name: 'desktop', width: 1920, height: 1080, dpr: 1 },
  ];
  for (const vp of viewports) {
    test(`TC-E2 responsive layout: ${vp.name} ${vp.width}×${vp.height}`, async () => {
      const { page, context, errors } = await open({ width: vp.width, height: vp.height }, vp);
      await page.evaluate(() => window.cricketGame.start({ difficulty: 'easy', overs: 1, wickets: 3 }));
      await page.waitForTimeout(400);
      const s = await state(page);
      assert.equal(s.W, vp.width); assert.equal(s.H, vp.height);
      assert.equal(s.canvasW, Math.round(vp.width * Math.min(vp.dpr, 2)), 'canvas backing store uses devicePixelRatio');
      const layout = await page.evaluate(() => {
        const r = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
        return {
          hit: r('#btnHit'), loft: r('#btnLoft'), left: r('.move[data-move="-1"]'), right: r('.move[data-move="1"]'), hud: r('#hud'),
          top: r('#topbtns'), radarR: Math.max(38, Math.min(innerWidth, innerHeight) * 0.11),
          scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
        };
      });
      for (const k of ['hit', 'loft', 'left', 'right']) {
        const b = layout[k];
        assert.ok(b.l >= 0 && b.t >= 0 && b.r <= vp.width && b.b <= vp.height, `${k} inside viewport`);
        assert.ok(b.w >= 44 && b.h >= 44, `${k} is a ≥44px touch target`);
      }
      assert.ok(layout.hud.b < layout.loft.t, 'HUD does not overlap the controls');
      assert.ok(layout.left.r < layout.loft.l, 'movement pad and shot buttons do not overlap');
      const overlap = (p, q) => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b;
      const radar = { l: vp.width - 14 - 2 * layout.radarR - 6, r: vp.width - 8, t: 8, b: 14 + 2 * layout.radarR + 6 };
      assert.ok(!overlap(layout.top, layout.hud), 'pause/mute buttons do not cover the scoreboard');
      assert.ok(!overlap(layout.top, radar), 'pause/mute buttons do not cover the radar');
      assert.ok(!overlap(layout.hud, radar), 'scoreboard does not cover the radar');
      assert.ok(layout.top.b < layout.loft.t && layout.top.r <= vp.width, 'pause/mute above the shot buttons, on screen');
      assert.ok(layout.scrollW <= vp.width && layout.scrollH <= vp.height, 'no page scrolling');
      await page.screenshot({ path: path.join(SHOTS, `play-${vp.name}.png`) });
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test('TC-E3 resizing mid-innings re-lays out the camera without restarting', async () => {
    const { page, context } = await open({ width: 1200, height: 700 });
    await page.evaluate(() => window.cricketGame.start({ difficulty: 'easy', overs: 1, wickets: 3 }));
    const before = await state(page);
    await page.setViewportSize({ width: 420, height: 800 });
    await page.waitForTimeout(250);
    const after = await state(page);
    assert.equal(after.W, 420); assert.equal(after.H, 800);
    assert.notEqual(after.view.f, before.view.f);
    assert.equal(after.screen, 'playing');
    await context.close();
  });

  test('TC-E4 perfect autoplay scores runs; HUD matches engine state; innings completes', async () => {
    const { page, context, errors } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const g = window.cricketGame; g.seed(11); g.debug.autoplay = 'ground'; g.debug.timeScale = 4;
      g.start({ difficulty: 'medium', overs: 1, wickets: 10 });
    });
    await page.waitForFunction(() => window.cricketGame.state().screen === 'over', null, { timeout: 30000 });
    const s = await state(page);
    assert.equal(s.match.balls, 6, 'one over of legal balls');
    assert.ok(s.match.runs > 0, 'perfect timing should score');
    const hud = await page.evaluate(() => ({
      runs: document.querySelector('#fRuns').textContent, wkts: document.querySelector('#fWkts').textContent,
      overs: document.querySelector('#fOvers').textContent, liveRuns: document.querySelector('#runs').textContent,
    }));
    assert.equal(Number(hud.runs), s.match.runs);
    assert.equal(Number(hud.liveRuns), s.match.runs);
    assert.equal(Number(hud.wkts), s.match.wickets);
    assert.equal(hud.overs, '1.0');
    assert.ok(await page.isVisible('#over'));
    await page.screenshot({ path: path.join(SHOTS, 'game-over.png') });
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('TC-E5 lofted autoplay registers contact through the real render loop', async () => {
    const { page, context } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const g = window.cricketGame; g.seed(5); g.debug.autoplay = 'loft'; g.debug.timeScale = 1;
      g.start({ difficulty: 'easy', overs: 2, wickets: 10 });
    });
    let contacts = 0;
    for (let i = 0; i < 6; i++) {
      await waitPhase(page, 'result', 8000);
      const s = await state(page);
      if (s.lastJudge && s.lastJudge.type === 'contact') { contacts++; assert.equal(s.lastJudge.timing, 'perfect'); }
      if (i === 0) await page.screenshot({ path: path.join(SHOTS, 'shot-in-flight.png') });
      await waitPhase(page, 'runup', 8000);
    }
    assert.ok(contacts >= 4, 'most balls should be struck: ' + contacts);
    await context.close();
  });

  test('TC-E6 no shot offered → balls pass, wickets fall or dots; score stays consistent', async () => {
    const { page, context } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const g = window.cricketGame; g.seed(3); g.debug.autoplay = null; g.debug.timeScale = 4;
      g.start({ difficulty: 'hard', overs: 2, wickets: 3 });
    });
    await page.waitForFunction(() => window.cricketGame.state().screen === 'over', null, { timeout: 40000 });
    const m = (await state(page)).match;
    assert.equal(m.runs, m.extras, 'without hitting, the only runs are wides');
    assert.ok(m.wickets === 3 || m.balls === 12);
    assert.equal(m.wickets, m.dismissals.length);
    for (const d of m.dismissals) assert.ok(['bowled', 'lbw'].includes(d), d);
    await context.close();
  });

  test('TC-E7 restart: from game over and from pause, everything resets', async () => {
    const { page, context } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const g = window.cricketGame; g.seed(9); g.debug.autoplay = 'ground'; g.debug.timeScale = 4;
      g.start({ difficulty: 'easy', overs: 1, wickets: 3 });
    });
    await page.waitForFunction(() => window.cricketGame.state().screen === 'over', null, { timeout: 30000 });
    await page.click('#btnAgain');
    let s = await state(page);
    assert.equal(s.screen, 'playing'); assert.equal(s.phase, 'runup');
    assert.deepEqual([s.match.runs, s.match.wickets, s.match.balls, s.match.extras], [0, 0, 0, 0]);
    assert.ok(await page.isHidden('#over'));
    assert.equal(await page.textContent('#runs'), '0');
    assert.equal(await page.textContent('#overs'), '0.0');
    assert.equal(await page.textContent('#recent'), '');
    assert.equal(s.flight, false);
    // Play a bit, pause, restart from the pause menu.
    await waitPhase(page, 'result', 8000);
    await page.keyboard.press('KeyP');
    assert.equal((await state(page)).screen, 'paused');
    await page.click('#btnRestartP');
    s = await state(page);
    assert.equal(s.screen, 'playing'); assert.equal(s.match.balls, 0); assert.equal(s.match.runs, 0);
    assert.ok(await page.isHidden('#pause'));
    // Back to menu and start again: settings preserved, fresh match.
    await page.keyboard.press('KeyP');
    await page.click('#btnMenuP');
    assert.equal((await state(page)).screen, 'menu');
    await page.click('#btnStart');
    s = await state(page);
    assert.equal(s.screen, 'playing'); assert.equal(s.match.difficulty, 'easy'); assert.equal(s.match.balls, 0);
    await context.close();
  });

  test('TC-E8 keyboard: Space swings; P pauses and freezes the simulation', async () => {
    const { page, context } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => { const g = window.cricketGame; g.debug.autoplay = null; g.debug.timeScale = 1; g.start({ difficulty: 'easy', overs: 2, wickets: 3 }); });
    await waitPhase(page, 'delivery');
    await page.keyboard.press('Space');
    assert.equal((await state(page)).swung, true);
    await waitPhase(page, 'runup', 8000);
    await page.keyboard.press('KeyP');
    const a = await state(page);
    await page.waitForTimeout(600);
    const b = await state(page);
    assert.equal(b.screen, 'paused');
    assert.equal(b.phase, a.phase); assert.equal(b.match.balls, a.match.balls);
    await page.keyboard.press('KeyP');
    assert.equal((await state(page)).screen, 'playing');
    await context.close();
  });

  test('TC-E9 keyboard footwork moves the batter within limits', async () => {
    const { page, context } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => { const g = window.cricketGame; g.debug.autoplay = null; g.debug.timeScale = 1; g.start({ difficulty: 'easy', overs: 2, wickets: 3 }); });
    await waitPhase(page, 'runup');
    const x0 = (await state(page)).batX;
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(250); await page.keyboard.up('ArrowRight');
    const x1 = (await state(page)).batX;
    assert.ok(x1 > x0, 'moved to the off side');
    await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(900); await page.keyboard.up('ArrowLeft');
    const x2 = (await state(page)).batX;
    assert.ok(x2 >= -0.75 - 1e-9 && x2 < x1, 'moved back, clamped at leg-side limit');
    await context.close();
  });

  test('TC-E10 touch: tapping HIT swings, holding ▶ moves', async () => {
    const { page, context } = await open({ width: 390, height: 844 }, { touch: true, dpr: 2 });
    await page.evaluate(() => { const g = window.cricketGame; g.debug.autoplay = null; g.debug.timeScale = 1; g.start({ difficulty: 'easy', overs: 2, wickets: 3 }); });
    await waitPhase(page, 'runup');
    const x0 = (await state(page)).batX;
    const box = await page.locator('.move[data-move="1"]').boundingBox();
    await page.dispatchEvent('.move[data-move="1"]', 'pointerdown', { pointerId: 7, isPrimary: true, clientX: box.x + 5, clientY: box.y + 5 });
    await page.waitForTimeout(200);
    await page.dispatchEvent('.move[data-move="1"]', 'pointerup', { pointerId: 7, isPrimary: true });
    assert.ok((await state(page)).batX > x0);
    await waitPhase(page, 'delivery');
    await page.tap('#btnHit');
    assert.equal((await state(page)).swung, true);
    await context.close();
  });

  test('TC-E12 Space after clicking Pause/Resume swings and does not re-press the button', async () => {
    const { page, context } = await open({ width: 1280, height: 720 });
    await page.evaluate(() => { const g = window.cricketGame; g.debug.autoplay = null; g.debug.timeScale = 1; g.start({ difficulty: 'easy', overs: 2, wickets: 3 }); });
    await page.click('#btnPause');
    assert.equal((await state(page)).screen, 'paused');
    await page.click('#btnResume');
    assert.equal((await state(page)).screen, 'playing');
    await waitPhase(page, 'delivery');
    await page.keyboard.press('Space');
    const s = await state(page);
    assert.equal(s.screen, 'playing', 'Space must not toggle pause');
    assert.equal(s.swung, true);
    await page.click('#btnPause');
    await page.keyboard.press('Space');
    assert.equal((await state(page)).screen, 'paused', 'Space while paused does nothing');
    await context.close();
  });

  test('TC-E11 corrupted saved settings fall back to safe defaults', async () => {
    const { page, context, errors } = await open({ width: 800, height: 600 });
    await page.evaluate(() => localStorage.setItem('crease.settings', JSON.stringify({ difficulty: 'godmode', overs: 0, wickets: 'x' })));
    await page.reload();
    await page.waitForFunction(() => !!window.cricketGame);
    await page.click('#btnStart');
    const s = await state(page);
    assert.equal(s.screen, 'playing');
    assert.deepEqual([s.match.difficulty, s.match.overs, s.match.maxWickets], ['medium', 2, 3]);
    assert.deepEqual(errors, []);
    await context.close();
  });
});
