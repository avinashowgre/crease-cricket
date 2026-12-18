// Cricket rules (deterministic scenarios), AI, fielding and full headless matches.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/js/game/rules.js';
import { BowlingAI } from '../src/js/game/ai.js';
import { planInterception, predictPath, runTime } from '../src/js/game/field.js';
import { GameSim, STEP_DT } from '../src/js/game/sim.js';
import { createRng, makeBall, predictAtZ } from '../src/js/physics/ball.js';

const fresh = (o = {}) => { const m = R.createMatch({ format: 'custom', overs: 2, wickets: 3, battingFirst: 0, ...o }); R.startInnings(m); return m; };
const legal = (m, n, runs = 0) => { for (let i = 0; i < n; i++) R.applyBall(m, { runs }); };

test.describe('Rules', () => {
  test('RUL-1 runs, boundaries and balls', () => {
    const m = fresh(); R.applyBall(m, { runs: 1 }); R.applyBall(m, { boundary: 4 }); R.applyBall(m, { boundary: 6 }); R.applyBall(m, { runs: 3 });
    const i = R.inn(m); assert.equal(i.runs, 14); assert.equal(i.balls, 4); assert.equal(i.fours, 1); assert.equal(i.sixes, 1);
  });
  test('RUL-2 strike rotation: odd runs swap, even do not, end of over swaps', () => {
    const m = fresh(); const i = R.inn(m);
    R.applyBall(m, { runs: 1 }); assert.equal(i.striker, 1);
    R.applyBall(m, { runs: 2 }); assert.equal(i.striker, 1);
    legal(m, 4); assert.equal(i.balls, 6); assert.equal(i.striker, 0, 'over change swaps ends');
  });
  test('RUL-3 wide: +1, not a legal ball, runs on a wide count as wides', () => {
    const m = fresh(); const i = R.inn(m);
    R.applyBall(m, { extra: 'wide' }); R.applyBall(m, { extra: 'wide', runs: 2 }); R.applyBall(m, { extra: 'wide', boundary: 4 });
    assert.equal(i.balls, 0); assert.equal(i.runs, 1 + 3 + 5); assert.equal(i.extras.wide, 9);
  });
  test('RUL-4 no-ball: +1, runs off bat to batter, free hit follows; only run out allowed on free hit', () => {
    const m = fresh(); const i = R.inn(m);
    R.applyBall(m, { extra: 'noball', boundary: 4 });
    assert.equal(i.runs, 5); assert.equal(i.batters[0].runs, 4); assert.equal(i.balls, 0); assert.equal(m.nextFreeHit, true);
    const r = R.applyBall(m, { runs: 0, wicket: { kind: 'bowled', batter: 'striker' } });
    assert.equal(i.wickets, 0); assert.equal(r.summary.wicketDenied, 'bowled'); assert.equal(m.nextFreeHit, false);
    R.applyBall(m, { extra: 'noball' }); R.applyBall(m, { runs: 1, wicket: { kind: 'runout', batter: 'nonStriker' } });
    assert.equal(i.wickets, 1, 'run out stands on a free hit');
  });
  test('RUL-5 byes and leg byes are extras, count as balls faced, not batter runs', () => {
    const m = fresh(); const i = R.inn(m);
    R.applyBall(m, { extra: 'bye', runs: 2 }); R.applyBall(m, { extra: 'legbye', boundary: 4 });
    assert.equal(i.runs, 6); assert.equal(i.extras.bye, 2); assert.equal(i.extras.legbye, 4); assert.equal(i.batters[0].runs, 0); assert.equal(i.balls, 2);
    assert.throws(() => R.applyBall(m, { extra: 'bye', boundary: 6 }));
  });
  test('RUL-6 dismissals: new batter in, bowler credit (not for run outs), all out ends innings', () => {
    const m = fresh({ wickets: 3 }); const i = R.inn(m);
    R.applyBall(m, { wicket: { kind: 'caught', batter: 'striker' } });
    assert.equal(i.striker, 2); assert.equal(i.bowlers[i.currentBowler].wickets, 1);
    R.applyBall(m, { runs: 1, wicket: { kind: 'runout', batter: 'nonStriker' } });
    assert.equal(i.bowlers[i.currentBowler].wickets, 1, 'no credit for run out');
    R.applyBall(m, { wicket: { kind: 'lbw', batter: 'striker' } });
    assert.equal(i.complete, true); assert.equal(i.endReason, 'all out');
  });
  test('RUL-7 overs complete the innings; target set; chase ends as soon as target is reached', () => {
    const m = fresh({ overs: 1 });
    legal(m, 6, 2); assert.equal(R.inn(m).complete, true);
    R.startInnings(m); const b = R.inn(m); assert.equal(b.target, 13);
    R.applyBall(m, { boundary: 6 }); R.applyBall(m, { boundary: 6 }); assert.equal(m.complete, false);
    R.applyBall(m, { runs: 1 }); assert.equal(m.complete, true);
    assert.match(m.result.text, /won by 3 wickets/);
  });
  test('RUL-8 defending total wins by runs; equal scores = tie', () => {
    const m = fresh({ overs: 1 }); legal(m, 6, 1); R.startInnings(m); legal(m, 6, 0);
    assert.equal(m.result.kind, 'win'); assert.match(m.result.text, /won by 6 runs/);
    const t = fresh({ overs: 1 }); legal(t, 6, 1); R.startInnings(t); legal(t, 6, 1);
    assert.equal(t.result.kind, 'tie');
  });
  test('RUL-9 completed match ignores further balls (no duplicate scoring)', () => {
    const m = fresh({ overs: 1 }); legal(m, 6); R.startInnings(m); legal(m, 6, 1);
    const before = JSON.stringify(m.innings); const r = R.applyBall(m, { boundary: 6 });
    assert.equal(r.summary.ignored, true); assert.equal(JSON.stringify(m.innings), before);
  });
  test('RUL-10 invalid events rejected; save/resume round-trips (incl. practice infinity)', () => {
    const m = fresh();
    for (const ev of [{ runs: -1 }, { runs: 1.5 }, { boundary: 5 }, { extra: 'beamer' }, { wicket: { kind: 'handled' } }]) assert.throws(() => R.applyBall(m, ev));
    R.applyBall(m, { runs: 3 });
    const back = R.deserialize(R.serialize(m)); assert.deepEqual(back.innings, m.innings);
    const p = R.createMatch({ format: 'practice' }); R.startInnings(p);
    assert.equal(R.deserialize(R.serialize(p)).overs, Infinity);
    assert.throws(() => R.deserialize('{"v":2}'));
  });
  test('RUL-11 bowler cannot bowl consecutive overs', () => {
    const m = fresh({ overs: 5 }); const i = R.inn(m);
    const a = R.chooseBowler(m); legal(m, 6); const b = R.chooseBowler(m);
    assert.notEqual(a, b); assert.equal(i.lastOverBowler, a);
  });
  test('RUL-12 statistical AI innings is deterministic and completes', () => {
    const run = () => { const m = fresh({ overs: 5, wickets: 10 }); R.simulateInnings(m, createRng(4)); return R.inn(m); };
    const a = run(), b = run();
    assert.equal(a.complete, true); assert.deepEqual([a.runs, a.wickets, a.balls], [b.runs, b.wickets, b.balls]);
  });
});

test.describe('AI and fielding', () => {
  test('AI-1 bowling AI adapts: avoids a zone that is being hit, targets a zone with dismissals', () => {
    const ai = new BowlingAI('hard', createRng(1));
    for (let k = 0; k < 6; k++) { ai.observe({ lengthType: 'short', lineZone: 'off' }, { runs: 6 }); ai.observe({ lengthType: 'full', lineZone: 'stumps' }, { runs: 0, wicket: true }); }
    const n = { short: 0, full: 0 };
    for (let k = 0; k < 400; k++) { const { o } = ai.plan({ kind: 'pace' }); if (o.lengthType in n) n[o.lengthType]++; }
    assert.ok(n.full > n.short * 2, JSON.stringify(n));
  });
  test('AI-2 difficulty changes precision, not information: expert lands closer to its plan', () => {
    const spread = (k) => { const ai = new BowlingAI(k, createRng(7)); let s = 0; for (let i = 0; i < 300; i++) { const { o } = ai.plan({ kind: 'pace' }); s += Math.abs(o.lineX - 0.2); } return s; };
    assert.ok(spread('expert') < spread('easy'));
  });
  test('FLD-1 interception: nearest capable fielder; boundary when nobody can get there', () => {
    const slow = makeBall({ x: 0, y: 0.1, z: -1.5 }, { x: 0, y: 0, z: -8 }); slow.bounces = 1; slow.groundedAfterHit = true;
    const p1 = planInterception(predictPath(slow), [{ id: 'a', x: 0, z: -15, speed: 7, reaction: 0.3, reach: 0.9 }, { id: 'b', x: 30, z: -20, speed: 7, reaction: 0.3, reach: 0.9 }]);
    assert.equal(p1.chaser.id, 'a'); assert.equal(p1.kind, 'gather');
    const rocket = makeBall({ x: 0, y: 1, z: -1.5 }, { x: 0, y: 19, z: -38 }); // ~43 m/s at 27°: carries the rope rocket.bounces = 1;
    const p2 = planInterception(predictPath(rocket), [{ id: 'a', x: 25, z: -10, speed: 7, reaction: 0.3, reach: 0.9 }]);
    assert.equal(p2.boundary, 6);
    assert.ok(runTime(30, 7) > 30 / 7, 'acceleration phase included');
  });
});

/** Drive a whole match headless with a simple automated batter. */
function playMatch(cfg, policy = 'sensible') {
  const sim = new GameSim({ autoRun: true, seed: 11, ...cfg });
  let steps = 0, pressed = null; const seen = new Set();
  while (sim.phase !== 'over' && steps++ < 120 * 60 * 25) {
    if (sim.phase === 'live' && sim.ball && !sim.ballState.hit && !sim.ballState.passed && pressed !== sim.ballState.released) {
      const a = predictAtZ(sim.ball, -1.9);
      if (a && a.t - sim.ball.t < 0.26) { pressed = sim.ballState.released; sim.playShot(policy === 'block' ? 'defend' : sim.rng() < 0.2 ? 'loft' : 'attack'); }
    }
    sim.step(STEP_DT);
    for (const e of sim.drainEvents()) seen.add(e.type);
  }
  return { sim, steps, seen };
}

test.describe('Full matches (headless, no soft locks)', () => {
  for (const [format, diff] of [['quick', 'easy'], ['quick', 'medium'], ['quick', 'hard'], ['custom', 'expert']]) {
    test(`GAME ${format}/${diff}: completes with a valid result`, () => {
      const { sim, seen } = playMatch({ format, difficulty: diff, overs: format === 'custom' ? 3 : undefined, wickets: format === 'custom' ? 4 : undefined, battingFirst: diff === 'medium' ? 0 : 1 });
      assert.equal(sim.phase, 'over', 'match reached the end (no soft lock)');
      assert.ok(sim.match.complete && sim.match.result, 'result present');
      assert.ok(seen.has('release') && seen.has('deadBall'));
      for (const i of sim.match.innings) { assert.ok(i.balls <= sim.match.overs * 6); assert.ok(i.wickets <= sim.match.maxWickets); }
    });
  }
  test('GAME-2 shot timing changes outcomes: early / perfect / late give different results', () => {
    const outcome = (offsetMs) => {
      const sim = new GameSim({ format: 'practice', difficulty: 'easy', seed: 21, bowlerKind: 'pace', practiceFocus: 'full' });
      let pressed = false, res = null;
      for (let k = 0; k < 120 * 12 && !res; k++) {
        if (sim.phase === 'live' && !pressed && sim.ball) {
          const a = predictAtZ(sim.ball, -1.88);
          if (a && a.t - sim.ball.t <= 0.26 - offsetMs / 1000) { sim.setAim(0); sim.playShot('attack'); pressed = true; }
        }
        sim.step(STEP_DT);
        for (const e of sim.drainEvents()) if (e.type === 'batHit') res = { dir: Math.atan2(e.v.x, -e.v.z) * 180 / Math.PI, speed: e.speedOut, region: e.region };
        if (sim.phase === 'dead' && !res) res = { miss: true };
      }
      return res;
    };
    const early = outcome(+70), perfect = outcome(0), late = outcome(-70);
    assert.ok(perfect && !perfect.miss && perfect.region === 'middle', 'perfect timing middles it: ' + JSON.stringify(perfect));
    const key = (o) => (o.miss ? 'miss' : `${o.region}:${Math.round(o.dir / 10)}:${Math.round(o.speed / 5)}`);
    assert.notEqual(key(early), key(perfect)); assert.notEqual(key(late), key(perfect));
  });
  test('GAME-3 AI cannot see player input: delivery plans are identical whatever the player does', () => {
    const plans = (type) => { const s = new GameSim({ format: 'practice', difficulty: 'medium', seed: 5 }); const out = []; let pr = null;
      for (let k = 0; k < 120 * 25 && out.length < 3; k++) { if (s.phase === 'live' && s.ballState && pr !== s.ballState.released) { pr = s.ballState.released; out.push(s.plan.lengthType + s.plan.kmh.toFixed(1)); s.playShot(type); } s.step(STEP_DT); s.drainEvents(); }
      return out[0]; };
    assert.equal(plans('attack'), plans('defend'), 'first delivery is decided before any input');
  });
  test('GAME-4 blocking every ball never scores off the bat and never soft-locks', () => {
    const { sim } = playMatch({ format: 'quick', difficulty: 'easy', battingFirst: 0 }, 'block');
    const mine = sim.match.innings.find((i) => i.batting === 0);
    assert.equal(sim.phase, 'over');
    assert.ok(mine.fours + mine.sixes <= 1);
  });
});
