// Headless animation QA: drives every shot through the rig and reports IK reach, hand-on-bat error,
// planted-foot sliding, ground penetration, bat speed at contact and face direction.
import { buildRig, boneWorldPos } from '../src/js/anim/rig.js';
import { applyPose, footTransform, batFrame } from '../src/js/anim/pose.js';
import { SHOTS, LEAD } from '../src/js/anim/shots.js';
import { BatterController } from '../src/js/anim/batter.js';
import { BAT_AXIS } from '../src/js/physics/collide.js';
import { Vector3 } from '../src/vendor/three.core.js';

const only = process.argv[2];
const rig = buildRig();
const { fitShots } = await import('../src/js/anim/fit.js');
const { STANCE, READY } = await import('../src/js/anim/shots.js');
const t0 = performance.now();
const fitReport = fitShots(rig, SHOTS, STANCE, READY);
console.log('fit ms', (performance.now() - t0).toFixed(0), JSON.stringify(fitReport));
const out = [];
for (const [id, shot] of Object.entries(SHOTS)) {
  if (only && id !== only) continue;
  const bc = new BatterController({ rig });
  bc.trigger(0);
  const tPress = 0.5;
  const C = shot.contact;
  bc.commit(tPress, { type: 'attack' }, { length: 'good', x: 0, y: 0.5, aimAt: () => (C ? { x: C[0], y: C[1] } : null) });
  // force the shot (commit selects by intent; override for QA)
  const { adaptShot } = await import('../src/js/anim/clip.js');
  const ad = adaptShot(shot, C ? { x: C[0], y: C[1] } : null, 0);
  bc.shot = shot; bc.keys = ad.keys;
  let maxHand = 0, maxSlide = 0, minToe = 9, minSole = 9, unreachLeg = 0, minKnee = 9, maxSoleFloat = 0;
  const plant = { L: null, R: null };
  let batSpeed = 0, faceDot = 0, contactErr = null, nAt = null;
  const worst = { hand: [0, 0, ''], toe: [9, 0], leg: [] };
  const dt = 1 / 240;
  const tEnd = tPress + LEAD + shot.keys[shot.keys.length - 1].t + 1.2;
  for (let t = tPress - 0.1; t < tEnd; t += dt) {
    const pose = bc.update(t);
    const d = applyPose(rig, pose);
    const he = Math.max(d.handErr.L, d.handErr.R);
    if (he > worst.hand[0]) worst.hand = [he, +(t - tPress - LEAD).toFixed(3), bc.state];
    maxHand = Math.max(maxHand, he);
    if (C && contactErr == null && t >= tPress + LEAD) {
      const tc = tPress + LEAD, h = 1e-3;
      const sp = (tt) => { const f = batFrame(bc.batAt(tt)); return f.g.clone().add(f.a.clone().multiplyScalar(BAT_AXIS.sweet)); };
      batSpeed = sp(tc + h).sub(sp(tc - h)).length() / (2 * h);
      contactErr = sp(tc).distanceTo(new Vector3(...C));
      nAt = batFrame(bc.batAt(tc)).n.toArray().map((v) => +v.toFixed(2));
    }
    for (const s of ['L', 'R']) {
      if (!d.legReach[s]) { unreachLeg++; if (worst.leg.length < 3) worst.leg.push(s + '@' + (t - tPress - LEAD).toFixed(2) + bc.state); }
      minKnee = Math.min(minKnee, d.kneeY[s]);
      const f = pose.feet[s];
      const ball = new Vector3(f.x, 0, f.z);
      // contact = lift 0
      if ((f.lift || 0) < 1e-4) {
        if (plant[s]) maxSlide = Math.max(maxSlide, plant[s].distanceTo(ball)); else plant[s] = ball;
      } else plant[s] = null;
      // ankle where IK put it vs where the foot asks (floating / sinking)
      const ft = footTransform(f, rig.scale);
      maxSoleFloat = Math.max(maxSoleFloat, d.ankle[s].distanceTo(ft.ankle));
      minSole = Math.min(minSole, ft.ball.y - 0.032);
    }
    if (pose.bat) {
      const fr = batFrame(pose.bat);
      const toe = fr.g.clone().add(fr.a.clone().multiplyScalar(BAT_AXIS.toe));
      if (toe.y < worst.toe[0]) worst.toe = [+toe.y.toFixed(3), +(t - tPress - LEAD).toFixed(3) + bc.state];
      minToe = Math.min(minToe, toe.y);
    }
  }
  if (C) {
    out.push({ id, cErr: +contactErr.toFixed(3), bat: +batSpeed.toFixed(1), n: nAt.join(','),
      hand: worst.hand.join(' '), slide: +maxSlide.toFixed(4), leg: worst.leg.join(' '), toe: worst.toe.join(' '), knee: +minKnee.toFixed(2) });
  } else out.push({ id, hand: worst.hand.join(' '), slide: +maxSlide.toFixed(4), leg: worst.leg.join(' '), toe: worst.toe.join(' ') });
}
console.table(out);
