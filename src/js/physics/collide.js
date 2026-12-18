// Collision primitives and the bat–ball impact model. Pure math (no Three.js) for speed and testability.
// Vectors are plain {x,y,z} objects.

export const BAT = Object.freeze({
  LENGTH: 0.965,          // overall
  HANDLE: 0.33,           // handle length from the top
  BLADE_W: 0.108,         // max legal width
  FACE_HALF_T: 0.022,     // face (front) to centre plane
  BACK_HALF_T: 0.034,     // spine (back) to centre plane — the blade is thicker behind
  GRIP_FROM_TOP: 0.11,    // the "grip point" between the hands, used as the bat's origin
  SWEET_FROM_TOE: 0.17,
  MASS: 1.2,
});

// Positions along the bat axis measured from the grip point (+ towards the toe).
export const BAT_AXIS = Object.freeze({
  top: -BAT.GRIP_FROM_TOP,
  bladeStart: BAT.HANDLE - BAT.GRIP_FROM_TOP,
  toe: BAT.LENGTH - BAT.GRIP_FROM_TOP,
  sweet: BAT.LENGTH - BAT.GRIP_FROM_TOP - BAT.SWEET_FROM_TOE,
  topHand: -0.045,
  bottomHand: 0.075,
});

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const len = (a) => Math.hypot(a.x, a.y, a.z);
const norm = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const V = { dot, sub, add, mul, len, norm, clamp };

/**
 * Sphere vs oriented box. box = {c, u:[ax0, ax1, ax2] unit axes, h:[h0,h1,h2] half-extents}.
 * Returns null or {point, normal (box → sphere), depth, local:[l0,l1,l2]} (local = closest point in box coords).
 */
export function sphereOBB(p, r, box) {
  const d = sub(p, box.c);
  const local = [0, 0, 0];
  let q = { ...box.c };
  for (let i = 0; i < 3; i++) {
    const di = clamp(dot(d, box.u[i]), -box.h[i], box.h[i]);
    local[i] = di;
    q = add(q, mul(box.u[i], di));
  }
  const diff = sub(p, q);
  const dist = len(diff);
  if (dist > r) return null;
  let normal;
  if (dist > 1e-9) normal = mul(diff, 1 / dist);
  else {
    // centre inside the box: push out along the axis of least penetration
    let best = 0, bestPen = Infinity, sgn = 1;
    for (let i = 0; i < 3; i++) {
      const di = dot(d, box.u[i]);
      const pen = box.h[i] - Math.abs(di);
      if (pen < bestPen) { bestPen = pen; best = i; sgn = di >= 0 ? 1 : -1; }
    }
    normal = mul(box.u[best], sgn);
  }
  return { point: q, normal, depth: r - dist, local };
}

/** Closest point on segment ab to p, and its parameter. */
export function closestOnSegment(p, a, b) {
  const ab = sub(b, a);
  const t = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1), 0, 1);
  return { q: add(a, mul(ab, t)), t };
}

/** Sphere vs capsule (segment a–b, radius rc). */
export function sphereCapsule(p, r, a, b, rc) {
  const { q, t } = closestOnSegment(p, a, b);
  const diff = sub(p, q);
  const dist = len(diff);
  if (dist > r + rc) return null;
  return { point: add(q, mul(norm(diff), rc)), normal: dist > 1e-9 ? mul(diff, 1 / dist) : { x: 0, y: 1, z: 0 }, depth: r + rc - dist, t };
}

/** Sphere vs vertical cylinder (stump) standing on y = 0. */
export function sphereStump(p, r, sx, sz, rs, h) {
  if (p.y - r > h) return false;
  const dx = p.x - sx, dz = p.z - sz;
  return dx * dx + dz * dz <= (r + rs) * (r + rs);
}

/**
 * Bat blade as a box in world space from the bat pose.
 * pose = {g: grip point, a: unit axis towards toe, n: unit face normal (hitting side)}
 */
export function bladeBox(pose) {
  const w = norm({ x: pose.a.y * pose.n.z - pose.a.z * pose.n.y, y: pose.a.z * pose.n.x - pose.a.x * pose.n.z, z: pose.a.x * pose.n.y - pose.a.y * pose.n.x });
  const mid = (BAT_AXIS.bladeStart + BAT_AXIS.toe) / 2;
  const half = (BAT_AXIS.toe - BAT_AXIS.bladeStart) / 2;
  const tOff = (BAT.FACE_HALF_T - BAT.BACK_HALF_T) / 2; // shift so the face is at +FACE_HALF_T
  const ht = (BAT.FACE_HALF_T + BAT.BACK_HALF_T) / 2;
  return {
    c: add(add(pose.g, mul(pose.a, mid)), mul(pose.n, tOff)),
    u: [pose.a, w, pose.n],
    h: [half, BAT.BLADE_W / 2, ht],
  };
}

export function batPoint(pose, along) { return add(pose.g, mul(pose.a, along)); }

/**
 * Resolve a bat–ball impact.
 * ball: {x,y,z,vx,vy,vz}; contact: sphereOBB result against bladeBox(pose);
 * batVel: velocity of the bat at the contact point; opts.soft (0..1) = soft hands (defence).
 * Returns the new ball velocity and contact diagnostics.
 */
export function resolveBatImpact(ball, pose, contact, batVel, opts = {}) {
  const n = contact.normal;
  const along = contact.local[0] + (BAT_AXIS.bladeStart + BAT_AXIS.toe) / 2; // from grip
  const fromSweet = along - BAT_AXIS.sweet;
  const lateral = contact.local[1];
  const faceHit = dot(n, pose.n) > 0.55;           // struck the face
  const backHit = dot(n, pose.n) < -0.55;          // struck the back of the blade
  const edge = !faceHit && !backHit;
  const edgeness = Math.min(1, Math.abs(lateral) / (BAT.BLADE_W / 2));

  // Coefficient of restitution falls away from the sweet spot (and on the edges).
  let e = 0.52 * (1 - 0.65 * Math.min(1, (fromSweet / 0.32) ** 2));
  if (edge) e *= 0.55; else if (edgeness > 0.75) e *= 0.8;
  // Effective bat mass at the impact point (largest near the centre of percussion).
  let mEff = 0.95 / (1 + (fromSweet / 0.2) ** 2);
  if (along < BAT_AXIS.bladeStart) { mEff = 0.25; e = 0.2; }     // handle / glove
  const soft = clamp(opts.soft || 0, 0, 1);
  e *= 1 - 0.75 * soft; mEff *= 1 - 0.7 * soft;
  e = Math.max(0.05, e);

  const vb = { x: ball.vx, y: ball.vy, z: ball.vz };
  const vrel = sub(vb, batVel);
  const vn = dot(vrel, n);
  if (vn >= 0) return null; // separating already
  const ratio = mEff / (BALL_M + mEff);
  const jn = -(1 + e) * vn * ratio;               // normal velocity change of the ball
  let out = add(vb, mul(n, jn));
  // Tangential friction (Coulomb, μ = 0.3), limited to stopping the sliding.
  const vt = sub(vrel, mul(n, vn));
  const vtl = len(vt);
  if (vtl > 1e-6) {
    const dvt = Math.min(vtl, 0.3 * Math.abs(jn)) * ratio;
    out = sub(out, mul(vt, dvt / vtl));
  }
  // A face hit near the edge squirts slightly towards that edge.
  if (faceHit && edgeness > 0.6) {
    const w = norm({ x: pose.a.y * pose.n.z - pose.a.z * pose.n.y, y: pose.a.z * pose.n.x - pose.a.x * pose.n.z, z: pose.a.x * pose.n.y - pose.a.y * pose.n.x });
    out = add(out, mul(w, Math.sign(lateral) * (edgeness - 0.6) * 6));
  }
  const speedIn = len(vb), speedOut = len(out);
  const quality = edge ? 0.1 : clamp((1 - Math.abs(fromSweet) / 0.3) * (1 - 0.6 * Math.max(0, edgeness - 0.5)), 0, 1);
  return {
    v: out, e, mEff, along, fromSweet, lateral, edge, faceHit, backHit, quality,
    batSpeed: len(batVel), speedIn, speedOut,
    region: along < BAT_AXIS.bladeStart ? 'handle' : edge ? 'edge' : Math.abs(fromSweet) < 0.07 ? 'middle'
      : fromSweet > 0 ? 'toe' : 'shoulder',
  };
}
const BALL_M = 0.16;
