// Ball flight physics: gravity, quadratic air drag, conventional swing, Magnus drift,
// seam movement and spin off the pitch. Pure JS (no DOM) so it runs in Node tests.
//
// World frame (metres): origin = base of the batter's middle stump, y up,
// +z runs from the bowler's end towards the batter (bowler's stumps at z = -20.12),
// +x is the OFF side of a right-handed batter.

export const PITCH = Object.freeze({
  LENGTH: 20.12,
  HALF_WIDTH: 1.525,
  POPPING: 1.22,            // popping crease distance in front of the stumps
  STUMP_H: 0.711,
  STUMP_R: 0.019,
  STUMP_X: [-0.0953, 0, 0.0953],
  WIDE_X: 0.89,             // wide guideline (ODI): beyond this off-side line → wide
  CENTRE_Z: -10.06,
  BOUNDARY_R: 68,
});

export const BALL = Object.freeze({
  R: 0.036,
  MASS: 0.16,
  // k = ½ ρ Cd A / m  (ρ 1.2, Cd 0.42, A = π r²)
  DRAG_K: 0.5 * 1.2 * 0.42 * Math.PI * 0.036 * 0.036 / 0.16,
  G: 9.81,
});

export const STEP = 1 / 1000;  // physics substep (s)

/** Pitch surface model. Restitution varies slightly by difficulty (harder = bouncier). */
export const SURFACE = {
  pitch: { e: 0.52, keep: 0.95 },        // vertical restitution, horizontal speed kept
  outfield: { e: 0.36, keep: 0.72, roll: 1.4 }, // roll = rolling deceleration (m/s²)
};

/** Pitch types change real physics: bounce, seam and spin response, outfield speed. */
export const PITCHES = Object.freeze({
  balanced: { label: 'Balanced', e: 0.52, keep: 0.95, seam: 1.0, spin: 1.0, roll: 1.4 },
  green: { label: 'Green', e: 0.5, keep: 0.94, seam: 1.7, spin: 0.7, roll: 1.8 },
  dry: { label: 'Dry', e: 0.5, keep: 0.94, seam: 0.8, spin: 1.45, roll: 1.2 },
  hard: { label: 'Hard & bouncy', e: 0.6, keep: 0.96, seam: 1.0, spin: 0.9, roll: 1.1 },
  dusty: { label: 'Dusty', e: 0.46, keep: 0.92, seam: 0.7, spin: 1.9, roll: 1.3 },
});
export const CONDITIONS = { pitch: 'balanced', windX: 0, wear: 0 };
/** windX: crosswind (m/s² lateral on the ball in the air), wear: 0 (new) .. 1 (old ball, less swing). */
export function setConditions({ pitch = 'balanced', windX = 0, wear = 0 } = {}) {
  const p = PITCHES[pitch] || PITCHES.balanced;
  CONDITIONS.pitch = pitch; CONDITIONS.windX = windX; CONDITIONS.wear = Math.max(0, Math.min(1, wear));
  SURFACE.pitch = { e: p.e, keep: p.keep };
  SURFACE.outfield = { e: 0.36, keep: 0.72, roll: p.roll };
  return p;
}

export function makeBall(p, v, opts = {}) {
  return {
    x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z,
    swing: opts.swing || 0,     // lateral acceleration (m/s²) at release speed, air only
    spin: opts.spin || 0,       // signed revs/s about the ball's travel axis component that turns it (+ → towards off)
    seam: opts.seam || 0,       // lateral speed change at the first bounce (m/s)
    drift: opts.drift || 0,     // Magnus drift (m/s²) from spin, air only
    v0: Math.hypot(v.x, v.y, v.z),
    t: 0, bounces: 0, firstBounce: null, onPitch: true, rolling: false,
  };
}

const speedOf = (b) => Math.hypot(b.vx, b.vy, b.vz);

/** One substep. Returns 'bounce' if the ball hit the ground this step. */
export function stepBall(b, h = STEP, surface) {
  const s = speedOf(b);
  const k = BALL.DRAG_K * s;
  let ax = -k * b.vx, ay = -k * b.vy - BALL.G, az = -k * b.vz;
  if (b.bounces === 0) {
    const sc = (s / (b.v0 || 1)) ** 2;
    ax += (b.swing * (1 - 0.6 * CONDITIONS.wear) + b.drift) * sc;
  }
  if (b.y > 0.5) ax += CONDITIONS.windX * 0.15;
  const px = b.x, py = b.y, pz = b.z;
  b.vx += ax * h; b.vy += ay * h; b.vz += az * h;
  b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
  b.t += h;

  if (b.y < BALL.R) {
    const onPitch = Math.abs(b.x) < PITCH.HALF_WIDTH + 0.3 && b.z > -PITCH.LENGTH - 2 && b.z < 2;
    const surf = surface || (onPitch ? SURFACE.pitch : SURFACE.outfield);
    if (b.vy < -0.6) {
      const yBelow = b.y; // pre-reflection height, used to interpolate the touchdown
      b.y = BALL.R + (BALL.R - b.y) * surf.e;
      b.vy = -b.vy * surf.e;
      b.vx *= surf.keep; b.vz *= surf.keep;
      if (b.bounces === 0) {
        // Interpolate the exact touchdown inside the substep (keeps the solver smooth).
        const f = py > BALL.R ? (py - BALL.R) / (py - yBelow) : 0;
        b.firstBounce = { x: px + (b.x - px) * f, z: pz + (b.z - pz) * f, t: b.t - h * (1 - f) };
        // Seam / spin act at the first bounce. Spin grips more at lower speeds.
        const pc = PITCHES[CONDITIONS.pitch] || PITCHES.balanced;
        b.vx += b.seam * pc.seam + b.spin * 0.055 * pc.spin;
        // Over-spin dips and kicks, back-spin skids — approximated by spin magnitude.
        b.vy *= 1 + Math.min(0.12, Math.abs(b.spin) * 0.004);
      }
      b.bounces++;
      return 'bounce';
    }
    // Rolling along the ground.
    b.y = BALL.R; b.vy = 0; b.rolling = true;
    const hs = Math.hypot(b.vx, b.vz);
    if (hs > 0) {
      const dec = Math.min(hs, (surf.roll || 1.4) * h);
      b.vx -= (b.vx / hs) * dec; b.vz -= (b.vz / hs) * dec;
    }
  }
  return null;
}

export function cloneBall(b) { return Object.assign({}, b, { firstBounce: b.firstBounce && { ...b.firstBounce } }); }

/** Simulate a copy until it crosses plane z = zPlane. Returns {t,x,y,z,vx,vy,vz,bounced} or null. */
export function predictAtZ(ball, zPlane, maxT = 3, opts = {}) {
  const b = cloneBall(ball);
  if (opts.ignoreSeam) { b.seam = 0; }
  if (opts.ignoreSpin) { b.spin = 0; }
  const limit = b.t + maxT;
  while (b.t < limit) {
    const pz = b.z, px = b.x, py = b.y, pt = b.t;
    stepBall(b);
    if (pz < zPlane && b.z >= zPlane) {
      const f = (zPlane - pz) / (b.z - pz);
      return {
        t: pt + (b.t - pt) * f, x: px + (b.x - px) * f, y: py + (b.y - py) * f, z: zPlane,
        vx: b.vx, vy: b.vy, vz: b.vz, bounced: b.bounces > 0, firstBounce: b.firstBounce,
      };
    }
  }
  return null;
}

/** Simulate until first bounce; returns {x,z,t} or null. */
export function predictBounce(ball, maxT = 3) {
  const b = cloneBall(ball);
  const limit = b.t + maxT;
  while (b.t < limit) { if (stepBall(b) === 'bounce') return b.firstBounce; if (b.z > 3) return null; }
  return null;
}

/**
 * Solve launch direction so a ball released at `rel` with speed `speed` (m/s)
 * pitches at (bx, bz) under gravity, drag and swing. Newton iteration on elevation/azimuth.
 */
export function solveDelivery(rel, speed, bx, bz, movement = {}) {
  let el = Math.atan2(-(rel.y - 0.0), Math.abs(bz - rel.z)) * 0.5; // initial guess: aim below horizontal
  let az = Math.atan2(bx - rel.x, bz - rel.z);
  const land = (e, a) => {
    const v = { x: speed * Math.cos(e) * Math.sin(a), y: speed * Math.sin(e), z: speed * Math.cos(e) * Math.cos(a) };
    const b = makeBall(rel, v, movement);
    return predictBounce(b);
  };
  for (let i = 0; i < 12; i++) {
    const p = land(el, az);
    if (!p) { el += 0.05; continue; }
    const ex = bx - p.x, ez = bz - p.z;
    if (Math.abs(ex) < 0.002 && Math.abs(ez) < 0.002) break;
    const d = 1e-4;
    const pe = land(el + d, az), pa = land(el, az + d);
    if (!pe || !pa) { el += 0.01; continue; }
    // Jacobian of (x,z) w.r.t. (el, az)
    const j11 = (pe.x - p.x) / d, j12 = (pa.x - p.x) / d;
    const j21 = (pe.z - p.z) / d, j22 = (pa.z - p.z) / d;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-9) break;
    el += (j22 * ex - j12 * ez) / det;
    az += (-j21 * ex + j11 * ez) / det;
  }
  return { x: speed * Math.cos(el) * Math.sin(az), y: speed * Math.sin(el), z: speed * Math.cos(el) * Math.cos(az) };
}

// ------------------------------------------------------------------ deliveries
export const LENGTHS = Object.freeze({
  // distance of the bounce from the batter's stumps (m)
  yorker: [0.9, 1.9], full: [2.2, 4.2], good: [4.6, 7.0], short: [7.4, 9.4], bouncer: [9.6, 11.8],
});

export const BOWLERS = Object.freeze({
  pace: { kind: 'pace', releaseY: 2.18, releaseX: -0.32, releaseZ: -18.55 },
  spin: { kind: 'spin', releaseY: 1.98, releaseX: -0.28, releaseZ: -18.75 },
});

export const DIFFICULTY = Object.freeze({
  easy: {
    key: 'easy', label: 'Easy', pace: [108, 122], spin: [74, 84], swing: 0.7, seam: 0.25, turn: 4,
    reaction: 0.05, aimError: 0.0, wideChance: 0.03, spinOvers: 0.35,
    lengths: { yorker: 0.06, full: 0.36, good: 0.38, short: 0.15, bouncer: 0.05 },
  },
  medium: {
    key: 'medium', label: 'Medium', pace: [124, 138], spin: [80, 90], swing: 1.4, seam: 0.45, turn: 7,
    reaction: 0.11, aimError: 0.012, wideChance: 0.04, spinOvers: 0.35,
    lengths: { yorker: 0.1, full: 0.28, good: 0.36, short: 0.16, bouncer: 0.1 },
  },
  expert: {
    key: 'expert', label: 'Expert', pace: [140, 155], spin: [88, 97], swing: 2.6, seam: 0.85, turn: 12,
    reaction: 0.19, aimError: 0.03, wideChance: 0.035, spinOvers: 0.35,
    lengths: { yorker: 0.17, full: 0.22, good: 0.33, short: 0.14, bouncer: 0.14 },
  },
  hard: {
    key: 'hard', label: 'Hard', pace: [136, 150], spin: [84, 95], swing: 2.2, seam: 0.7, turn: 10,
    reaction: 0.16, aimError: 0.022, wideChance: 0.05, spinOvers: 0.35,
    lengths: { yorker: 0.15, full: 0.24, good: 0.32, short: 0.15, bouncer: 0.14 },
  },
});

export function createRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
function pick(weights, r) {
  const ks = Object.keys(weights); const tot = ks.reduce((s, k) => s + weights[k], 0);
  let acc = 0; for (const k of ks) { acc += weights[k] / tot; if (r < acc) return k; }
  return ks[ks.length - 1];
}

/**
 * Plan a delivery. Returns plain data; createDeliveryBall() turns it into a ball given the
 * actual release point (taken from the bowler's hand bone so ball and arm always match).
 */
export function planDelivery(diffKey, bowlerKind, rng, o = {}) {
  const d = DIFFICULTY[diffKey];
  if (!d) throw new Error('unknown difficulty ' + diffKey);
  const spin = bowlerKind === 'spin';
  const lengthType = o.lengthType || (spin ? pick({ full: 0.45, good: 0.45, short: 0.1 }, rng()) : pick(d.lengths, rng()));
  const [l0, l1] = LENGTHS[lengthType];
  const bz = -(o.bounceDist != null ? o.bounceDist : lerp(l0, l1, rng()));
  const wide = o.wide != null ? o.wide : rng() < d.wideChance;
  // Line = where the ball passes the batter (x at the popping crease), not where it pitches.
  const lineX = o.lineX != null ? o.lineX : wide ? lerp(1.0, 1.4, rng()) : lerp(-0.2, 0.42, rng());
  const range = spin ? d.spin : d.pace;
  const kmh = o.kmh != null ? o.kmh : lerp(range[0], range[1], rng());
  const sgn = () => (rng() < 0.5 ? -1 : 1);
  const movement = spin
    ? { spin: o.spin != null ? o.spin : sgn() * lerp(0.4, 1, rng()) * d.turn * 3.2, drift: 0, swing: 0, seam: 0 }
    : { swing: o.swing != null ? o.swing : sgn() * rng() * d.swing, seam: o.seam != null ? o.seam : sgn() * rng() * d.seam, spin: 0, drift: 0 };
  if (spin) movement.drift = -Math.sign(movement.spin) * 0.25;
  return { diffKey, bowlerKind, lengthType, lineX, bounceX: o.bounceX != null ? o.bounceX : lineX, bounceZ: bz, kmh, wide, ...movement };
}

export function createDeliveryBall(plan, release) {
  const speed = plan.kmh / 3.6;
  const mv = { swing: plan.swing, drift: plan.drift, seam: plan.seam, spin: plan.spin };
  let bx = plan.bounceX, ball = null;
  // Adjust the pitching point so the ball passes the crease on the planned line
  // (movement off the pitch included, as a bowler aims for the batter's line).
  for (let i = 0; i < 6; i++) {
    const v = solveDelivery(release, speed, bx, plan.bounceZ, { swing: plan.swing, drift: plan.drift });
    ball = makeBall(release, v, mv);
    if (plan.lineX == null) break;
    const at = predictAtZ(ball, -PITCH.POPPING);
    if (!at) break;
    const err = plan.lineX - at.x;
    if (Math.abs(err) < 0.005) break;
    // Pitching point moves the crease line by ~ (release→crease)/(release→bounce).
    bx += err * (plan.bounceZ - release.z) / (-PITCH.POPPING - release.z);
  }
  ball.plan = plan;
  return ball;
}
