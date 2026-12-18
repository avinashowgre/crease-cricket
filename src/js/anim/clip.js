// Keyframe evaluation for pose clips.
// Body channels use cubic Hermite (Catmull-Rom tangents) for smooth velocities.
// Feet use Hermite with ZERO tangents at planted keys, so a planted foot never slides or overshoots.
import { STANCE, LEAD } from './shots.js';
import { Quaternion, Matrix4, Vector3 } from '../../vendor/three.core.js';

const _m = new Matrix4(), _q = new Quaternion();
/** Bat orientation as a quaternion (basis X = a×n, Y = a, Z = n). */
function batQuat(bat) {
  const a = new Vector3(...bat.a).normalize();
  const n = new Vector3(...bat.n); n.sub(a.clone().multiplyScalar(n.dot(a))).normalize();
  const w = new Vector3().crossVectors(a, n);
  return new Quaternion().setFromRotationMatrix(_m.makeBasis(w, a, n));
}

const hermite = (p0, p1, m0, m1, u, dt) => {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * dt * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * dt * m1;
};

function locate(keys, t) {
  if (t <= keys[0].t) return { i: 0, u: 0, clamp: true };
  const n = keys.length;
  if (t >= keys[n - 1].t) return { i: n - 2, u: 1, clamp: true };
  let i = 0;
  while (i < n - 2 && t > keys[i + 1].t) i++;
  return { i, u: (t - keys[i].t) / (keys[i + 1].t - keys[i].t) };
}

/** Evaluate a scalar channel getter over keys at time t. planted(i) → zero tangent at key i. */
function channel(keys, get, t, planted) {
  const { i, u } = locate(keys, t);
  const k0 = keys[i], k1 = keys[i + 1] || k0;
  const p0 = get(k0.pose), p1 = get(k1.pose);
  if (k1 === k0) return p0;
  const tan = (j) => {
    if (planted && planted(j)) return 0;
    const a = keys[Math.max(0, j - 1)], b = keys[Math.min(keys.length - 1, j + 1)];
    if (a === b || b.t === a.t) return 0;
    if (j === 0 || j === keys.length - 1) return 0;
    return (get(b.pose) - get(a.pose)) / (b.t - a.t);
  };
  return hermite(p0, p1, tan(i), tan(i + 1), u, k1.t - k0.t);
}

/** Unwrap angles so interpolation takes the short way round. */
function unwrapKeys(keys, path) {
  let prev = null;
  for (const k of keys) {
    let v = path.get(k.pose);
    if (prev != null) { while (v - prev > 180) v -= 360; while (v - prev < -180) v += 360; }
    path.set(k.pose, v); prev = v;
  }
}

/** Prepare a clip (copy keys and unwrap yaw channels). */
export function prepareClip(keys) {
  const ks = keys.map((k) => ({ t: k.t, pose: JSON.parse(JSON.stringify(k.pose)) }));
  unwrapKeys(ks, { get: (p) => p.pelvis.yaw, set: (p, v) => { p.pelvis.yaw = v; } });
  for (const s of ['L', 'R']) unwrapKeys(ks, { get: (p) => p.feet[s].yaw, set: (p, v) => { p.feet[s].yaw = v; } });
  return ks;
}

const VEC = (keys, t, get, n) => Array.from({ length: n }, (_, j) => channel(keys, (p) => get(p)[j], t));

export function evaluateKeys(keys, t) {
  const sc = (get) => channel(keys, get, t);
  const pose = {
    pelvis: { p: VEC(keys, t, (p) => p.pelvis.p, 3), yaw: sc((p) => p.pelvis.yaw), pitch: sc((p) => p.pelvis.pitch || 0), roll: sc((p) => p.pelvis.roll || 0) },
    chest: { yaw: sc((p) => p.chest.yaw || 0), pitch: sc((p) => p.chest.pitch || 0), roll: sc((p) => p.chest.roll || 0) },
    feet: {},
    elbows: { L: VEC(keys, t, (p) => p.elbows.L, 3), R: VEC(keys, t, (p) => p.elbows.R, 3) },
    soft: Math.max(0, sc((p) => p.soft || 0)),
  };
  for (const s of ['L', 'R']) {
    // A key is "planted" when the foot is on the ground and the same as a neighbouring key.
    const same = (a, b) => a && b && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6 && Math.abs(a.yaw - b.yaw) < 1e-6;
    const planted = (j) => {
      const f = keys[j].pose.feet[s];
      if ((f.lift || 0) > 0) return false;
      return true; // ground contact keys always have zero horizontal velocity (touch-down / take-off)
    };
    const g = (fn) => channel(keys, (p) => fn(p.feet[s]), t, planted);
    const lift = Math.max(0, channel(keys, (p) => p.feet[s].lift || 0, t));
    const heel = Math.max(0, channel(keys, (p) => p.feet[s].heel || 0, t));
    pose.feet[s] = { x: g((f) => f.x), z: g((f) => f.z), yaw: g((f) => f.yaw), heel, lift };
    void same;
  }
  if (keys[0].pose.bat) {
    const g = VEC(keys, t, (p) => p.bat.g, 3);
    // Orientation: slerp between neighbouring keys (shortest arc — never flips through zero).
    if (!keys._bq) {
      keys._bq = keys.map((k) => batQuat(k.pose.bat));
      for (let i = 1; i < keys._bq.length; i++) if (keys._bq[i].dot(keys._bq[i - 1]) < 0) { const q = keys._bq[i]; q.set(-q.x, -q.y, -q.z, -q.w); }
    }
    const { i, u } = locate(keys, t);
    _q.slerpQuaternions(keys._bq[i], keys._bq[Math.min(i + 1, keys.length - 1)], u);
    const a = new Vector3(0, 1, 0).applyQuaternion(_q), n = new Vector3(0, 0, 1).applyQuaternion(_q);
    pose.bat = { g, a: [a.x, a.y, a.z], n: [n.x, n.y, n.z] };
  }
  return pose;
}
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

/**
 * Specialise a shot for a delivery: shift the bat path towards the ball's predicted crossing point
 * (within the shot's reach), move the footwork towards the line, and apply power.
 * aim = {x, y} predicted ball position at the shot's contact plane, power = 0..1.
 * Returns {keys, contact (adapted sweet-spot contact point), reachable}.
 */
export function adaptShot(shot, aim, power = 0) {
  const keys = prepareClip(shot.keys);
  if (!shot.contact || !aim) return { keys, contact: null, reachable: true, delta: [0, 0, 0] };
  const C = shot.contact;
  const lim = shot.aimLimit;
  let dx = aim.x - C[0], dy = aim.y - C[1];
  const reachable = Math.abs(dx) <= lim.x && Math.abs(dy) <= lim.y;
  dx = Math.max(-lim.x, Math.min(lim.x, dx));
  dy = Math.max(-lim.y, Math.min(lim.y, dy));
  const pw = Math.max(0, Math.min(1, power));
  for (const k of keys) {
    const w = Math.exp(-((k.t / 0.16) ** 2));
    if (k.t > -LEAD + 1e-6) {
      const p = k.pose;
      if (p.bat) {
        // Power: lengthen the swing arc around the contact pose (more bat speed at contact).
        if (pw > 0 && k.t !== 0 && Math.abs(k.t) < 0.1) {
          const c0 = shot.keys.find((q) => q.t === 0).pose.bat.g;
          const s = 1 + 0.28 * pw;
          p.bat.g = p.bat.g.map((v, j) => c0[j] + (v - c0[j]) * s);
        }
        p.bat.g[0] += dx * w; p.bat.g[1] += dy * w;
      }
      const footW = k.t >= -0.07 ? 1 : 0.5;
      const leadFoot = shot.foot === 'front' ? 'L' : 'R';
      if (p.feet[leadFoot] && shot.family !== 'pull') p.feet[leadFoot].x += dx * 0.55 * footW;
      p.pelvis.p[0] += dx * 0.45 * (k.t >= -0.07 ? 1 : 0.5);
      p.pelvis.p[1] += Math.min(0, dy) * 0.35 * w;
    }
  }
  return { keys, contact: [C[0] + dx, C[1] + dy, C[2]], reachable, delta: [dx, dy, 0] };
}

/** Recovery clip from an end pose back to the stance, re-planting each foot with a step. */
export function recoveryKeys(from, to = STANCE) {
  const mid = JSON.parse(JSON.stringify(from));
  const half = (a, b) => a + (b - a) * 0.5;
  mid.pelvis.p = from.pelvis.p.map((v, i) => half(v, to.pelvis.p[i]));
  const fL = from.feet.L, fR = from.feet.R;
  const moveL = Math.hypot(fL.x - to.feet.L.x, fL.z - to.feet.L.z) > 0.02;
  const moveR = Math.hypot(fR.x - to.feet.R.x, fR.z - to.feet.R.z) > 0.02;
  const k1 = JSON.parse(JSON.stringify(mid));
  k1.feet.L = moveL ? { ...to.feet.L, x: half(fL.x, to.feet.L.x), z: half(fL.z, to.feet.L.z), lift: 0.06, heel: 0 } : { ...fL, heel: 0 };
  k1.feet.R = { ...fR, heel: Math.min(fR.heel || 0, 20), lift: 0 };
  const k2 = JSON.parse(JSON.stringify(mid));
  k2.feet.L = { ...to.feet.L };
  k2.feet.R = { ...fR, heel: 0, lift: 0 };
  const k3 = JSON.parse(JSON.stringify(to));
  k3.feet.L = { ...to.feet.L };
  k3.feet.R = moveR ? { ...to.feet.R, x: half(fR.x, to.feet.R.x), z: half(fR.z, to.feet.R.z), lift: 0.05 } : { ...to.feet.R };
  for (const k of [k1, k2, k3]) { k.bat = to.bat; k.elbows = to.elbows; }
  if (from.bat && to.bat) {
    const L = (x, y) => x.map((v, i) => v + (y[i] - v) * 0.4);
    k1.bat = { g: L(from.bat.g, to.bat.g), a: L(from.bat.a, to.bat.a), n: L(from.bat.n, to.bat.n) };
  }
  // keep the pelvis low enough while a foot is stepping
  const lowY = Math.min(from.pelvis.p[1], to.pelvis.p[1]) - 0.02;
  k1.pelvis.p[1] = Math.min(k1.pelvis.p[1], lowY); k2.pelvis.p[1] = Math.min(k2.pelvis.p[1], lowY + 0.01);
  return prepareClip([
    { t: 0, pose: from }, { t: 0.18, pose: k1 }, { t: 0.36, pose: k2 }, { t: 0.5, pose: k3 }, { t: 0.66, pose: to },
  ]);
}
