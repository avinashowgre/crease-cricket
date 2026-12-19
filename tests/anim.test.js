// Animation quality: every shot, both handedness — hands on bat, foot planting, reach, ground, joints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRig } from '../src/js/anim/rig.js';
import { applyPose, batFrame, footTransform } from '../src/js/anim/pose.js';
import { SHOTS, STANCE, READY, LEAD, selectShot } from '../src/js/anim/shots.js';
import { fitShots } from '../src/js/anim/fit.js';
import { adaptShot } from '../src/js/anim/clip.js';
import { BatterController } from '../src/js/anim/batter.js';
import { BAT_AXIS } from '../src/js/physics/collide.js';
import { Vector3 } from '../src/vendor/three.core.js';

const rig = buildRig();
fitShots(rig, SHOTS, STANCE, READY);

function runShot(id, lefty = false) {
  const bc = new BatterController({ rig, lefty });
  bc.trigger(0);
  const shot = SHOTS[id];
  const ad = adaptShot(shot, shot.contact ? { x: shot.contact[0], y: shot.contact[1] } : null, 0);
  Object.assign(bc, { from: bc._raw(0.5), shot, keys: ad.keys, tPress: 0.5, tContact: 0.5 + LEAD, state: 'shot' });
  const m = { hand: 0, slide: 0, legOver: 0, toeMin: 9, sweetSpeed: 0, maxJump: 0, minKneeAngle: 180, elbowHyper: 0, recovered: false };
  const plant = {}; let prevSweet = null;
  const dt = 1 / 240;
  for (let t = 0.45; t < 0.5 + LEAD + 2.6; t += dt) {
    const p = bc.update(t);
    const d = applyPose(rig, p);
    m.hand = Math.max(m.hand, d.handErr.L, d.handErr.R);
    for (const s of ['L', 'R']) {
      { const ft = footTransform(p.feet[s], rig.scale); if (d.ankle[s].distanceTo(ft.ankle) > 0.002) m.legOver++; } // foot floating > 2 mm
      const f = p.feet[s];
      if ((f.lift || 0) < 1e-4) { const b = new Vector3(f.x, 0, f.z); if (plant[s]) m.slide = Math.max(m.slide, plant[s].distanceTo(b)); else plant[s] = b; } else plant[s] = null;
      // Knee flexion angle (hip–knee–ankle) must stay within 0..160° of flexion (no hyperextension past straight).
      const B = rig.bones, hip = B['thigh_' + s].getWorldPosition(new Vector3()), knee = B['shin_' + s].getWorldPosition(new Vector3()), ank = B['foot_' + s].getWorldPosition(new Vector3());
      const ang = hip.clone().sub(knee).angleTo(ank.clone().sub(knee)) * 180 / Math.PI;
      m.minKneeAngle = Math.min(m.minKneeAngle, ang);
    }
    if (p.bat) {
      const fr = batFrame(p.bat);
      const toe = fr.g.clone().add(fr.a.clone().multiplyScalar(BAT_AXIS.toe));
      m.toeMin = Math.min(m.toeMin, toe.y);
      const sweet = fr.g.clone().add(fr.a.clone().multiplyScalar(BAT_AXIS.sweet));
      if (prevSweet) m.maxJump = Math.max(m.maxJump, sweet.distanceTo(prevSweet));
      prevSweet = sweet;
    }
    if (bc.state === 'stance' && t > 1) m.recovered = true;
  }
  if (SHOTS[id].contact) {
    const tc = 0.5 + LEAD, h = 1e-3;
    const sp = (t) => { const f = batFrame(bc.batAt(t)); return f.g.clone().add(f.a.clone().multiplyScalar(BAT_AXIS.sweet)); };
    // re-evaluate at contact with the controller still in the shot state
    const bc2 = new BatterController({ rig, lefty }); bc2.trigger(0);
    const ad = adaptShot(SHOTS[id], { x: SHOTS[id].contact[0], y: SHOTS[id].contact[1] }, 0);
    Object.assign(bc2, { from: null, shot: SHOTS[id], keys: ad.keys, tPress: 0.5, tContact: tc, state: 'shot' });
    const sp2 = (t) => { const f = batFrame(bc2.batAt(t)); return f.g.clone().add(f.a.clone().multiplyScalar(BAT_AXIS.sweet)); };
    m.sweetSpeed = sp2(tc + h).sub(sp2(tc - h)).length() / (2 * h);
    const c = new Vector3(...SHOTS[id].contact); if (lefty) c.x = -c.x;
    m.contactErr = sp2(tc).distanceTo(c);
    void sp;
  }
  return m;
}

const ids = Object.keys(SHOTS);
test.describe('Batting animations (right- and left-handed)', () => {
  for (const id of ids) for (const lefty of [false, true]) {
    test(`ANIM ${id}${lefty ? ' (LH)' : ''}: hands on bat, planted feet, reach, ground, joints, recovery`, () => {
      const m = runShot(id, lefty);
      assert.ok(m.hand < 0.015, `hands off the bat by ${m.hand.toFixed(3)} m`);
      assert.ok(m.slide < 0.002, `planted foot slid ${m.slide.toFixed(4)} m`);
      assert.equal(m.legOver, 0, 'leg over-extended (foot would float)');
      assert.ok(m.toeMin >= 0.005, `bat toe below ground ${m.toeMin.toFixed(3)}`);
      assert.ok(m.minKneeAngle > (SHOTS[id].family === 'sweep' ? 40 : 60), `knee collapsed to ${m.minKneeAngle.toFixed(0)}°`);
      assert.ok(m.maxJump < 0.2, `bat pops ${m.maxJump.toFixed(3)} m in one frame (animation snapping)`);
      assert.ok(m.recovered, 'returns to the stance');
      if (SHOTS[id].contact) {
        assert.ok(m.contactErr < 0.01, `contact point error ${m.contactErr.toFixed(3)}`);
        if (SHOTS[id].family === 'defence') assert.ok(m.sweetSpeed < 3, 'defence is a soft block');
        else assert.ok(m.sweetSpeed > 13 && m.sweetSpeed < 30, `bat speed ${m.sweetSpeed.toFixed(1)} m/s`);
      }
    });
  }
  test('ANIM-SEL shot selection follows intent, length and line', () => {
    const r = (length, x, y = 0.5) => ({ length, x, y });
    assert.equal(selectShot({ type: 'attack', dir: 1 }, r('full', 0.3)), 'coverDrive');
    assert.equal(selectShot({ type: 'attack', dir: 0 }, r('full', 0.05)), 'straightDrive');
    assert.equal(selectShot({ type: 'attack', dir: -1 }, r('full', -0.05)), 'flick');
    assert.equal(selectShot({ type: 'attack', dir: -1 }, r('full', 0.1)), 'onDrive');
    assert.equal(selectShot({ type: 'attack', dir: 1 }, r('short', 0.4, 0.8)), 'squareCut');
    assert.equal(selectShot({ type: 'attack', dir: 1, fine: true }, r('short', 0.4, 0.8)), 'lateCut');
    assert.equal(selectShot({ type: 'attack', dir: 0 }, r('short', 0.05, 0.9)), 'pull');
    assert.equal(selectShot({ type: 'attack', dir: -1 }, r('bouncer', 0, 1.4)), 'hook');
    assert.equal(selectShot({ type: 'sweep', dir: -1 }, r('full', 0)), 'sweep');
    assert.equal(selectShot({ type: 'sweep', dir: 1 }, r('full', 0)), 'reverseSweep');
    assert.equal(selectShot({ type: 'defend' }, r('full', 0)), 'defence');
    assert.equal(selectShot({ type: 'defend' }, r('short', 0, 0.9)), 'backDefence');
    assert.equal(selectShot({ type: 'loft', dir: 1 }, r('full', 0.3)), 'loftedCoverDrive');
    assert.equal(selectShot({ type: 'leave' }, r('good', 0.5)), 'leave');
    assert.equal(selectShot({ type: 'attack', dir: 0, foot: 'back' }, r('full', 0)), 'pull', 'footwork override');
    // Automatic Stroke / Slog: shot chosen from length and line only
    assert.equal(selectShot({ type: 'stroke' }, r('full', 0.3)), 'coverDrive');
    assert.equal(selectShot({ type: 'stroke' }, r('full', 0.02)), 'onDrive');
    assert.equal(selectShot({ type: 'stroke' }, r('good', 0.02)), 'straightDrive');
    assert.equal(selectShot({ type: 'stroke' }, r('full', -0.1)), 'flick');
    assert.equal(selectShot({ type: 'stroke' }, r('short', 0.4, 0.8)), 'squareCut');
    assert.equal(selectShot({ type: 'stroke' }, r('short', 0.0, 0.9)), 'pull');
    assert.equal(selectShot({ type: 'slog' }, r('full', 0.05)), 'loftedDrive');
    assert.equal(selectShot({ type: 'slog' }, r('full', 0.3)), 'loftedCoverDrive');
    assert.equal(selectShot({ type: 'slog' }, r('bouncer', 0, 1.4)), 'hook');
    assert.equal(selectShot({ type: 'slog' }, { ...r('good', 0.0), spin: true }), 'sweep');
  });
});
