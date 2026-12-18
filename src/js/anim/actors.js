// Procedural animation for bowlers, fielders, keepers, umpires and runners.
// Footstep planner: each foot is planted in world space and only moves while it is in the air,
// so locomotion never slides. All poses are produced in world coordinates (rig root at origin).
const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;

/** yaw (deg) convention: forward = (sin ψ, cos ψ). */
const fwdOf = (yaw) => [Math.sin(yaw * D2R), Math.cos(yaw * D2R)];
const rightOf = (yaw) => [-Math.cos(yaw * D2R), Math.sin(yaw * D2R)]; // character's right (−left)

export class Walker {
  constructor(x, z, yaw, scale = 1) {
    this.s = scale;
    const r = rightOf(yaw);
    this.feet = {
      L: { x: x - r[0] * 0.11, z: z - r[1] * 0.11, yaw, lift: 0, from: null, to: null, t0: 0 },
      R: { x: x + r[0] * 0.11, z: z + r[1] * 0.11, yaw, lift: 0, from: null, to: null, t0: 0 },
    };
    this.swing = null; this.next = 'L'; this.phase = 0; this.bob = 0;
  }
  /** Advance; pos/vel in world, yaw = facing. Returns the speed actually used. */
  update(now, pos, vel, yaw) {
    const sp = Math.hypot(vel[0], vel[1]);
    const stepDur = clamp(0.42 - sp * 0.028, 0.19, 0.42);
    const f = this.swing && this.feet[this.swing];
    if (f && f.to) {
      const u = (now - f.t0) / f.dur;
      if (u >= 1) { f.x = f.to.x; f.z = f.to.z; f.yaw = f.to.yaw; f.lift = 0; f.to = null; this.swing = null; }
      else {
        const e = smooth(u);
        f.x = lerp(f.from.x, f.to.x, e); f.z = lerp(f.from.z, f.to.z, e); f.yaw = lerp(f.from.yaw, f.to.yaw, e);
        f.lift = Math.sin(Math.PI * u) * (0.05 + sp * 0.022);
      }
    }
    if (!this.swing) {
      // Decide whether a step is needed: moving, or feet far from where they should be.
      const r = rightOf(yaw);
      const side = this.next === 'L' ? -1 : 1;
      const lead = sp > 0.15 ? 0.5 : 0;
      const tx = pos[0] + vel[0] * stepDur * (0.6 + lead) + r[0] * 0.11 * side * this.s;
      const tz = pos[1] + vel[1] * stepDur * (0.6 + lead) + r[1] * 0.11 * side * this.s;
      const ft = this.feet[this.next];
      const err = Math.hypot(ft.x - tx, ft.z - tz) + Math.abs(((ft.yaw - yaw + 540) % 360) - 180) * 0.004;
      if (sp > 0.15 || err > 0.12) {
        ft.from = { x: ft.x, z: ft.z, yaw: ft.yaw }; ft.to = { x: tx, z: tz, yaw }; ft.t0 = now; ft.dur = stepDur;
        this.swing = this.next; this.next = this.next === 'L' ? 'R' : 'L';
      }
    }
    this.speed = sp;
    return sp;
  }
  /** Gait phase 0..1 of the current swing (0 if standing). */
  get swingU() { const f = this.swing && this.feet[this.swing]; return f && f.to ? clamp((this._now - f.t0) / f.dur, 0, 1) : 0; }
  feetPose() {
    const o = {};
    for (const s of ['L', 'R']) { const f = this.feet[s]; o[s] = { x: f.x, z: f.z, yaw: f.yaw, heel: f.lift > 0.01 ? 18 : 0, lift: f.lift }; }
    return o;
  }
}

/** Shoulder-relative point in world for free arms. */
function armPoint(pos, yaw, h, side, fwd, up, out) {
  const f = fwdOf(yaw), r = rightOf(yaw);
  const sx = side === 'L' ? -0.19 : 0.19;
  return [pos[0] + r[0] * (sx + out * (side === 'L' ? -1 : 1)) + f[0] * fwd, h + up, pos[1] + r[1] * (sx + out * (side === 'L' ? -1 : 1)) + f[1] * fwd];
}

/**
 * Generic body pose for a moving/standing person.
 * a = {pos:[x,z], yaw, walker, crouch (0..1), lean, arms: 'swing'|'ready'|'keeper'|'up'|'umpire'|{L,R world points},
 *      look: [x,y,z], scale}
 */
export function bodyPose(a) {
  const s = a.scale || 1;
  const sp = a.walker ? a.walker.speed || 0 : 0;
  const crouch = a.crouch || 0;
  const feet = a.walker ? a.walker.feetPose() : { L: { x: a.pos[0], z: a.pos[1], yaw: a.yaw, heel: 0, lift: 0 }, R: { x: a.pos[0], z: a.pos[1], yaw: a.yaw, heel: 0, lift: 0 } };
  const mx = (feet.L.x + feet.R.x) / 2, mz = (feet.L.z + feet.R.z) / 2;
  const f = fwdOf(a.yaw);
  // Pelvis sits between the feet (shifted slightly forward when running), lower when crouching/running.
  const bob = sp > 0.3 ? -Math.abs(Math.sin((a.now || 0) * Math.PI / Math.max(0.2, 0.42 - sp * 0.028))) * 0.03 : 0;
  const hy = (0.95 - crouch * 0.42 - Math.min(0.08, sp * 0.012)) * s + bob;
  const px = lerp(mx, a.pos[0], 0.5) - f[0] * crouch * 0.08 + f[0] * Math.min(0.12, sp * 0.015);
  const pz = lerp(mz, a.pos[1], 0.5) - f[1] * crouch * 0.08 + f[1] * Math.min(0.12, sp * 0.015);
  const pitch = (a.lean != null ? a.lean : Math.min(14, sp * 2)) + crouch * 30;
  const pose = {
    pelvis: { p: [px, hy, pz], yaw: a.yaw, pitch, roll: 0 },
    chest: { yaw: a.chestYaw || 0, pitch: crouch * 18 + (a.chestPitch || 0), roll: 0 },
    feet, elbows: { L: [-0.3, -0.5, -0.8], R: [0.3, -0.5, -0.8] }, look: a.look || null, lookWeight: a.look ? 0.9 : 0,
  };
  // Knees out when crouching (keeper, fielder ready).
  if (crouch > 0.3) { pose.feet.L.kneePole = [rightOf(a.yaw)[0] * -0.6 + f[0], 0, rightOf(a.yaw)[1] * -0.6 + f[1]]; pose.feet.R.kneePole = [rightOf(a.yaw)[0] * 0.6 + f[0], 0, rightOf(a.yaw)[1] * 0.6 + f[1]]; }
  const H = hy + 0.5 * s; // approximate shoulder height
  const P = [px, pz];
  if (a.arms && typeof a.arms === 'object') pose.arms = a.arms;
  else if (a.arms === 'swing') {
    const ph = Math.sin((a.now || 0) * Math.PI / Math.max(0.2, 0.42 - sp * 0.028));
    const amp = Math.min(0.35, 0.08 + sp * 0.04);
    pose.arms = { L: armPoint(P, a.yaw, H - 0.48 + Math.abs(ph) * amp * 0.3, 'L', ph * amp, 0, 0.06), R: armPoint(P, a.yaw, H - 0.48 + Math.abs(ph) * amp * 0.3, 'R', -ph * amp, 0, 0.06) };
    pose.elbows = { L: [-f[0] * 0.8, -0.4, -f[1] * 0.8], R: [-f[0] * 0.8, -0.4, -f[1] * 0.8] };
  } else if (a.arms === 'ready') {
    pose.arms = { L: armPoint(P, a.yaw, H - 0.62, 'L', 0.32, 0, -0.05), R: armPoint(P, a.yaw, H - 0.62, 'R', 0.32, 0, -0.05) };
  } else if (a.arms === 'keeper') {
    pose.arms = { L: armPoint(P, a.yaw, H - 0.5, 'L', 0.36, 0, -0.1), R: armPoint(P, a.yaw, H - 0.5, 'R', 0.36, 0, -0.1) };
  } else if (a.arms === 'umpire') {
    pose.arms = { L: armPoint(P, a.yaw, H - 0.45, 'L', 0.12, 0, 0.05), R: armPoint(P, a.yaw, H - 0.45, 'R', 0.12, 0, 0.05) };
  } else if (a.arms === 'signalOut') {
    pose.arms = { L: armPoint(P, a.yaw, H - 0.5, 'L', 0.05, 0, 0.08), R: armPoint(P, a.yaw, H + 0.52, 'R', 0.15, 0, -0.06) };
  } else if (a.arms === 'signalFour') {
    const w = Math.sin((a.now || 0) * 8) * 0.25;
    pose.arms = { L: armPoint(P, a.yaw, H - 0.5, 'L', 0.05, 0, 0.08), R: armPoint(P, a.yaw, H - 0.05, 'R', 0.35 + w, 0, 0.35) };
  } else if (a.arms === 'signalSix') {
    pose.arms = { L: armPoint(P, a.yaw, H + 0.5, 'L', 0.1, 0, 0.05), R: armPoint(P, a.yaw, H + 0.5, 'R', 0.1, 0, 0.05) };
  } else if (a.arms === 'signalWide') {
    pose.arms = { L: armPoint(P, a.yaw, H, 'L', 0.0, 0, 0.55), R: armPoint(P, a.yaw, H, 'R', 0.0, 0, 0.55) };
  } else {
    pose.arms = { L: armPoint(P, a.yaw, H - 0.55, 'L', 0.05, 0, 0.06), R: armPoint(P, a.yaw, H - 0.55, 'R', 0.05, 0, 0.06) };
  }
  return pose;
}

/**
 * Bowling action (right-arm over). t = seconds relative to ball release (t = 0).
 * runFrom/stride geometry in world; returns {pose, phase} for t in [-runTime, +0.9].
 * Feet: back foot lands at t = -0.28 at (bx, -19.95), front foot at t = -0.07 at (fx, frontZ).
 */
export function bowlingPose(t, o) {
  const s = o.scale || 1, spin = o.kind === 'spin';
  const speed = spin ? 4.2 : 6.6;
  const lefty = !!o.lefty;
  const m = lefty ? -1 : 1;                  // mirror x for left-arm bowlers
  const bx = -0.42 * m, frontZ = o.frontZ != null ? o.frontZ : -19.02;
  const tBack = spin ? -0.3 : -0.28, tFront = spin ? -0.1 : -0.07, tJump = spin ? -0.5 : -0.55;
  const runStartZ = frontZ - 1.2 - speed * (o.runTime - Math.abs(tJump));
  let pos, yaw = 0, pelvisY = 0.95 * s, chestYaw = 0, chestPitch = 0, roll = 0;
  let feet;
  const sideOn = -90 * m;
  if (t < tJump) {
    // Run-up: delegate feet to the walker supplied by the caller.
    const z = runStartZ + speed * (t + o.runTime);
    pos = [bx * 0.6, Math.min(z, frontZ - 1.6)];
    o.walker.update(o.now, pos, [0, speed], 0);
    feet = o.walker.feetPose();
    pelvisY = (0.93 - Math.min(0.08, speed * 0.012)) * s;
    return { pose: withArms(bodyPose({ pos, yaw: 0, walker: o.walker, now: o.now, scale: s, arms: 'swing', look: [0, 1, 0] }), t, o, m), phase: 'runup' };
  }
  // Delivery stride: the jump (both feet up), back foot plant, front foot plant, follow-through.
  const zJ = frontZ - 1.75, zB = frontZ - 1.0;
  const lastL = o.walker.feet.L, lastR = o.walker.feet.R;
  const backFoot = { x: bx, z: zB, yaw: sideOn * 0.85 };
  const frontFoot = { x: bx + 0.18 * m, z: frontZ, yaw: 15 * m };
  const u = (a, b) => smooth((t - a) / (b - a));
  feet = {
    // right (back) foot: in the air during the bound, lands at tBack, stays planted (heel lifts later)
    R: t < tBack
      ? { x: lerp(lastR.x, backFoot.x, u(tJump, tBack)), z: lerp(lastR.z, backFoot.z, u(tJump, tBack)), yaw: lerp(0, backFoot.yaw, u(tJump, tBack)), lift: Math.sin(Math.PI * clamp((t - tJump) / (tBack - tJump), 0, 1)) * 0.28, heel: 0 }
      : { ...backFoot, lift: t > 0.12 ? Math.sin(Math.PI * clamp((t - 0.12) / 0.3, 0, 1)) * 0.12 : 0, heel: t > -0.02 ? 50 : 0 },
    L: t < tFront
      ? { x: lerp(lastL.x, frontFoot.x, u(tJump, tFront)), z: lerp(lastL.z, frontFoot.z, u(tJump, tFront)), yaw: lerp(0, frontFoot.yaw, u(tJump, tFront)), lift: Math.sin(Math.PI * clamp((t - tJump) / (tFront - tJump), 0, 1)) * 0.32, heel: 0 }
      : { ...frontFoot, lift: 0, heel: 0 },
  };
  if (lefty) { const tmp = feet.L; feet.L = feet.R; feet.R = tmp; }
  // After the delivery the bowler walks/runs off the pitch: once t > 0.35 the walker takes over.
  if (t > 0.42) {
    const p = [frontFoot.x + 0.7 * m * smooth((t - 0.42) / 0.6), frontZ + 1.5 * (1 - Math.exp(-(t - 0.42) * 1.5))];
    const v = [0.7 * m * 0.8 * Math.max(0, 1 - (t - 0.42)), 2.2 * Math.exp(-(t - 0.42) * 1.5)];
    o.walker.update(o.now, p, v, 15 * m);
    return { pose: bodyPose({ pos: p, yaw: 15 * m, walker: o.walker, now: o.now, scale: s, arms: 'swing', look: o.look }), phase: 'followthrough' };
  }
  // Keep the walker in sync with the planted feet for a seamless hand-off.
  for (const sd of ['L', 'R']) Object.assign(o.walker.feet[sd], { x: feet[sd].x, z: feet[sd].z, yaw: feet[sd].yaw, lift: 0, to: null });
  o.walker.swing = null;
  // Body: side-on at back-foot contact, rotates to face the batter through release, follows through.
  const rot = t < tBack ? lerp(0, sideOn * 0.9, u(tJump, tBack)) : t < 0 ? lerp(sideOn * 0.9, -5 * m, u(tBack, 0.0)) : lerp(-5 * m, 35 * m, u(0, 0.4));
  yaw = rot;
  const mx = (feet.L.x + feet.R.x) / 2, mz = (feet.L.z + feet.R.z) / 2;
  const jumpH = t < tBack ? Math.sin(Math.PI * clamp((t - tJump) / (tBack - tJump), 0, 1)) * 0.22 : 0;
  const drive = t > tFront ? smooth((t - tFront) / 0.25) : 0;
  pelvisY = (0.93 + jumpH - 0.08 * drive) * s;
  const pz = lerp(mz, feet.L.z + feet.R.z - mz, 0) + 0.15 * drive;
  chestYaw = t < 0 ? -20 * m * (1 - u(tBack, 0)) : 10 * m * u(0, 0.3);
  chestPitch = t < 0 ? -8 + 8 * u(tBack, 0) : 35 * u(0, 0.3);
  roll = t < 0 ? -12 * m * u(tBack, 0) : 0;
  const pose = {
    pelvis: { p: [mx, pelvisY, pz], yaw, pitch: 6 + 18 * drive, roll },
    chest: { yaw: chestYaw, pitch: chestPitch, roll: roll * 0.5 },
    feet, elbows: { L: [-0.3, -0.5, -0.8], R: [0.3, -0.5, -0.8] }, look: [0, 0.8, 0], lookWeight: 0.8,
  };
  return { pose: withArms(pose, t, o, m), phase: t < 0 ? 'delivery' : 'release' };
}

/** Bowling arm: vertical circle through the right shoulder plane; non-bowling arm pulls down. */
function withArms(pose, t, o, m) {
  const s = o.scale || 1, L = 0.56 * s;
  const tBack = o.kind === 'spin' ? -0.3 : -0.28;
  const p = pose.pelvis.p;
  const sh = [p[0] - 0.18 * m, p[1] + 0.52 * s, p[2]];       // bowling shoulder (approx, world)
  const shN = [p[0] + 0.18 * m, p[1] + 0.52 * s, p[2]];
  if (t < tBack - 0.25) return pose; // running: arms swing (already set)
  // α: 0 = arm hanging down, π/2 = behind, π = vertical, 3π/2 = in front.
  let alpha;
  if (t < tBack) alpha = lerp(0.3, 1.0, smooth((t - (tBack - 0.25)) / 0.25));
  else if (t < 0) alpha = lerp(1.0, Math.PI + 0.22, smooth((t - tBack) / -tBack) ** 1.2);
  else alpha = Math.PI + 0.22 + Math.min(1, t / 0.32) * (Math.PI * 0.85);
  const bowl = [sh[0] + 0.05 * m, sh[1] - Math.cos(alpha) * L, sh[2] - Math.sin(alpha) * L];
  // Non-bowling arm: raised towards the batter at back-foot contact, pulled down through release.
  const k = smooth((t - tBack) / -tBack);
  const front = t < 0 ? [shN[0] + 0.05 * m, shN[1] + lerp(0.45, -0.1, k) * s, shN[2] + lerp(0.35, 0.25, k) * s] : [shN[0] + 0.15 * m, shN[1] - 0.45 * s, shN[2] - 0.1];
  const bowlSide = m > 0 ? 'R' : 'L', other = m > 0 ? 'L' : 'R';
  pose.arms = { [bowlSide]: bowl, [other]: front };
  pose.elbows = { [bowlSide]: [m * 0.5, 0, -0.8], [other]: [-m * 0.5, -0.4, 0.6] };
  return pose;
}

/** Throw pose (0..1 progress): arm cocks back then whips through. target = [x,y,z]. */
export function throwArms(pos, yaw, h, u, side = 'R') {
  const f = fwdOf(yaw), r = rightOf(yaw), sx = side === 'R' ? 0.2 : -0.2;
  const back = [pos[0] + r[0] * (sx + 0.1) - f[0] * 0.45, h + 0.45, pos[1] + r[1] * (sx + 0.1) - f[1] * 0.45];
  const thr = [pos[0] + r[0] * sx + f[0] * 0.55, h + 0.1, pos[1] + r[1] * sx + f[1] * 0.55];
  const k = u < 0.55 ? smooth(u / 0.55) * 0 : smooth((u - 0.55) / 0.3);
  const hand = [lerp(back[0], thr[0], k), lerp(back[1], thr[1], k), lerp(back[2], thr[2], k)];
  const other = [pos[0] - r[0] * sx + f[0] * 0.35, h + 0.15, pos[1] - r[1] * sx + f[1] * 0.35];
  return side === 'R' ? { R: hand, L: other } : { L: hand, R: other };
}
