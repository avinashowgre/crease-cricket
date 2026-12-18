// For many deliveries: press at an exact timing offset, report shot, reach, contact, exit velocity, result.
import { GameSim, STEP_DT } from '../src/js/game/sim.js';
import { predictAtZ } from '../src/js/physics/ball.js';
import { SHOTS } from '../src/js/anim/shots.js';
const N = Number(process.argv[2] || 30), offset = Number(process.argv[3] || 0), type = process.argv[4] || 'attack', diff = process.argv[5] || 'easy';
const sim = new GameSim({ format: 'practice', difficulty: diff, seed: 77, autoRun: true });
let n = 0, pressed = null; const rows = []; let cur = null;
while (n < N) {
  if (sim.phase === 'live' && sim.ball && !sim.ballState.hit && !sim.ballState.passed && pressed !== sim.ballState.released) {
    // time to arrival at the contact plane of the shot the batter will choose (approximate with -1.6)
    const read = sim._read();
    const tryId = (await import('../src/js/anim/shots.js')).selectShot({ type, dir: null, foot: null }, { ...read, x: read.x });
    const cz = SHOTS[tryId].contact ? SHOTS[tryId].contact[2] : -1.6;
    const arr = predictAtZ(sim.ball, cz);
    if (arr && arr.t - sim.ball.t <= 0.26 - offset / 1000) {
      const id = sim.playShot(type); pressed = sim.ballState.released;
      cur = { len: sim.plan.lengthType, kmh: Math.round(sim.plan.kmh), line: +read.x.toFixed(2), h: +read.y.toFixed(2), shot: id, reach: sim.striker.ctrl.reachable };
    }
  }
  sim.step(STEP_DT);
  for (const e of sim.drainEvents()) {
    if (e.type === 'batHit' && cur) { cur.hit = e.region; cur.exit = Math.round(e.speedOut * 3.6); cur.ms = Math.round(e.offsetMs); cur.dir = Math.round(Math.atan2(e.v.x, -e.v.z) * 180 / Math.PI); cur.elev = Math.round(Math.atan2(e.v.y, Math.hypot(e.v.x, e.v.z)) * 180 / Math.PI); }
    if (e.type === 'padHit' && cur) cur.pad = e.part;
    if (e.type === 'fieldingPlan' && cur) cur.plan = e.kind + (e.boundary ? e.boundary : '') + '@' + (sim.ballState.fielding.plan.point ? sim.ballState.fielding.plan.point.t.toFixed(1) : '-');
    if (e.type === 'runComplete' && cur) cur.ran = e.runs;
    if (e.type === 'deadBall') { if (cur) { cur.out = (e.summary.wicket && e.summary.wicket.kind) || (e.ev.boundary ? e.ev.boundary + 'b' : e.ev.runs + 'r') + (e.ev.extra ? '/' + e.ev.extra : ''); rows.push(cur); } cur = null; n++; }
  }
}
console.table(rows);
const hits = rows.filter((r) => r.hit).length; console.log('contacts', hits, '/', rows.length);
