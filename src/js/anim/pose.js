// Full-body pose solver: turns a compact pose description into bone rotations.
// Legs and arms are solved with analytic two-bone IK so feet stay planted and hands stay on the bat.
import { Vector3, Quaternion, Euler, Matrix4 } from '../../vendor/three.core.js';
import { setWorldQuat, quatFromBases, ANKLE_FROM_BALL, BALL_JOINT_H } from './rig.js';
import { BAT_AXIS } from '../physics/collide.js';

const D2R = Math.PI / 180;
const _v = new Vector3(), _w = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion();
const _e = new Euler();

/** Character-frame rotation: yaw about y, then pitch about local x (forward bend), then roll about local z. */
export function bodyQuat(yawDeg, pitchDeg, rollDeg, out = new Quaternion()) {
  _e.set(pitchDeg * D2R, yawDeg * D2R, rollDeg * D2R, 'YXZ');
  return out.setFromEuler(_e);
}

/**
 * Two-bone IK. a = root joint, target = end effector target, pole = direction the middle joint should bulge to.
 * Returns {mid, end, reached} (positions) with the chain clamped to its reach.
 */
export function solveTwoBone(a, l1, l2, target, pole) {
  const toT = target.clone().sub(a);
  let d = toT.length();
  const maxD = (l1 + l2) * 0.9995, minD = Math.abs(l1 - l2) + 1e-3;
  const reached = d <= maxD;
  d = Math.min(maxD, Math.max(minD, d));
  const dir = toT.lengthSq() > 1e-12 ? toT.normalize() : new Vector3(0, -1, 0);
  const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const perp = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir)));
  if (perp.lengthSq() < 1e-10) perp.set(0, 0, 1).sub(dir.clone().multiplyScalar(dir.z));
  perp.normalize();
  const mid = a.clone().add(dir.clone().multiplyScalar(l1 * cosA)).add(perp.clone().multiplyScalar(l1 * sinA));
  const end = a.clone().add(dir.clone().multiplyScalar(d));
  return { mid, end, perp, reached };
}

function orientChain(rig, upperName, lowerName, a, mid, end, perp) {
  const rb = rig.restBasis;
  setWorldQuat(rig.bones[upperName], quatFromBases(rb[upperName], mid.clone().sub(a), perp, _q));
  setWorldQuat(rig.bones[lowerName], quatFromBases(rb[lowerName], end.clone().sub(mid), perp, _q));
}

/** World-space positions of the bat's key points from a bat pose {g,a,n} (arrays or vectors). */
export function batFrame(bat) {
  const g = toV(bat.g), a = toV(bat.a).normalize();
  const n = toV(bat.n); n.sub(a.clone().multiplyScalar(n.dot(a))).normalize();
  const w = new Vector3().crossVectors(a, n).normalize();
  return { g, a, n, w };
}
const toV = (p) => (p.isVector3 ? p.clone() : new Vector3(p[0], p[1], p[2]));

/** Where each hand must be (wrist) and how it is oriented to hold the bat. */
export function gripTargets(frame, lefty = false) {
  const { g, a, n } = frame;
  // Mirroring a right-hander flips the handedness of (a × n), so undo it for left-handers.
  const w = lefty ? frame.w.clone().negate() : frame.w;
  const top = lefty ? 'R' : 'L';
  const out = {};
  for (const side of ['L', 'R']) {
    const along = side === top ? BAT_AXIS.topHand : BAT_AXIS.bottomHand;
    const H = g.clone().add(a.clone().multiplyScalar(along));
    const axis = w.clone().add(a.clone().multiplyScalar(0.55)).normalize();   // fingers wrap across the handle
    // Top hand palm faces the back of the bat, bottom hand palm faces the front.
    const palm = side === top ? n.clone().negate() : n.clone();
    palm.sub(axis.clone().multiplyScalar(palm.dot(axis))).normalize();
    const palmCentre = H.clone().sub(palm.clone().multiplyScalar(0.03));
    const wrist = palmCentre.clone().sub(axis.clone().multiplyScalar(0.075));
    out[side] = { wrist, axis, palm, handle: H };
  }
  return out;
}

/** Ankle position and foot rotation from a foot description {x,z,yaw,heel,lift} (rig-root space). */
export function footTransform(f, scale = 1) {
  const qYaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), f.yaw * D2R);
  const heel = (f.heel || 0) * D2R;
  const qPitch = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), heel);
  const q = qYaw.clone().multiply(qPitch);
  const ball = new Vector3(f.x, BALL_JOINT_H * scale + (f.lift || 0), f.z);
  const off = new Vector3(ANKLE_FROM_BALL.x, ANKLE_FROM_BALL.y, ANKLE_FROM_BALL.z).multiplyScalar(scale).applyQuaternion(q);
  return { ankle: ball.clone().add(off), q, ball, qYaw };
}

/**
 * Apply a pose to a rig (positions are in rig-root space; root must be updated by the caller).
 * pose = {pelvis:{p,yaw,pitch,roll}, chest:{yaw,pitch,roll}, look: Vector3|null,
 *         feet:{L,R}, bat:{g,a,n}|null, elbows:{L,R} (pole dirs), arms:{L,R} (free-arm wrist targets when no bat)}
 * Returns diagnostics: {handErr:{L,R}, legReach:{L,R}}.
 */
export function applyPose(rig, pose) {
  const B = rig.bones;
  const root = B.root;
  root.updateMatrixWorld(true);
  const toWorld = (v) => v.clone().applyMatrix4(root.matrixWorld);
  const rootQ = root.getWorldQuaternion(new Quaternion());
  const dirToWorld = (v) => v.clone().applyQuaternion(rootQ);

  // --- pelvis
  const pp = pose.pelvis;
  B.hips.position.set(pp.p[0], pp.p[1], pp.p[2]);
  B.hips.quaternion.copy(bodyQuat(pp.yaw, pp.pitch || 0, pp.roll || 0));
  B.hips.updateMatrixWorld(true);

  // --- spine: distribute the chest rotation (relative to pelvis) over three bones
  const c = pose.chest || { yaw: 0, pitch: 0, roll: 0 };
  const rel = bodyQuat(c.yaw || 0, c.pitch || 0, c.roll || 0);
  const ident = new Quaternion();
  B.spine.quaternion.slerpQuaternions(ident, rel, 0.3);
  B.spine1.quaternion.slerpQuaternions(ident, rel, 0.35 / 0.7);
  // spine1 got 0.35 of the remaining; chest gets the rest so the product equals rel
  _q.copy(B.spine.quaternion).multiply(B.spine1.quaternion).invert().multiply(rel);
  B.chest.quaternion.copy(_q);
  B.hips.updateMatrixWorld(true);

  // --- head look
  if (pose.look) {
    const lookW = pose.look.isVector3 ? toWorld(pose.look) : toWorld(new Vector3(...pose.look));
    const chestQ = B.chest.getWorldQuaternion(new Quaternion());
    const headPos = B.head.getWorldPosition(new Vector3());
    const d = lookW.sub(headPos).applyQuaternion(chestQ.clone().invert()); // in chest frame (forward +z)
    let yaw = Math.atan2(d.x, d.z), pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
    const w = pose.lookWeight == null ? 1 : pose.lookWeight;
    yaw = Math.max(-1.45, Math.min(1.45, yaw)) * w; pitch = Math.max(-0.7, Math.min(0.8, pitch)) * w;
    _e.set(pitch * 0.4, yaw * 0.4, 0, 'YXZ'); B.neck.quaternion.setFromEuler(_e);
    _e.set(pitch * 0.6, yaw * 0.6, 0, 'YXZ'); B.head.quaternion.setFromEuler(_e);
  } else { B.neck.quaternion.identity(); B.head.quaternion.identity(); }
  B.hips.updateMatrixWorld(true);

  const diag = { handErr: { L: 0, R: 0 }, legReach: { L: true, R: true }, kneeY: {}, ankle: {} };

  // --- legs
  for (const s of ['L', 'R']) {
    const f = pose.feet[s];
    const ft = footTransform(f, rig.scale);
    const hip = B['thigh_' + s].getWorldPosition(new Vector3());
    const ankleW = toWorld(ft.ankle);
    const fwd = dirToWorld(new Vector3(0, 0, 1).applyQuaternion(ft.qYaw));
    const pelvisFwd = new Vector3(0, 0, 1).applyQuaternion(B.hips.getWorldQuaternion(_q2));
    const pole = fwd.multiplyScalar(0.6).add(pelvisFwd.multiplyScalar(0.4));
    if (f.kneePole) pole.copy(dirToWorld(new Vector3(...f.kneePole)));
    const r = solveTwoBone(hip, rig.len.thigh, rig.len.shin, ankleW, pole);
    orientChain(rig, 'thigh_' + s, 'shin_' + s, hip, r.mid, r.end, r.perp);
    diag.legReach[s] = r.reached;
    diag.kneeY[s] = r.mid.y;
    diag.ankle[s] = r.end;
    setWorldQuat(B['foot_' + s], rootQ.clone().multiply(ft.q));
    // Toes stay flat on the ground when the heel lifts (unless the whole foot is in the air).
    const toeBend = (f.lift || 0) > 0.01 ? -(f.heel || 0) * 0.3 : -(f.heel || 0);
    B['toe_' + s].quaternion.setFromAxisAngle(new Vector3(1, 0, 0), toeBend * D2R);
    B['toe_' + s].updateMatrixWorld(true);
  }

  // --- arms
  let grips = null;
  if (pose.bat) grips = gripTargets(batFrame(pose.bat), !!pose.lefty);
  for (const s of ['L', 'R']) {
    // Start every solve from the rest clavicle so the result never depends on the previous frame.
    B['clavicle_' + s].quaternion.identity();
    B['clavicle_' + s].updateMatrixWorld(true);
    const sh = B['upperArm_' + s].getWorldPosition(new Vector3());
    let target, handQ = null;
    if (grips) {
      target = toWorld(grips[s].wrist);
      const axisW = dirToWorld(grips[s].axis), palmW = dirToWorld(grips[s].palm);
      handQ = quatFromBases(rig.restBasis['hand_' + s], axisW, palmW, new Quaternion());
    } else if (pose.arms && pose.arms[s]) {
      target = toWorld(new Vector3(...pose.arms[s]));
    } else {
      continue;
    }
    // Clavicle helps when reaching far: protract/elevate a little towards the target.
    const reach = sh.distanceTo(target);
    const armLen = rig.len.upperArm + rig.len.forearm;
    const clav = B['clavicle_' + s];
    if (reach > armLen * 0.92) {
      const k = Math.min(1, (reach - armLen * 0.92) / (armLen * 0.25));
      const cpos = clav.getWorldPosition(new Vector3());
      const from = sh.clone().sub(cpos).normalize(), to = target.clone().sub(cpos).normalize();
      _q.setFromUnitVectors(from, to);
      _q2.identity().slerp(_q, 0.28 * k);
      const cw = clav.getWorldQuaternion(new Quaternion());
      setWorldQuat(clav, _q2.multiply(cw));
    } else { clav.quaternion.identity(); clav.updateMatrixWorld(true); }
    const sh2 = B['upperArm_' + s].getWorldPosition(new Vector3());
    const poleLocal = pose.elbows && pose.elbows[s] ? new Vector3(...pose.elbows[s]) : new Vector3(s === 'L' ? 0.6 : -0.3, -0.6, -0.5);
    const pole = dirToWorld(poleLocal);
    const r = solveTwoBone(sh2, rig.len.upperArm, rig.len.forearm, target, pole);
    orientChain(rig, 'upperArm_' + s, 'forearm_' + s, sh2, r.mid, r.end, r.perp);
    if (handQ) setWorldQuat(B['hand_' + s], handQ);
    diag.handErr[s] = r.end.distanceTo(target);
  }
  return diag;
}

/**
 * Keep the bat in the hands: pose the torso only, then pull the bat (rigidly translated) back within
 * arm's reach of both shoulders. Mutates pose.bat. Cheap enough to run every physics substep.
 */
export function constrainBatToReach(rig, pose, maxFrac = 0.97) {
  if (!pose.bat) return 0;
  const B = rig.bones;
  B.root.updateMatrixWorld(true);
  const pp = pose.pelvis;
  B.hips.position.set(pp.p[0], pp.p[1], pp.p[2]);
  B.hips.quaternion.copy(bodyQuat(pp.yaw, pp.pitch || 0, pp.roll || 0));
  const c = pose.chest || {};
  const rel = bodyQuat(c.yaw || 0, c.pitch || 0, c.roll || 0);
  const ident = new Quaternion();
  B.spine.quaternion.slerpQuaternions(ident, rel, 0.3);
  B.spine1.quaternion.slerpQuaternions(ident, rel, 0.5);
  _q.copy(B.spine.quaternion).multiply(B.spine1.quaternion).invert().multiply(rel);
  B.chest.quaternion.copy(_q);
  B.clavicle_L.quaternion.identity(); B.clavicle_R.quaternion.identity();
  B.hips.updateMatrixWorld(true);
  // + allowance for clavicle protraction, matching what applyPose can do when reaching.
  const reach = (rig.len.upperArm + rig.len.forearm) * maxFrac + 0.035;
  const sh = { L: B.upperArm_L.getWorldPosition(new Vector3()), R: B.upperArm_R.getWorldPosition(new Vector3()) };
  let moved = 0;
  for (let it = 0; it < 4; it++) {
    const g = gripTargets(batFrame(pose.bat), !!pose.lefty);
    const corr = new Vector3();
    let n = 0;
    for (const s of ['L', 'R']) {
      const d = g[s].wrist.clone().sub(sh[s]);
      const l = d.length();
      if (l > reach) { corr.add(d.multiplyScalar(-(l - reach) / l)); n++; }
    }
    if (!n) break;
    corr.multiplyScalar(n === 2 ? 0.5 : 1.0);
    pose.bat.g = [pose.bat.g[0] + corr.x, pose.bat.g[1] + corr.y, pose.bat.g[2] + corr.z];
    moved += corr.length();
  }
  return moved;
}

/** Linear blend of two poses (t = 0 → a, 1 → b). Directions are re-normalised by consumers. */
export function blendPose(a, b, t) {
  if (t <= 0) return a; if (t >= 1) return b;
  const L = (x, y) => x + (y - x) * t;
  const LA = (x, y) => x.map((v, i) => L(v, y[i]));
  const ang = (x, y) => { let d = ((y - x + 540) % 360) - 180; return x + d * t; };
  const foot = (f, g) => ({ x: L(f.x, g.x), z: L(f.z, g.z), yaw: ang(f.yaw, g.yaw), heel: L(f.heel || 0, g.heel || 0), lift: L(f.lift || 0, g.lift || 0) });
  return {
    pelvis: { p: LA(a.pelvis.p, b.pelvis.p), yaw: ang(a.pelvis.yaw, b.pelvis.yaw), pitch: L(a.pelvis.pitch || 0, b.pelvis.pitch || 0), roll: L(a.pelvis.roll || 0, b.pelvis.roll || 0) },
    chest: { yaw: L(a.chest.yaw || 0, b.chest.yaw || 0), pitch: L(a.chest.pitch || 0, b.chest.pitch || 0), roll: L(a.chest.roll || 0, b.chest.roll || 0) },
    feet: { L: foot(a.feet.L, b.feet.L), R: foot(a.feet.R, b.feet.R) },
    bat: a.bat && b.bat ? { g: LA(a.bat.g, b.bat.g), a: LA(a.bat.a, b.bat.a), n: LA(a.bat.n, b.bat.n) } : (t < 0.5 ? a.bat : b.bat),
    elbows: { L: LA(a.elbows.L, b.elbows.L), R: LA(a.elbows.R, b.elbows.R) },
    look: b.look || a.look, lookWeight: L(a.lookWeight == null ? 1 : a.lookWeight, b.lookWeight == null ? 1 : b.lookWeight),
    soft: L(a.soft || 0, b.soft || 0),
  };
}
