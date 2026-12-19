// Batter animation controller: stance → trigger/backlift → shot → follow-through → recovery.
// The bat pose is a pure function of time (poseAt), so the physics can sample it at any substep
// and the rendered bat is exactly where the physics says it is.
import { STANCE, READY, LEAD, SHOTS, selectShot, mirrorPose } from './shots.js';
import { prepareClip, evaluateKeys, adaptShot, recoveryKeys } from './clip.js';
import { blendPose, constrainBatToReach } from './pose.js';
import { fitPose } from './fit.js';
import { BAT_AXIS } from '../physics/collide.js';

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const BLEND_IN = 0.07;
const HOLD = 0.2;

export class BatterController {
  constructor(opts = {}) {
    this.lefty = !!opts.lefty;
    this.rig = opts.rig || null;   // used to keep the bat within arm's reach (equipment stays attached)
    this.reset(0);
  }

  reset(now) {
    this.state = 'stance';
    this.tState = now;
    this.shot = null;
    this.keys = null;
    this.tContact = null;
    this.tTrigger = null;
    this.from = null;       // pose snapshot to blend from
    this.recover = null;
    this.tRecover = null;
    this.power = 0;
    this.lastPose = STANCE;
    // Shuffle across the crease (RH frame, metres): each foot side-steps to keep up, never slides.
    this.moveDir = 0; this.target = 0;
    this.feetOff = { L: 0, R: 0 }; this.step = null; this.lastT = now;
  }

  /** Hold to shuffle towards the off side (+1) or leg side (-1); 0 = stand still. RH frame. */
  setMove(dir) { this.moveDir = dir; }

  /** Advance the shuffle: target follows input; feet step one at a time (back foot leads). */
  _shuffle(t) {
    const dt = Math.max(0, Math.min(0.05, t - (this.lastT ?? t))); this.lastT = t;
    if (this.state === 'stance' || this.state === 'ready') this.target = Math.max(-0.45, Math.min(0.55, this.target + this.moveDir * 1.4 * dt));
    if (this.step) {
      const u = (t - this.step.t0) / 0.16;
      if (u >= 1) { this.feetOff[this.step.foot] = this.step.to; this.step = null; }
    }
    if (!this.step) {
      const order = this.target > this.feetOff.R ? ['R', 'L'] : ['L', 'R'];
      for (const f of order) {
        if (Math.abs(this.target - this.feetOff[f]) > 0.04) {
          const to = this.feetOff[f] + Math.max(-0.22, Math.min(0.22, this.target - this.feetOff[f]));
          this.step = { foot: f, from: this.feetOff[f], to, t0: t };
          break;
        }
      }
    }
  }
  _offsetAt(t) {
    const o = { L: this.feetOff.L, R: this.feetOff.R, lift: { L: 0, R: 0 } };
    if (this.step) {
      const u = Math.min(1, Math.max(0, (t - this.step.t0) / 0.16)), e = u * u * (3 - 2 * u);
      o[this.step.foot] = this.step.from + (this.step.to - this.step.from) * e;
      o.lift[this.step.foot] = Math.sin(Math.PI * u) * 0.05;
    }
    return o;
  }
  /** Shift a whole RH-frame pose across the crease. */
  _applyOffset(p, t) {
    const o = this._offsetAt(t);
    if (!o.L && !o.R && !o.lift.L && !o.lift.R) return p;
    const q = JSON.parse(JSON.stringify(p));
    const mid = (o.L + o.R) / 2;
    q.pelvis.p[0] += mid;
    for (const s of ['L', 'R']) { q.feet[s].x += o[s]; q.feet[s].lift = Math.max(q.feet[s].lift || 0, o.lift[s]); }
    if (q.bat) q.bat.g = [q.bat.g[0] + mid, q.bat.g[1], q.bat.g[2]];
    return q;
  }
  get offset() { return (this.feetOff.L + this.feetOff.R) / 2; }

  /** Bowler is about to release: trigger movement and backlift. */
  trigger(now) {
    if (this.state !== 'stance') return;
    this.state = 'ready'; this.tTrigger = now; this.from = this._raw(now);
  }

  /**
   * Commit to a shot. intent: {type, dir, foot, power, fine}; read: what the batter judges of the ball
   * {length, x, y} plus aimAt(zPlane) → {x,y} predicted crossing (already includes the batter's read error).
   * Returns the chosen shot id (or null if a shot is already in progress).
   */
  commit(now, intent, read) {
    if (this.state === 'shot' || this.state === 'recover') return null;
    const m = this.lefty ? -1 : 1;
    // dir is already in batter terms (+1 = off side): the right-handed frame is the batter's frame, so no mirroring.
    const intentR = { ...intent };
    const readR = { ...read, x: read.x * m - this.offset };
    const id = selectShot(intentR, readR);
    const shot = SHOTS[id];
    let aim = null;
    if (shot.contact && read.aimAt) {
      const p = read.aimAt(shot.contact[2]);
      if (p) aim = { x: p.x * m - this.offset, y: p.y };
    }
    const ad = adaptShot(shot, aim, intent.power ? 1 : 0);
    this.from = this._raw(now);
    this.shot = shot; this.keys = ad.keys; this.contactPoint = ad.contact; this.reachable = ad.reachable;
    this.tPress = now; this.tContact = now + LEAD;
    this.state = 'shot'; this.tState = now;
    this.power = intent.power ? 1 : 0;
    return id;
  }

  /** Update the committed shot's aim (the batter adjusting to late movement). aimR is in the RH frame. */
  reaim(aimR, power) {
    if (this.state !== 'shot' || !this.shot || !this.shot.contact) return;
    const ad = adaptShot(this.shot, { x: aimR.x - this.offset, y: aimR.y }, power ? 1 : 0);
    this.keys = ad.keys; this.contactPoint = ad.contact; this.reachable = ad.reachable;
  }

  /** Advance state machine (call once per simulation step). */
  update(now) {
    this._shuffle(now);
    if (this.state === 'shot') {
      const end = this.keys[this.keys.length - 1].t;
      if (now - this.tContact > end + HOLD) {
        const fromPose = this._attach(this._shotPose(now)); // un-shifted; the shuffle offset is re-applied on top
        this.recover = recoveryKeys(fromPose, STANCE);
        if (this.rig) for (const k of this.recover.slice(1, -1)) fitPose(this.rig, k.pose, { maxIt: 25 });
        this.tRecover = now; this.state = 'recover';
      }
    } else if (this.state === 'recover') {
      if (now - this.tRecover > this.recover[this.recover.length - 1].t) { this.state = 'stance'; this.tState = now; this.shot = null; }
    }
    this.lastPose = this.poseAt(now);
    return this.lastPose;
  }

  get busy() { return this.state === 'shot' || this.state === 'recover'; }

  _shotPose(t) {
    const tc = t - this.tContact;
    const end = this.keys[this.keys.length - 1].t;
    return evaluateKeys(this.keys, Math.min(tc, end));
  }
  /** Equipment stays attached: keep the bat within reach and above the pitch (right-handed frame). */
  _attach(p) {
    if (this.rig) constrainBatToReach(this.rig, p);
    keepBatAboveGround(p);
    return p;
  }

  /** Pose in the right-handed frame (before mirroring), without side effects. */
  _raw(t) {
    switch (this.state) {
      case 'stance': {
        const b = Math.sin(t * 2 * Math.PI * 0.25); // breathing ~15 breaths/min
        const p = JSON.parse(JSON.stringify(STANCE));
        p.pelvis.p[1] += 0.004 * b; p.chest.pitch += 1.2 * b; p.bat.g[1] += 0.003 * b;
        return p;
      }
      case 'ready': {
        const k = smooth((t - this.tTrigger) / 0.32);
        return blendPose(this.from || STANCE, READY, k);
      }
      case 'shot': {
        const p = this._shotPose(t);
        const k = smooth((t - this.tPress) / BLEND_IN);
        return k < 1 && this.from ? blendPose(this.from, p, k) : p;
      }
      case 'recover': return evaluateKeys(this.recover, t - this.tRecover);
      default: return STANCE;
    }
  }

  /** Final pose (mirrored for left-handers). Pure: may be called for any time in the current state. */
  poseAt(t) {
    const raw = this._attach(this._applyOffset(this._raw(t), t));
    return this.lefty ? Object.assign(mirrorPose(raw), { lefty: true }) : raw;
  }

  batAt(t) { return this.poseAt(t).bat; }
  softAt(t) { return this.poseAt(t).soft || 0; }
}

/** Never let the toe of the bat sink into the pitch (blends can dip it slightly). */
function keepBatAboveGround(p) {
  if (!p.bat) return;
  const l = Math.hypot(...p.bat.a) || 1;
  const toeY = p.bat.g[1] + (p.bat.a[1] / l) * BAT_AXIS.toe;
  if (toeY < 0.008) p.bat.g = [p.bat.g[0], p.bat.g[1] + (0.008 - toeY), p.bat.g[2]];
}

export { LEAD, SHOTS, prepareClip };
