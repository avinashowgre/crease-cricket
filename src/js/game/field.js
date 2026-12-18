// Field placements and fielding decisions (prediction, interception, catching, throwing).
import { makeBall, stepBall, cloneBall, PITCH, BALL } from '../physics/ball.js';

const D2R = Math.PI / 180;
/** angle: 0 = straight (behind the bowler, -z), + = off side for a right-hander; r from the batter's stumps. */
export const FIELDS = {
  paceAttack: [['Slip', 152, 19], ['Gully', 120, 20], ['Point', 92, 26], ['Cover', 58, 30], ['Mid-off', 18, 28], ['Mid-on', -18, 28], ['Mid-wicket', -60, 31], ['Fine leg', -158, 58], ['Third man', 140, 58]],
  paceDefend: [['Point', 92, 26], ['Cover', 52, 30], ['Long-off', 14, 64], ['Mid-on', -20, 27], ['Deep mid-wicket', -58, 63], ['Square leg', -95, 30], ['Fine leg', -155, 58], ['Third man', 140, 58], ['Deep cover', 45, 64]],
  spin: [['Slip', 160, 10], ['Short leg', -100, 6], ['Point', 95, 25], ['Cover', 58, 28], ['Mid-off', 18, 28], ['Mid-on', -18, 28], ['Mid-wicket', -60, 30], ['Long-on', -22, 64], ['Deep square leg', -95, 63]],
};

export function fieldPositions(name, lefty) {
  return (FIELDS[name] || FIELDS.paceAttack).map(([n, ang, r]) => {
    const a = (lefty ? -ang : ang) * D2R;
    return { name: n, x: Math.sin(a) * r, z: -Math.cos(a) * r - 1.2 };
  });
}

/**
 * Predict the hit ball's path (with ground bounces and rolling) until it stops or crosses the rope.
 * Returns samples [{t, x, y, z, air (not yet bounced), out (beyond rope)}] every `dt` seconds.
 */
export function predictPath(ball, maxT = 9, dt = 0.04) {
  const b = cloneBall(ball);
  b.bounces = Math.max(b.bounces, 1); // no swing/seam after the bat
  const air0 = !ball.groundedAfterHit;
  let bounced = false;
  const out = [];
  let next = 0;
  for (let t = 0; t < maxT; t += 0.002) {
    if (t >= next) {
      const r = Math.hypot(b.x, b.z - PITCH.CENTRE_Z);
      out.push({ t, x: b.x, y: b.y, z: b.z, air: air0 && !bounced, beyond: r > PITCH.BOUNDARY_R, speed: Math.hypot(b.vx, b.vy, b.vz) });
      if (r > PITCH.BOUNDARY_R) break;
      next += dt;
    }
    const e = stepBall(b, 0.002);
    if (e === 'bounce') bounced = true;
    if (Math.hypot(b.vx, b.vz) < 0.15 && b.y <= BALL.R + 1e-3) { out.push({ t, x: b.x, y: b.y, z: b.z, air: false, beyond: false, speed: 0, stopped: true }); break; }
  }
  return out;
}

/**
 * Choose who goes for the ball. fielders: [{id, x, z, speed (m/s), reaction (s), reach}].
 * Returns {chaser, point (sample), kind: 'catch'|'gather'|'none', boundary: 0|4|6, tBoundary}.
 */
export function planInterception(path, fielders) {
  let best = null;
  const crossIdx = path.findIndex((p) => p.beyond);
  const boundary = crossIdx >= 0 ? (path[crossIdx].air ? 6 : 4) : 0;
  for (const f of fielders) {
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (p.beyond) break;
      const catchable = p.air && p.y < 2.7 && p.y > 0.1;
      const gatherable = !p.air && p.y < 1.0;
      if (!catchable && !gatherable) continue;
      const reach = catchable ? f.reach + 0.9 : f.reach;    // allow a dive for catches
      const d = Math.max(0, Math.hypot(p.x - f.x, p.z - f.z) - reach);
      const tRun = f.reaction + runTime(d, f.speed);
      if (tRun <= p.t) {
        const score = p.t + (catchable ? -0.6 : 0);          // prefer catches
        if (!best || score < best.score) best = { chaser: f, point: p, kind: catchable ? 'catch' : 'gather', score, dist: d, i };
        break;
      }
    }
  }
  if (!best) return { chaser: null, point: null, kind: 'none', boundary, tBoundary: crossIdx >= 0 ? path[crossIdx].t : null };
  if (crossIdx >= 0 && best.point.t > path[crossIdx].t) return { chaser: best.chaser, point: best.point, kind: 'none', boundary, tBoundary: path[crossIdx].t };
  return { ...best, boundary: 0, tBoundary: null };
}

/** Time to cover d metres from standing with acceleration 6 m/s² up to vmax. */
export function runTime(d, vmax) {
  const a = 6, dAcc = (vmax * vmax) / (2 * a);
  return d <= dAcc ? Math.sqrt((2 * d) / a) : vmax / a + (d - dAcc) / vmax;
}

/** Catch success probability given difficulty of the chance and fielder quality (0..1). */
export function catchProbability(point, dist, quality) {
  let p = 0.97 * (0.75 + 0.25 * quality);
  if (point.speed > 28) p -= (point.speed - 28) * 0.02;
  if (dist > 0) p -= dist * 0.35;                 // had to dive
  if (point.y > 2.2 || point.y < 0.3) p -= 0.1;
  return Math.max(0.05, Math.min(0.98, p));
}
