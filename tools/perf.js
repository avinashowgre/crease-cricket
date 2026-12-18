// CPU cost of the simulation + animation per frame (render-independent), measured in Node.
import { GameSim, STEP_DT } from '../src/js/game/sim.js';
import { predictAtZ } from '../src/js/physics/ball.js';
const sim = new GameSim({ format: 'quick', difficulty: 'medium', seed: 3, autoRun: true, battingFirst: 0 });
const frame = []; const steps = []; let pressed = null;
for (let f = 0; f < 60 * 120; f++) {              // two minutes at 60 fps
  const t0 = performance.now();
  for (let k = 0; k < 2; k++) {                   // 120 Hz sim → 2 steps per 60 Hz frame
    if (sim.phase === 'live' && sim.ball && !sim.ballState.hit && pressed !== sim.ballState.released) { const p = predictAtZ(sim.ball, -1.88); if (p && p.t - sim.ball.t <= 0.26) { pressed = sim.ballState.released; sim.playShot('attack'); } }
    const s0 = performance.now(); sim.step(STEP_DT); steps.push(performance.now() - s0); sim.drainEvents();
    if (sim.phase === 'over') break;
  }
  sim.poseRigs();                                 // IK for all 15 characters, once per rendered frame
  frame.push(performance.now() - t0);
  if (sim.phase === 'over') break;
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * p)].toFixed(3); };
console.log(JSON.stringify({ frames: frame.length, frameMs: { median: pct(frame, 0.5), p95: pct(frame, 0.95), p99: pct(frame, 0.99), max: Math.max(...frame).toFixed(2) }, simStepMs: { median: pct(steps, 0.5), p99: pct(steps, 0.99) } }));
