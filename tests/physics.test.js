// Ball physics, delivery solving, pitch conditions and bat–ball collision (deterministic).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../src/js/physics/ball.js';
import { sphereOBB, sphereCapsule, sphereStump, bladeBox, resolveBatImpact, BAT_AXIS } from '../src/js/physics/collide.js';

const rel = (k) => ({ x: B.BOWLERS[k].releaseX, y: B.BOWLERS[k].releaseY, z: B.BOWLERS[k].releaseZ });
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}±${tol}, got ${a}`);

test.describe('Ball flight & deliveries', () => {
  test.beforeEach(() => B.setConditions({ pitch: 'balanced' }));
  test('PHY-1 solver pitches the ball on the planned spot (300 deliveries, all levels/types)', () => {
    const rng = B.createRng(5);
    for (let i = 0; i < 300; i++) {
      const kind = i % 3 ? 'pace' : 'spin', d = ['easy', 'medium', 'hard', 'expert'][i % 4];
      const plan = B.planDelivery(d, kind, rng);
      const ball = B.createDeliveryBall(plan, rel(kind));
      const at = B.predictAtZ(ball, -B.PITCH.POPPING);
      near(at.x, plan.lineX, 0.01, 'line at crease');
      const fb = B.predictBounce(ball);
      assert.ok(fb, 'ball pitches');
    }
  });
  test('PHY-2 gravity + drag: a 140 km/h ball loses 8–20 % of its speed by the batter', () => {
    const plan = B.planDelivery('hard', 'pace', B.createRng(1), { kmh: 140, lengthType: 'good', swing: 0, seam: 0, lineX: 0 });
    const at = B.predictAtZ(B.createDeliveryBall(plan, rel('pace')), -1.2);
    const kmh = Math.hypot(at.vx, at.vy, at.vz) * 3.6;
    assert.ok(kmh < 140 * 0.92 && kmh > 140 * 0.8, 'kmh at batter ' + kmh);
  });
  test('PHY-3 swing moves the ball in the air in its own direction, seam only after the bounce', () => {
    const base = { kmh: 130, lengthType: 'full', bounceDist: 3, lineX: null, bounceX: 0, seam: 0 };
    const out = B.createDeliveryBall(B.planDelivery('medium', 'pace', B.createRng(2), { ...base, swing: 2 }), rel('pace'));
    const inn = B.createDeliveryBall(B.planDelivery('medium', 'pace', B.createRng(2), { ...base, swing: -2 }), rel('pace'));
    // Solver aims both at the same pitching spot, so the swinging-away ball must start further to leg.
    assert.ok(out.vx < inn.vx, 'outswinger starts wider to leg');
    const b = B.makeBall({ x: 0, y: 0.2, z: -6 }, { x: 0, y: -2, z: 30 }, { seam: 0.5 });
    let vx0 = b.vx; while (b.bounces === 0) B.stepBall(b);
    assert.ok(b.vx - vx0 > 0.3, 'seam deviation at the bounce');
  });
  test('PHY-4 spin turns the ball off the pitch; dusty pitch turns more than green', () => {
    const turn = (pitch) => {
      B.setConditions({ pitch });
      const b = B.makeBall({ x: 0, y: 0.3, z: -6 }, { x: 0, y: -2, z: 22 }, { spin: 25 });
      while (b.bounces === 0) B.stepBall(b);
      return b.vx;
    };
    const dusty = turn('dusty'), green = turn('green');
    assert.ok(dusty > 0 && green > 0 && dusty > green * 2, `dusty ${dusty} green ${green}`);
  });
  test('PHY-5 pitch types change bounce height (hard > balanced > dusty)', () => {
    const h = (pitch) => { B.setConditions({ pitch }); const b = B.makeBall({ x: 0, y: 0.3, z: -6 }, { x: 0, y: -6, z: 30 }); while (b.bounces === 0) B.stepBall(b); let top = 0; for (let k = 0; k < 400; k++) { B.stepBall(b); top = Math.max(top, b.y); } return top; };
    const hard = h('hard'), bal = h('balanced'), dusty = h('dusty');
    assert.ok(hard > bal && bal > dusty, `${hard} ${bal} ${dusty}`);
  });
  test('PHY-6 delivery types are distinguishable: pace vs spin speed, lengths differ in bounce point', () => {
    const rng = B.createRng(3);
    const p = B.planDelivery('medium', 'pace', rng), s = B.planDelivery('medium', 'spin', rng);
    assert.ok(p.kmh > s.kmh + 20);
    for (const [L, [a, b]] of Object.entries(B.LENGTHS)) { const pl = B.planDelivery('medium', 'pace', rng, { lengthType: L }); assert.ok(-pl.bounceZ >= a && -pl.bounceZ <= b, L); }
  });
  test('PHY-7 fixed substeps: crossing time is frame-rate independent', () => {
    const plan = B.planDelivery('medium', 'pace', B.createRng(9));
    const t = (dt) => { const b = B.createDeliveryBall(plan, rel('pace')); while (b.z < -1.2) B.stepBall(b, dt); return b.t; };
    near(t(0.001), t(0.0005), 0.002);
  });
});

test.describe('Collision detection', () => {
  const pose = { g: { x: 0, y: 1, z: 0 }, a: { x: 0, y: -1, z: 0 }, n: { x: 0, y: 0, z: -1 } };
  test('COL-1 sphere vs OBB: face, edge, miss', () => {
    const box = bladeBox(pose);
    const mid = BAT_AXIS.sweet;
    assert.ok(sphereOBB({ x: 0, y: 1 - mid, z: -0.05 }, 0.036, box), 'face');
    assert.ok(sphereOBB({ x: 0.08, y: 1 - mid, z: 0 }, 0.036, box), 'edge');
    assert.equal(sphereOBB({ x: 0.2, y: 1 - mid, z: 0 }, 0.036, box), null, 'miss');
  });
  test('COL-2 capsule and stumps', () => {
    assert.ok(sphereCapsule({ x: 0, y: 0.5, z: 0.1 }, 0.036, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.07));
    assert.equal(sphereCapsule({ x: 0, y: 0.5, z: 0.2 }, 0.036, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.07), null);
    assert.ok(sphereStump({ x: 0.05, y: 0.4, z: 0 }, 0.036, 0.0953, 0, 0.019, 0.711));
    assert.equal(sphereStump({ x: 0, y: 0.8, z: 0 }, 0.036, 0, 0, 0.019, 0.711), false);
  });
  test('COL-3 impact: middle > toe > edge in exit speed; edges deflect sideways; soft hands kill pace', () => {
    const box = bladeBox(pose);
    const hitAt = (along, lateral = 0, soft = 0) => {
      const p = { x: lateral, y: 1 - along, z: -0.05 };
      const c = sphereOBB(p, 0.036, box);
      const ball = { ...p, vx: 0, vy: 0, vz: 32 };
      return resolveBatImpact(ball, pose, c, { x: 0, y: 0, z: -20 }, { soft });
    };
    const mid = hitAt(BAT_AXIS.sweet), toe = hitAt(BAT_AXIS.toe - 0.02), soft = hitAt(BAT_AXIS.sweet, 0, 0.85);
    assert.ok(mid.speedOut > toe.speedOut + 5, `middle ${mid.speedOut} toe ${toe.speedOut}`);
    assert.ok(mid.speedOut > 30 && mid.speedOut < 55, 'realistic exit speed ' + mid.speedOut);
    assert.ok(soft.speedOut < mid.speedOut * 0.5, 'soft hands');
    const ep = { x: 0.07, y: 1 - BAT_AXIS.sweet, z: 0.0 };
    const ec = sphereOBB(ep, 0.036, box);
    const edge = resolveBatImpact({ ...ep, vx: -1, vy: 0, vz: 32 }, pose, ec, { x: 0, y: 0, z: -20 });
    assert.ok(edge.edge && edge.v.z > 0, 'edge carries on behind');
  });
  test('COL-4 continuous detection: a 160 km/h ball can never pass through the blade', () => {
    const box = bladeBox(pose);
    for (let off = 0; off < 0.001; off += 0.0001) {
      let p = { x: 0, y: 1 - BAT_AXIS.sweet, z: -1.0 + off * 44.4 }, hit = false;
      for (let k = 0; k < 60 && !hit; k++) { // 1 ms steps, subdivided ×4 as in the game
        for (let s = 1; s <= 4 && !hit; s++) { const q = { ...p, z: p.z + 0.0444 * s / 4 }; if (sphereOBB(q, 0.036, box)) hit = true; }
        p = { ...p, z: p.z + 0.0444 };
      }
      assert.ok(hit, 'tunnelled at offset ' + off);
    }
  });
});
