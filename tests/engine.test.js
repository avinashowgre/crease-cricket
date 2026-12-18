// Unit tests for the pure engine. Run: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');
const C = E.C;

const fixedRng = (v) => () => v;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ± ${tol}, got ${a}`);

// ------------------------------------------------------------------ scoring
test.describe('Scoring', () => {
  test('TC-S1 new match starts at zero', () => {
    const m = E.createMatch({ overs: 2, wickets: 3 });
    assert.equal(m.runs, 0); assert.equal(m.wickets, 0); assert.equal(m.balls, 0);
    assert.equal(m.complete, false); assert.deepEqual(m.recent, []);
  });

  test('TC-S2 runs, balls, fours, sixes and dots accumulate', () => {
    let m = E.createMatch({ overs: 2, wickets: 3 });
    for (const r of [1, 4, 6, 0, 2, 3]) m = E.applyOutcome(m, { kind: 'runs', runs: r });
    assert.equal(m.runs, 16); assert.equal(m.balls, 6);
    assert.equal(m.fours, 1); assert.equal(m.sixes, 1); assert.equal(m.dots, 1);
    assert.deepEqual(m.recent, ['1', '4', '6', '•', '2', '3']);
  });

  test('TC-S3 wide adds one extra run and is not a legal ball', () => {
    let m = E.createMatch({});
    m = E.applyOutcome(m, { kind: 'wide' });
    assert.equal(m.runs, 1); assert.equal(m.extras, 1); assert.equal(m.balls, 0);
    assert.equal(m.recent[0], 'Wd');
  });

  test('TC-S4 wicket increments wickets and counts as a ball', () => {
    let m = E.createMatch({ wickets: 3 });
    m = E.applyOutcome(m, { kind: 'out', dismissal: 'bowled' });
    assert.equal(m.wickets, 1); assert.equal(m.balls, 1); assert.equal(m.runs, 0);
    assert.deepEqual(m.dismissals, ['bowled']);
  });

  test('TC-S5 innings ends after overs × 6 legal balls; wides do not end it', () => {
    let m = E.createMatch({ overs: 1, wickets: 3 });
    for (let i = 0; i < 5; i++) m = E.applyOutcome(m, { kind: 'runs', runs: 1 });
    m = E.applyOutcome(m, { kind: 'wide' });
    assert.equal(m.complete, false, 'wide must not complete the over');
    m = E.applyOutcome(m, { kind: 'runs', runs: 2 });
    assert.equal(m.complete, true); assert.equal(m.result, 'overs complete');
    assert.equal(m.runs, 8); assert.equal(E.formatOvers(m.balls), '1.0');
  });

  test('TC-S6 all out ends innings and later outcomes are ignored', () => {
    let m = E.createMatch({ overs: 5, wickets: 2 });
    m = E.applyOutcome(m, { kind: 'out' });
    m = E.applyOutcome(m, { kind: 'out' });
    assert.equal(m.complete, true); assert.equal(m.result, 'all out');
    const after = E.applyOutcome(m, { kind: 'runs', runs: 6 });
    assert.equal(after.runs, 0); assert.equal(after.balls, 2);
  });

  test('TC-S7 applyOutcome does not mutate its input', () => {
    const m = E.createMatch({});
    const snapshot = JSON.stringify(m);
    E.applyOutcome(m, { kind: 'runs', runs: 4 });
    assert.equal(JSON.stringify(m), snapshot);
  });

  test('TC-S8 invalid outcomes are rejected', () => {
    const m = E.createMatch({});
    for (const r of [5, -1, 7]) assert.throws(() => E.applyOutcome(m, { kind: 'runs', runs: r }));
    assert.throws(() => E.applyOutcome(m, { kind: 'noball' }));
    assert.throws(() => E.createMatch({ overs: 0 }));
  });

  test('TC-S9 overs, run rate and strike rate formatting', () => {
    assert.equal(E.formatOvers(0), '0.0'); assert.equal(E.formatOvers(7), '1.1'); assert.equal(E.formatOvers(12), '2.0');
    assert.equal(E.runRate(0, 0), 0); assert.equal(E.runRate(10, 6), 10); assert.equal(E.runRate(7, 4), 10.5);
    assert.equal(E.strikeRate(0, 0), 0); assert.equal(E.strikeRate(15, 10), 150);
  });

  test('TC-S10 recent-ball history is capped at 12', () => {
    let m = E.createMatch({ overs: 5 });
    for (let i = 0; i < 20; i++) m = E.applyOutcome(m, { kind: 'runs', runs: 1 });
    assert.equal(m.recent.length, 12);
  });
});

// ------------------------------------------------------------------ physics
test.describe('Ball physics', () => {
  test('TC-P1 every delivery pitches on its intended length and line (with swing)', () => {
    for (const d of Object.keys(E.DIFFICULTY)) {
      const rng = E.createRng(42);
      for (let i = 0; i < 60; i++) {
        const del = E.createDelivery(d, rng);
        const b = E.createBall(del);
        let guard = 0;
        while (!b.firstBounce && guard++ < 5000) E.stepBall(b, C.SUBSTEP);
        assert.ok(b.firstBounce, 'ball must pitch');
        near(b.firstBounce.z, del.bounceZ, 0.08, `${d} length`);
        near(b.firstBounce.x, del.bounceX, 0.05, `${d} line`);
      }
    }
  });

  test('TC-P2 speeds stay inside each difficulty range', () => {
    for (const [k, d] of Object.entries(E.DIFFICULTY)) {
      const rng = E.createRng(1);
      for (let i = 0; i < 200; i++) {
        const del = E.createDelivery(k, rng);
        assert.ok(del.speedKmh >= d.speedKmh[0] && del.speedKmh <= d.speedKmh[1], `${k}: ${del.speedKmh}`);
        near(-del.vz * 3.6, del.speedKmh, 1e-9);
      }
    }
  });

  test('TC-P3 deliveries are reproducible from a seed', () => {
    const a = E.createDelivery('hard', E.createRng(99));
    const b = E.createDelivery('hard', E.createRng(99));
    assert.deepEqual(a, b);
  });

  test('TC-P4 bounce applies restitution, friction and stops swing', () => {
    const b = E.createBall(E.createDelivery('medium', E.createRng(3), { lengthType: 'good', swingA: 1, spinDV: 0.4 }));
    let before;
    while (b.bounces === 0) { before = { vy: b.vy - C.G * C.SUBSTEP, vz: b.vz, vx: b.vx + b.ax * C.SUBSTEP }; E.stepBall(b, C.SUBSTEP); }
    near(b.vy, -before.vy * C.RESTITUTION, 1e-9, 'vy');
    near(b.vz, before.vz * C.BOUNCE_FRICTION, 1e-9, 'vz');
    near(b.vx, before.vx + 0.4, 1e-9, 'spin deviation');
    assert.equal(b.ax, 0);
    assert.ok(b.y >= C.BALL_R, 'ball never ends a step below the ground');
  });

  test('TC-P5 crossing time is frame-rate independent (30 vs 144 fps within 1 ms)', () => {
    const del = E.createDelivery('medium', E.createRng(8));
    const run = (fps) => {
      const b = E.createBall(del);
      for (let i = 0; i < 1000; i++) {
        const ev = E.advanceBall(b, 1 / fps).events.find((e) => e.type === 'contactPlane');
        if (ev) return ev.t;
      }
      return null;
    };
    near(run(30), run(144), 0.001);
    near(run(30), E.predictCrossing(E.createBall(del), C.CONTACT_Z).t, 0.001);
  });

  test('TC-P6 harder levels bowl faster on average', () => {
    const avg = (k) => { const r = E.createRng(4); let s = 0; for (let i = 0; i < 100; i++) s += E.createDelivery(k, r).speedKmh; return s / 100; };
    assert.ok(avg('easy') < avg('medium') && avg('medium') < avg('hard'));
  });
});

// ---------------------------------------------------------------- collision
test.describe('Collision detection', () => {
  const rect = { x1: 0, x2: 1, y1: 0, y2: 1 };
  test('TC-C1 circle vs rectangle: inside, outside, edge and corner', () => {
    assert.ok(E.circleIntersectsRect(0.5, 0.5, 0.1, rect));
    assert.ok(E.circleIntersectsRect(1.1, 0.5, 0.1, rect), 'touching edge counts');
    assert.ok(!E.circleIntersectsRect(1.11, 0.5, 0.1, rect));
    assert.ok(!E.circleIntersectsRect(1.08, 1.08, 0.1, rect), 'diagonal gap at corner (0.113 > 0.1)');
    assert.ok(E.circleIntersectsRect(1.07, 1.07, 0.1, rect), 'corner overlap (0.099 < 0.1)');
  });

  test('TC-C2 stumps: hit, just miss, over the top', () => {
    assert.ok(E.hitsStumps(0, 0.3));
    assert.ok(E.hitsStumps(C.STUMP_HALF + C.BALL_R - 0.001, 0.3));
    assert.ok(!E.hitsStumps(C.STUMP_HALF + C.BALL_R + 0.001, 0.3));
    assert.ok(!E.hitsStumps(0, C.STUMP_H + C.BALL_R + 0.001));
  });

  test('TC-C3 bat reach limits', () => {
    const bx = C.BATTER_X;
    assert.ok(E.hitsBat(bx + C.BAT_OFF, 0.5, bx));
    assert.ok(!E.hitsBat(bx + C.BAT_OFF + C.BALL_R + 0.01, 0.5, bx));
    assert.ok(!E.hitsBat(bx - C.BAT_LEG - C.BALL_R - 0.01, 0.5, bx));
    assert.ok(!E.hitsBat(0, C.BAT_TOP + C.BALL_R + 0.01, bx), 'too high');
  });

  const base = { batX: C.BATTER_X, diffKey: 'medium', lofted: false, ballSpeed: 33 };
  test('TC-C4 well-timed swing at a reachable ball makes contact', () => {
    const crossing = { t: 0.5, x: 0.1, y: 0.4 };
    const j = E.judgeContact({ ...base, crossing, swingTime: 0.5 - C.SWING_LEAD, rng: fixedRng(0.5) });
    assert.equal(j.type, 'contact'); assert.equal(j.timing, 'perfect'); assert.ok(j.shot);
    near(j.offsetMs, 0, 1e-6);
  });

  test('TC-C5 no shot at a straight ball → passes bat plane, then bowled', () => {
    const j = E.judgeContact({ ...base, crossing: { t: 0.5, x: 0, y: 0.3 }, swingTime: null });
    assert.equal(j.type, 'none');
    assert.equal(E.judgeStumps({ x: 0.02, y: 0.3 }), 'bowled');
  });

  test('TC-C6 swing far too early misses even when the ball is in reach', () => {
    const d = E.DIFFICULTY.medium;
    const t = 0.5, swingTime = t - C.SWING_LEAD - (d.edge + 5) / 1000;
    const j = E.judgeContact({ ...base, crossing: { t, x: 0.1, y: 0.4 }, swingTime });
    assert.equal(j.type, 'none'); assert.equal(j.timing, 'miss');
  });

  test('TC-C7 LBW only when the pad is hit in line with the stumps', () => {
    const inLine = E.judgeContact({ ...base, batX: 0.1, crossing: { t: 0.5, x: 0.0, y: 0.3 }, swingTime: null });
    assert.equal(inLine.type, 'pad'); assert.equal(inLine.lbw, true);
    const outside = E.judgeContact({ ...base, crossing: { t: 0.5, x: -0.45, y: 0.3 }, swingTime: null });
    assert.equal(outside.type, 'pad'); assert.equal(outside.lbw, false);
  });

  test('TC-C8 bouncer above bat height cannot be hit', () => {
    const j = E.judgeContact({ ...base, crossing: { t: 0.5, x: 0.1, y: 1.9 }, swingTime: 0.5 - C.SWING_LEAD });
    assert.notEqual(j.type, 'contact');
  });

  test('TC-C9 stumps-plane verdicts: wide and beaten', () => {
    assert.equal(E.judgeStumps({ x: 1.2, y: 0.5 }), 'wide');
    assert.equal(E.judgeStumps({ x: -1.0, y: 0.5 }), 'wide');
    assert.equal(E.judgeStumps({ x: 0.5, y: 0.5 }), 'beaten');
  });

  test('TC-C10 integrated: swing at the predicted moment connects for every in-reach delivery', () => {
    const rng = E.createRng(2024);
    let tested = 0;
    for (let i = 0; i < 300; i++) {
      const del = E.createDelivery('hard', rng);
      const b = E.createBall(del);
      const pred = E.predictCrossing(b, C.CONTACT_Z);
      if (!E.hitsBat(pred.x, pred.y, C.BATTER_X)) continue;
      const swingTime = pred.t - C.SWING_LEAD;
      let j = null;
      while (!j) {
        const ev = E.advanceBall(b, 1 / 60).events.find((e) => e.type === 'contactPlane');
        if (ev) j = E.judgeContact({ ...base, diffKey: 'hard', crossing: ev, swingTime, rng });
      }
      assert.equal(j.type, 'contact'); assert.equal(j.timing, 'perfect');
      tested++;
    }
    assert.ok(tested > 150, 'enough deliveries in reach: ' + tested);
  });
});

// ----------------------------------------------------------- timing & shots
test.describe('Timing and shot outcomes', () => {
  test('TC-T1 timing classification boundaries', () => {
    for (const [k, d] of Object.entries(E.DIFFICULTY)) {
      assert.equal(E.classifyTiming(0, k), 'perfect');
      assert.equal(E.classifyTiming(d.perfect, k), 'perfect');
      assert.equal(E.classifyTiming(d.perfect + 1, k), 'early');
      assert.equal(E.classifyTiming(-(d.perfect + 1), k), 'late');
      assert.equal(E.classifyTiming(d.good + 1, k), 'edge');
      assert.equal(E.classifyTiming(-(d.edge + 1), k), 'miss');
    }
    assert.throws(() => E.classifyTiming(0, 'insane'));
  });

  test('TC-T2 early goes to the leg side, late to the off side', () => {
    const early = E.resolveShot({ offsetMs: 50, lofted: false, diffKey: 'medium', rng: fixedRng(0.5), lineX: 0.1, field: [] });
    const late = E.resolveShot({ offsetMs: -50, lofted: false, diffKey: 'medium', rng: fixedRng(0.5), lineX: 0.1, field: [] });
    assert.ok(early.angle < 0, 'early → leg side'); assert.ok(late.angle > 0, 'late → off side');
  });

  test('TC-T3 perfect loft = six; perfect ground shot through a gap = four', () => {
    const six = E.resolveShot({ offsetMs: 0, lofted: true, diffKey: 'hard', rng: fixedRng(0.5), lineX: 0.1 });
    assert.equal(six.runs, 6); assert.equal(six.boundary, true); assert.equal(six.out, false);
    const four = E.resolveShot({ offsetMs: 0, lofted: false, diffKey: 'hard', rng: fixedRng(0.5), lineX: 0.1, field: [] });
    assert.equal(four.runs, 4); assert.equal(four.label, 'FOUR!');
  });

  test('TC-T4 a mistimed loft into a fielder is caught', () => {
    const d = E.DIFFICULTY.medium;
    const offsetMs = -0.6 * d.good; // late → off side, short of the rope
    const probe = E.resolveShot({ offsetMs, lofted: true, diffKey: 'medium', rng: fixedRng(0.5), lineX: 0.1, field: [] });
    assert.ok(probe.runs < 6);
    const field = [{ name: 'Deep cover', angle: probe.angle, radius: probe.distance / 1.25 }];
    const r = E.resolveShot({ offsetMs, lofted: true, diffKey: 'medium', rng: fixedRng(0.5), lineX: 0.1, field });
    assert.equal(r.out, true); assert.equal(r.dismissal, 'caught'); assert.equal(r.fielder, 'Deep cover'); assert.equal(r.runs, 0);
  });

  test('TC-T5 a ground shot straight at an infielder is stopped', () => {
    const field = [{ name: 'Mid-off', angle: 0, radius: 27 }];
    const r = E.resolveShot({ offsetMs: 0, lofted: false, diffKey: 'medium', rng: fixedRng(0.5), lineX: 0.1, field });
    assert.equal(r.fielder, 'Mid-off'); assert.equal(r.runs, 0);
  });

  test('TC-T6 edges are caught according to difficulty probability', () => {
    const d = E.DIFFICULTY.medium;
    const off = -(d.good + 10);
    const seq = (vals) => { let i = 0; return () => vals[Math.min(i++, vals.length - 1)]; };
    const caught = E.resolveShot({ offsetMs: off, lofted: false, diffKey: 'medium', rng: seq([0.5, d.edgeCatch - 0.01, 0.2]), field: [] });
    assert.equal(caught.out, true); assert.equal(caught.timing, 'edge');
    const safe = E.resolveShot({ offsetMs: off, lofted: false, diffKey: 'medium', rng: seq([0.5, d.edgeCatch + 0.01]), field: [] });
    assert.equal(safe.out, false);
  });

  test('TC-T7 timing windows narrow as difficulty rises', () => {
    const { easy, medium, hard } = E.DIFFICULTY;
    for (const w of ['perfect', 'good', 'edge']) assert.ok(easy[w] > medium[w] && medium[w] > hard[w], w);
    assert.ok(easy.edgeCatch < medium.edgeCatch && medium.edgeCatch < hard.edgeCatch);
  });

  test('TC-T8 fuzz: every resolved shot is a legal cricket outcome', () => {
    const rng = E.createRng(77);
    for (let i = 0; i < 5000; i++) {
      const k = ['easy', 'medium', 'hard'][i % 3];
      const r = E.resolveShot({ offsetMs: (rng() * 2 - 1) * 200, lofted: rng() < 0.5, diffKey: k, rng, lineX: rng() - 0.3, ballSpeed: 35 });
      if (!r) continue;
      assert.ok([0, 1, 2, 3, 4, 6].includes(r.runs), 'runs ' + r.runs);
      if (r.out) assert.equal(r.runs, 0);
      if (r.runs === 6) assert.ok(r.boundary && r.launch > 10);
      assert.ok(Number.isFinite(r.angle) && Number.isFinite(r.distance) && r.distance >= 0);
      assert.ok(typeof r.label === 'string' && r.label.length > 0);
    }
  });
});

// ------------------------------------------------------------ responsiveness
test.describe('Responsive camera layout', () => {
  const sizes = [[320, 568], [360, 640], [390, 844], [640, 360], [768, 1024], [1024, 768], [1366, 768], [1920, 1080], [2560, 1080]];
  for (const [W, H] of sizes) {
    test(`TC-R1 ${W}×${H}: pitch and batter fit on screen`, () => {
      const v = E.computeView(W, H);
      const near = E.project(v, 0, 0, -1), far = E.project(v, 0, 0, 22);
      const nearL = E.project(v, -1.6, 0, -1), nearR = E.project(v, 1.6, 0, -1);
      assert.ok(near.y <= H && near.y > H * 0.9, 'near end at bottom: ' + near.y);
      assert.ok(far.y < near.y - H * 0.4, 'pitch spans a good part of the screen');
      assert.ok(far.y > 0, 'far stumps visible');
      assert.ok(nearL.x >= 0 && nearR.x <= W, 'pitch width fits');
      const head = E.project(v, C.BATTER_X, 1.8, 0.9);
      assert.ok(head.y > 0 && head.y < H, 'batter fully visible');
      const ballAtBat = E.project(v, C.BATTER_X + C.BAT_OFF, 0.3, C.CONTACT_Z);
      assert.ok(ballAtBat.x > 0 && ballAtBat.x < W, 'off-side reach visible');
    });
  }
  test('TC-R2 points behind the camera are culled', () => {
    assert.equal(E.project(E.computeView(800, 600), 0, 0, -6), null);
  });
});
