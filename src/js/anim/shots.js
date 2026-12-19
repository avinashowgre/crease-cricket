// Batting shot library. Each shot is a set of keyed poses (time in seconds relative to the
// nominal bat–ball contact at t = 0). Poses are in the world frame of a RIGHT-handed batter;
// left-handers are produced by mirroring x (see mirrorPose).
//
// Every shot runs: ready/backlift (t = -LEAD) → footwork & downswing → contact → follow-through → hold.
// The controller then blends back to the stance with re-planting steps (recovery).
import { BAT_AXIS } from '../physics/collide.js';

export const LEAD = 0.26;        // seconds from pressing a shot to the bat's nominal contact moment

const deep = (o) => JSON.parse(JSON.stringify(o));
const N = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const D2R = Math.PI / 180;
/** Rotate a vector about +y by deg. */
const rotY = (v, deg) => { const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
/** Direction on the field: 0° = straight back past the bowler (-z), + = off side (+x). */
export const fieldDir = (deg, up = 0) => N([Math.sin(deg * D2R), up, -Math.cos(deg * D2R)]);

// --------------------------------------------------------------------- stance
export const STANCE = {
  pelvis: { p: [-0.27, 0.93, -0.95], yaw: 98, pitch: 12, roll: 0 },
  chest: { yaw: 10, pitch: 14, roll: -3 },
  feet: { L: { x: -0.08, z: -1.2, yaw: 104, heel: 0, lift: 0 }, R: { x: -0.1, z: -0.72, yaw: 88, heel: 0, lift: 0 } },
  bat: { g: [-0.04, 0.85, -0.99], a: [0.08, -0.98, 0.17], n: [0, 0, -1] },
  elbows: { L: [0.35, -0.35, -0.85], R: [-0.2, -0.85, 0.45] },
  soft: 0,
};

// Pre-delivery trigger: small back-and-across movement and the backlift.
export const READY = {
  pelvis: { p: [-0.22, 0.925, -0.9], yaw: 100, pitch: 12, roll: 0 },
  chest: { yaw: 4, pitch: 13, roll: -2 },
  feet: { L: { x: -0.06, z: -1.18, yaw: 104, heel: 0, lift: 0 }, R: { x: -0.03, z: -0.66, yaw: 90, heel: 0, lift: 0 } },
  bat: { g: [-0.14, 1.07, -0.8], a: [0.32, 0.55, 0.77], n: [0.55, -0.6, -0.15] },
  elbows: { L: [0.2, 0.25, -0.95], R: [-0.25, -0.8, 0.5] },
  soft: 0,
};

/** Build a pose from a base with overrides (deep merge of the provided fields). */
function P(base, o) {
  const r = deep(base);
  for (const k of Object.keys(o)) {
    if (k === 'feet') { for (const s of Object.keys(o.feet)) r.feet[s] = { ...r.feet[s], ...o.feet[s] }; }
    else if (typeof o[k] === 'object' && !Array.isArray(o[k]) && o[k] !== null) r[k] = { ...r[k], ...o[k] };
    else r[k] = o[k];
  }
  return deep(r); // no shared arrays between keys (the fitter edits keys in place)
}

/** Bat pose whose sweet spot is at point c with axis a and face normal n. */
function batAt(c, a, n) {
  const an = N(a);
  return { g: [c[0] - an[0] * BAT_AXIS.sweet, c[1] - an[1] * BAT_AXIS.sweet, c[2] - an[2] * BAT_AXIS.sweet], a: an, n: N(n) };
}

// ----------------------------------------------------------------- the shots
// Each definition: {id, name, family, foot: 'front'|'back', contact: [x,y,z] (nominal sweet-spot
// contact), soft (0..1, defensive "soft hands"), aimLimit (how far the shot can adapt to the ball),
// keys: [{t, pose}], target: intended field direction in degrees}.

function drive(o) {
  // o: {id, name, dir (deg), loft (0..1), cx (contact x), stride}
  const dir = o.dir, loft = o.loft || 0;
  const C = [o.cx, 0.24 + 0.06 * loft, -1.88];
  const footYaw = 100 + dir * 0.45;
  const nFace = fieldDir(dir, -0.18 + 0.62 * loft);
  // Bat axis: vertical with the hands slightly ahead; leaning back when lofting.
  const aC = rotY([0.06, -0.95, 0.2 - 0.4 * loft], -dir * 0.15);
  const frontX = Math.min(0.12, o.cx - 0.2);
  const pelvisC = [-0.14 + frontX * 0.4, 0.78 - 0.03 * loft, -1.42];
  const back = { x: READY.feet.R.x, z: READY.feet.R.z, yaw: 90 };
  const followA = rotY([-0.25, 0.62, 0.74], -dir * 0.5);
  return {
    id: o.id, name: o.name, family: 'drive', foot: 'front', target: dir, loft, soft: 0, lengths: ['yorker', 'full', 'good'],
    contact: C, aimLimit: { x: 0.32, y: 0.22 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.14, pose: P(READY, {
        pelvis: { p: [-0.18, 0.86, -1.08], yaw: 102, pitch: 16 },
        chest: { yaw: 0, pitch: 16, roll: -4 },
        feet: { L: { x: frontX * 0.5 - 0.02, z: -1.5, yaw: footYaw, lift: 0.07 }, R: { ...back, heel: 8 } },
        bat: { g: [-0.15, 1.22, -0.92], a: N([0.25, 0.8, 0.55]), n: N([0.35, -0.55, -0.6]) },
        elbows: { L: [0.1, 0.55, -0.85], R: [-0.25, -0.7, 0.6] },
      }) },
      { t: -0.06, pose: P(READY, {
        pelvis: { p: [pelvisC[0] - 0.03, 0.8, -1.26], yaw: 104 + dir * 0.1, pitch: 20 },
        chest: { yaw: 2 + dir * 0.08, pitch: 22, roll: -5 },
        feet: { L: { x: frontX, z: -1.8, yaw: footYaw, lift: 0 }, R: { ...back, heel: 22 } },
        bat: batAt([C[0] - 0.05, C[1] + 0.62, C[2] + 0.42], N([0.1, -0.55, 0.85]), rotY(N([0.1, -0.7, -0.7]), dir * 0.6)),
        elbows: { L: [0.2, 0.55, -0.8], R: [-0.3, -0.75, 0.55] },
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: pelvisC, yaw: 106 + dir * 0.12, pitch: 22 },
        chest: { yaw: 4 + dir * 0.12, pitch: 30, roll: -6 },
        feet: { L: { x: frontX, z: -1.8, yaw: footYaw }, R: { ...back, heel: 38 } },
        bat: batAt(C, aC, nFace),
        elbows: { L: [0.15, 0.7, -0.7], R: [-0.3, -0.8, 0.5] },
      }) },
      { t: 0.07, pose: P(READY, {
        pelvis: { p: [pelvisC[0] + 0.01, 0.8, -1.34], yaw: 108 + dir * 0.15, pitch: 20 },
        chest: { yaw: 8 + dir * 0.15, pitch: 22, roll: -5 },
        feet: { L: { x: frontX, z: -1.8, yaw: footYaw }, R: { ...back, heel: 44 } },
        bat: batAt([C[0] + nFace[0] * 0.45, C[1] + 0.32 + loft * 0.2, C[2] + nFace[2] * 0.45], rotY(N([0.1, -0.3 + 0.3 * loft, -0.95]), -dir * 0.7), N([nFace[0], 0.6, nFace[2]])),
        elbows: { L: [0.2, 0.75, -0.6], R: [-0.3, -0.6, 0.7] },
      }) },
      { t: 0.22, pose: P(READY, {
        pelvis: { p: [pelvisC[0], 0.83, -1.32], yaw: 112 + dir * 0.15, pitch: 14 },
        chest: { yaw: 18 + dir * 0.15, pitch: 12, roll: -3 },
        feet: { L: { x: frontX, z: -1.8, yaw: footYaw }, R: { ...back, heel: 46 } },
        bat: { g: rotY([-0.02, 1.52, -1.55], 0).map((v, i) => v + (i === 0 ? dir * 0.002 : 0)), a: followA, n: N([0.6, 0.2, 0.75]) },
        elbows: { L: [0.4, 0.8, -0.4], R: [-0.4, 0.2, -0.9] },
      }) },
      { t: 0.55, pose: P(READY, {
        pelvis: { p: [pelvisC[0] - 0.02, 0.85, -1.3], yaw: 112 + dir * 0.15, pitch: 10 },
        chest: { yaw: 20 + dir * 0.12, pitch: 9, roll: -2 },
        feet: { L: { x: frontX, z: -1.8, yaw: footYaw }, R: { ...back, heel: 44 } },
        bat: { g: [-0.06, 1.48, -1.5], a: followA, n: N([0.6, 0.2, 0.75]) },
        elbows: { L: [0.4, 0.8, -0.4], R: [-0.4, 0.2, -0.9] },
      }) },
    ],
  };
}

function defenceFront() {
  const C = [0.06, 0.28, -1.86];
  return {
    id: 'defence', name: 'Forward defence', family: 'defence', foot: 'front', target: 0, soft: 0.85, lengths: ['yorker', 'full', 'good'],
    contact: C, aimLimit: { x: 0.3, y: 0.25 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.13, pose: P(READY, {
        pelvis: { p: [-0.2, 0.86, -1.1], pitch: 17 }, chest: { yaw: 0, pitch: 18 },
        feet: { L: { x: -0.02, z: -1.5, yaw: 108, lift: 0.06 } },
        bat: { g: [-0.12, 1.12, -1.0], a: N([0.2, 0.4, 0.9]), n: N([0.2, -0.85, -0.3]) },
      }) },
      { t: -0.03, pose: P(READY, {
        pelvis: { p: [-0.14, 0.79, -1.3], yaw: 104, pitch: 24 }, chest: { yaw: 2, pitch: 26, roll: -5 },
        feet: { L: { x: 0.0, z: -1.74, yaw: 108, lift: 0 }, R: { heel: 20 } },
        bat: batAt([C[0], C[1] + 0.04, C[2] + 0.03], [0.04, -0.92, 0.4], [0, -0.35, -1]),
        elbows: { L: [0.25, 0.75, -0.6], R: [-0.25, -0.8, 0.5] }, soft: 0.85,
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: [-0.13, 0.785, -1.31], yaw: 104, pitch: 25 }, chest: { yaw: 2, pitch: 27, roll: -5 },
        feet: { L: { x: 0.0, z: -1.74, yaw: 108 }, R: { heel: 22 } },
        bat: batAt(C, [0.04, -0.92, 0.4], [0, -0.35, -1]),
        elbows: { L: [0.25, 0.75, -0.6], R: [-0.25, -0.8, 0.5] }, soft: 0.85,
      }) },
      { t: 0.45, pose: P(READY, {
        pelvis: { p: [-0.14, 0.79, -1.3], yaw: 104, pitch: 23 }, chest: { yaw: 2, pitch: 25, roll: -5 },
        feet: { L: { x: 0.0, z: -1.74, yaw: 108 }, R: { heel: 20 } },
        bat: batAt([C[0], C[1] + 0.02, C[2] + 0.06], [0.04, -0.92, 0.4], [0, -0.35, -1]),
        elbows: { L: [0.25, 0.75, -0.6], R: [-0.25, -0.8, 0.5] }, soft: 0.85,
      }) },
    ],
  };
}

function defenceBack() {
  const C = [0.08, 0.92, -1.0];
  return {
    id: 'backDefence', name: 'Back-foot defence', family: 'defence', foot: 'back', target: 0, soft: 0.85, lengths: ['good', 'short', 'bouncer'],
    contact: C, aimLimit: { x: 0.3, y: 0.3 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.12, pose: P(READY, {
        pelvis: { p: [-0.16, 0.95, -0.7] }, chest: { yaw: 6, pitch: 8 },
        feet: { R: { x: 0.03, z: -0.48, yaw: 95, lift: 0.06 }, L: { x: -0.06, z: -1.08, yaw: 102, lift: 0.04 } },
        bat: { g: [-0.12, 1.22, -0.82], a: N([0.2, 0.75, 0.6]), n: N([0.3, -0.6, -0.7]) },
      }) },
      { t: -0.02, pose: P(READY, {
        pelvis: { p: [-0.12, 0.97, -0.68], yaw: 98, pitch: 8 }, chest: { yaw: 8, pitch: 10, roll: -3 },
        feet: { L: { x: -0.06, z: -0.98, yaw: 100, lift: 0 }, R: { x: 0.05, z: -0.44, yaw: 95, lift: 0 } },
        bat: batAt([C[0], C[1] + 0.03, C[2] + 0.02], [0.03, -0.9, 0.42], [0, -0.3, -1]),
        elbows: { L: [0.2, 0.9, -0.4], R: [-0.25, -0.8, 0.5] }, soft: 0.85,
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: [-0.12, 0.97, -0.68], yaw: 98, pitch: 8 }, chest: { yaw: 8, pitch: 10, roll: -3 },
        feet: { L: { x: -0.06, z: -0.98, yaw: 100 }, R: { x: 0.05, z: -0.44, yaw: 95 } },
        bat: batAt(C, [0.03, -0.9, 0.42], [0, -0.3, -1]),
        elbows: { L: [0.2, 0.9, -0.4], R: [-0.25, -0.8, 0.5] }, soft: 0.85,
      }) },
      { t: 0.45, pose: P(READY, {
        pelvis: { p: [-0.12, 0.97, -0.68], yaw: 98, pitch: 8 }, chest: { yaw: 8, pitch: 10, roll: -3 },
        feet: { L: { x: -0.06, z: -0.98, yaw: 100 }, R: { x: 0.05, z: -0.44, yaw: 95 } },
        bat: batAt([C[0], C[1] - 0.02, C[2] + 0.06], [0.03, -0.9, 0.42], [0, -0.3, -1]),
        elbows: { L: [0.2, 0.9, -0.4], R: [-0.25, -0.8, 0.5] }, soft: 0.85,
      }) },
    ],
  };
}

function pullHook(o) {
  // o: {id, name, hook (bool)}
  const hook = !!o.hook;
  const C = hook ? [0.02, 1.28, -1.1] : [0.06, 0.92, -1.3];
  const dir = hook ? -125 : -92;
  const vOut = fieldDir(dir, hook ? 0.25 : 0.08);
  const nC = N([vOut[0], vOut[1], vOut[2] - 1]);        // face bisects incoming (+z) and outgoing
  const aC = N([-nC[2], hook ? 0.25 : -0.12, nC[0]]);    // horizontal-ish bat, toe towards the off side / bowler
  return {
    id: o.id, name: o.name, family: 'pull', foot: 'back', target: dir, loft: hook ? 0.6 : 0.2, soft: 0, lengths: hook ? ['bouncer'] : ['short', 'bouncer', 'good'],
    contact: C, aimLimit: { x: 0.38, y: 0.4 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.13, pose: P(READY, {
        pelvis: { p: [-0.13, 0.94, -0.72], yaw: 112, pitch: 6 }, chest: { yaw: 18, pitch: 6, roll: 0 },
        feet: { R: { x: 0.08, z: -0.52, yaw: 80, lift: 0.07 }, L: { x: -0.12, z: -1.05, yaw: 125, lift: 0.04 } },
        bat: { g: [-0.12, 1.45, -0.75], a: N([0.45, 0.6, 0.65]), n: N([0.2, 0.3, -0.95]) },
        elbows: { L: [0.3, 0.6, -0.7], R: [-0.3, 0.2, 0.9] },
      }) },
      { t: -0.05, pose: P(READY, {
        pelvis: { p: [-0.12, 0.93, -0.72], yaw: 140, pitch: 8 }, chest: { yaw: 22, pitch: 6, roll: hook ? -12 : -6 },
        feet: { R: { x: 0.08, z: -0.52, yaw: 80, lift: 0 }, L: { x: -0.36, z: -0.95, yaw: 150, lift: 0 } },
        bat: batAt([C[0] + 0.55, C[1] + 0.12, C[2] + 0.25], rotY(aC, -55), rotY(nC, -55)),
        elbows: { L: [0.4, 0.3, -0.8], R: [-0.2, 0.0, 1] },
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: [-0.13, 0.92, -0.74], yaw: 160, pitch: 8 }, chest: { yaw: 25, pitch: 6, roll: hook ? -14 : -7 },
        feet: { R: { x: 0.08, z: -0.52, yaw: 80, heel: 10 }, L: { x: -0.36, z: -0.95, yaw: 150 } },
        bat: batAt(C, aC, nC),
        elbows: { L: [0.3, 0.2, -0.9], R: [-0.4, -0.3, 0.85] },
      }) },
      { t: 0.08, pose: P(READY, {
        pelvis: { p: [-0.15, 0.92, -0.76], yaw: 190, pitch: 6 }, chest: { yaw: 25, pitch: 4, roll: -8 },
        feet: { R: { x: 0.08, z: -0.52, yaw: 80, heel: 30 }, L: { x: -0.36, z: -0.95, yaw: 150 } },
        bat: batAt([C[0] - 0.55, C[1] - (hook ? 0.05 : 0.15), C[2] + 0.15], rotY(aC, 60), rotY(nC, 60)),
        elbows: { L: [0.5, 0.2, -0.8], R: [-0.6, 0.3, 0.7] },
      }) },
      { t: 0.3, pose: P(READY, {
        pelvis: { p: [-0.16, 0.93, -0.78], yaw: 215, pitch: 5 }, chest: { yaw: 20, pitch: 3, roll: -4 },
        feet: { R: { x: 0.08, z: -0.52, yaw: 80, heel: 45 }, L: { x: -0.36, z: -0.95, yaw: 150 } },
        bat: { g: [-0.4, 1.4, -0.75], a: N([0.4, 0.55, 0.75]), n: N([-0.7, 0.4, 0.5]) },
        elbows: { L: [0.5, 0.6, -0.6], R: [-0.6, 0.5, 0.6] },
      }) },
      { t: 0.6, pose: P(READY, {
        pelvis: { p: [-0.16, 0.94, -0.78], yaw: 210, pitch: 5 }, chest: { yaw: 15, pitch: 3, roll: -2 },
        feet: { R: { x: 0.08, z: -0.52, yaw: 80, heel: 42 }, L: { x: -0.36, z: -0.95, yaw: 150 } },
        bat: { g: [-0.38, 1.36, -0.75], a: N([0.4, 0.5, 0.75]), n: N([-0.7, 0.4, 0.5]) },
        elbows: { L: [0.5, 0.6, -0.6], R: [-0.6, 0.5, 0.6] },
      }) },
    ],
  };
}

function cut(o) {
  const late = !!o.late;
  const C = late ? [0.6, 0.62, -0.62] : [0.62, 0.72, -1.02];
  const dir = late ? 140 : 96;
  const vOut = fieldDir(dir, 0.0);
  const nC = N([vOut[0], -0.12, vOut[2] - 1]);
  const aC = N([nC[2] * -1 * -1, -0.32, -nC[0]]).map((v, i) => (i === 1 ? v : v)); // ⟂ n, toe towards the keeper side
  const aFix = N([-(nC[2]), -0.3, nC[0]]);
  const a = aFix[2] > 0 ? aFix : aFix.map((v, i) => (i === 1 ? v : -v));
  return {
    id: o.id, name: o.name, family: 'cut', foot: 'back', target: dir, loft: 0, soft: 0, lengths: ['short', 'good', 'bouncer'],
    contact: C, aimLimit: { x: 0.35, y: 0.28 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.12, pose: P(READY, {
        pelvis: { p: [-0.08, 0.92, -0.72], yaw: 96, pitch: 10 }, chest: { yaw: 0, pitch: 10, roll: -3 },
        feet: { R: { x: 0.22, z: -0.56, yaw: 96, lift: 0.07 } },
        bat: { g: [-0.02, 1.5, -0.95], a: N([0.35, 0.75, 0.55]), n: N([0.6, -0.2, -0.75]) },
        elbows: { L: [0.3, 0.8, -0.5], R: [-0.2, 0.2, 1] },
      }) },
      { t: -0.04, pose: P(READY, {
        pelvis: { p: [-0.03, 0.89, -0.75], yaw: 92, pitch: 14 }, chest: { yaw: -6, pitch: 14, roll: -8 },
        feet: { R: { x: 0.24, z: -0.56, yaw: 96, lift: 0 } },
        bat: batAt([C[0] - 0.12, C[1] + 0.42, C[2] - 0.28], N([a[0], 0.25, a[2]]), N([nC[0], -0.45, nC[2]])),
        elbows: { L: [0.4, 0.6, -0.6], R: [-0.1, 0.4, 0.9] },
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: [-0.02, 0.88, -0.76], yaw: 92, pitch: 16 }, chest: { yaw: -8, pitch: 16, roll: -10 },
        feet: { R: { x: 0.24, z: -0.56, yaw: 96 }, L: { heel: 15 } },
        bat: batAt(C, a, nC),
        elbows: { L: [0.4, 0.5, -0.7], R: [-0.1, 0.3, 0.95] },
      }) },
      { t: 0.08, pose: P(READY, {
        pelvis: { p: [-0.02, 0.88, -0.76], yaw: 92, pitch: 16 }, chest: { yaw: -6, pitch: 16, roll: -8 },
        feet: { R: { x: 0.24, z: -0.56, yaw: 96 }, L: { heel: 20 } },
        bat: batAt([C[0] + 0.25, C[1] - 0.18, C[2] + 0.45], N([0.2, -0.6, 0.75]), N([0.95, 0.1, 0.1])),
        elbows: { L: [0.5, 0.4, -0.7], R: [-0.1, 0.3, 0.95] },
      }) },
      { t: 0.35, pose: P(READY, {
        pelvis: { p: [-0.04, 0.9, -0.76], yaw: 94, pitch: 14 }, chest: { yaw: -2, pitch: 12, roll: -5 },
        feet: { R: { x: 0.24, z: -0.56, yaw: 96 }, L: { heel: 15 } },
        bat: { g: [0.05, 1.05, -0.78], a: N([0.35, 0.2, 0.9]), n: N([0.8, 0.5, -0.3]) },
        elbows: { L: [0.5, 0.5, -0.6], R: [-0.1, 0.3, 0.95] },
      }) },
      { t: 0.6, pose: P(READY, {
        pelvis: { p: [-0.06, 0.91, -0.76], yaw: 95, pitch: 12 }, chest: { yaw: 0, pitch: 11, roll: -4 },
        feet: { R: { x: 0.24, z: -0.56, yaw: 96 }, L: { heel: 10 } },
        bat: { g: [0.02, 1.08, -0.78], a: N([0.35, 0.2, 0.9]), n: N([0.8, 0.5, -0.3]) },
        elbows: { L: [0.5, 0.5, -0.6], R: [-0.1, 0.3, 0.95] },
      }) },
    ],
  };
}

function sweep(o) {
  const rev = !!o.reverse;
  const C = rev ? [0.4, 0.32, -2.05] : [-0.05, 0.3, -2.12];
  const dir = rev ? 110 : -100;
  const vOut = fieldDir(dir, 0.12);
  const nC = N([vOut[0], vOut[1], vOut[2] - 1]);
  let a = N([-nC[2], -0.18, nC[0]]);
  if (a[2] > 0) a = [-a[0], a[1], -a[2]];  // toe towards the bowler
  return {
    id: o.id, name: o.name, family: 'sweep', foot: 'front', target: dir, loft: 0.1, soft: 0, lengths: ['full', 'good', 'yorker'],
    contact: C, aimLimit: { x: 0.35, y: 0.2 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.13, pose: P(READY, {
        pelvis: { p: [-0.2, 0.78, -1.15], yaw: 104, pitch: 20 }, chest: { yaw: 0, pitch: 22, roll: -4 },
        feet: { L: { x: -0.05, z: -1.55, yaw: 112, lift: 0.07 }, R: { heel: 25 } },
        bat: { g: [-0.12, 1.15, -0.95], a: N([0.3, 0.6, 0.75]), n: N([0.4, -0.6, -0.6]) },
      }) },
      { t: -0.04, pose: P(READY, {
        pelvis: { p: [-0.18, 0.56, -1.28], yaw: 108, pitch: 30 }, chest: { yaw: rev ? -30 : 15, pitch: 30, roll: -6 },
        feet: { L: { x: -0.08, z: -1.88, yaw: 112, lift: 0 }, R: { x: -0.03, z: -0.66, heel: 62 } },
        bat: batAt([C[0] + (rev ? -0.5 : 0.5), C[1] + 0.25, C[2] + 0.2], rotY(a, rev ? 40 : -40), rotY(nC, rev ? 40 : -40)),
        elbows: { L: [0.3, 0.3, -0.9], R: [-0.3, -0.5, 0.8] },
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: [-0.18, 0.54, -1.3], yaw: 110, pitch: 32 }, chest: { yaw: rev ? -38 : 22, pitch: 30, roll: -6 },
        feet: { L: { x: -0.08, z: -1.88, yaw: 112 }, R: { x: -0.03, z: -0.66, heel: 64 } },
        bat: batAt(C, a, nC),
        elbows: { L: [0.3, 0.2, -0.9], R: [-0.3, -0.4, 0.85] },
      }) },
      { t: 0.09, pose: P(READY, {
        pelvis: { p: [-0.18, 0.55, -1.3], yaw: 112, pitch: 30 }, chest: { yaw: rev ? -50 : 34, pitch: 28, roll: -6 },
        feet: { L: { x: -0.08, z: -1.88, yaw: 112 }, R: { x: -0.03, z: -0.66, heel: 64 } },
        bat: batAt([C[0] + (rev ? 0.5 : -0.55), C[1] + 0.12, C[2] + 0.3], rotY(a, rev ? -55 : 55), rotY(nC, rev ? -55 : 55)),
        elbows: { L: [0.4, 0.3, -0.8], R: [-0.4, -0.2, 0.85] },
      }) },
      { t: 0.5, pose: P(READY, {
        pelvis: { p: [-0.18, 0.58, -1.28], yaw: 110, pitch: 26 }, chest: { yaw: rev ? -40 : 30, pitch: 22, roll: -4 },
        feet: { L: { x: -0.08, z: -1.88, yaw: 112 }, R: { x: -0.03, z: -0.66, heel: 60 } },
        bat: { g: rev ? [0.25, 0.95, -1.35] : [-0.45, 0.95, -1.3], a: N(rev ? [0.55, 0.35, 0.75] : [-0.45, 0.4, 0.8]), n: N(rev ? [0.6, 0.2, -0.7] : [-0.7, 0.3, -0.6]) },
        elbows: { L: [0.4, 0.5, -0.7], R: [-0.4, 0.2, 0.85] },
      }) },
    ],
  };
}

function flick() {
  const C = [-0.02, 0.32, -1.82];
  const dir = -62;
  const nC = N([...fieldDir(-25, -0.1)]);
  return {
    id: 'flick', name: 'Flick', family: 'flick', foot: 'front', target: dir, loft: 0, soft: 0, lengths: ['full', 'yorker', 'good'],
    contact: C, aimLimit: { x: 0.3, y: 0.22 },
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.13, pose: P(READY, {
        pelvis: { p: [-0.2, 0.86, -1.08], pitch: 16 }, chest: { yaw: 0, pitch: 16 },
        feet: { L: { x: -0.08, z: -1.48, yaw: 100, lift: 0.07 } },
        bat: { g: [-0.15, 1.2, -0.92], a: N([0.25, 0.8, 0.55]), n: N([0.3, -0.55, -0.65]) },
      }) },
      { t: -0.05, pose: P(READY, {
        pelvis: { p: [-0.16, 0.8, -1.28], yaw: 104, pitch: 22 }, chest: { yaw: 4, pitch: 22, roll: -5 },
        feet: { L: { x: -0.1, z: -1.76, yaw: 98, lift: 0 }, R: { heel: 15 } },
        bat: batAt([C[0] + 0.12, C[1] + 0.5, C[2] + 0.38], N([0.1, -0.55, 0.85]), N([0.1, -0.7, -0.7])),
        elbows: { L: [0.2, 0.55, -0.8], R: [-0.3, -0.75, 0.55] },
      }) },
      { t: 0, pose: P(READY, {
        pelvis: { p: [-0.15, 0.79, -1.3], yaw: 108, pitch: 22 }, chest: { yaw: 10, pitch: 24, roll: -6 },
        feet: { L: { x: -0.1, z: -1.76, yaw: 98 }, R: { heel: 28 } },
        bat: batAt(C, [-0.08, -0.95, 0.3], nC),
        elbows: { L: [0.2, 0.6, -0.75], R: [-0.3, -0.8, 0.5] },
      }) },
      { t: 0.07, pose: P(READY, {
        pelvis: { p: [-0.16, 0.8, -1.3], yaw: 118, pitch: 20 }, chest: { yaw: 20, pitch: 20, roll: -5 },
        feet: { L: { x: -0.1, z: -1.76, yaw: 98 }, R: { heel: 36 } },
        bat: batAt([C[0] - 0.4, C[1] + 0.12, C[2] - 0.12], N([-0.55, -0.6, 0.55]), N([-0.95, 0.05, -0.2])),
        elbows: { L: [0.3, 0.6, -0.7], R: [-0.5, -0.4, 0.75] },
      }) },
      { t: 0.3, pose: P(READY, {
        pelvis: { p: [-0.17, 0.83, -1.28], yaw: 122, pitch: 15 }, chest: { yaw: 25, pitch: 12, roll: -3 },
        feet: { L: { x: -0.1, z: -1.76, yaw: 98 }, R: { heel: 38 } },
        bat: { g: [-0.42, 1.25, -1.2], a: N([-0.6, 0.35, 0.72]), n: N([-0.6, 0.5, -0.6]) },
        elbows: { L: [0.3, 0.7, -0.6], R: [-0.6, 0.2, 0.75] },
      }) },
      { t: 0.6, pose: P(READY, {
        pelvis: { p: [-0.18, 0.84, -1.27], yaw: 120, pitch: 13 }, chest: { yaw: 22, pitch: 10, roll: -2 },
        feet: { L: { x: -0.1, z: -1.76, yaw: 98 }, R: { heel: 34 } },
        bat: { g: [-0.4, 1.22, -1.18], a: N([-0.6, 0.35, 0.72]), n: N([-0.6, 0.5, -0.6]) },
        elbows: { L: [0.3, 0.7, -0.6], R: [-0.6, 0.2, 0.75] },
      }) },
    ],
  };
}

function leave() {
  return {
    id: 'leave', name: 'Leave', family: 'leave', foot: 'back', target: 0, soft: 0, lengths: [], contact: null,
    keys: [
      { t: -LEAD, pose: deep(READY) },
      { t: -0.08, pose: P(READY, {
        pelvis: { p: [-0.2, 0.94, -0.74], pitch: 8 }, chest: { yaw: -4, pitch: 6 },
        feet: { R: { x: -0.02, z: -0.56, yaw: 92, lift: 0.05 } },
        bat: { g: [-0.32, 1.55, -0.72], a: N([0.25, 0.75, 0.6]), n: N([0.6, -0.1, -0.8]) },
        elbows: { L: [0.2, 0.9, -0.3], R: [-0.4, 0.6, 0.6] },
      }) },
      { t: 0.1, pose: P(READY, {
        pelvis: { p: [-0.22, 0.95, -0.72], pitch: 6 }, chest: { yaw: -6, pitch: 4 },
        feet: { R: { x: -0.02, z: -0.56, yaw: 92 } },
        bat: { g: [-0.36, 1.62, -0.7], a: N([0.22, 0.8, 0.56]), n: N([0.6, -0.1, -0.8]) },
        elbows: { L: [0.2, 0.9, -0.3], R: [-0.4, 0.6, 0.6] },
      }) },
      { t: 0.55, pose: P(READY, {
        pelvis: { p: [-0.22, 0.95, -0.72], pitch: 6 }, chest: { yaw: -6, pitch: 4 },
        feet: { R: { x: -0.02, z: -0.56, yaw: 92 } },
        bat: { g: [-0.34, 1.58, -0.72], a: N([0.22, 0.8, 0.56]), n: N([0.6, -0.1, -0.8]) },
        elbows: { L: [0.2, 0.9, -0.3], R: [-0.4, 0.6, 0.6] },
      }) },
    ],
  };
}

// ------------------------------------------------------------ swing physics
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dotv = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Rodrigues rotation of v about unit axis k by angle th. */
function rot(v, k, th) {
  const c = Math.cos(th), s = Math.sin(th), kv = cross(k, v), d = dotv(k, v);
  return [0, 1, 2].map((i) => v[i] * c + kv[i] * s + k[i] * d * (1 - c));
}
const lerpPose = (a, b, u) => {
  const L = (x, y) => (typeof x === 'number' ? x + (y - x) * u : x);
  const walk = (x, y) => {
    if (Array.isArray(x)) return x.map((v, i) => L(v, y[i]));
    if (x && typeof x === 'object') { const o = {}; for (const k of Object.keys(x)) o[k] = walk(x[k], y ? y[k] : x[k]); return o; }
    return L(x, y);
  };
  return walk(a, b);
};

/**
 * Replace the keys around contact with a physically shaped swing: the bat rotates about a pivot
 * behind the hands (wrists/forearms/shoulders) so the sweet spot moves through the contact point
 * along vDir at `speed` m/s, while the hands keep travelling forward.
 */
function addSwing(shot, speed, vUp = 0, span = [0.035, 0.035]) {
  const ci = shot.keys.findIndex((k) => k.t === 0);
  const c = shot.keys[ci].pose.bat;
  const R = 0.12;                                    // pivot ≈ the wrists, just behind the grip
  let v = N([c.n[0], c.n[1] + vUp, c.n[2]]);
  v = N(v.map((x, i) => x - c.a[i] * dotv(v, c.a)));  // perpendicular to the bat
  const k = N(cross(c.a, v));
  const w = speed / (BAT_AXIS.sweet + R);
  const pv = c.g.map((x, i) => x - c.a[i] * R);
  const handV = v.map((x) => x * speed * 0.06);
  // After impact the bat decelerates (angular speed decays with time constant TD).
  const TD = 0.07;
  const ang = (tau) => (tau <= 0 ? w * tau : w * TD * (1 - Math.exp(-tau / TD)));
  const at = (tau) => {
    const th = ang(tau);
    const a = rot(c.a, k, th), n = rot(c.n, k, th);
    const rel = c.g.map((x, i) => x - pv[i]);
    const tt = tau <= 0 ? tau : TD * (1 - Math.exp(-tau / TD));
    const g = rot(rel, k, th).map((x, i) => x + pv[i] + handV[i] * tt);
    return { g, a: N(a), n: N(n) };
  };
  const original = shot.keys;
  const bodyAt = (t) => {
    let i = 0; while (i < original.length - 2 && t > original[i + 1].t) i++;
    const a = original[i], b = original[i + 1];
    return lerpPose(a.pose, b.pose, Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))));
  };
  const taus = [-0.07, -span[0], -span[0] / 2, span[1] / 2, span[1], 0.07, 0.11];
  const kept = original.filter((q) => q.t === 0 || q.t < -0.1 || q.t > 0.16);
  for (const tau of taus) {
    const pose = JSON.parse(JSON.stringify(bodyAt(tau)));
    pose.bat = at(tau);
    kept.push({ t: tau, pose });
  }
  kept.sort((x, y) => x.t - y.t);
  shot.keys = kept;
  shot.swingSpeed = speed;
  return shot;
}

const RAW = {
  straightDrive: drive({ id: 'straightDrive', name: 'Straight drive', dir: 0, cx: 0.06 }),
  onDrive: drive({ id: 'onDrive', name: 'On-drive', dir: -24, cx: 0.0 }),
  offDrive: drive({ id: 'offDrive', name: 'Off-drive', dir: 22, cx: 0.16 }),
  coverDrive: drive({ id: 'coverDrive', name: 'Cover drive', dir: 52, cx: 0.3 }),
  squareDrive: drive({ id: 'squareDrive', name: 'Square drive', dir: 78, cx: 0.4 }),
  loftedDrive: drive({ id: 'loftedDrive', name: 'Lofted drive', dir: 0, cx: 0.08, loft: 1 }),
  loftedOnDrive: drive({ id: 'loftedOnDrive', name: 'Lofted on-drive', dir: -26, cx: 0.0, loft: 1 }),
  loftedCoverDrive: drive({ id: 'loftedCoverDrive', name: 'Lofted cover drive', dir: 42, cx: 0.26, loft: 1 }),
  pull: pullHook({ id: 'pull', name: 'Pull' }),
  hook: pullHook({ id: 'hook', name: 'Hook', hook: true }),
  squareCut: cut({ id: 'squareCut', name: 'Square cut' }),
  lateCut: cut({ id: 'lateCut', name: 'Late cut', late: true }),
  sweep: sweep({ id: 'sweep', name: 'Sweep' }),
  reverseSweep: sweep({ id: 'reverseSweep', name: 'Reverse sweep', reverse: true }),
  flick: flick(),
  defence: defenceFront(),
  backDefence: defenceBack(),
  leave: leave(),
};

const SWING = {
  straightDrive: [21, -0.1], onDrive: [20, -0.1], offDrive: [21, -0.1], coverDrive: [21, -0.08], squareDrive: [20, -0.05],
  loftedDrive: [25, 0.25], loftedOnDrive: [24, 0.25], loftedCoverDrive: [24, 0.25],
  pull: [23, 0.3], hook: [22, 0.42], squareCut: [21, -0.05], lateCut: [15, -0.05],
  sweep: [17, 0.05], reverseSweep: [15, 0.05], flick: [17, -0.05],
};
export const SHOTS = {};
for (const [id, shot] of Object.entries(RAW)) {
  SHOTS[id] = SWING[id] ? addSwing(shot, SWING[id][0], SWING[id][1]) : shot;
}

/**
 * Choose a shot from player intent and what the batter can see of the delivery.
 * intent = {type: 'attack'|'loft'|'defend'|'sweep'|'leave', dir: -1 (leg) | 0 | 1 (off) | null (auto),
 *           foot: 'front'|'back'|null, power: bool}
 * read = {length: 'yorker'|'full'|'good'|'short'|'bouncer', x (line at the crease), y (height at the crease)}
 */
export function selectShot(intent, read) {
  const L = read.length, x = read.x;
  const short = L === 'short' || L === 'bouncer';
  const foot = intent.foot || (short || (L === 'good' && read.y > 0.75) ? 'back' : 'front');
  let dir = intent.dir;
  if (dir == null) dir = x > 0.24 ? 1 : x < -0.04 ? -1 : 0;
  switch (intent.type) {
    case 'stroke': {
      if (intent.dir != null) {
        // Chosen direction: the batter picks the right ground shot for it at this length.
        const d = intent.dir;
        if (foot === 'back') return d > 0 ? (x > 0.15 || L === 'short' || L === 'bouncer' ? 'squareCut' : 'lateCut') : d < 0 ? (read.y > 1.3 ? 'hook' : 'pull') : 'backDefence';
        return d > 0 ? (x > 0.38 ? 'squareDrive' : x > 0.12 ? 'coverDrive' : 'offDrive') : d < 0 ? (x < 0.02 ? 'flick' : 'onDrive') : 'straightDrive';
      }
      // Auto ground shot from length and line (direction comes from the line).
      if (L === 'yorker') return x > 0.25 ? 'offDrive' : x < -0.02 ? 'flick' : 'straightDrive';
      if (foot === 'back') {
        if (x > 0.3) return L === 'short' || L === 'bouncer' ? 'squareCut' : 'lateCut';
        if (read.y > 1.45) return 'backDefence';   // too high to control: play it down
        return x < 0.1 ? 'pull' : 'backDefence';
      }
      if (x > 0.42) return 'squareDrive';
      if (x > 0.2) return 'coverDrive';
      if (x > 0.08) return 'offDrive';
      if (x < -0.04) return 'flick';
      return L === 'good' ? 'straightDrive' : 'onDrive';
    }
    case 'slog': {
      if (intent.dir != null) {
        const d = intent.dir;
        if (foot === 'back') return d > 0 ? 'squareCut' : (L === 'bouncer' || read.y > 1.25 ? 'hook' : 'pull');
        if (d < 0) return read.spin && (L === 'full' || L === 'good') ? 'sweep' : 'loftedOnDrive';
        return d > 0 ? 'loftedCoverDrive' : 'loftedDrive';
      }
      // Auto big shot: in the air, through the line.
      if (read.spin && (L === 'full' || L === 'good') && x < 0.15) return 'sweep';
      if (foot === 'back') return L === 'bouncer' || read.y > 1.25 ? 'hook' : x > 0.3 ? 'squareCut' : 'pull';
      if (x > 0.22) return 'loftedCoverDrive';
      if (x < 0.0) return 'loftedOnDrive';
      return 'loftedDrive';
    }
    case 'leave': return 'leave';
    case 'defend': return foot === 'back' ? 'backDefence' : 'defence';
    case 'sweep': return dir > 0 ? 'reverseSweep' : 'sweep';
    case 'loft':
      if (foot === 'back') return L === 'bouncer' || read.y > 1.25 ? 'hook' : dir > 0 ? 'squareCut' : 'pull';
      return dir > 0 ? 'loftedCoverDrive' : dir < 0 ? 'loftedOnDrive' : 'loftedDrive';
    default: // attack
      if (foot === 'back') {
        if (dir > 0) return intent.fine ? 'lateCut' : 'squareCut';
        return L === 'bouncer' || read.y > 1.3 ? 'hook' : 'pull';
      }
      if (dir > 0) return x > 0.42 ? 'squareDrive' : x > 0.2 ? 'coverDrive' : 'offDrive';
      if (dir < 0) return x < 0.02 ? 'flick' : 'onDrive';
      return 'straightDrive';
  }
}

/** Mirror a right-hander's pose to a left-hander (x → -x, yaws reflected). */
export function mirrorPose(p) {
  const mv = (v) => [-v[0], v[1], v[2]];
  const my = (y) => -y;
  const r = deep(p);
  r.pelvis.p = mv(p.pelvis.p); r.pelvis.yaw = my(p.pelvis.yaw); r.pelvis.roll = -(p.pelvis.roll || 0);
  r.chest.yaw = -(p.chest.yaw || 0); r.chest.roll = -(p.chest.roll || 0);
  r.feet = { L: mf(p.feet.R), R: mf(p.feet.L) };
  if (p.bat) r.bat = { g: mv(p.bat.g), a: mv(p.bat.a), n: mv(p.bat.n) };
  r.elbows = { L: mv(p.elbows.R), R: mv(p.elbows.L) };
  return r;
  function mf(f) { return { ...f, x: -f.x, yaw: -f.yaw }; }
}
