// GameSim: the complete, render-independent cricket simulation.
// Fixed-step update (STEP_DT), 1 ms ball physics with swept bat collision, batting, bowling, fielding
// AI, running between wickets and match rules. The renderer only reads sim state + events.
import { buildRig, boneWorldPos } from '../anim/rig.js';
import { applyPose } from '../anim/pose.js';
import { BatterController } from '../anim/batter.js';
import { SHOTS, STANCE, READY, LEAD, mirrorPose } from '../anim/shots.js';
import { fitShots } from '../anim/fit.js';
import { Walker, bodyPose, bowlingPose, throwArms } from '../anim/actors.js';
import { makeBall, stepBall, predictAtZ, predictBounce, planDelivery, createDeliveryBall, createRng, setConditions, PITCH, BALL, DIFFICULTY, BOWLERS } from '../physics/ball.js';
import { bladeBox, sphereOBB, sphereCapsule, sphereStump, resolveBatImpact, batPoint, BAT_AXIS, V } from '../physics/collide.js';
import { fieldPositions, predictPath, planInterception, catchProbability, runTime } from './field.js';
import { BowlingAI } from './ai.js';
import * as Rules from './rules.js';
import { Vector3 } from '../../vendor/three.core.js';

export const STEP_DT = 1 / 120;
const POP = PITCH.POPPING;
const BOWL_POP_Z = -PITCH.LENGTH + POP;           // -18.9
const RUN_LEN = PITCH.LENGTH - 2 * POP;            // 17.68 m between popping creases
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;

let shotsFitted = false;

export class GameSim {
  constructor(cfg = {}) {
    this.cfg = {
      format: 'quick', difficulty: 'medium', pitch: 'balanced', wind: 0, seed: (Math.random() * 1e9) | 0,
      batterHand: 'R', autoRun: false, bowlerKind: 'mixed', battingFirst: 1, practiceFocus: 'any', ...cfg,
    };
    this.rng = createRng(this.cfg.seed);
    this.t = 0;
    this.events = [];
    this.input = { aim: null, foot: null, power: false };
    this.diff = DIFFICULTY[this.cfg.difficulty] || DIFFICULTY.medium;
    setConditions({ pitch: this.cfg.pitch, windX: this.cfg.wind, wear: 0 });
    this.ai = new BowlingAI(this.cfg.difficulty, this.rng);
    this._buildCast();
    // Match
    const teams = [{ name: this.cfg.userTeamName || 'You', players: Rules.defaultPlayers('H') }, { name: this.cfg.oppTeamName || 'Computer XI', players: Rules.defaultPlayers('A') }];
    this.match = Rules.createMatch({ format: this.cfg.format, overs: this.cfg.overs, wickets: this.cfg.wickets, teams, userTeam: 0, battingFirst: this.cfg.format === 'practice' ? 0 : (this.cfg.battingFirst === 0 ? 0 : 1) });
    this.phase = 'between';
    this.phaseT = 0;
    this.ball = null;
    this.ballState = null;
    this.replay = [];
    this.startInnings();
  }

  // ------------------------------------------------------------------ cast
  _buildCast() {
    const r = this.rng;
    const mk = (role, h, extra = {}) => ({ role, rig: buildRig({ height: h, shoulder: 1 + (r() - 0.5) * 0.08 }), height: h, pose: null, walker: null, ...extra });
    this.batters = [mk('batter', 1.78 + r() * 0.1), mk('batter', 1.74 + r() * 0.12)];
    if (!shotsFitted) { fitShots(this.batters[0].rig, SHOTS, STANCE, READY); shotsFitted = true; }
    this.bowlers = { pace: mk('bowler', 1.88), spin: mk('bowler', 1.78) };
    this.keeper = mk('keeper', 1.74);
    this.fielders = Array.from({ length: 9 }, (_, i) => mk('fielder', 1.72 + r() * 0.2, { id: i, speed: 6.6 + r() * 1.0, quality: 0.6 + r() * 0.4 }));
    this.umpires = [mk('umpire', 1.76), mk('umpire', 1.8)];
    for (const b of this.batters) b.ctrl = new BatterController({ rig: b.rig, lefty: this.cfg.batterHand === 'L' });
  }

  get innings() { return Rules.inn(this.match); }
  get userBatting() { const i = this.innings; return !!i && i.batting === this.match.userTeam; }
  get lefty() { return this.cfg.batterHand === 'L'; }
  get m() { return this.lefty ? -1 : 1; }

  startInnings() {
    Rules.startInnings(this.match);
    const i = this.innings;
    this.emit('inningsStart', { index: this.match.current, batting: i.batting, target: i.target });
    if (!this.userBatting) {
      // The opponent's innings is simulated ball by ball with a statistical batting model.
      Rules.simulateInnings(this.match, this.rng, ['hard','expert'].includes(this.cfg.difficulty) ? 0.7 : this.cfg.difficulty === 'easy' ? 0.35 : 0.5);
      this.emit('inningsSimulated', { runs: i.runs, wickets: i.wickets, balls: i.balls });
      if (!this.match.complete) { this.startInnings(); return; }
      this._finish();
      return;
    }
    this.strikerIdx = 0; // which of this.batters is on strike
    this.overBall = 0;
    this.newOver();
    this.phase = 'between'; this.phaseT = 0;
    this.placeForNextBall(true);
  }

  newOver() {
    const i = this.innings;
    const kindCfg = this.cfg.bowlerKind;
    const overNo = Math.floor(i.balls / 6);
    this.bowlerKind = kindCfg === 'pace' || kindCfg === 'spin' ? kindCfg : (overNo % 3 === 2 ? 'spin' : 'pace');
    Rules.chooseBowler(this.match);
    this.ai.endOver();
    setConditions({ pitch: this.cfg.pitch, windX: this.cfg.wind, wear: Math.min(1, overNo / 30) });
    this.fieldName = this.bowlerKind === 'spin' ? 'spin' : (this.match.overs - overNo <= 2 ? 'paceDefend' : 'paceAttack');
    this.emit('newOver', { over: overNo, bowlerKind: this.bowlerKind });
  }

  get bowler() { return this.bowlers[this.bowlerKind]; }
  get striker() { return this.batters[this.strikerIdx]; }
  get nonStriker() { return this.batters[1 - this.strikerIdx]; }

  /** Put everyone at their positions for the next ball (fielders run there if they are far). */
  placeForNextBall(snap) {
    const m = this.m;
    const fp = fieldPositions(this.fieldName, this.lefty);
    this.fielders.forEach((f, k) => {
      f.home = fp[k];
      if (snap || !f.walker) { f.x = f.home.x; f.z = f.home.z; f.walker = new Walker(f.x, f.z, 180, f.rig.scale); }
      f.state = 'return'; f.yaw = 180;
    });
    this.keeperZ = this.bowlerKind === 'spin' ? 0.95 : 9.5;
    const kp = this.keeper;
    kp.x = 0.15 * m; kp.z = this.keeperZ; kp.state = 'ready';
    if (snap || !kp.walker) kp.walker = new Walker(kp.x, kp.z, 180, kp.rig.scale);
    const st = this.striker, ns = this.nonStriker;
    st.mode = 'bat'; st.ctrl.reset(this.t); st.x = 0; st.z = -0.9;
    ns.mode = 'backup'; ns.x = 0.95 * m; ns.z = BOWL_POP_Z - 0.6; ns.walker = new Walker(ns.x, ns.z, 0, ns.rig.scale);
    const bw = this.bowler;
    bw.walker = new Walker(-0.3 * m, -31, 0, bw.rig.scale);
    for (const k of ['pace', 'spin']) if (this.bowlers[k] !== bw) { const o = this.bowlers[k]; o.offField = true; }
    bw.offField = false;
    const u = this.umpires;
    u[0].x = -0.9 * m; u[0].z = -PITCH.LENGTH - 2.2; u[0].walker = new Walker(u[0].x, u[0].z, 0, u[0].rig.scale);
    u[1].x = -24 * m; u[1].z = -1.4; u[1].walker = new Walker(u[1].x, u[1].z, 90 * m, u[1].rig.scale);
    this.run = { active: false, runs: 0, dir: 1, progress: 0, queued: false, back: false, startedAt: 0 };
  }

  emit(type, data = {}) { this.events.push({ type, t: this.t, ...data }); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ----------------------------------------------------------------- input
  setAim(dir) { this.input.aim = dir; }
  setFoot(f) { this.input.foot = f; }
  setPower(on) { this.input.power = !!on; }
  /** Shot direction for Stroke/Slog: -1 leg, 0 straight, +1 off (batter terms), null = play with the line. */
  setShotDir(d) { this.input.shotDir = d == null ? null : Math.sign(d); }
  /** type: 'stroke' | 'slog' (auto selection) or 'attack' | 'loft' | 'defend' | 'sweep' | 'leave'. Returns shot id or null. */
  playShot(type) {
    if (this.phase !== 'live' || !this.ball || this.ballState.hit || this.ballState.passed) return null;
    const st = this.striker;
    if (st.ctrl.busy) return null;
    const read = this._read();
    const auto = type === 'stroke' || type === 'slog';
    const intent = auto ? { type, dir: this.input.shotDir ?? null, foot: null, power: type === 'slog', fine: false } : { type, dir: this.input.aim, foot: this.input.foot, power: this.input.power, fine: false };
    const id = st.ctrl.commit(this.t, intent, read);
    if (id) { this.shot = { id, t: this.t, type, power: this.input.power }; this.emit('shot', { id, name: SHOTS[id].name }); this._lastAimUpdate = this.t; }
    return id;
  }
  /** Running: call a run (or another run), or send the batters back. */
  callRun() {
    if (!this.canRun()) return false;
    const r = this.run;
    if (!r.active) { r.active = true; r.progress = 0; r.dir = 1; r.startedAt = this.t; this.emit('runCalled'); }
    else r.queued = true;
    return true;
  }
  callBack() {
    const r = this.run;
    if (r.active && r.progress < 0.55) { r.back = true; r.queued = false; this.emit('runCancelled'); return true; }
    r.queued = false; return false;
  }
  canRun() { return this.phase === 'live' && this.ballState && (this.ballState.hit || this.ballState.passed) && !this.ballState.dead && !this.ballState.boundary; }

  /** ◀ ▶ shuffle the striker across the crease (aim is in batter terms: +1 off, -1 leg). */
  _shuffleInput() {
    const st = this.striker;
    if (!st || !st.ctrl) return;
    const can = !st.ctrl.busy && !(this.ballState && (this.ballState.hit || this.ballState.passed));
    st.ctrl.setMove(can && this.input.aim ? this.input.aim : 0);
  }

  /** What the batter can see of the delivery (with the difficulty's read error). */
  _read() {
    const b = this.ball;
    const bounced = b.bounces > 0;
    const fb = bounced ? b.firstBounce : predictBounce(b);
    const dist = fb ? -fb.z : 0;
    const length = dist < 2.0 ? 'yorker' : dist < 4.4 ? 'full' : dist < 7.2 ? 'good' : dist < 9.5 ? 'short' : 'bouncer';
    const atCrease = predictAtZ(b, -POP, 3, { ignoreSeam: !bounced, ignoreSpin: !bounced }) || { x: 0, y: 0.5 };
    const err = this.diff.aimError;
    const ex = (this.rng() - 0.5) * 2 * err, ey = (this.rng() - 0.5) * 2 * err;
    return {
      length, x: atCrease.x, y: atCrease.y, spin: this.bowlerKind === 'spin',
      aimAt: (z) => { const p = predictAtZ(this.ball, z, 3, { ignoreSeam: this.ball.bounces === 0, ignoreSpin: this.ball.bounces === 0 }); return p ? { x: p.x + ex, y: p.y + ey } : null; },
    };
  }

  // ------------------------------------------------------------------- step
  step(dt = STEP_DT) {
    this.t += dt; this.phaseT += dt;
    switch (this.phase) {
      case 'between': this._stepBetween(dt); break;
      case 'runup': this._stepRunup(dt); break;
      case 'live': this._stepLive(dt); break;
      case 'dead': this._stepDead(dt); break;
      default: break;
    }
    this._animateCast(dt);
  }

  _stepBetween() {
    this._shuffleInput();
    // Wait for the field to reset (max 3.5 s), then the bowler starts the run-up.
    const ready = this.fielders.every((f) => Math.hypot(f.x - f.home.x, f.z - f.home.z) < 2.5);
    if ((this.phaseT > 1.2 && ready) || this.phaseT > 3.5) this._startRunup();
  }

  _startRunup() {
    const i = this.innings;
    this.phase = 'runup'; this.phaseT = 0;
    this.shot = null; this.timing = null;
    const ctx = {
      kind: this.bowlerKind, oversLeft: this.match.overs === Infinity ? null : this.match.overs - i.balls / 6,
      reqRate: Rules.requiredRate(this.match), wicketsLeft: this.match.maxWickets - i.wickets, batterHand: this.cfg.batterHand, pitch: this.cfg.pitch,
    };
    const { o, meta } = this.ai.plan(ctx);
    if (this.cfg.format === 'practice' && this.cfg.practiceFocus !== 'any') o.lengthType = this.cfg.practiceFocus;
    if (this.lefty) o.lineX = -o.lineX;
    if (this.lefty && o.swing) o.swing = -o.swing;
    this.plan = planDelivery(this.cfg.difficulty, this.bowlerKind, this.rng, o);
    this.plan.meta = meta;
    // Overstepping (front-foot no-ball) is rarer for accurate bowlers; fatigue increases it.
    const ns = (['hard','expert'].includes(this.cfg.difficulty) ? 0.012 : 0.025) * (1 + this.ai.spell * 0.15);
    this.plan.noBall = this.rng() < ns;
    this.frontZ = this.plan.noBall ? BOWL_POP_Z + 0.12 : BOWL_POP_Z - 0.12 - this.rng() * 0.12;
    this.runTime = this.bowlerKind === 'spin' ? 1.45 : 2.3;
    this.bowler.walker = new Walker(-0.3 * this.m, this.frontZ - 1.2 - (this.bowlerKind === 'spin' ? 4.2 : 6.6) * (this.runTime - 0.55), 0, this.bowler.rig.scale);
    // Where will it pitch? The release point is fixed by the delivery stride, so it can be computed now.
    this.predictedBounce = null;
    try {
      const rel = this._releasePoint(new Walker(-0.3 * this.m, -30, 0, this.bowler.rig.scale));
      const fb = predictBounce(createDeliveryBall(this.plan, rel));
      if (fb) this.predictedBounce = { x: fb.x, z: fb.z };
    } catch (_) { /* preview is optional */ }
    this.emit('runup', { kind: this.bowlerKind, predictedBounce: this.predictedBounce });
  }

  _stepRunup() {
    this._shuffleInput();
    const tRel = this.phaseT - this.runTime;    // time relative to release
    if (tRel > -0.42 && this.striker.ctrl.state === 'stance') this.striker.ctrl.trigger(this.t);
    if (tRel >= 0) this._release();
  }

  _release() {
    // Pose the bowler exactly at release and take the ball from the bowling hand.
    const rel = this._releasePoint(this.bowler.walker);
    this.ball = createDeliveryBall(this.plan, rel);
    this.ballState = { hit: false, passed: false, dead: false, padHit: false, bowled: false, contact: null, wide: false, noBall: this.plan.noBall, boundary: 0, released: this.t, keeperTook: false, fielding: null, throwTo: null, caught: false, lastBatHit: -1, inAirAfterHit: false };
    this.phase = 'live'; this.phaseT = 0;
    this.replay = [];
    this.emit('release', { plan: this.plan, release: rel });
    if (this.plan.noBall) this.emit('noBall', { reason: 'front foot' });
  }

  /** Ball position in the bowling hand at release (depends only on the delivery stride, not the run-up). */
  _releasePoint(walker) {
    const bw = this.bowler;
    const pose = bowlingPose(0, { kind: this.bowlerKind, runTime: this.runTime, walker, now: this.t, frontZ: this.frontZ, scale: bw.rig.scale });
    applyPose(bw.rig, pose.pose);
    const hand = boneWorldPos(bw.rig.bones.hand_R);
    const fwd = new Vector3(0, 0.6, 0.8).normalize().multiplyScalar(0.09);
    return { x: hand.x + fwd.x, y: hand.y + fwd.y, z: hand.z + fwd.z };
  }

  // ------------------------------------------------------------- live ball
  _stepLive(dt) {
    const bs = this.ballState;
    this._shuffleInput();
    const sub = 1 / 1000;
    let tt = this.t - dt;
    const st = this.striker;
    // Re-aim the committed shot as the ball comes on, until the batter's reaction limit.
    if (this.shot && st.ctrl.state === 'shot' && !bs.hit && this.t < st.ctrl.tContact - this.diff.reaction && this.t - this._lastAimUpdate > 0.02) {
      this._lastAimUpdate = this.t;
      const read = this._read();
      const sh = st.ctrl.shot;
      if (sh.contact) { const p = read.aimAt(sh.contact[2] * 1); if (p) st.ctrl.reaim({ x: p.x * this.m, y: p.y }, this.input.power); }
    }
    const nSub = Math.round(dt / sub);
    for (let k = 0; k < nSub && !bs.dead; k++) {
      tt += sub;
      const prev = { x: this.ball.x, y: this.ball.y, z: this.ball.z };
      const ev = stepBall(this.ball, sub);
      if (ev === 'bounce') {
        if (!bs.hit && this.ball.bounces === 1) this.emit('bounce', { x: this.ball.firstBounce.x, z: this.ball.firstBounce.z, onPitch: true }); // exact touchdown
        if (bs.hit && !bs.groundedAfterHit) { bs.groundedAfterHit = true; this.ball.groundedAfterHit = true; this.emit('groundBounce', {}); }
      }
      if (!bs.hit && !bs.passed) this._collideBatter(prev, tt);
      if (!bs.hit) this._checkStumps(tt);
      if (!bs.hit && !bs.passed && this.ball.z > 0.25) this._ballPassed(tt);
    }
    if (this.replay.length < 2400) this.replay.push(this._snapshot());
    if (bs.passed && !bs.hit && !bs.dead) this._stepKeeper(dt);
    if (bs.hit || (bs.passed && bs.keeperFumble)) this._stepFielding(dt);
    this._stepRunning(dt);
    // Dead-ball conditions
    if (!bs.dead) {
      if (bs.bowled) return this._deadBall('bowled');
      if (bs.caught) return this._deadBall('caught');
      if (bs.boundary) { if (this.phaseT - (bs.boundaryAt || 0) > 0) return this._deadBall('boundary'); }
      if (bs.runOut) return this._deadBall('runout');
      if (bs.settled && !this.run.active) return this._deadBall('settled');
      if (this.phaseT > 25) return this._deadBall('timeout');
    }
  }

  _collideBatter(prev, tt) {
    const bs = this.ballState, st = this.striker, b = this.ball;
    // Swept test against the bat: sub-divide the substep when the ball is near the bat.
    if (Math.abs(b.z + 1.3) < 1.6) {
      const pose = st.ctrl.batAt(tt);
      if (pose) {
        const steps = 4;
        for (let s = 1; s <= steps; s++) {
          const f = s / steps;
          const p = { x: lerp(prev.x, b.x, f), y: lerp(prev.y, b.y, f), z: lerp(prev.z, b.z, f) };
          const ts = tt - (1 - f) * 0.001;
          const bp = st.ctrl.batAt(ts);
          const box = bladeBox({ g: arr(bp.g), a: arr(bp.a), n: arr(bp.n) });
          let hit = sphereOBB(p, BALL.R, box);
          // Handle / glove region
          if (!hit) {
            const top = batPoint({ g: arr(bp.g), a: norm3(arr(bp.a)) }, BAT_AXIS.top), bs0 = batPoint({ g: arr(bp.g), a: norm3(arr(bp.a)) }, BAT_AXIS.bladeStart);
            const hc = sphereCapsule(p, BALL.R, top, bs0, 0.03);
            if (hc) hit = { point: hc.point, normal: hc.normal, depth: hc.depth, local: [BAT_AXIS.bladeStart - (BAT_AXIS.bladeStart + BAT_AXIS.toe) / 2 - 0.05, 0, 0] };
          }
          if (hit) {
            const h = 0.0005;
            const p0 = st.ctrl.batAt(ts - h), p1 = st.ctrl.batAt(ts + h);
            const along = hit.local[0] + (BAT_AXIS.bladeStart + BAT_AXIS.toe) / 2;
            const q0 = batPoint({ g: arr(p0.g), a: norm3(arr(p0.a)) }, along), q1 = batPoint({ g: arr(p1.g), a: norm3(arr(p1.a)) }, along);
            const batVel = V.mul(V.sub(q1, q0), 1 / (2 * h));
            Object.assign(b, p);
            const res = resolveBatImpact(b, { g: arr(bp.g), a: norm3(arr(bp.a)), n: norm3(arr(bp.n)) }, hit, batVel, { soft: st.ctrl.softAt(ts) });
            if (!res) continue;
            b.vx = res.v.x; b.vy = res.v.y; b.vz = res.v.z;
            b.x += hit.normal.x * (hit.depth + 0.002); b.y += hit.normal.y * (hit.depth + 0.002); b.z += hit.normal.z * (hit.depth + 0.002);
            b.bounces = Math.max(1, b.bounces); b.groundedAfterHit = false;
            bs.hit = true; bs.contact = { ...res, t: ts, point: hit.point };
            const off = this.shot ? (ts - st.ctrl.tContact) * 1000 : null;
            this.timing = timingLabel(off, res);
            this.emit('batHit', { ...res, timing: this.timing, offsetMs: off, point: hit.point, shot: this.shot && this.shot.id });
            this._beginFielding();
            return;
          }
        }
      }
    }
    // Pads / body (only before bat contact)
    if (!bs.padHit && Math.abs(b.z + 1.0) < 1.4) {
      const B = st.rig.bones;
      const P = (n) => boneWorldPos(B[n]);
      const caps = [['shin_L', 'foot_L', 0.075], ['shin_R', 'foot_R', 0.075], ['thigh_L', 'shin_L', 0.08], ['thigh_R', 'shin_R', 0.08], ['hips', 'neck', 0.15]];
      for (const [a, c, r] of caps) {
        const pa = P(a), pc = P(c);
        const hc = sphereCapsule(b, BALL.R, { x: pa.x, y: pa.y, z: pa.z }, { x: pc.x, y: pc.y, z: pc.z }, r);
        if (hc) {
          const vn = b.vx * hc.normal.x + b.vy * hc.normal.y + b.vz * hc.normal.z;
          if (vn < 0) {
            // LBW: would the ball have gone on to hit the stumps?
            const lbw = this._lbwCheck(a.startsWith('shin') || a.startsWith('thigh'));
            b.vx -= 1.3 * vn * hc.normal.x; b.vy -= 1.3 * vn * hc.normal.y; b.vz -= 1.3 * vn * hc.normal.z;
            b.vx *= 0.35; b.vy *= 0.35; b.vz *= 0.35;
            b.x += hc.normal.x * hc.depth; b.y += hc.normal.y * hc.depth; b.z += hc.normal.z * hc.depth;
            bs.padHit = true; bs.lbw = lbw;
            this.emit('padHit', { part: a, lbw });
            if (lbw) { bs.lbwOut = true; }
          }
          break;
        }
      }
    }
  }

  _lbwCheck(leg) {
    if (!leg) return false;
    const b = this.ball, m = this.m;
    const fb = b.firstBounce;
    // Pitched outside leg stump → not out.
    if (fb && fb.x * m < -(PITCH.STUMP_X[2] + BALL.R)) return false;
    // Impact outside the line of off stump while playing a shot → not out (simplified: any impact outside off).
    if (b.x * m > PITCH.STUMP_X[2] + BALL.R + 0.01) return false;
    // Project the path on (straight-line + gravity) to the stumps.
    const pr = makeBall({ x: b.x, y: b.y, z: b.z }, { x: b.vx, y: b.vy, z: b.vz });
    pr.bounces = 1;
    for (let k = 0; k < 600 && pr.z < 0; k++) stepBall(pr, 0.001);
    return Math.abs(pr.x) <= PITCH.STUMP_X[2] + PITCH.STUMP_R + BALL.R && pr.y - BALL.R <= PITCH.STUMP_H;
  }

  _checkStumps(tt) {
    const bs = this.ballState, b = this.ball;
    if (bs.bowled || b.z < -0.3 || b.z > 0.3) return;
    for (const x of PITCH.STUMP_X) {
      if (sphereStump(b, BALL.R, x, 0, PITCH.STUMP_R, PITCH.STUMP_H)) {
        bs.bowled = true; bs.deflected = bs.padHit;
        this.emit('stumpsHit', { x: b.x, y: b.y });
        b.vz *= -0.2; b.vx *= 0.4;
        return;
      }
    }
  }

  _ballPassed() {
    const bs = this.ballState, b = this.ball, m = this.m;
    bs.passed = true;
    // Wide: untouched and outside the wide guideline (off side), well down the leg side, or over head height.
    const at = { x: b.x * m, y: b.y };
    if (!bs.padHit && !bs.noBall && (at.x > PITCH.WIDE_X || at.x < -0.75 || at.y > 1.95)) { bs.wide = true; this.emit('wide', {}); }
    // Beamer: full toss above waist height → no-ball.
    if (!bs.noBall && b.bounces === 0 && at.y > 1.05) { bs.noBall = true; this.emit('noBall', { reason: 'above waist' }); }
    if (bs.lbwOut && !bs.noBall) { bs.dismissal = 'lbw'; }
    this.emit('passed', { beaten: !!(this.shot && !bs.hit) });
  }

  _stepKeeper(dt) {
    const bs = this.ballState, b = this.ball, kp = this.keeper;
    if (bs.keeperTook || bs.keeperFumble) return;
    // Keeper moves laterally towards the line and takes the ball as it arrives.
    const target = predictAtZ(b, kp.z - 0.2, 2) || { x: b.x, y: b.y, t: this.t };
    kp.x += clamp(target.x - kp.x, -4 * dt, 4 * dt);
    if (b.z >= kp.z - 0.35 || (b.bounces > 2 && Math.hypot(b.vx, b.vz) < 2)) {
      const reach = Math.hypot(b.x - kp.x, b.y - 0.7);
      const p = this.cfg.difficulty === 'easy' ? 0.92 : this.cfg.difficulty === 'medium' ? 0.95 : 0.97;
      if (reach < 1.3 && this.rng() < p) {
        bs.keeperTook = true; bs.settled = true; b.vx = b.vy = b.vz = 0; b.x = kp.x; b.y = 0.6; b.z = kp.z - 0.3;
        this.emit('keeperTakes', { stumping: false });
        // Stumping: batter out of his ground with no part of a foot behind the popping crease.
        const pose = this.striker.ctrl.lastPose;
        if (pose && pose.feet && pose.feet.L.z < -POP - 0.05 && pose.feet.R.z < -POP - 0.05 && !bs.wide && !bs.noBall) { bs.stumped = true; this.emit('stumped', {}); }
      } else {
        bs.keeperFumble = true; this.emit('keeperMiss', {});
        this._beginFielding(true);
      }
    }
  }

  // ------------------------------------------------------------- fielding
  _beginFielding(byKeeperMiss) {
    const bs = this.ballState;
    const reactBase = ['hard','expert'].includes(this.cfg.difficulty) ? 0.22 : this.cfg.difficulty === 'medium' ? 0.3 : 0.38;
    const fl = this.fielders.map((f) => ({ id: f.id, x: f.x, z: f.z, speed: f.speed, reaction: reactBase + (1 - f.quality) * 0.12, reach: 0.9, f }));
    fl.push({ id: 'keeper', x: this.keeper.x, z: this.keeper.z, speed: 5.5, reaction: 0.2, reach: 1.2, f: this.keeper });
    const path = predictPath(this.ball);
    const plan = planInterception(path, fl);
    bs.fielding = { path, plan, t0: this.t, done: false };
    for (const f of this.fielders) f.state = 'watch';
    if (plan.chaser) { plan.chaser.f.state = 'chase'; plan.chaser.f.target = { x: plan.point.x, z: plan.point.z, t: this.t + plan.point.t }; }
    if (plan.boundary) {
      this.emit('boundaryBound', { kind: plan.boundary });
      // Nearest boundary fielder still gives chase (visual), but cannot stop it.
      const near = this.fielders.slice().sort((a, b) => dist2(a, last(path)) - dist2(b, last(path)))[0];
      if (near && !plan.chaser) { near.state = 'chase'; near.target = { x: last(path).x * 0.97, z: (last(path).z - PITCH.CENTRE_Z) * 0.97 + PITCH.CENTRE_Z, t: this.t + 3 }; }
    }
    // Others: the bowler-end fielder and keeper cover the stumps.
    this.emit('fieldingPlan', { kind: plan.kind, boundary: plan.boundary, chaser: plan.chaser && plan.chaser.id, byKeeperMiss: !!byKeeperMiss });
  }

  _stepFielding(dt) {
    const bs = this.ballState, fd = bs.fielding;
    if (!fd || bs.dead) return;
    const b = this.ball;
    // Boundary detection (rope) — the ball is still simulated physically.
    const r = Math.hypot(b.x, b.z - PITCH.CENTRE_Z);
    if (!bs.boundary && !bs.fieldedBy && r > PITCH.BOUNDARY_R) {
      bs.boundary = bs.groundedAfterHit || !bs.hit ? 4 : 6;
      bs.boundaryAt = this.phaseT + 0.8;
      this.emit('boundary', { runs: bs.boundary });
      if (this.run.active) this.run.ended = true;
    }
    // Fielders
    for (const f of [...this.fielders, this.keeper]) {
      if (f.state === 'chase' && f.target && !bs.fieldedBy) {
        const react = this.t - fd.t0 > (f === this.keeper ? 0.2 : 0.3);
        if (!react) continue;
        const d = Math.hypot(f.target.x - f.x, f.target.z - f.z);
        const tLeft = Math.max(0.05, f.target.t - this.t);
        const need = d / tLeft;
        const v = Math.min(f.speed || 6, Math.max(need, d > 0.3 ? 2.5 : 0));
        const step = Math.min(d, v * dt);
        if (d > 1e-3) { f.x += (f.target.x - f.x) / d * step; f.z += (f.target.z - f.z) / d * step; f.vx = (f.target.x - f.x) / d * v; f.vz = (f.target.z - f.z) / d * v; f.yaw = Math.atan2(f.target.x - f.x, f.target.z - f.z) * 180 / Math.PI; }
        // Ball arrives
        const db = Math.hypot(b.x - f.x, b.z - f.z);
        if (db < (fd.plan.kind === 'catch' ? 1.9 : 1.2) && b.y < 2.8 && this.t >= f.target.t - 0.08) this._fieldBall(f);
      }
      if (f.state === 'throw') this._stepThrow(f, dt);
    }
    // Ball rolling to a stop untouched (e.g. a defensive push) → nearest fielder walks in to collect.
    if (!bs.fieldedBy && !bs.boundary && Math.hypot(b.vx, b.vz) < 0.2 && b.y <= BALL.R + 0.01 && !fd.restRetarget) {
      fd.restRetarget = true;
      const near = [...this.fielders, this.keeper].sort((a, c) => dist2(a, b) - dist2(c, b))[0];
      near.state = 'chase'; near.target = { x: b.x, z: b.z, t: this.t + runTime(Math.sqrt(dist2(near, b)), 5) };
      fd.plan.kind = 'gather';
    }
    // Ball arriving at the stumps after a throw
    if (bs.throwTo && !bs.dead) this._stepThrowFlight(dt);
  }

  _fieldBall(f) {
    const bs = this.ballState, fd = bs.fielding, b = this.ball;
    const airborne = !bs.groundedAfterHit && bs.hit;
    if (airborne && fd.plan.kind === 'catch') {
      const p = catchProbability({ speed: Math.hypot(b.vx, b.vy, b.vz), y: b.y }, fd.plan.dist || 0, (f.quality || 0.8) * (['hard','expert'].includes(this.cfg.difficulty) ? 1 : this.cfg.difficulty === 'medium' ? 0.9 : 0.75));
      if (this.rng() < p && !bs.noBall) {
        bs.caught = true; bs.fieldedBy = f; f.state = 'caught'; f.caughtAt = this.t;
        b.vx = b.vy = b.vz = 0; b.x = f.x; b.y = 1.5; b.z = f.z;
        this.emit('catch', { fielder: f.id, dive: (fd.plan.dist || 0) > 0.2 });
        return;
      }
      if (this.rng() < p) { /* no-ball: caught but not out → treat as fielded */ }
      else {
        this.emit('drop', { fielder: f.id });
        b.vx *= 0.2; b.vz *= 0.2; b.vy = Math.abs(b.vy) * 0.2;
        fd.plan.kind = 'gather';
        f.target = { x: b.x, z: b.z, t: this.t + 0.7 }; // re-gather
        return;
      }
    }
    // Ground fielding: small misfield chance (believable mistakes).
    const misfield = this.rng() < (this.cfg.difficulty === 'easy' ? 0.1 : this.cfg.difficulty === 'medium' ? 0.06 : 0.035);
    if (misfield && !f.misfielded) {
      f.misfielded = true; this.emit('misfield', { fielder: f.id });
      b.vx *= 0.35; b.vz *= 0.35; f.target = { x: b.x + b.vx * 0.6, z: b.z + b.vz * 0.6, t: this.t + 0.9 };
      return;
    }
    bs.fieldedBy = f; f.state = 'throw'; f.throwT = 0;
    b.vx = b.vy = b.vz = 0; b.x = f.x; b.y = 0.9; b.z = f.z;
    // Throw to the end where a run-out is most likely.
    const r = this.run;
    let end = 'keeper';
    if (r.active) {
      const toBowler = r.dir > 0;
      end = (toBowler ? 1 - r.progress : r.progress) > 0.2 ? (toBowler ? 'bowler' : 'keeper') : (toBowler ? 'keeper' : 'bowler');
    } else {
      end = Math.abs(f.z - (-PITCH.LENGTH)) < Math.abs(f.z) ? 'bowler' : 'keeper';
    }
    f.throwEnd = end;
    this.emit('fielded', { fielder: f.id === 'keeper' ? 'keeper' : f.id, end });
  }

  _stepThrow(f, dt) {
    f.throwT += dt;
    if (f.throwT > 0.42 && !f.thrown) {
      f.thrown = true;
      const end = f.throwEnd === 'bowler' ? { x: 0, z: -PITCH.LENGTH } : { x: 0, z: 0 };
      const d = Math.hypot(end.x - f.x, end.z - f.z);
      const speed = Math.min(30, 14 + d * 0.4);
      this.ballState.throwTo = { ...end, from: { x: f.x, z: f.z }, t0: this.t, dur: d / speed + 0.05, endName: f.throwEnd };
      this.emit('throw', { end: f.throwEnd, distance: d });
    }
  }

  _stepThrowFlight() {
    const th = this.ballState.throwTo, b = this.ball;
    const u = clamp((this.t - th.t0) / th.dur, 0, 1);
    b.x = lerp(th.from.x, th.x, u); b.z = lerp(th.from.z, th.z, u);
    b.y = 1.0 + Math.sin(Math.PI * u) * Math.min(6, th.dur * 3.5);
    if (u >= 1 && !th.arrived) {
      th.arrived = true;
      // Run-out check at that end.
      const r = this.run;
      if (r.active && !r.ended) {
        const heading = r.dir > 0 ? 'bowler' : 'keeper';
        const atEnd = th.endName;
        const short = (heading === atEnd && r.progress < 0.995) || (heading !== atEnd && r.progress > 0.02);
        const collectP = this.cfg.difficulty === 'easy' ? 0.8 : 0.9;
        if (short && this.rng() < collectP) {
          this.ballState.runOut = { end: atEnd, batter: heading === atEnd ? (r.dir > 0 ? 'striker' : 'nonStriker') : (r.dir > 0 ? 'nonStriker' : 'striker') };
          // Who is out: the batter running to (or nearest to) that end.
          this.emit('runOut', this.ballState.runOut);
          r.ended = true;
          return;
        }
      }
      this.ballState.settled = true;
      this.emit('ballReturned', { end: th.endName });
    }
  }

  // --------------------------------------------------------------- running
  _stepRunning(dt) {
    const r = this.run;
    if (this.cfg.autoRun && !r.autoDecided && this.ballState && this.ballState.fielding && !r.ended) this._autoRunDecision();
    if (!r.active || r.ended) return;
    const elapsed = this.t - r.startedAt;
    const v = Math.min(6.2, 1.5 + elapsed * 4.5);
    const dir = r.back ? -1 : 1;
    r.progress += dir * (v * dt) / RUN_LEN;
    if (r.back && r.progress <= 0) { r.progress = 0; r.active = false; r.back = false; this.emit('runAborted'); return; }
    if (r.progress >= 1) {
      r.runs += 1; this.emit('runComplete', { runs: r.runs });
      if (r.queued && !this.ballState.settled && !this.ballState.boundary) {
        r.queued = false; r.progress = 0; r.dir = -r.dir; r.startedAt = this.t - 0.6;
      } else { r.progress = 1; r.active = false; }
    }
  }

  _autoRunDecision() {
    const bs = this.ballState;
    const fd = bs.fielding;
    if (!fd) return;
    const r = this.run;
    r.autoDecided = true;
    const tField = fd.plan.point ? fd.plan.point.t + 0.5 + (Math.hypot(fd.plan.point.x, fd.plan.point.z + 10) / 25) : 99;
    if (fd.plan.kind === 'catch' || fd.plan.boundary) return;
    if (tField > 3.8) { if (!r.active) this.callRun(); if (tField > 7) r.queued = true; }
  }

  // ------------------------------------------------------------- dead ball
  _deadBall(reason) {
    const bs = this.ballState;
    bs.dead = true;
    const r = this.run;
    const ev = { runs: 0, boundary: 0, extra: null, wicket: null };
    if (bs.noBall) ev.extra = 'noball'; else if (bs.wide) ev.extra = 'wide';
    const runsRun = r.runs;
    if (bs.boundary) ev.boundary = bs.boundary;
    else ev.runs = runsRun;
    if (!bs.hit && !ev.extra && (ev.runs || ev.boundary)) ev.extra = bs.padHit ? 'legbye' : 'bye';
    if (ev.extra === 'bye' || ev.extra === 'legbye') { if (ev.boundary === 6) ev.boundary = 4; }
    if (bs.bowled) ev.wicket = { kind: 'bowled', batter: 'striker' };
    else if (bs.caught) ev.wicket = { kind: 'caught', batter: 'striker' };
    else if (bs.dismissal === 'lbw' && !bs.hit) ev.wicket = { kind: 'lbw', batter: 'striker' };
    else if (bs.stumped) ev.wicket = { kind: 'stumped', batter: 'striker' };
    else if (bs.runOut) ev.wicket = { kind: 'runout', batter: bs.runOut.batter };
    // Batters crossed on an incomplete run before a run-out → the not-out batter's end matters.
    if (r.active && r.progress > 0.5 && !bs.runOut) ev.crossed = false;
    if (bs.caught || bs.bowled) { ev.runs = 0; ev.boundary = 0; }
    if (ev.extra === 'wide' && ev.boundary === 6) ev.boundary = 4;
    const before = { striker: this.innings.striker };
    const { summary } = Rules.applyBall(this.match, ev);
    // Keep the visual batters in sync with the rules' strike.
    if (summary.strikeChanged) this.strikerIdx = 1 - this.strikerIdx;
    if (summary.wicket) this.emit('wicket', { kind: summary.wicket.kind });
    if (summary.wicketDenied) this.emit('notOut', { reason: summary.wicketDenied === 'caught' ? 'no-ball' : 'free hit', kind: summary.wicketDenied });
    this.ai.observe({ ...this.plan, lineZone: this.plan.meta.lineZone }, { runs: summary.runs, wicket: summary.wicket, beaten: !!(this.shot && !bs.hit), edge: bs.contact && bs.contact.edge });
    this.lastOutcome = { ev, summary, reason, shot: this.shot, timing: this.timing, contact: bs.contact, plan: this.plan };
    this.emit('deadBall', this.lastOutcome);
    if (summary.overComplete) this.emit('overComplete', {});
    this.phase = 'dead'; this.phaseT = 0;
    void before;
  }

  _stepDead() {
    if (this.phaseT < (this.holdDead || 1.6)) return;
    const m = this.match;
    if (m.complete) { this._finish(); return; }
    if (this.innings.complete) { this.emit('inningsComplete', {}); this.startInnings(); if (m.complete) this._finish(); return; }
    const lastSym = this.innings.overHistory;
    if (lastSym[lastSym.length - 1].length === 0 && this.innings.balls > 0) this.newOver();
    this.phase = 'between'; this.phaseT = 0;
    this.ball = null; this.ballState = null;
    this.placeForNextBall(false);
  }

  // -------------------------------------------------------------- animation
  _animateCast(dt) {
    const t = this.t, m = this.m;
    // Batter on strike
    const st = this.striker, ns = this.nonStriker;
    const r = this.run;
    const runPos = (who) => {
      // Distance run so far in "lengths": the striker started at the batter's end, the non-striker
      // at the bowler's end; every completed run swaps their ends, so they cross mid-pitch.
      const zA = -POP + 0.3, zB = BOWL_POP_Z - 0.3;
      const u = r.runs + (r.active ? clamp(r.progress, 0, 1) : 0);
      const leg = Math.floor(u), f = u - leg;
      const fromBatterEnd = who === 'striker' ? leg % 2 === 0 : leg % 2 === 1;
      return fromBatterEnd ? lerp(zA, zB, f) : lerp(zB, zA, f);
    };
    if (r.active || r.runs > 0) {
      for (const [who, a] of [['striker', st], ['nonStriker', ns]]) {
        a.mode = 'run';
        const z = runPos(who), x = (who === 'striker' ? 0.6 : -0.6) * m;
        if (!a.walker) a.walker = new Walker(a.x || x, a.z || z, 0, a.rig.scale);
        const vz = (z - (a.z == null ? z : a.z)) / dt;
        a.x = x; a.z = z;
        const yaw = vz >= 0 ? 0 : 180;
        a.walker.update(t, [x, z], [0, vz], vz === 0 ? (a.yaw || 0) : yaw);
        a.yaw = vz === 0 ? (a.yaw || 0) : yaw;
        a.pose = bodyPose({ pos: [x, z], yaw: a.yaw, walker: a.walker, now: t, scale: a.rig.scale, arms: 'swing', lean: 10 });
        a.pose.bat = carryBat(a.pose, a.yaw);
      }
    } else {
      st.pose = st.ctrl.update(t);
      st.mode = 'bat';
      // Non-striker backs up as the bowler delivers.
      const target = this.phase === 'live' || (this.phase === 'runup' && this.phaseT > this.runTime - 0.6) ? BOWL_POP_Z + 1.0 : BOWL_POP_Z - 0.6;
      ns.z = ns.z == null ? target : ns.z + clamp(target - ns.z, -2 * dt, 2 * dt);
      ns.x = 0.95 * m;
      if (!ns.walker) ns.walker = new Walker(ns.x, ns.z, 0, ns.rig.scale);
      ns.walker.update(t, [ns.x, ns.z], [0, Math.abs(target - ns.z) > 0.05 ? Math.sign(target - ns.z) * 2 : 0], 0);
      ns.pose = bodyPose({ pos: [ns.x, ns.z], yaw: 0, walker: ns.walker, now: t, scale: ns.rig.scale, arms: 'swing', look: [0, 1, 0] });
      ns.pose.bat = carryBat(ns.pose, 0);
    }
    // Bowler
    const bw = this.bowler;
    if (this.phase === 'runup' || this.phase === 'live' || this.phase === 'dead') {
      const tRel = this.phase === 'runup' ? this.phaseT - this.runTime : (this.ballState ? t - this.ballState.released : 1);
      const res = bowlingPose(Math.min(tRel, 3), { kind: this.bowlerKind, runTime: this.runTime || 2.3, walker: bw.walker, now: t, frontZ: this.frontZ || BOWL_POP_Z - 0.15, scale: bw.rig.scale, look: this.ball ? [this.ball.x, this.ball.y, this.ball.z] : [0, 1, 0] });
      bw.pose = res.pose;
    } else {
      const p = [-0.3 * m, -30];
      if (!bw.walker) bw.walker = new Walker(p[0], p[1], 0, bw.rig.scale);
      bw.walker.update(t, p, [0, 0], 0);
      bw.pose = bodyPose({ pos: p, yaw: 0, walker: bw.walker, now: t, scale: bw.rig.scale, arms: 'rest' });
    }
    // Fielders & keeper
    const ballP = this.ball ? [this.ball.x, this.ball.y, this.ball.z] : [0, 1, -10];
    for (const f of this.fielders) {
      let vel = [0, 0];
      if (f.state === 'return' || (this.phase === 'between' && f.state !== 'chase')) {
        const dx = f.home.x - f.x, dz = f.home.z - f.z, d = Math.hypot(dx, dz);
        const v = d > 0.3 ? Math.min(6, 1 + d) : 0;
        if (d > 0.05) { f.x += dx / d * Math.min(d, v * dt); f.z += dz / d * Math.min(d, v * dt); vel = [dx / d * v, dz / d * v]; f.yaw = v > 0.5 ? Math.atan2(dx, dz) * 180 / Math.PI : faceBat(f); }
        else f.yaw = faceBat(f);
      } else if (f.state === 'chase') vel = [f.vx || 0, f.vz || 0];
      else if (f.state === 'watch') { f.yaw = Math.atan2(ballP[0] - f.x, ballP[2] - f.z) * 180 / Math.PI; }
      // Walk in with the bowler
      if (this.phase === 'runup' && this.phaseT > this.runTime - 0.9 && f.state === 'return') {
        const d = Math.hypot(f.x, f.z + 1.2) || 1;
        const v = 1.2; f.x -= f.x / d * v * dt; f.z -= (f.z + 1.2) / d * v * dt; vel = [-f.x / d * v, -(f.z + 1.2) / d * v];
      }
      f.walker.update(t, [f.x, f.z], vel, f.yaw);
      let arms = Math.hypot(vel[0], vel[1]) > 1.5 ? 'swing' : (this.phase === 'live' ? 'ready' : 'rest');
      let crouch = this.phase === 'live' && !(this.ballState && this.ballState.hit) ? 0.25 : 0;
      if (f.state === 'caught' || (f.state === 'chase' && this.ballState && this.ballState.fielding && this.ballState.fielding.plan.kind === 'catch' && Math.hypot(ballP[0] - f.x, ballP[2] - f.z) < 6)) {
        arms = { L: [ballP[0] - 0.08, Math.max(0.6, Math.min(2.3, ballP[1])), ballP[2]], R: [ballP[0] + 0.08, Math.max(0.6, Math.min(2.3, ballP[1])), ballP[2]] };
      }
      if (f.state === 'throw') { arms = throwArms([f.x, f.z], f.yaw, 0.95 + 0.45, clamp(f.throwT / 0.6, 0, 1)); crouch = 0; }
      if (f.state === 'chase' && this.ballState && !this.ballState.fieldedBy && this.ballState.fielding && this.ballState.fielding.plan.kind === 'gather' && Math.hypot(ballP[0] - f.x, ballP[2] - f.z) < 2.5) { crouch = 0.55; arms = { L: [ballP[0] - 0.06, 0.2, ballP[2]], R: [ballP[0] + 0.06, 0.2, ballP[2]] }; }
      f.pose = bodyPose({ pos: [f.x, f.z], yaw: f.yaw, walker: f.walker, now: t, scale: f.rig.scale, arms, crouch, look: ballP });
    }
    const kp = this.keeper;
    kp.yaw = 180;
    kp.walker.update(t, [kp.x, kp.z], [0, 0], 180);
    const kArms = this.ballState && this.ballState.keeperTook ? { L: [ballP[0] - 0.07, 0.65, ballP[2] + 0.2], R: [ballP[0] + 0.07, 0.65, ballP[2] + 0.2] } : 'keeper';
    const kCrouch = this.phase === 'runup' || (this.phase === 'live' && !(this.ballState && this.ballState.passed)) ? 0.85 : 0.2;
    if (kp.state !== 'throw' && kp.state !== 'chase') kp.pose = bodyPose({ pos: [kp.x, kp.z], yaw: 180, walker: kp.walker, now: t, scale: kp.rig.scale, arms: kArms, crouch: kCrouch, look: ballP });
    else kp.pose = bodyPose({ pos: [kp.x, kp.z], yaw: kp.yaw || 180, walker: kp.walker, now: t, scale: kp.rig.scale, arms: kp.state === 'throw' ? throwArms([kp.x, kp.z], kp.yaw || 180, 1.4, clamp((kp.throwT || 0) / 0.6, 0, 1)) : 'swing' });
    // Umpires (signal after the ball is dead)
    const sig = this.phase === 'dead' && this.lastOutcome ? umpireSignal(this.lastOutcome) : 'umpire';
    this.umpires.forEach((u, k) => {
      u.walker.update(t, [u.x, u.z], [0, 0], k === 0 ? 0 : 90 * m);
      u.pose = bodyPose({ pos: [u.x, u.z], yaw: k === 0 ? 0 : 90 * m, walker: u.walker, now: t, scale: u.rig.scale, arms: k === 0 ? sig : 'umpire', look: [0, 1, -10] });
    });
    function faceBat(f) { return Math.atan2(-f.x, -1.2 - f.z) * 180 / Math.PI; }
  }

  /** Match over: emitted exactly once. */
  _finish() {
    if (this.finished) return;
    this.finished = true; this.phase = 'over';
    this.emit('matchComplete', { result: this.match.result });
  }

  _snapshot() {
    return { t: this.t, ball: this.ball ? [this.ball.x, this.ball.y, this.ball.z] : null };
  }

  /** Apply every actor's pose to its rig (called by the renderer once per frame). */
  poseRigs() {
    const all = this.allActors();
    for (const a of all) if (a.pose) applyPose(a.rig, a.pose);
  }
  allActors() {
    const list = [...this.batters, this.keeper, ...this.fielders, ...this.umpires, this.bowler];
    return list;
  }
}

// ------------------------------------------------------------------ helpers
const arr = (v) => (Array.isArray(v) ? { x: v[0], y: v[1], z: v[2] } : v);
const norm3 = (v) => { const l = Math.hypot(v.x, v.y, v.z) || 1; return { x: v.x / l, y: v.y / l, z: v.z / l }; };
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
const last = (a) => a[a.length - 1];

/** A running/backing-up batter carries the bat in the bottom hand, pointing forward and down. */
function carryBat(pose, yaw) {
  const f = [Math.sin(yaw * Math.PI / 180), Math.cos(yaw * Math.PI / 180)];
  const r = [-Math.cos(yaw * Math.PI / 180), Math.sin(yaw * Math.PI / 180)];
  const p = pose.pelvis.p;
  return { g: [p[0] + r[0] * 0.25 + f[0] * 0.15, p[1] - 0.05, p[2] + r[1] * 0.25 + f[1] * 0.15], a: [f[0] * 0.8, -0.6, f[1] * 0.8], n: [r[0], 0, r[1]] };
}

function umpireSignal(o) {
  if (o.summary.wicket) return 'signalOut';
  if (o.ev.boundary === 6) return 'signalSix';
  if (o.ev.boundary === 4) return 'signalFour';
  if (o.ev.extra === 'wide') return 'signalWide';
  return 'umpire';
}

/** Graduated timing feedback derived from the real contact (never replaces the physics). */
export function timingLabel(offsetMs, contact) {
  if (offsetMs == null) return { label: 'Played', grade: 'good' };
  const a = Math.abs(offsetMs);
  if (contact && contact.edge) return { label: offsetMs < 0 ? 'Late — edged' : 'Early — edged', grade: 'bad', offsetMs };
  if (a <= 18) return { label: 'Perfect', grade: 'perfect', offsetMs };
  if (a <= 45) return { label: offsetMs < 0 ? 'Good (slightly late)' : 'Good (slightly early)', grade: 'good', offsetMs };
  return { label: offsetMs < 0 ? 'Late' : 'Early', grade: 'bad', offsetMs };
}
