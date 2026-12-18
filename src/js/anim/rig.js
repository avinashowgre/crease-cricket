// Human skeleton definition (anthropometric proportions after Drillis & Contini),
// built with Three.js Bones. No rendering code here, so it runs in Node tests.
//
// Character-local frame: facing +z, y up, character's LEFT = +x. Rest pose = relaxed A-pose.
import { Bone, Skeleton, Vector3, Quaternion, Matrix4 } from '../../vendor/three.core.js';

// Rest joint positions (metres) for a 1.82 m reference athlete.
const REF_H = 1.82;
const A_POSE = 20 * Math.PI / 180;
const SH = { x: 0.185, y: 1.465, z: -0.012 };
const UPPER_ARM = 0.31, FOREARM = 0.262;
const elbow = (s) => ({ x: s * (SH.x + Math.sin(A_POSE) * UPPER_ARM), y: SH.y - Math.cos(A_POSE) * UPPER_ARM, z: SH.z });
const wrist = (s) => { const e = elbow(s); return { x: e.x + s * Math.sin(A_POSE) * FOREARM, y: e.y - Math.cos(A_POSE) * FOREARM, z: e.z }; };

export const BONES = [
  // name, parent, rest position (absolute, for the right side x is mirrored by side())
  ['root', null, { x: 0, y: 0, z: 0 }],
  ['hips', 'root', { x: 0, y: 0.985, z: 0 }],
  ['spine', 'hips', { x: 0, y: 1.085, z: -0.012 }],
  ['spine1', 'spine', { x: 0, y: 1.215, z: -0.016 }],
  ['chest', 'spine1', { x: 0, y: 1.345, z: -0.008 }],
  ['neck', 'chest', { x: 0, y: 1.525, z: -0.018 }],
  ['head', 'neck', { x: 0, y: 1.615, z: -0.002 }],
  ['clavicle_L', 'chest', { x: 0.028, y: 1.47, z: 0.022 }],
  ['upperArm_L', 'clavicle_L', SH],
  ['forearm_L', 'upperArm_L', elbow(1)],
  ['hand_L', 'forearm_L', wrist(1)],
  ['clavicle_R', 'chest', { x: -0.028, y: 1.47, z: 0.022 }],
  ['upperArm_R', 'clavicle_R', { x: -SH.x, y: SH.y, z: SH.z }],
  ['forearm_R', 'upperArm_R', elbow(-1)],
  ['hand_R', 'forearm_R', wrist(-1)],
  ['thigh_L', 'hips', { x: 0.092, y: 0.935, z: 0.0 }],
  ['shin_L', 'thigh_L', { x: 0.098, y: 0.505, z: 0.012 }],
  ['foot_L', 'shin_L', { x: 0.102, y: 0.085, z: -0.02 }],
  ['toe_L', 'foot_L', { x: 0.106, y: 0.032, z: 0.128 }],
  ['thigh_R', 'hips', { x: -0.092, y: 0.935, z: 0.0 }],
  ['shin_R', 'thigh_R', { x: -0.098, y: 0.505, z: 0.012 }],
  ['foot_R', 'shin_R', { x: -0.102, y: 0.085, z: -0.02 }],
  ['toe_R', 'foot_R', { x: -0.106, y: 0.032, z: 0.128 }],
];

/** Points that are not bones but are needed for geometry / IK (absolute rest positions). */
export const LANDMARKS = {
  headTop: { x: 0, y: 1.82, z: 0.0 },
  handTip_L: (() => { const w = wrist(1); return { x: w.x + Math.sin(A_POSE) * 0.19, y: w.y - Math.cos(A_POSE) * 0.19, z: w.z }; })(),
  handTip_R: (() => { const w = wrist(-1); return { x: w.x - Math.sin(A_POSE) * 0.19, y: w.y - Math.cos(A_POSE) * 0.19, z: w.z }; })(),
  toeTip_L: { x: 0.108, y: 0.02, z: 0.205 },
  toeTip_R: { x: -0.108, y: 0.02, z: 0.205 },
  heel_L: { x: 0.10, y: 0.03, z: -0.075 },
  heel_R: { x: -0.10, y: 0.03, z: -0.075 },
};

export const ANKLE_FROM_BALL = { x: -0.004, y: 0.053, z: -0.148 }; // ankle relative to ball-of-foot joint (foot frame)
export const BALL_JOINT_H = 0.032;                                  // ball-of-foot joint height when flat

/**
 * Build a rig. opts: {height (m), shoulder (width scale), hip (width scale)}.
 * Returns {root, bones{name→Bone}, skeleton, rest{name→Vector3 abs}, len{...}, scale}.
 */
export function buildRig(opts = {}) {
  const s = (opts.height || REF_H) / REF_H;
  const sw = opts.shoulder || 1, hw = opts.hip || 1;
  const rest = {};
  for (const [name, , p] of BONES) {
    let x = p.x;
    if (/clavicle|upperArm|forearm|hand/.test(name)) x *= sw;
    if (/thigh|shin|foot|toe/.test(name)) x *= hw;
    rest[name] = new Vector3(x * s, p.y * s, p.z * s);
  }
  const bones = {};
  const list = [];
  for (const [name, parent] of BONES) {
    const b = new Bone();
    b.name = name;
    const pos = rest[name].clone();
    if (parent) pos.sub(rest[parent]);
    b.position.copy(pos);
    bones[name] = b;
    if (parent) bones[parent].add(b);
    list.push(b);
  }
  const lm = {};
  for (const [k, p] of Object.entries(LANDMARKS)) {
    const x = /_L$|_R$/.test(k) && /hand/.test(k) ? p.x * sw : /toe|heel/.test(k) ? p.x * hw : p.x;
    lm[k] = new Vector3(x * s, p.y * s, p.z * s);
  }
  const d = (a, b) => rest[a].distanceTo(rest[b]);
  const len = {
    upperArm: d('upperArm_L', 'forearm_L'), forearm: d('forearm_L', 'hand_L'),
    thigh: d('thigh_L', 'shin_L'), shin: d('shin_L', 'foot_L'),
  };
  bones.root.updateMatrixWorld(true);
  const skeleton = new Skeleton(list);
  const rig = { root: bones.root, bones, list, skeleton, rest, lm, len, scale: s, opts };
  rig.restBasis = computeRestBases(rig);
  return rig;
}

const _m = new Matrix4();
/** Rest-pose orthonormal bases for the IK-driven bones (axis = towards child, perp = bend side). */
function computeRestBases(rig) {
  const R = rig.rest;
  const out = {};
  const basis = (axis, perp) => {
    const a = axis.clone().normalize();
    const p = perp.clone().sub(a.clone().multiplyScalar(perp.dot(a))).normalize();
    const r = new Vector3().crossVectors(p, a).normalize();
    return new Matrix4().makeBasis(a, p, r);
  };
  for (const side of ['L', 'R']) {
    const knee = new Vector3(0, 0, 1), elb = new Vector3(0, 0, -1);
    out['thigh_' + side] = basis(R['shin_' + side].clone().sub(R['thigh_' + side]), knee);
    out['shin_' + side] = basis(R['foot_' + side].clone().sub(R['shin_' + side]), knee);
    out['upperArm_' + side] = basis(R['forearm_' + side].clone().sub(R['upperArm_' + side]), elb);
    out['forearm_' + side] = basis(R['hand_' + side].clone().sub(R['forearm_' + side]), elb);
    // Hand: axis wrist→fingertips, perp = palm normal (palms face the body in A-pose).
    const tip = rig.lm['handTip_' + side];
    const ax = tip.clone().sub(R['hand_' + side]);
    const palm = new Vector3(side === 'L' ? -Math.cos(A_POSE) : Math.cos(A_POSE), -Math.sin(A_POSE), 0);
    out['hand_' + side] = basis(ax, palm);
    // Foot: axis heel→toe (+z), perp = up
    out['foot_' + side] = basis(new Vector3(0, 0, 1), new Vector3(0, 1, 0));
  }
  return out;
}

export function boneWorldPos(bone, out = new Vector3()) { return out.setFromMatrixPosition(bone.matrixWorld); }

const _pq = new Quaternion();
/** Set a bone's world rotation (rest rotations are identity, so world rotation = deformation). */
export function setWorldQuat(bone, qWorld) {
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(qWorld));
  bone.updateMatrixWorld(true);
}

/** World rotation that maps a rest basis onto a target basis. */
export function quatFromBases(restBasis, axis, perp, out = new Quaternion()) {
  const a = axis.clone().normalize();
  const p = perp.clone().sub(a.clone().multiplyScalar(perp.dot(a)));
  if (p.lengthSq() < 1e-10) p.set(0, 1, 0).sub(a.clone().multiplyScalar(a.y));
  p.normalize();
  const r = new Vector3().crossVectors(p, a).normalize();
  const tgt = new Matrix4().makeBasis(a, p, r);
  _m.copy(restBasis).transpose();          // inverse of an orthonormal basis
  tgt.multiply(_m);
  return out.setFromRotationMatrix(tgt);
}

/** Return every bone to the rest pose (needed before binding a skinned mesh to an existing rig). */
export function resetRig(rig) {
  for (const [name, parent] of BONES) {
    const b = rig.bones[name];
    b.position.copy(rig.rest[name]);
    if (parent) b.position.sub(rig.rest[parent]);
    b.quaternion.identity(); b.scale.set(1, 1, 1);
  }
  rig.root.updateMatrixWorld(true);
}
