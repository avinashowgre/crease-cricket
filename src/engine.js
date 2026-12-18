/*
 * Cricket Batting — pure game engine.
 * No DOM access here: physics, collision, timing, shot resolution and scoring.
 * Works in the browser (window.CricketEngine) and in Node (module.exports) so it can be unit-tested.
 *
 * World coordinates (metres):
 *   x — lateral; + is the off side of a right-handed batter (right of screen from the camera)
 *   y — height of the ball's centre above the ground
 *   z — distance down the pitch from the batter's stumps (z = 0) towards the bowler (z = 20.12)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CricketEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- constants
  const C = Object.freeze({
    G: 9.81,
    BALL_R: 0.036,
    PITCH_LEN: 20.12,
    RELEASE_Z: 18.9,
    RELEASE_Y: 2.1,
    CONTACT_Z: 1.2,          // plane where bat meets ball (just in front of popping crease)
    POPPING_Z: 1.22,
    STUMP_HALF: 0.1143,      // stumps are 22.86 cm wide
    STUMP_H: 0.711,
    BOUNDARY: 65,
    RESTITUTION: 0.55,       // vertical speed kept on bounce
    BOUNCE_FRICTION: 0.9,    // forward speed kept on bounce
    WIDE_LIMIT: 0.95,        // |x| at the stumps beyond this is a wide (if unplayed)
    SWING_LEAD: 0.12,        // s from pressing swing to the bat's sweet moment
    SWING_DUR: 0.45,         // s for the full swing animation
    BAT_LEG: 0.30,           // bat reach towards leg side from the batter's x
    BAT_OFF: 1.05,           // bat reach towards off side from the batter's x
    BAT_TOP: 1.55,           // highest ball the bat can meet
    BODY_HALF: 0.22,
    PAD_TOP: 0.6,
    BODY_TOP: 1.8,
    BATTER_X: -0.38,         // default guard position (body just outside leg stump)
    BATTER_MIN_X: -0.75,
    BATTER_MAX_X: 0.45,
    BATTER_SPEED: 2.2,       // m/s footwork
    SUBSTEP: 1 / 480,
  });

  // -------------------------------------------------------------- difficulty
  // Timing windows are in milliseconds either side of the sweet moment.
  const DIFFICULTY = Object.freeze({
    easy: Object.freeze({
      key: 'easy', label: 'Easy', speedKmh: [80, 95], swing: 0.5, spin: 0.2,
      perfect: 40, good: 95, edge: 170, edgeCatch: 0.15, catchWidth: 8, interceptWidth: 6,
      wideChance: 0.04,
      lengths: { yorker: 0.08, full: 0.32, good: 0.4, short: 0.15, bouncer: 0.05 },
    }),
    medium: Object.freeze({
      key: 'medium', label: 'Medium', speedKmh: [105, 125], swing: 1.2, spin: 0.5,
      perfect: 28, good: 72, edge: 135, edgeCatch: 0.35, catchWidth: 10, interceptWidth: 8,
      wideChance: 0.05,
      lengths: { yorker: 0.12, full: 0.25, good: 0.38, short: 0.15, bouncer: 0.1 },
    }),
    hard: Object.freeze({
      key: 'hard', label: 'Hard', speedKmh: [130, 150], swing: 2.0, spin: 0.9,
      perfect: 20, good: 56, edge: 110, edgeCatch: 0.5, catchWidth: 12, interceptWidth: 10,
      wideChance: 0.05,
      lengths: { yorker: 0.18, full: 0.2, good: 0.32, short: 0.15, bouncer: 0.15 },
    }),
  });

  // Bounce point ranges (metres from the batter's stumps).
  const LENGTHS = Object.freeze({
    yorker: [0.7, 1.6], full: [2.0, 4.0], good: [4.5, 7.0], short: [7.5, 9.5], bouncer: [9.5, 11.5],
  });

  // Fielders: angle in degrees (0 = straight back past the bowler, + = off side), radius in metres.
  const FIELD = Object.freeze([
    { name: 'Slip', angle: 150, radius: 18 },
    { name: 'Point', angle: 95, radius: 28 },
    { name: 'Cover', angle: 55, radius: 30 },
    { name: 'Mid-off', angle: 15, radius: 27 },
    { name: 'Mid-on', angle: -15, radius: 27 },
    { name: 'Mid-wicket', angle: -55, radius: 32 },
    { name: 'Square leg', angle: -95, radius: 30 },
    { name: 'Fine leg', angle: -150, radius: 60 },
    { name: 'Long-on', angle: -30, radius: 62 },
  ]);

  function getDifficulty(key) {
    const d = DIFFICULTY[key];
    if (!d) throw new Error('Unknown difficulty: ' + key);
    return d;
  }

  // ------------------------------------------------------------------- random
  /** Deterministic PRNG (mulberry32) so deliveries and tests are reproducible. */
  function createRng(seed) {
    let a = (seed >>> 0) || 0x9e3779b9;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function pickWeighted(weights, r) {
    const keys = Object.keys(weights);
    const total = keys.reduce((s, k) => s + weights[k], 0);
    let acc = 0;
    for (const k of keys) {
      acc += weights[k] / total;
      if (r < acc) return k;
    }
    return keys[keys.length - 1];
  }

  // ----------------------------------------------------------------- delivery
  /**
   * Build a delivery: launch state solved so the ball pitches at the chosen length and line
   * despite gravity and swing. Returns plain data (copy it into a ball with createBall()).
   */
  function createDelivery(diffKey, rng, overrides) {
    const d = getDifficulty(diffKey);
    rng = rng || Math.random;
    const o = overrides || {};
    const lengthType = o.lengthType || pickWeighted(d.lengths, rng());
    const [lzMin, lzMax] = LENGTHS[lengthType];
    const bounceZ = o.bounceZ != null ? o.bounceZ : lerp(lzMin, lzMax, rng());
    const wide = o.wide != null ? o.wide : rng() < d.wideChance;
    const bounceX = o.bounceX != null ? o.bounceX
      : wide ? (rng() < 0.75 ? lerp(1.05, 1.35, rng()) : -lerp(1.0, 1.25, rng()))
        : lerp(-0.3, 0.55, rng());
    const speedKmh = o.speedKmh != null ? o.speedKmh : lerp(d.speedKmh[0], d.speedKmh[1], rng());
    const swingA = o.swingA != null ? o.swingA : (rng() * 2 - 1) * d.swing;
    const spinDV = o.spinDV != null ? o.spinDV : (rng() * 2 - 1) * d.spin;
    const x0 = o.x0 != null ? o.x0 : lerp(-0.35, 0.15, rng());

    const v = speedKmh / 3.6;
    const z0 = C.RELEASE_Z, y0 = C.RELEASE_Y;
    const tb = (z0 - bounceZ) / v;                      // time to pitch
    const vy = (0.5 * C.G * tb * tb - (y0 - C.BALL_R)) / tb; // lands with bottom on the ground
    const vx = (bounceX - x0 - 0.5 * swingA * tb * tb) / tb;
    return {
      lengthType, bounceZ, bounceX, speedKmh, swingA, spinDV, wide,
      x0, y0, z0, vx, vy, vz: -v,
    };
  }

  function createBall(delivery) {
    return {
      x: delivery.x0, y: delivery.y0, z: delivery.z0,
      vx: delivery.vx, vy: delivery.vy, vz: delivery.vz,
      ax: delivery.swingA, spinDV: delivery.spinDV,
      bounces: 0, firstBounce: null, t: 0,
    };
  }

  /** Integrate one small step. Mutates ball; returns true if it bounced during the step. */
  function stepBall(ball, dt) {
    ball.vx += ball.ax * dt;
    ball.vy -= C.G * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;
    ball.t += dt;
    if (ball.y < C.BALL_R && ball.vy < 0) {
      ball.y = C.BALL_R + (C.BALL_R - ball.y) * C.RESTITUTION;
      ball.vy = -ball.vy * C.RESTITUTION;
      ball.vz *= C.BOUNCE_FRICTION;
      if (ball.bounces === 0) {
        ball.firstBounce = { x: ball.x, z: ball.z };
        ball.vx += ball.spinDV;  // seam / spin deviation off the pitch
        ball.ax = 0;             // swing stops once the ball has pitched
      }
      ball.bounces++;
      return true;
    }
    return false;
  }

  /**
   * Advance the ball by dt using fixed substeps, reporting plane crossings with interpolated
   * times so timing does not depend on frame rate.
   * Returns { events: [{type:'bounce'|'contactPlane'|'stumpsPlane', t, x, y, z}] }
   */
  function advanceBall(ball, dt) {
    const events = [];
    let remaining = dt;
    while (remaining > 1e-9) {
      const h = Math.min(C.SUBSTEP, remaining);
      const prev = { x: ball.x, y: ball.y, z: ball.z, t: ball.t };
      const bounced = stepBall(ball, h);
      if (bounced) events.push({ type: 'bounce', t: ball.t, x: ball.x, y: ball.y, z: ball.z });
      for (const [type, plane] of [['contactPlane', C.CONTACT_Z], ['stumpsPlane', 0]]) {
        if (prev.z > plane && ball.z <= plane) {
          const f = (prev.z - plane) / (prev.z - ball.z);
          events.push({
            type, z: plane,
            t: prev.t + (ball.t - prev.t) * f,
            x: prev.x + (ball.x - prev.x) * f,
            y: prev.y + (ball.y - prev.y) * f,
          });
        }
      }
      remaining -= h;
    }
    return { events };
  }

  /** Simulate a copy of the ball until it reaches a plane; returns crossing {t,x,y} or null. */
  function predictCrossing(ball, planeZ, maxT) {
    const b = Object.assign({}, ball);
    const limit = (maxT || 3) + b.t;
    while (b.t < limit) {
      const prev = { x: b.x, y: b.y, z: b.z, t: b.t };
      stepBall(b, C.SUBSTEP);
      if (prev.z > planeZ && b.z <= planeZ) {
        const f = (prev.z - planeZ) / (prev.z - b.z);
        return { t: lerp(prev.t, b.t, f), x: lerp(prev.x, b.x, f), y: lerp(prev.y, b.y, f) };
      }
    }
    return null;
  }

  // --------------------------------------------------------------- collision
  /** Circle (cx,cy,r) vs axis-aligned rectangle {x1,x2,y1,y2}. Touching counts as a hit. */
  function circleIntersectsRect(cx, cy, r, rect) {
    const nx = clamp(cx, rect.x1, rect.x2);
    const ny = clamp(cy, rect.y1, rect.y2);
    const dx = cx - nx, dy = cy - ny;
    return dx * dx + dy * dy <= r * r + 1e-12;
  }
  const batRect = (batX) => ({ x1: batX - C.BAT_LEG, x2: batX + C.BAT_OFF, y1: 0, y2: C.BAT_TOP });
  const padRect = (batX) => ({ x1: batX - C.BODY_HALF, x2: batX + C.BODY_HALF, y1: 0, y2: C.PAD_TOP });
  const bodyRect = (batX) => ({ x1: batX - C.BODY_HALF, x2: batX + C.BODY_HALF, y1: C.PAD_TOP, y2: C.BODY_TOP });
  const stumpsRect = () => ({ x1: -C.STUMP_HALF, x2: C.STUMP_HALF, y1: 0, y2: C.STUMP_H });

  function hitsBat(x, y, batX) { return circleIntersectsRect(x, y, C.BALL_R, batRect(batX)); }
  function hitsPad(x, y, batX) { return circleIntersectsRect(x, y, C.BALL_R, padRect(batX)); }
  function hitsBody(x, y, batX) { return circleIntersectsRect(x, y, C.BALL_R, bodyRect(batX)); }
  function hitsStumps(x, y) { return circleIntersectsRect(x, y, C.BALL_R, stumpsRect()); }
  function isWide(xAtStumps) { return Math.abs(xAtStumps) > C.WIDE_LIMIT; }

  // ------------------------------------------------------------------ timing
  /**
   * offsetMs = (time ball crossed the contact plane) − (bat's sweet moment).
   * Positive → ball arrived after the sweet moment → batter was EARLY.
   */
  function classifyTiming(offsetMs, diffKey) {
    const d = getDifficulty(diffKey);
    const a = Math.abs(offsetMs);
    if (a <= d.perfect) return 'perfect';
    if (a <= d.good) return offsetMs > 0 ? 'early' : 'late';
    if (a <= d.edge) return 'edge';
    return 'miss';
  }

  function angleDiff(a, b) {
    let d = ((a - b) % 360 + 540) % 360 - 180;
    return Math.abs(d);
  }

  function runsForDistance(d) {
    if (d < 8) return 0;
    if (d < 22) return 1;
    if (d < 42) return 2;
    return 3;
  }

  function loftedCarry(v, launchDeg) {
    const th = launchDeg * Math.PI / 180;
    return (v * v * Math.sin(2 * th) / C.G) * 0.72; // 0.72 ≈ air drag
  }

  /**
   * Resolve a bat–ball contact into a cricket outcome.
   * @param {object} p {offsetMs, lofted, lineX, diffKey, rng, field, ballSpeed}
   * @returns {{runs:number,out:boolean,dismissal:string|null,fielder:string|null,
   *            angle:number,distance:number,exitSpeed:number,launch:number,
   *            timing:string,label:string,boundary:boolean}}
   */
  function resolveShot(p) {
    const d = getDifficulty(p.diffKey);
    const rng = p.rng || Math.random;
    const field = p.field || FIELD;
    const timing = classifyTiming(p.offsetMs, p.diffKey);
    if (timing === 'miss') return null;
    const u = clamp(p.offsetMs / d.good, -2, 2);
    const noise = (rng() * 2 - 1);
    const res = {
      runs: 0, out: false, dismissal: null, fielder: null, angle: 0, distance: 0,
      exitSpeed: 0, launch: p.lofted ? 32 : 4, timing, label: '', boundary: false,
    };

    if (timing === 'edge') {
      // Late (u<0) → outside edge to slips/third man; early → inside edge to fine leg.
      res.angle = (u < 0 ? 1 : -1) * (135 + noise * 20);
      res.exitSpeed = (p.ballSpeed || 30) * 0.55;
      res.launch = p.lofted ? 20 : 8;
      const caught = p.lofted ? rng() < 0.75 : rng() < d.edgeCatch;
      if (caught) {
        res.out = true; res.dismissal = 'caught';
        res.fielder = u < 0 ? (rng() < 0.5 ? 'Keeper' : 'Slip') : 'Keeper';
        res.distance = u < 0 ? 15 : 10;
        res.label = 'OUT! Caught ' + (res.fielder === 'Keeper' ? 'behind' : 'at slip');
        return res;
      }
      res.distance = res.exitSpeed * 2.0;
    } else {
      const quality = timing === 'perfect' ? 1 : 1 - 0.45 * u * u;
      res.angle = clamp(-u * 70 + ((p.lineX || 0) - 0.1) * 25 + noise * 6, -110, 110);
      res.exitSpeed = 31 * quality * (p.lofted ? 1.08 : 1);
      if (p.lofted) {
        const carry = loftedCarry(res.exitSpeed, res.launch);
        res.distance = carry;
        if (carry >= C.BOUNDARY) {
          res.runs = 6; res.boundary = true; res.label = 'SIX!';
          return res;
        }
        const catcher = field.find(f => angleDiff(res.angle, f.angle) <= d.catchWidth && Math.abs(carry - f.radius) <= 10);
        if (catcher) {
          res.out = true; res.dismissal = 'caught'; res.fielder = catcher.name;
          res.label = 'OUT! Caught at ' + catcher.name.toLowerCase();
          return res;
        }
        res.distance = carry * 1.25; // bounce and roll
      } else {
        res.distance = res.exitSpeed * 2.25;
      }
    }

    // Ground / non-carrying ball: a fielder in the line who is closer than where the ball ends up stops it.
    const stopper = field
      .filter(f => angleDiff(res.angle, f.angle) <= d.interceptWidth && f.radius < res.distance)
      .sort((a, b) => a.radius - b.radius)[0];
    if (stopper) {
      res.fielder = stopper.name;
      res.runs = stopper.radius > 45 ? 2 : (res.exitSpeed < 18 ? 1 : 0);
      res.distance = stopper.radius;
    } else if (res.distance >= C.BOUNDARY) {
      res.runs = 4; res.boundary = true; res.distance = C.BOUNDARY;
    } else {
      res.runs = runsForDistance(res.distance);
    }
    res.label = res.runs === 4 ? 'FOUR!' : res.runs === 0 ? (stopper ? 'Fielded — no run' : 'Dot ball')
      : res.runs + (res.runs === 1 ? ' run' : ' runs');
    return res;
  }

  /**
   * Decide what happens when the ball reaches the contact plane.
   * p: {crossing:{t,x,y}, swingTime:number|null (ball clock), lofted, batX, diffKey, rng, ballSpeed}
   * → {type:'contact'|'pad'|'body'|'none', offsetMs, timing, shot?, lbw?}
   */
  function judgeContact(p) {
    const { crossing, batX } = p;
    let offsetMs = null, timing = null;
    if (p.swingTime != null) {
      offsetMs = (crossing.t - (p.swingTime + C.SWING_LEAD)) * 1000;
      timing = classifyTiming(offsetMs, p.diffKey);
      if (timing !== 'miss' && hitsBat(crossing.x, crossing.y, batX)) {
        const shot = resolveShot({
          offsetMs, lofted: !!p.lofted, lineX: crossing.x, diffKey: p.diffKey,
          rng: p.rng, ballSpeed: p.ballSpeed,
        });
        return { type: 'contact', offsetMs, timing, shot };
      }
    }
    if (hitsPad(crossing.x, crossing.y, batX)) {
      // Leg before wicket: pad struck in line and the ball would have gone on to hit the stumps.
      return { type: 'pad', offsetMs, timing, lbw: hitsStumps(crossing.x, crossing.y) };
    }
    if (hitsBody(crossing.x, crossing.y, batX)) return { type: 'body', offsetMs, timing };
    return { type: 'none', offsetMs, timing };
  }

  /** Ball passed the contact plane untouched and reached the stumps. */
  function judgeStumps(crossing) {
    if (hitsStumps(crossing.x, crossing.y)) return 'bowled';
    if (isWide(crossing.x)) return 'wide';
    return 'beaten';
  }

  // ---------------------------------------------------------------- scoring
  function createMatch(opts) {
    const o = opts || {};
    const overs = o.overs == null ? 2 : o.overs, wickets = o.wickets == null ? 3 : o.wickets;
    if (!Number.isInteger(overs) || overs <= 0 || !Number.isInteger(wickets) || wickets <= 0) {
      throw new Error('overs and wickets must be positive integers');
    }
    return {
      difficulty: o.difficulty || 'medium', overs, maxWickets: wickets,
      runs: 0, wickets: 0, balls: 0, extras: 0, fours: 0, sixes: 0, dots: 0,
      recent: [], dismissals: [], complete: false, result: null,
    };
  }

  /**
   * Apply one ball's outcome. Returns a NEW match object (input is not mutated).
   * outcome: {kind:'runs', runs} | {kind:'wide'} | {kind:'out', dismissal}
   */
  function applyOutcome(match, outcome) {
    if (match.complete) return match;
    const m = Object.assign({}, match, { recent: match.recent.slice(), dismissals: match.dismissals.slice() });
    let sym;
    if (outcome.kind === 'wide') {
      m.runs += 1; m.extras += 1; sym = 'Wd';
    } else if (outcome.kind === 'out') {
      m.wickets += 1; m.balls += 1; sym = 'W';
      m.dismissals.push(outcome.dismissal || 'out');
    } else if (outcome.kind === 'runs') {
      const r = outcome.runs | 0;
      if (r < 0 || r > 6 || r === 5) throw new Error('invalid runs: ' + outcome.runs);
      m.runs += r; m.balls += 1;
      if (r === 4) m.fours++;
      if (r === 6) m.sixes++;
      if (r === 0) m.dots++;
      sym = r === 0 ? '•' : String(r);
    } else {
      throw new Error('unknown outcome kind: ' + outcome.kind);
    }
    m.recent.push(sym);
    if (m.recent.length > 12) m.recent.shift();
    if (m.wickets >= m.maxWickets) { m.complete = true; m.result = 'all out'; }
    else if (m.balls >= m.overs * 6) { m.complete = true; m.result = 'overs complete'; }
    return m;
  }

  const formatOvers = (balls) => Math.floor(balls / 6) + '.' + (balls % 6);
  const runRate = (runs, balls) => balls === 0 ? 0 : Math.round((runs / (balls / 6)) * 100) / 100;
  const strikeRate = (runs, balls) => balls === 0 ? 0 : Math.round((runs / balls) * 10000) / 100;

  // ------------------------------------------------------------- projection
  /**
   * Camera layout for a canvas of W×H CSS pixels. The camera sits behind the batter looking
   * down the pitch; focal length and height adapt so the pitch fills portrait and landscape screens.
   */
  function computeView(W, H) {
    const camZ = -6;
    const f = Math.min(1.06 * H, 0.95 * W);
    const nearDepth = -1 - camZ, farDepth = 22 - camZ;
    const camH = clamp((0.62 * H) / (f * (1 / nearDepth - 1 / farDepth)), 3.2, 14);
    const hy = H * 0.985 - camH * f / nearDepth;
    return { W, H, f, camZ, camH, hy, cx: W / 2 };
  }
  /** World → screen. Returns null when the point is behind/too close to the camera. */
  function project(view, x, y, z) {
    const depth = z - view.camZ;
    if (depth < 0.5) return null;
    const s = view.f / depth;
    return { x: view.cx + x * s, y: view.hy + (view.camH - y) * s, s, depth };
  }

  return {
    C, DIFFICULTY, LENGTHS, FIELD,
    getDifficulty, createRng, clamp, lerp, angleDiff,
    createDelivery, createBall, stepBall, advanceBall, predictCrossing,
    circleIntersectsRect, batRect, padRect, bodyRect, stumpsRect,
    hitsBat, hitsPad, hitsBody, hitsStumps, isWide,
    classifyTiming, resolveShot, runsForDistance, loftedCarry, judgeContact, judgeStumps,
    createMatch, applyOutcome, formatOvers, runRate, strikeRate,
    computeView, project,
  };
});
