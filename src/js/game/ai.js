// Adaptive bowling AI. Uses only observed outcomes of previous balls (never the player's input).
import { DIFFICULTY } from '../physics/ball.js';

const LENS = ['yorker', 'full', 'good', 'short', 'bouncer'];
const LINES = { leg: [-0.2, -0.05], stumps: [-0.05, 0.12], off: [0.12, 0.32], wideOff: [0.32, 0.55] };

export class BowlingAI {
  constructor(diffKey, rng) {
    this.d = DIFFICULTY[diffKey] || DIFFICULTY.medium; this.rng = rng;
    this.key = diffKey;
    this.zone = {};                 // "length|line" → {balls, runs, outs, beaten}
    this.spell = 0;
  }
  zoneKey(len, line) { return `${len}|${line}`; }
  /** Learn from a completed ball. */
  observe(plan, out) {
    const k = this.zoneKey(plan.lengthType, plan.lineZone);
    const z = (this.zone[k] ||= { balls: 0, runs: 0, outs: 0, beaten: 0 });
    z.balls++; z.runs += out.runs || 0; if (out.wicket) z.outs++; if (out.beaten || out.edge) z.beaten++;
  }
  newSpell() { this.spell = 0; }
  /**
   * Decide the next delivery. ctx = {kind:'pace'|'spin', oversLeft, reqRate, wicketsLeft, batterHand, pitch}
   * Returns overrides for planDelivery plus metadata.
   */
  plan(ctx) {
    const r = this.rng, d = this.d;
    const spin = ctx.kind === 'spin';
    const death = ctx.oversLeft != null && ctx.oversLeft <= 2;
    const pressure = ctx.reqRate != null && ctx.reqRate > 9;
    // Base length weights by bowler type and phase.
    let w = spin ? { full: 0.42, good: 0.48, short: 0.1 }
      : death ? { yorker: 0.38, full: 0.16, good: 0.18, short: 0.12, bouncer: 0.16 }
        : { yorker: 0.07, full: 0.26, good: 0.42, short: 0.15, bouncer: 0.1 };
    if (ctx.pitch === 'green' && !spin) { w.good = (w.good || 0) + 0.15; w.full = (w.full || 0) + 0.05; }
    if (ctx.pitch === 'hard' && !spin) w.bouncer = (w.bouncer || 0) + 0.06;
    // Adapt: steer away from zones that leak runs, towards zones where the batter struggles.
    const lineKeys = Object.keys(LINES);
    const scoreZone = (len, line) => {
      const z = this.zone[this.zoneKey(len, line)];
      if (!z || z.balls < 2) return 1;
      const rpb = z.runs / z.balls, trouble = (z.outs * 3 + z.beaten) / z.balls;
      return Math.max(0.15, 1 + trouble * 1.5 - Math.max(0, rpb - 1) * 0.6);
    };
    const cands = [];
    for (const len of Object.keys(w)) for (const line of lineKeys) {
      let lw = line === 'off' ? 1.4 : line === 'stumps' ? 1.2 : line === 'wideOff' ? 0.6 : 0.5;
      if (len === 'yorker') lw = line === 'stumps' ? 2 : 0.6;
      cands.push({ len, line, wt: w[len] * lw * scoreZone(len, line) });
    }
    // Harder bowlers commit to the best plan more often; easier ones are more random.
    const sharp = (this.key === 'hard' || this.key === 'expert') ? 2.2 : this.key === 'medium' ? 1.4 : 1;
    const tot = cands.reduce((s, c) => s + c.wt ** sharp, 0);
    let x = r() * tot, pick = cands[0];
    for (const c of cands) { x -= c.wt ** sharp; if (x <= 0) { pick = c; break; } }
    // Execution error (precision depends on difficulty), variations, fatigue.
    const sigmaL = (this.key === 'hard' || this.key === 'expert') ? 0.35 : this.key === 'medium' ? 0.65 : 1.0;
    const sigmaX = (this.key === 'hard' || this.key === 'expert') ? 0.06 : this.key === 'medium' ? 0.1 : 0.16;
    const gauss = () => { const u = Math.max(1e-9, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const [x0, x1] = LINES[pick.line];
    const lineX = x0 + (x1 - x0) * r() + gauss() * sigmaX;
    const lenRange = { yorker: [0.9, 1.9], full: [2.2, 4.2], good: [4.6, 7.0], short: [7.4, 9.4], bouncer: [9.6, 11.8] }[pick.len];
    const bounceDist = Math.max(0.4, lenRange[0] + (lenRange[1] - lenRange[0]) * r() + gauss() * sigmaL * 0.5);
    const range = spin ? d.spin : d.pace;
    let kmh = range[0] + (range[1] - range[0]) * r();
    let variation = null;
    if (!spin && this.key !== 'easy' && r() < (death || pressure ? 0.2 : 0.08)) { kmh *= 0.8; variation = 'slower ball'; }
    kmh *= 1 - Math.min(0.06, this.spell * 0.008); // fatigue over a spell
    const swingDir = r() < 0.5 ? -1 : 1;
    const o = { lengthType: pick.len, lineX, bounceDist, kmh };
    if (!spin) o.swing = swingDir * (0.3 + 0.7 * r()) * d.swing;
    const meta = { lineZone: pick.line, variation, swingName: spin ? null : (swingDir > 0 ? 'outswing' : 'inswing') };
    return { o, meta };
  }
  endOver() { this.spell++; }
}
