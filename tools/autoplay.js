// Headless full-match driver: plays matches with a simple automated batter and reports outcomes.
import { GameSim, STEP_DT } from '../src/js/game/sim.js';
const N = Number(process.argv[2] || 1), fmt = process.argv[3] || 'quick', diff = process.argv[4] || 'medium';
const totals = { balls: 0, contacts: 0, edges: 0, fours: 0, sixes: 0, wickets: {}, extras: {}, timing: {}, shots: {}, runsDist: {} };
for (let g = 0; g < N; g++) {
  const sim = new GameSim({ format: fmt, difficulty: diff, seed: 1000 + g, autoRun: true, battingFirst: g % 2 });
  let steps = 0, pressedFor = null;
  const t0 = Date.now();
  while (sim.phase !== 'over' && steps++ < 120 * 60 * 30) {
    // Auto batter: press at roughly the right moment with some error.
    if (sim.phase === 'live' && sim.ball && !sim.ballState.hit && !sim.ballState.passed && pressedFor !== sim.ballState.released) {
      const arr = (await import('../src/js/physics/ball.js')).predictAtZ(sim.ball, -1.9);
      if (arr && arr.t - sim.ball.t < 0.26 + (sim.rng() - 0.5) * 0.08) {
        const r = sim.rng();
        sim.setAim(r < 0.3 ? -1 : r < 0.6 ? 1 : null);
        sim.playShot(r < 0.15 ? 'loft' : r < 0.25 ? 'defend' : 'attack');
        pressedFor = sim.ballState.released;
      }
    }
    sim.step(STEP_DT);
    for (const e of sim.drainEvents()) {
      if (e.type === 'batHit') { totals.contacts++; if (e.edge) totals.edges++; totals.timing[e.timing.grade] = (totals.timing[e.timing.grade] || 0) + 1; }
      if (e.type === 'shot') totals.shots[e.id] = (totals.shots[e.id] || 0) + 1;
      if (e.type === 'deadBall') {
        totals.balls++;
        const ev = e.ev; if (ev.boundary === 4) totals.fours++; if (ev.boundary === 6) totals.sixes++;
        if (e.summary.wicket) totals.wickets[e.summary.wicket.kind] = (totals.wickets[e.summary.wicket.kind] || 0) + 1;
        if (ev.extra) totals.extras[ev.extra] = (totals.extras[ev.extra] || 0) + 1;
        const k = ev.boundary || ev.runs; totals.runsDist[k] = (totals.runsDist[k] || 0) + 1;
      }
    }
  }
  const m = sim.match;
  console.log(`game ${g}: ${m.innings.map((i) => `${i.runs}/${i.wickets} (${Math.floor(i.balls / 6)}.${i.balls % 6})`).join(' vs ')} → ${m.result && m.result.text} | phase ${sim.phase} | ${(Date.now() - t0)} ms, ${steps} steps`);
}
console.log(JSON.stringify(totals));
