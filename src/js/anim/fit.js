// Body-fitting pass for authored keys: keeps the bat path (which the physics uses) fixed and
// adjusts the pelvis and torso, within limits, so both hands can hold the bat and both legs reach
// their planted feet without over-extension. Runs once per rig at load time (deterministic).
import { Vector3 } from '../../vendor/three.core.js';
import { applyPose, gripTargets, batFrame, footTransform } from './pose.js';

const ARM_MAX = 0.965, LEG_MAX = 0.985;

function cost(rig, pose) {
  applyPose(rig, pose);
  const B = rig.bones;
  let c = 0;
  const arm = rig.len.upperArm + rig.len.forearm, leg = rig.len.thigh + rig.len.shin;
  if (pose.bat) {
    const g = gripTargets(batFrame(pose.bat), !!pose.lefty);
    for (const s of ['L', 'R']) {
      const d = B['upperArm_' + s].getWorldPosition(new Vector3()).distanceTo(g[s].wrist);
      if (d > arm * ARM_MAX) c += (d - arm * ARM_MAX) * 10;
      if (d < arm * 0.32) c += (arm * 0.32 - d) * 6;        // elbows jammed into the body
    }
  }
  for (const s of ['L', 'R']) {
    const ft = footTransform(pose.feet[s], rig.scale);
    const d = B['thigh_' + s].getWorldPosition(new Vector3()).distanceTo(ft.ankle);
    if (d > leg * LEG_MAX) c += (d - leg * LEG_MAX) * 10;
  }
  return c;
}

/** Fit one pose in place. Returns the residual cost (0 = all constraints satisfied). */
export function fitPose(rig, pose, opts = {}) {
  const orig = { p: pose.pelvis.p.slice(), pitch: pose.chest.pitch || 0, yaw: pose.chest.yaw || 0 };
  const reg = (q) => {
    const dp = Math.hypot(q.pelvis.p[0] - orig.p[0], q.pelvis.p[1] - orig.p[1], q.pelvis.p[2] - orig.p[2]);
    return dp * 0.05 + Math.abs((q.chest.pitch || 0) - orig.pitch) * 0.0004 + Math.abs((q.chest.yaw || 0) - orig.yaw) * 0.0003;
  };
  let best = cost(rig, pose);
  if (best === 0) return 0;
  const steps = [
    ['p', 0, 0.03], ['p', 1, 0.02], ['p', 2, 0.03], ['pitch', null, 3], ['yaw', null, 4],
  ];
  let scale = 1;
  for (let it = 0; it < (opts.maxIt || 60) && best > 1e-5; it++) {
    let improved = false;
    for (const [k, i, d] of steps) {
      for (const sgn of [1, -1]) {
        const save = k === 'p' ? pose.pelvis.p[i] : pose.chest[k];
        if (k === 'p') pose.pelvis.p[i] += sgn * d * scale; else pose.chest[k] = (pose.chest[k] || 0) + sgn * d * scale;
        // keep the pelvis inside anatomical limits
        const okP = pose.pelvis.p[1] > (opts.minPelvisY || 0.5) && pose.pelvis.p[1] < 1.0 && Math.abs((pose.chest.pitch || 0)) < 48;
        const c = okP ? cost(rig, pose) + reg(pose) * (best > 0.02 ? 0.2 : 1) : Infinity;
        if (c < best + reg(pose) * 0 - 1e-6 && c < best) { best = c; improved = true; }
        else if (k === 'p') pose.pelvis.p[i] = save; else pose.chest[k] = save;
      }
    }
    if (!improved) { scale *= 0.5; if (scale < 0.05) break; }
  }
  return cost(rig, pose);
}

/** Fit every key of every shot. Returns a report {shotId: maxResidual}. */
export function fitShots(rig, shots, stance, ready) {
  const report = {};
  for (const pose of [stance, ready]) fitPose(rig, pose);
  for (const [id, shot] of Object.entries(shots)) {
    let worst = 0;
    for (const k of shot.keys) {
      worst = Math.max(worst, fitPose(rig, k.pose, { minPelvisY: shot.family === 'sweep' ? 0.4 : 0.62 }));
    }
    report[id] = +worst.toFixed(4);
  }
  return report;
}
