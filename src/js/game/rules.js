// Cricket rules and match state. Pure data + functions (no rendering) so they can be tested
// deterministically. Formats are configuration, not code paths.

export const FORMATS = Object.freeze({
  practice: { key: 'practice', label: 'Practice nets', overs: Infinity, wickets: Infinity, innings: 1, freeHit: true },
  quick: { key: 'quick', label: 'Quick match (2 overs)', overs: 2, wickets: 3, innings: 2, freeHit: true },
  custom: { key: 'custom', label: 'Custom', overs: 5, wickets: 10, innings: 2, freeHit: true },
  t20: { key: 't20', label: 'T20', overs: 20, wickets: 10, innings: 2, freeHit: true },
  odi: { key: 'odi', label: 'ODI', overs: 50, wickets: 10, innings: 2, freeHit: true },
});

/**
 * Ball outcome ("event") shape:
 * { runs: n (completed runs off the bat or as byes), boundary: 0|4|6,
 *   extra: null|'wide'|'noball'|'bye'|'legbye',
 *   wicket: null|{kind:'bowled'|'caught'|'lbw'|'runout'|'stumped'|'hitwicket', batter:'striker'|'nonStriker', fielder?},
 *   shot?: string }
 */
export function createMatch(cfg) {
  const fmt = FORMATS[cfg.format] || FORMATS.quick;
  const overs = cfg.overs != null ? cfg.overs : fmt.overs;
  const wickets = cfg.wickets != null ? cfg.wickets : fmt.wickets;
  if (!(overs > 0) || !(wickets > 0)) throw new Error('overs and wickets must be positive');
  return {
    format: fmt.key, overs, maxWickets: wickets, inningsCount: fmt.innings, freeHit: fmt.freeHit,
    teams: cfg.teams || [{ name: 'Home', players: defaultPlayers('H') }, { name: 'Away', players: defaultPlayers('A') }],
    userTeam: cfg.userTeam != null ? cfg.userTeam : 0,
    battingFirst: cfg.battingFirst != null ? cfg.battingFirst : 0,
    innings: [], current: -1, result: null, complete: false, nextFreeHit: false, log: [],
  };
}

const FIRST = ['Arjun', 'Liam', 'Kofi', 'Mateo', 'Ravi', 'Tom', 'Imran', 'Josh', 'Dinesh', 'Sam', 'Wei', 'Callum', 'Nadeem', 'Owen', 'Kiran', 'Ben', 'Tariq', 'Luca', 'Dev', 'Aaron', 'Hamish', 'Yusuf'];
const LAST = ['Rao', 'Clarke', 'Mensah', 'Silva', 'Patel', 'Hughes', 'Khan', 'Barker', 'Perera', 'Wilde', 'Chen', 'Fraser', 'Iqbal', 'Morgan', 'Nair', 'Stokes', 'Aziz', 'Rossi', 'Menon', 'Price', 'Lowe', 'Okafor'];
/** Fictional squads (no real-player likenesses). */
export function defaultPlayers(p) {
  const off = p === 'H' ? 0 : 11;
  return Array.from({ length: 11 }, (_, i) => ({ id: p + i, name: `${FIRST[(i + off) % FIRST.length][0]}. ${LAST[(i * 7 + off) % LAST.length]}`, bat: i < 7 ? 70 - i * 3 : 40 - (i - 7) * 8, hand: i % 4 === 2 ? 'L' : 'R' }));
}

export function startInnings(m) {
  if (m.complete) return m;
  const idx = m.innings.length;
  if (idx >= m.inningsCount) return m;
  const batting = idx === 0 ? m.battingFirst : 1 - m.battingFirst;
  const target = idx === 1 ? m.innings[0].runs + 1 : null;
  m.innings.push({
    batting, bowling: 1 - batting, runs: 0, wickets: 0, balls: 0, extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
    striker: 0, nonStriker: 1, nextBatter: 2, batters: {}, bowlers: {}, overHistory: [[]], fours: 0, sixes: 0, target, complete: false, endReason: null,
    currentBowler: 0, lastOverBowler: null, fallOfWickets: [],
  });
  m.current = idx;
  return m;
}

export const inn = (m) => m.innings[m.current];
export const oversText = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;
export const runRate = (runs, balls) => (balls ? runs / (balls / 6) : 0);
export function requiredRate(m) {
  const i = inn(m); if (!i || i.target == null) return null;
  const left = m.overs * 6 - i.balls; if (left <= 0) return null;
  return Math.max(0, (i.target - i.runs) / (left / 6));
}

function bat(i, idx) { return (i.batters[idx] ||= { runs: 0, balls: 0, fours: 0, sixes: 0, out: null }); }
function bowl(i, idx) { return (i.bowlers[idx] ||= { balls: 0, runs: 0, wickets: 0, maidens: 0, overRuns: 0 }); }

/**
 * Apply one delivery's outcome. Returns {match, summary} where summary tells the caller what
 * happened (over completed, innings completed, strike changed …). Mutates and returns the match.
 */
export function applyBall(m, ev) {
  if (m.complete) return { match: m, summary: { ignored: true } };
  const i = inn(m);
  if (!i || i.complete) return { match: m, summary: { ignored: true } };
  validateEvent(ev);
  const s = { legal: true, runs: 0, overComplete: false, inningsComplete: false, strikeChanged: false, freeHit: m.nextFreeHit };
  const wasFreeHit = m.nextFreeHit;
  const extra = ev.extra || null;
  const bt = bat(i, i.striker), bw = bowl(i, i.currentBowler);
  let total = 0, symbol;
  if (extra === 'wide') {
    s.legal = false;
    total = 1 + (ev.runs || 0) + (ev.boundary === 4 ? 4 : 0);
    i.extras.wide += total; bw.runs += total; bw.overRuns += total;
    symbol = total > 1 ? `${total}wd` : 'wd';
  } else if (extra === 'noball') {
    s.legal = false;
    const offBat = (ev.runs || 0) + (ev.boundary || 0);
    total = 1 + offBat;
    i.extras.noball += 1; bt.runs += offBat; bt.balls += 1; bw.runs += total; bw.overRuns += total;
    if (ev.boundary === 4) { bt.fours++; i.fours++; } if (ev.boundary === 6) { bt.sixes++; i.sixes++; }
    symbol = offBat ? `nb+${offBat}` : 'nb';
  } else if (extra === 'bye' || extra === 'legbye') {
    total = (ev.runs || 0) + (ev.boundary === 4 ? 4 : 0);
    i.extras[extra] += total; bt.balls += 1;
    symbol = total ? `${total}${extra === 'bye' ? 'b' : 'lb'}` : '•';
  } else {
    const offBat = (ev.runs || 0) + (ev.boundary || 0);
    total = offBat; bt.runs += offBat; bt.balls += 1; bw.runs += total; bw.overRuns += total;
    if (ev.boundary === 4) { bt.fours++; i.fours++; } if (ev.boundary === 6) { bt.sixes++; i.sixes++; }
    symbol = offBat === 0 ? '•' : String(offBat);
  }
  i.runs += total; s.runs = total;
  if (s.legal) { i.balls += 1; bw.balls += 1; }

  // Wickets (free hit: only run out is possible; on a no-ball only run out / stumping-free rules)
  let w = ev.wicket || null;
  if (w) {
    const allowed = wasFreeHit || extra === 'noball' ? ['runout'] : extra === 'wide' ? ['runout', 'stumped', 'hitwicket'] : ['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'];
    if (!allowed.includes(w.kind)) { s.wicketDenied = w.kind; w = null; }
  }
  if (w) {
    const outIdx = w.batter === 'nonStriker' ? i.nonStriker : i.striker;
    bat(i, outIdx).out = w.kind;
    if (w.kind !== 'runout') bw.wickets += 1;
    i.wickets += 1; s.wicket = w;
    i.fallOfWickets.push({ runs: i.runs, balls: i.balls, batter: outIdx });
    symbol = symbol === '•' ? 'W' : `${symbol}W`;
    // New batter comes in at the end of the dismissed batter.
    if (m.maxWickets === Infinity) {
      // Practice nets: dismissals are counted but the same batters carry on.
    } else if (i.wickets < m.maxWickets && i.nextBatter < 11) {
      const nb = i.nextBatter++;
      if (w.batter === 'nonStriker') i.nonStriker = nb; else i.striker = nb;
      // If they crossed before a run out, ev.crossed swaps who faces next.
    }
  }
  // Strike rotation: odd completed runs (incl. byes/leg-byes and runs on wides/no-balls).
  const ranRuns = extra === 'wide' ? (ev.runs || 0) : extra === 'noball' ? (ev.runs || 0) : (ev.runs || 0);
  if (ranRuns % 2 === 1 || ev.crossed) { swap(i); s.strikeChanged = true; }
  i.overHistory[i.overHistory.length - 1].push(symbol);
  m.nextFreeHit = m.freeHit && extra === 'noball' ? true : (s.legal ? false : m.nextFreeHit);

  // End of over: change ends.
  if (s.legal && i.balls % 6 === 0) {
    s.overComplete = true;
    if (bw.overRuns === 0) bw.maidens += 1;
    bw.overRuns = 0;
    swap(i); s.strikeChanged = !s.strikeChanged;
    i.lastOverBowler = i.currentBowler;
    i.overHistory.push([]);
  }
  // Innings / match end
  const allOut = m.maxWickets !== Infinity && i.wickets >= Math.min(m.maxWickets, 10);
  const oversDone = i.balls >= m.overs * 6;
  const chased = i.target != null && i.runs >= i.target;
  if (allOut || oversDone || chased) {
    i.complete = true; s.inningsComplete = true;
    i.endReason = chased ? 'target reached' : allOut ? 'all out' : 'overs completed';
    finishIfDone(m);
  }
  m.log.push({ innings: m.current, ev, symbol, score: `${i.runs}/${i.wickets}`, overs: oversText(i.balls) });
  return { match: m, summary: s };
}

function swap(i) { const t = i.striker; i.striker = i.nonStriker; i.nonStriker = t; }

function validateEvent(ev) {
  if (!ev || typeof ev !== 'object') throw new Error('invalid event');
  if (ev.runs != null && (!Number.isInteger(ev.runs) || ev.runs < 0 || ev.runs > 7)) throw new Error('invalid runs ' + ev.runs);
  if (ev.boundary != null && ![0, 4, 6].includes(ev.boundary)) throw new Error('invalid boundary ' + ev.boundary);
  if (ev.extra && !['wide', 'noball', 'bye', 'legbye'].includes(ev.extra)) throw new Error('invalid extra ' + ev.extra);
  if (ev.boundary === 6 && ev.extra && ev.extra !== 'noball') throw new Error('six cannot be an extra');
  if (ev.wicket && !['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'].includes(ev.wicket.kind)) throw new Error('invalid wicket');
}

export function finishIfDone(m) {
  const n = m.innings.length;
  if (m.format === 'practice' || m.inningsCount === 1) {
    if (n && m.innings[n - 1].complete) { m.complete = true; m.result = { kind: 'complete' }; }
    return m;
  }
  if (n < 2) return m;
  const [a, b] = m.innings;
  if (!b.complete) return m;
  m.complete = true;
  const teamName = (t) => m.teams[t].name;
  if (b.runs > a.runs) m.result = { kind: 'win', winner: b.batting, text: `${teamName(b.batting)} won by ${Math.min(m.maxWickets, 10) - b.wickets} wicket${Math.min(m.maxWickets, 10) - b.wickets === 1 ? '' : 's'}` };
  else if (a.runs > b.runs) m.result = { kind: 'win', winner: a.batting, text: `${teamName(a.batting)} won by ${a.runs - b.runs} run${a.runs - b.runs === 1 ? '' : 's'}` };
  else m.result = { kind: 'tie', winner: null, text: 'Match tied' };
  return m;
}

/** Bowler selection: nobody bowls consecutive overs; respects the per-bowler over limit (overs/5, min 1). */
export function chooseBowler(m, preferred = []) {
  const i = inn(m);
  const limit = Math.max(1, Math.ceil(m.overs / 5));
  const cands = preferred.length ? preferred : [6, 7, 8, 9, 10, 5];
  for (const c of cands) {
    const b = i.bowlers[c];
    if (c === i.lastOverBowler) continue;
    if (b && Math.floor(b.balls / 6) >= limit && m.overs !== Infinity) continue;
    i.currentBowler = c; return c;
  }
  i.currentBowler = cands.find((c) => c !== i.lastOverBowler) ?? cands[0];
  return i.currentBowler;
}

/**
 * Statistical simulation of an AI batting innings (used for the opponent's innings so the user can
 * chase a target). Deterministic given rng. aggression rises with the required rate and late overs.
 */
export function simulateInnings(m, rng, skill = 0.5) {
  const i = inn(m);
  let guard = 0;
  while (!i.complete && guard++ < 2000) {
    if (i.balls % 6 === 0 && (i.overHistory[i.overHistory.length - 1] || []).length === 0) chooseBowler(m);
    const phase = i.balls / (m.overs * 6);
    const agg = Math.min(1, 0.35 + phase * 0.5 + (i.target ? Math.max(0, (requiredRate(m) || 0) - 7) * 0.06 : 0));
    const r = rng();
    let ev;
    const pOut = 0.028 + agg * 0.03 - skill * 0.012;
    if (r < 0.035) ev = { extra: rng() < 0.7 ? 'wide' : 'noball', runs: 0 };
    else if (r < 0.035 + pOut) ev = { runs: 0, wicket: { kind: ['bowled', 'caught', 'caught', 'lbw', 'runout'][Math.floor(rng() * 5)], batter: 'striker' } };
    else {
      const x = rng();
      const p6 = 0.02 + agg * 0.06, p4 = 0.07 + agg * 0.08;
      if (x < p6) ev = { runs: 0, boundary: 6 }; else if (x < p6 + p4) ev = { runs: 0, boundary: 4 };
      else if (x < 0.5) ev = { runs: 0 }; else if (x < 0.85) ev = { runs: 1 }; else if (x < 0.97) ev = { runs: 2 }; else ev = { runs: 3 };
    }
    applyBall(m, ev);
  }
  return m;
}

// ------------------------------------------------------------ persistence
export function serialize(m) { return JSON.stringify({ v: 1, m }); }
export function deserialize(s) {
  const o = JSON.parse(s);
  if (!o || o.v !== 1 || !o.m || !Array.isArray(o.m.innings)) throw new Error('bad save');
  const m = o.m;
  if (m.overs === null) m.overs = Infinity;
  if (m.maxWickets === null) m.maxWickets = Infinity;
  return m;
}
