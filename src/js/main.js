// App controller: menus, match lifecycle, fixed-timestep loop, input → sim, sim events → audio/UI/view.
import { GameSim, STEP_DT } from './game/sim.js';
import { GameView } from './render/view.js';
import { Input, DEFAULT_KEYS, ACTIONS } from './game/input.js';
import { Audio } from './game/audio.js';
import * as Rules from './game/rules.js';
import { SHOTS } from './anim/shots.js';
import { PITCH } from './physics/ball.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ------------------------------------------------------------ persistence
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* */ } },
};
const DEFAULT_SETTINGS = { previewPitch: true, controls: 'simple', quality: 'auto', camera: 'broadcast', scale: 100, touch: 'auto', volMaster: 80, volEffects: 90, volCrowd: 70, volMusic: 40, reduced: false, replays: true, keys: DEFAULT_KEYS };
const settings = sanitizeSettings(store.get('crease3d.settings', {}));
function sanitizeSettings(s) {
  const o = { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? s : {}) };
  if (!['auto', 'low', 'medium', 'high'].includes(o.quality)) o.quality = 'auto';
  if (!['broadcast', 'batter', 'bowler', 'side'].includes(o.camera)) o.camera = 'broadcast';
  if (!['auto', 'on', 'off'].includes(o.touch)) o.touch = 'auto';
  if (!['simple', 'advanced'].includes(o.controls)) o.controls = 'simple';
  for (const k of ['scale', 'volMaster', 'volEffects', 'volCrowd', 'volMusic']) { o[k] = Number(o[k]); if (!Number.isFinite(o[k])) o[k] = DEFAULT_SETTINGS[k]; }
  o.scale = Math.min(140, Math.max(80, o.scale));
  const keys = {};
  for (const a of Object.keys(DEFAULT_KEYS)) keys[a] = Array.isArray(o.keys && o.keys[a]) && o.keys[a].every((x) => typeof x === 'string') ? o.keys[a] : DEFAULT_KEYS[a];
  o.keys = keys;
  return o;
}
const saveSettings = () => store.set('crease3d.settings', settings);
const stats = Object.assign({ played: 0, won: 0, lost: 0, tied: 0, runs: 0, balls: 0, fours: 0, sixes: 0, best: 0, practiceBalls: 0 }, store.get('crease3d.stats', {}));

const TEAMS = [
  { name: 'Harbour City', abbr: 'HBC', color: '#14213d' }, { name: 'Northgate Rangers', abbr: 'NGR', color: '#7a1e1e' },
  { name: 'Coastal Kings', abbr: 'CKG', color: '#0f5132' }, { name: 'Highland Hawks', abbr: 'HHK', color: '#5a189a' },
  { name: 'Riverside Royals', abbr: 'RRY', color: '#b45309' }, { name: 'Desert Falcons', abbr: 'DFC', color: '#9a3412' },
];

// ------------------------------------------------------------------ state
const app = { sim: null, view: null, cfg: null, paused: false, running: false, acc: 0, last: 0, screenStack: [], tut: 0, lastFrameMs: 16, fps: 60, frameTimes: [] };
const input = new Input(settings.keys);
const audio = new Audio(settings);
window.__crease = app; // test hook
/** Deterministic stepping for automated tests: advance the sim by `secs` (fixed steps), handle events, render once. */
app.advance = (secs, onStep) => {
  const sim = app.sim; if (!sim) return;
  app.manual = true;
  const n = Math.round(secs / STEP_DT);
  for (let i = 0; i < n; i++) { if (onStep && onStep(sim) === false) break; sim.step(STEP_DT); handleEvents(sim.drainEvents()); }
  app.view.render(STEP_DT); drawRadar(); renderHud();
};
app.press = (type, aim = null, foot = null, power = false) => { app.sim.setAim(aim); app.sim.setFoot(foot); app.sim.setPower(power); return app.sim.playShot(type); };
app.manualOff = () => { app.manual = false; app.last = performance.now(); };

// ----------------------------------------------------------------- screens
function show(id, back) {
  for (const s of $$('.screen')) s.classList.add('hidden');
  if (id) $('#' + id).classList.remove('hidden');
  if (back) app.back = back;
  const inGame = !id && app.sim;
  for (const e of ['#hud', '#radar', '#topbar']) $(e).classList.toggle('hidden', !inGame);
  $('#touch').classList.toggle('hidden', !inGame || !useTouch());
  if (id === 'menu') $('#bContinue').classList.toggle('hidden', !store.get('crease3d.save', null));
}
function useTouch() { return settings.touch === 'on' || (settings.touch === 'auto' && (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window)); }
function applyUiScale() { document.documentElement.style.setProperty('--ui', settings.scale / 100); document.body.classList.toggle('simple', settings.controls !== 'advanced'); document.body.classList.toggle('advanced', settings.controls === 'advanced'); }
applyUiScale();

// ------------------------------------------------------------------ menus
let pendingMode = 'quick';
$$('[data-go]').forEach((b) => b.addEventListener('click', () => {
  audio.unlock(); audio.ui();
  const go = b.dataset.go;
  if (go === 'setup') openSetup(b.dataset.mode);
  else if (go === 'settings') openSettings(b.dataset.back || 'menu');
  else if (go === 'tutorial') openTutorial(b.dataset.back || 'menu');
  else if (go === 'stats') openStats();
  else show(go);
}));

for (const sel of ['#sTeam', '#sOpp']) TEAMS.forEach((t, i) => $(sel).add(new Option(t.name, i)));
$('#sOpp').value = 1;
function openSetup(mode) {
  pendingMode = mode;
  $('#setupTitle').textContent = { quick: 'Quick match (2 overs)', t20: 'T20 match', odi: 'ODI match (50 overs)', custom: 'Custom match', practice: 'Practice nets' }[mode];
  $$('.custom-only').forEach((e) => e.classList.toggle('hidden', mode !== 'custom'));
  $$('.practice-only').forEach((e) => e.classList.toggle('hidden', mode !== 'practice'));
  $$('.match-only').forEach((e) => e.classList.toggle('hidden', mode === 'practice'));
  const last = store.get('crease3d.lastSetup', null);
  if (last) for (const [k, v] of Object.entries(last)) { const el = $('#' + k); if (el && el.querySelector && (el.tagName === 'SELECT' ? [...el.options].some((o) => o.value === String(v)) : true)) { if (el.type === 'checkbox') el.checked = !!v; else el.value = v; } }
  show('setup');
}
$('#bStart').addEventListener('click', () => {
  audio.unlock();
  const ids = ['sTeam', 'sOpp', 'sDiff', 'sOvers', 'sWkts', 'sPitch', 'sTime', 'sWind', 'sHand', 'sToss', 'sBowler', 'sFocus', 'sAuto'];
  const v = Object.fromEntries(ids.map((k) => [k, $('#' + k).type === 'checkbox' ? $('#' + k).checked : $('#' + k).value]));
  store.set('crease3d.lastSetup', v);
  const overs = pendingMode === 'custom' ? Math.max(1, Math.min(50, parseInt(v.sOvers, 10) || 5)) : undefined;
  const wickets = pendingMode === 'custom' ? Math.max(1, Math.min(10, parseInt(v.sWkts, 10) || 10)) : undefined;
  let team = +v.sTeam, opp = +v.sOpp; if (team === opp) opp = (team + 1) % TEAMS.length;
  const battingFirst = v.sToss === 'toss' ? (Math.random() < 0.5 ? 0 : 1) : +v.sToss;
  startMatch({
    format: pendingMode, overs, wickets, difficulty: v.sDiff, pitch: v.sPitch, time: v.sTime, wind: +v.sWind, batterHand: v.sHand,
    battingFirst, bowlerKind: pendingMode === 'practice' ? v.sBowler : 'mixed', practiceFocus: v.sFocus, autoRun: v.sAuto,
    userTeamName: TEAMS[team].name, oppTeamName: TEAMS[opp].name, userAbbr: TEAMS[team].abbr, oppAbbr: TEAMS[opp].abbr, seed: (Math.random() * 1e9) | 0,
    tossText: v.sToss === 'toss' ? `${battingFirst === 0 ? TEAMS[team].name : TEAMS[opp].name} won the toss and chose to bat.` : '',
  });
});

// ------------------------------------------------------------ match flow
function qualityKey() {
  if (settings.quality !== 'auto') return settings.quality;
  const mobile = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  return mobile ? (cores >= 8 ? 'medium' : 'low') : cores >= 8 ? 'high' : 'medium';
}

async function startMatch(cfg, savedMatch = null) {
  show('loading'); setLoad('Building stadium and players…', 0.2);
  await nextFrame();
  try {
    teardown();
    app.cfg = cfg;
    const sim = new GameSim(cfg);
    if (savedMatch) { sim.match = savedMatch.match; sim.strikerIdx = savedMatch.strikerIdx || 0; sim.newOver(); sim.placeForNextBall(true); }
    app.sim = sim;
    setLoad('Preparing animations…', 0.6); await nextFrame();
    app.view = new GameView($('#gl'), sim, { quality: qualityKey(), time: cfg.time, camera: settings.camera, reducedMotion: settings.reduced, previewPitch: settings.previewPitch !== false, preserve: !!window.__testMode });
    app.view.onReplayEnd = () => { app.replaying = false; };
    sim.setShotDir(app.shotDir);
    setLoad('Ready', 1); await nextFrame();
    app.paused = false; app.acc = 0; app.last = performance.now();
    if (!app.running) { app.running = true; requestAnimationFrame(loop); }
    show(null);
    if (cfg.tossText) banner(cfg.tossText, 'small', 2.5);
    handleEvents(sim.drainEvents());
    renderHud();
  } catch (err) {
    console.error(err);
    fatal('The game could not start: ' + (err && err.message ? err.message : err) + '. Try lowering graphics quality in Settings.');
  }
}
function teardown() { if (app.view) { app.view.dispose(); app.view = null; } app.sim = null; }
function setLoad(msg, p) { $('#loadMsg').textContent = msg; $('#loadBar').style.width = (p * 100) + '%'; }
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
function fatal(msg) { show('fatal'); $('#fatalMsg').textContent = msg; }

function loop(now) {
  if (!app.running) return;
  const dtReal = Math.min(0.1, (now - app.last) / 1000); app.last = now;
  const t0 = performance.now();
  const sim = app.sim, view = app.view;
  if (sim && view) {
    input.pollGamepad();
    if (!app.paused && !app.replaying && !app.breakOpen && !app.manual) {
      sim.setAim(screenAim()); sim.setFoot(input.foot()); sim.setPower(input.isHeld('power'));
      app.acc += dtReal;
      let n = 0;
      while (app.acc >= STEP_DT && n++ < 12) { sim.step(STEP_DT); app.acc -= STEP_DT; }
      if (n >= 12) app.acc = 0;
      handleEvents(sim.drainEvents());
    }
    view.render(app.paused ? 0 : dtReal);
    drawRadar();
    tickUi(dtReal);
  }
  const ms = performance.now() - t0;
  app.frameTimes.push(ms); if (app.frameTimes.length > 120) app.frameTimes.shift();
  app.lastFrameMs = dtReal * 1000;
  requestAnimationFrame(loop);
}

/** Screen-relative aiming (left/right keys, touch ◀ ▶, mouse) → batter-relative off/leg. */
function screenAim() {
  const raw = input.aim(); // -1 = "aimLeg" keys, +1 = "aimOff" keys, also used as screen left/right for touch
  const tl = input.held.has('ui:aimScreenLeft'), tr = input.held.has('ui:aimScreenRight');
  const offRight = app.view ? app.view.offSideOnScreen() : 1;
  if (tl !== tr) return (tr ? 1 : -1) * offRight;
  if (raw == null) return null;
  // Keyboard arrows are screen-relative too: ← = left of screen, → = right of screen.
  const keyScreen = input.isHeld('aimOff') ? 1 : input.isHeld('aimLeg') ? -1 : null;
  if (keyScreen != null) return keyScreen * offRight;
  return raw; // mouse already converted by bindMouse
}

// ------------------------------------------------------------- controls
// Shot direction for Stroke/Slog (sticky): null = AUTO (with the line), -1 leg, 0 straight, +1 off.
app.shotDir = null;
function setShotDir(d) {
  app.shotDir = d;
  $$('.dir').forEach((b) => { const on = (b.dataset.dir === 'auto' ? null : Number(b.dataset.dir)) === d; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  if (app.sim) app.sim.setShotDir(d);
}
$$('.dir').forEach((b) => b.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.unlock(); setShotDir(b.dataset.dir === 'auto' ? null : Number(b.dataset.dir)); }));
input.on('dirAuto', () => setShotDir(null)); input.on('dirLeg', () => setShotDir(-1)); input.on('dirStraight', () => setShotDir(0)); input.on('dirOff', () => setShotDir(1));
const shotActs = ['stroke', 'slog', 'attack', 'loft', 'defend', 'sweep', 'leave'];
for (const a of shotActs) input.on(a, (e) => { if (!app.sim || app.paused) return; audio.unlock(); app.sim.setShotDir(app.shotDir); app.sim.setAim(screenAim()); app.sim.setFoot(input.foot()); app.sim.setPower(input.isHeld('power')); const id = app.sim.playShot(a); app.lastInputLatency = e && e.time ? performance.now() - e.time : 0; if (id) app.lastShot = id; });
input.on('run', () => { if (app.sim && !app.paused) app.sim.callRun(); });
input.on('back', () => { if (app.sim && !app.paused) app.sim.callBack(); });
input.on('pause', () => { if (!app.sim) return; if (app.paused) resume(); else pause(); });
input.on('camera', cycleCamera);
input.on('replay', () => playReplay());
$$('#touch [data-act]').forEach((b) => {
  const a = b.dataset.act;
  const hold = ['frontFoot', 'backFoot', 'aimScreenLeft', 'aimScreenRight', 'power'].includes(a);
  input.bindButton(b, a, { hold });
});
input.bindMouse($('#gl'), () => (app.view ? app.view.offSideOnScreen() : 1));
$('#bPause').addEventListener('click', pause);
$('#bCam').addEventListener('click', cycleCamera);
$('#bReplay').addEventListener('click', () => playReplay());
$('#bResume').addEventListener('click', resume);
$('#bRestart').addEventListener('click', () => { store.del('crease3d.save'); startMatch({ ...app.cfg, seed: (Math.random() * 1e9) | 0 }); });
$('#bQuit').addEventListener('click', () => { saveMatch(); app.paused = true; teardown(); show('menu'); });
$('#bAgain').addEventListener('click', () => startMatch({ ...app.cfg, seed: (Math.random() * 1e9) | 0 }));
$('#bContinue').addEventListener('click', () => {
  const s = store.get('crease3d.save', null);
  try { if (!s) throw new Error('none'); const m = Rules.deserialize(s.match); startMatch(s.cfg, { match: m, strikerIdx: s.strikerIdx }); }
  catch (e) { store.del('crease3d.save'); banner('Saved match could not be loaded', 'small', 2); show('menu'); }
});
$('#bBreak').addEventListener('click', () => { app.breakOpen = false; show(null); });
document.addEventListener('visibilitychange', () => { if (document.hidden && app.sim && !app.paused) pause(); });
window.addEventListener('resize', () => app.view && app.view.resize());
document.addEventListener('gesturestart', (e) => e.preventDefault());

function pause() { if (!app.sim || app.sim.phase === 'over') return; app.paused = true; show('pause'); }
function resume() { app.paused = false; app.last = performance.now(); show(null); }
const CAMS = ['broadcast', 'batter', 'bowler', 'side'];
function cycleCamera() { if (!app.view) return; const i = (CAMS.indexOf(app.view.camMode) + 1) % CAMS.length; app.view.setCameraMode(CAMS[i]); banner({ broadcast: 'Broadcast camera', batter: 'Behind the batter', bowler: 'Behind the bowler', side: 'Side-on' }[CAMS[i]], 'small', 1); }
function playReplay() { if (!app.view || !app.sim || app.sim.phase === 'live') return; if (app.view.startReplay()) { app.replaying = true; banner('REPLAY', 'small', 1.2); } }

// ------------------------------------------------------------ sim events
let bannerUntil = 0, timingUntil = 0, uiClock = 0, exciteUntil = 0;
function banner(text, cls = '', secs = 1.8) { const b = $('#banner'); b.textContent = text; b.className = 'banner show ' + cls; bannerUntil = uiClock + secs; }
function timing(text, grade) { const t = $('#timing'); t.textContent = text; t.className = 'timing show ' + grade; timingUntil = uiClock + 2; }
function tickUi(dt) {
  uiClock += dt;
  // Bowler's footsteps on the run-up (one sound per foot plant).
  const sim = app.sim;
  if (sim && sim.phase === 'runup' && sim.bowler.walker) { const sw = sim.bowler.walker.swing; if (app._lastSwing && !sw) audio.step(); app._lastSwing = sw; }
  if (bannerUntil && uiClock > bannerUntil) { $('#banner').className = 'banner'; bannerUntil = 0; }
  if (timingUntil && uiClock > timingUntil) { $('#timing').className = 'timing'; timingUntil = 0; }
  if (app.view) app.view.stadium.setExcitement(uiClock < exciteUntil ? 1 : Math.max(0, (app.view.stadium.uniforms.uExcite.value || 0) - dt));
}
function excite(secs, level, kind) { exciteUntil = uiClock + secs; audio.roar(level, kind); }

function handleEvents(evs) {
  const sim = app.sim;
  for (const e of evs) {
    switch (e.type) {
      case 'release': {
        const p = e.plan; const meta = p.meta || {};
        $('#delivery').textContent = `${Math.round(p.kmh)} km/h · ${p.bowlerKind === 'spin' ? (Math.sign(p.spin) * (sim.lefty ? -1 : 1) > 0 ? 'leg-spin' : 'off-spin') : (meta.swingName || 'seam')}${meta.variation ? ' · ' + meta.variation : ''}`;
        app.view && app.view.resetWickets();
        break;
      }
      case 'bounce': audio.bounce(0.6); break;
      case 'batHit': audio.bat(e); if (e.timing) timing(`${e.timing.label}${e.offsetMs != null ? ` (${e.offsetMs > 0 ? '+' : ''}${Math.round(e.offsetMs)} ms)` : ''} · ${e.region}`, e.timing.grade); if (e.shot) $('#delivery').textContent += ' · ' + SHOTS[e.shot].name; break;
      case 'shot': break;
      case 'padHit': audio.pad(); break;
      case 'stumpsHit': audio.stumps(); app.view && app.view.breakWicket('batter', e.x); if (app.view) app.view.shake = 0.3; break;
      case 'passed': if (e.beaten) timing('Beaten', 'bad'); break;
      case 'catch': audio.catchBall(); break;
      case 'drop': banner('Dropped!', 'small', 1.4); excite(1.5, 0.6, 'groan'); break;
      case 'misfield': banner('Misfield', 'small', 1); break;
      case 'boundary': if (e.runs === 6) { banner('SIX!', 'six', 2.2); excite(3, 1); if (app.view) app.view.shake = 0.25; } else { banner('FOUR!', 'four', 2); excite(2.5, 0.8); } break;
      case 'noBall': banner(e.reason === 'front foot' ? 'NO BALL — FREE HIT next' : 'NO BALL (above waist)', 'small', 2); break;
      case 'wide': banner('Wide', 'small', 1.4); break;
      case 'runComplete': timing(`${e.runs} run${e.runs > 1 ? 's' : ''}`, 'good'); break;
      case 'runOut': banner('RUN OUT!', 'out', 2.2); excite(2, 0.8); app.view && app.view.breakWicket(e.end === 'bowler' ? 'bowler' : 'batter', 0.05); break;
      case 'notOut': banner(`Not out — ${e.reason}`, 'small', 2); break;
      case 'deadBall': onDeadBall(e); break;
      case 'inningsSimulated': break;
      case 'inningsStart': onInningsStart(e); break;
      case 'matchComplete': onMatchComplete(); break;
      case 'newOver': break;
      default: break;
    }
  }
  if (evs.length) renderHud();
}

function onDeadBall(e) {
  const w = e.summary.wicket;
  if (w) {
    const txt = { bowled: 'BOWLED!', caught: 'CAUGHT!', lbw: 'OUT — LBW', runout: 'RUN OUT!', stumped: 'STUMPED!', hitwicket: 'HIT WICKET' }[w.kind];
    banner(txt, 'out', 2.4); excite(2.5, 0.9);
  } else if (!e.ev.boundary && !e.ev.extra) {
    if (e.summary.runs === 0 && e.contact) banner(e.contact.edge ? 'Edged — no run' : 'Dot ball', 'small', 1.2);
  }
  if (e.ev.extra === 'bye' || e.ev.extra === 'legbye') banner(`${e.summary.runs} ${e.ev.extra === 'bye' ? 'bye' : 'leg bye'}${e.summary.runs > 1 ? 's' : ''}`, 'small', 1.4);
  // Stats (user batting only)
  if (app.sim.userBatting || app.cfg.format === 'practice') {
    stats.balls += e.summary.legal ? 1 : 0; if (e.ev.boundary === 4) stats.fours++; if (e.ev.boundary === 6) stats.sixes++;
    if (app.cfg.format === 'practice') stats.practiceBalls++;
    store.set('crease3d.stats', stats);
  }
  const big = w || e.ev.boundary === 6 || (e.contact && e.contact.speedOut > 30);
  if (big && settings.replays && app.cfg.format !== 'practice') setTimeout(() => { if (app.sim && app.sim.phase === 'dead') playReplay(); }, 1100);
  if (app.cfg.format !== 'practice') saveMatch();
}

function onInningsStart(e) {
  const sim = app.sim; const m = sim.match;
  if (e.index === 1 && sim.userBatting) {
    const a = m.innings[0];
    app.breakOpen = true;
    show('break');
    $('#brTitle').textContent = 'Innings break';
    $('#brText').textContent = `${m.teams[a.batting].name} made ${a.runs}/${a.wickets} in ${Rules.oversText(a.balls)} overs. You need ${a.runs + 1} to win from ${m.overs} overs.`;
    $('#bBreak').textContent = 'Start chase';
  }
}

function onMatchComplete() {
  const sim = app.sim, m = sim.match;
  store.del('crease3d.save');
  if (m.format !== 'practice') {
    stats.played++;
    if (m.result.kind === 'tie') stats.tied++; else if (m.result.winner === m.userTeam) stats.won++; else stats.lost++;
    const mine = m.innings.find((i) => i.batting === m.userTeam);
    if (mine) { stats.runs += mine.runs; stats.best = Math.max(stats.best, mine.runs); }
    store.set('crease3d.stats', stats);
  }
  { // Shown immediately (state is final); CSS delays the fade-in so the last ball can be seen first.
    show('results');
    $('#results').classList.add('fadein');
    $('#resTitle').textContent = m.result.kind === 'tie' ? 'Match tied' : (m.result.winner === m.userTeam ? 'You won!' : 'You lost');
    $('#resText').textContent = m.result.text + (m.result.kind === 'tie' ? ' (super over not available in this version)' : '');
    $('#resCards').innerHTML = m.innings.map((i) => inningsCard(m, i)).join('');
  }
}

function inningsCard(m, i) {
  const rows = Object.entries(i.batters).map(([k, b]) => `<tr><td>${m.teams[i.batting].players[k].name}${b.out ? ` <span class="dim">${b.out}</span>` : ' *'}</td><td>${b.runs}</td><td>(${b.balls})</td><td>${b.fours}×4</td><td>${b.sixes}×6</td></tr>`).join('');
  const bowl = Object.entries(i.bowlers).map(([k, b]) => `<tr><td>${m.teams[i.bowling].players[k].name}</td><td>${Rules.oversText(b.balls)}</td><td>${b.maidens}</td><td>${b.runs}</td><td>${b.wickets}</td></tr>`).join('');
  const ex = i.extras;
  return `<div class="inn"><b>${m.teams[i.batting].name}: ${i.runs}/${i.wickets} (${Rules.oversText(i.balls)})</b><table>${rows}</table><div class="dim">Extras ${ex.wide + ex.noball + ex.bye + ex.legbye} (wd ${ex.wide}, nb ${ex.noball}, b ${ex.bye}, lb ${ex.legbye})</div><table><tr class="dim"><td>Bowling</td><td>O</td><td>M</td><td>R</td><td>W</td></tr>${bowl}</table></div>`;
}

function saveMatch() {
  const s = app.sim; if (!s || s.match.complete || s.cfg.format === 'practice' || s.phase === 'live') return;
  store.set('crease3d.save', { cfg: app.cfg, match: Rules.serialize(s.match), strikerIdx: s.strikerIdx });
}

// ------------------------------------------------------------------- HUD
function renderHud() {
  const sim = app.sim; if (!sim) return;
  const m = sim.match, i = Rules.inn(m); if (!i) return;
  const abbr = i.batting === m.userTeam ? (app.cfg.userAbbr || 'YOU') : (app.cfg.oppAbbr || 'CPU');
  $('#sbTeam').textContent = abbr;
  $('#sbScore').textContent = `${i.runs}/${i.wickets}`;
  $('#sbOvers').textContent = m.overs === Infinity ? `${Rules.oversText(i.balls)} ov` : `${Rules.oversText(i.balls)}/${m.overs}`;
  $('#sbRates').textContent = `CRR ${Rules.runRate(i.runs, i.balls).toFixed(2)}${m.format === 'practice' ? ' · Practice' : ''}`;
  const rr = Rules.requiredRate(m);
  $('#sbTarget').textContent = i.target ? `Target ${i.target} · need ${Math.max(0, i.target - i.runs)} from ${m.overs * 6 - i.balls}${rr != null ? ` · RRR ${rr.toFixed(2)}` : ''}` : '';
  const P = m.teams[i.batting].players;
  const bs = (k) => { const b = i.batters[k] || { runs: 0, balls: 0 }; return `${P[k] ? P[k].name : '?'} ${b.runs} (${b.balls})`; };
  $('#sbStriker').textContent = '▶ ' + bs(i.striker) + (m.nextFreeHit ? ' · FREE HIT' : '');
  $('#sbNon').textContent = '  ' + bs(i.nonStriker);
  const bw = i.bowlers[i.currentBowler] || { balls: 0, runs: 0, wickets: 0, maidens: 0 };
  $('#sbBowler').textContent = `${m.teams[i.bowling].players[i.currentBowler].name} (${sim.bowlerKind}) ${Rules.oversText(bw.balls)}-${bw.maidens}-${bw.runs}-${bw.wickets}`;
  const over = i.overHistory[i.overHistory.length - 1].length ? i.overHistory[i.overHistory.length - 1] : (i.overHistory[i.overHistory.length - 2] || []);
  $('#sbOver').innerHTML = over.map((s) => `<span class="${s.includes('W') ? 'cW' : s === '4' ? 'c4' : s === '6' ? 'c6' : /wd|nb|b|lb/.test(s) ? 'cx' : ''}">${s}</span>`).join('');
}

function drawRadar() {
  const sim = app.sim; if (!sim) return;
  const c = $('#radar'), x = c.getContext('2d'), W = c.width, R = W / 2 - 6;
  x.clearRect(0, 0, W, W);
  x.fillStyle = 'rgba(7,18,13,.72)'; x.beginPath(); x.arc(W / 2, W / 2, R + 5, 0, 7); x.fill();
  x.fillStyle = '#2f8a3f'; x.beginPath(); x.arc(W / 2, W / 2, R, 0, 7); x.fill();
  x.strokeStyle = 'rgba(255,255,255,.8)'; x.lineWidth = 1.5; x.stroke();
  x.setLineDash([3, 3]); x.strokeStyle = 'rgba(255,255,255,.35)'; x.beginPath(); x.arc(W / 2, W / 2, R * 27.4 / (PITCH.BOUNDARY_R + 2), 0, 7); x.stroke(); x.setLineDash([]);
  const k = R / (PITCH.BOUNDARY_R + 2);
  // Map: bowler's end at the top; the batter's off side on the right for right-handers.
  const P = (wx, wz) => [W / 2 + wx * k * (app.view ? app.view.offSideOnScreen() * sim.m : 1), W / 2 + (wz - PITCH.CENTRE_Z) * k];
  x.fillStyle = '#d8c38d'; const [px, py] = P(-1.5, -PITCH.LENGTH); x.fillRect(px, py, 3 * k, PITCH.LENGTH * k);
  x.fillStyle = '#fff';
  for (const f of sim.fielders) { const [a, b] = P(f.x, f.z); x.beginPath(); x.arc(a, b, 3, 0, 7); x.fill(); }
  x.fillStyle = '#fff'; { const [a, b] = P(sim.keeper.x, sim.keeper.z); x.beginPath(); x.arc(a, b, 3, 0, 7); x.fill(); }
  x.fillStyle = '#e2483d'; { const [a, b] = P(0, 0); x.beginPath(); x.arc(a, b, 3, 0, 7); x.fill(); }
  if (app.shotDir != null && settings.controls !== 'advanced') {
    const ang = { '-1': -50, 0: 0, 1: 50 }[app.shotDir] * Math.PI / 180;
    const [bx, by] = P(0, -1.2);
    const tip = (a, r) => P(Math.sin(a) * r * sim.m, -1.2 - Math.cos(a) * r);
    const [ax, ay] = tip(ang - 0.35, 50), [cx, cy] = tip(ang + 0.35, 50);
    x.fillStyle = 'rgba(255,207,63,.35)'; x.beginPath(); x.moveTo(bx, by); x.lineTo(ax, ay); x.lineTo(cx, cy); x.closePath(); x.fill();
  }
  if (sim.ball && sim.phase !== 'between') { x.fillStyle = '#ff4d4d'; const [a, b] = P(sim.ball.x, sim.ball.z); x.beginPath(); x.arc(a, b, 3.5, 0, 7); x.fill(); }
}

// --------------------------------------------------------------- settings
function openSettings(back) {
  app.settingsBack = back;
  $('#oControls').value = settings.controls;
  $('#oQuality').value = settings.quality; $('#oCamera').value = settings.camera; $('#oScale').value = settings.scale; $('#oTouch').value = settings.touch;
  $('#oVolMaster').value = settings.volMaster; $('#oVolEffects').value = settings.volEffects; $('#oVolCrowd').value = settings.volCrowd; $('#oVolMusic').value = settings.volMusic;
  $('#oPreview').checked = settings.previewPitch !== false;
  $('#oReduced').checked = settings.reduced; $('#oReplays').checked = settings.replays;
  renderKeys();
  show('settings');
}
const bindSetting = (id, key, conv = (v) => v, after) => $(id).addEventListener('input', (e) => { settings[key] = conv(e.target.type === 'checkbox' ? e.target.checked : e.target.value); saveSettings(); audio.apply(); after && after(); });
bindSetting('#oQuality', 'quality', String, () => banner('Graphics quality applies to the next match', 'small', 2));
bindSetting('#oCamera', 'camera', String, () => app.view && app.view.setCameraMode(settings.camera));
bindSetting('#oScale', 'scale', Number, applyUiScale);
bindSetting('#oTouch', 'touch', String);
bindSetting('#oControls', 'controls', String, applyUiScale);
for (const k of ['Master', 'Effects', 'Crowd', 'Music']) bindSetting('#oVol' + k, 'vol' + k, Number);
bindSetting('#oReduced', 'reduced', Boolean, () => { if (app.view) app.view.opts.reducedMotion = settings.reduced; });
bindSetting('#oReplays', 'replays', Boolean);
bindSetting('#oPreview', 'previewPitch', Boolean, () => { if (app.view) app.view.opts.previewPitch = settings.previewPitch; });
$('#bSettingsBack').addEventListener('click', () => show(app.settingsBack || 'menu'));
const ACTION_LABEL = { dirAuto: 'Direction: auto', dirLeg: 'Direction: leg side', dirStraight: 'Direction: straight', dirOff: 'Direction: off side', stroke: 'Stroke (auto ground shot)', slog: 'Slog (auto big shot)', attack: 'Attack (advanced)', loft: 'Lofted shot (advanced)', defend: 'Defend', sweep: 'Sweep', leave: 'Leave', aimLeg: 'Move / aim ← (screen left)', aimOff: 'Move / aim → (screen right)', frontFoot: 'Front foot', backFoot: 'Back foot', power: 'Power (hold)', run: 'Run', back: 'Back / cancel run', pause: 'Pause', camera: 'Camera', replay: 'Replay' };
function renderKeys() {
  $('#keys').innerHTML = ACTIONS.map((a) => `<div><span>${ACTION_LABEL[a]}</span><button data-key="${a}">${settings.keys[a].map(prettyKey).join(' / ')}</button></div>`).join('');
  $$('#keys [data-key]').forEach((b) => b.addEventListener('click', () => {
    b.textContent = 'Press a key…';
    input.capture = (code) => {
      if (code === 'Escape') { renderKeys(); return; }
      for (const a of ACTIONS) settings.keys[a] = settings.keys[a].filter((k) => k !== code);
      settings.keys[b.dataset.key] = [code];
      input.keys = settings.keys; saveSettings(); renderKeys();
    };
  }));
}
const prettyKey = (k) => k.replace(/^Key/, '').replace(/^Arrow/, '').replace(/Left$|Right$/, (m) => (/Shift/.test(k) ? '' : m)).replace('Space', 'Space');
$('#bKeysReset').addEventListener('click', () => { settings.keys = JSON.parse(JSON.stringify(DEFAULT_KEYS)); input.keys = settings.keys; saveSettings(); renderKeys(); });

// --------------------------------------------------------------- tutorial
const TUT = [
  ['The goal', '<p>You are the batter. Score runs without getting out. Read each delivery — its <b>length</b> (where it bounces), <b>line</b>, pace and movement — then pick a shot and time it.</p><p>The bat swings when you press. Contact happens about a quarter of a second later, so press as the ball approaches. Outcomes come from the real bat–ball collision: where it hits the bat, bat speed, face angle and timing.</p>'],
  ['Stroke & Slog', '<p>Just time it — the batter picks the right shot for where the ball pitches and its line.</p><ul><li><kbd>J</kbd>/<kbd>Space</kbd>, left click or <b>STROKE</b> — ground shot: drives to full balls, cut or pull to short ones</li><li><kbd>K</kbd>, right click or <b>SLOG</b> — big shot in the air: lofted drives, pull/hook, slog-sweep to spin. More runs, but you can be caught</li><li>Choose where to hit with <b>AUTO · LEG · STRAIGHT · OFF</b> (or keys <kbd>1</kbd>–<kbd>4</kbd>). AUTO plays with the line of the ball. The radar shows your choice.</li><li>Hold <kbd>←</kbd> <kbd>→</kbd> or ◀ ▶ to shuffle across the crease before the ball arrives.</li><li>The pulsing yellow ring shows where the ball will pitch (turn it off in Settings for a challenge). Seam and spin still move it after the bounce.</li></ul><p>Want to choose every shot yourself? Settings → Batting controls → Advanced.</p>'],
  ['Advanced shots', '<ul><li><kbd>U</kbd> or <b>HIT</b> — attacking ground shot in the direction you hold</li><li><kbd>I</kbd> or <b>LOFT</b> — lofted shot</li><li><kbd>L</kbd> or <b>BLOCK</b> — defence (soft hands, safe)</li><li><kbd>H</kbd> or <b>SWEEP</b> — sweep (reverse sweep when aiming off side)</li><li><kbd>N</kbd> or <b>LEAVE</b> — let it go (watch your stumps!)</li><li>Mouse: left click = stroke, right click = slog, middle = block</li></ul>'],
  ['Direction & footwork (advanced)', '<ul><li>Hold <kbd>←</kbd>/<kbd>→</kbd> (or ◀ ▶, or move the mouse) to aim towards that side of the screen. No direction = play with the line.</li><li>Hold <kbd>↑</kbd> for front foot, <kbd>↓</kbd> for back foot. Otherwise footwork follows the length.</li><li>Hold <kbd>Shift</kbd> or <b>PWR</b> for a power swing: more bat speed, less margin.</li></ul><p>Full balls suit drives; short balls suit the pull, hook and cut. The wrong shot for the length usually misses or edges.</p>'],
  ['Running & cameras', '<ul><li><kbd>R</kbd> or <b>RUN</b> to run (press again during a run to call another)</li><li><kbd>Q</kbd> or <b>BACK</b> to turn back if the throw is coming — fielders try to run you out.</li><li><kbd>C</kbd> changes camera, <kbd>V</kbd> replays the last ball in slow motion, <kbd>Esc</kbd>/<kbd>P</kbd> pauses.</li><li>Prefer not to run manually? Turn on <b>Auto running</b> when setting up a match.</li></ul>'],
  ['Rules covered', '<p>Wides, no-balls (with free hits), byes and leg byes; bowled, caught, LBW, run out and stumped; strike rotation, overs, innings, targets and results. In matches the computer team’s innings is simulated so you can bat first or chase.</p>'],
];
function openTutorial(back) { app.tutBack = back; app.tut = 0; renderTut(); show('tutorial'); }
function renderTut() { const [h, b] = TUT[app.tut]; $('#tutBody').innerHTML = `<h3>${app.tut + 1}/${TUT.length} · ${h}</h3>${b}`; $('#bTutPrev').disabled = app.tut === 0; $('#bTutNext').textContent = app.tut === TUT.length - 1 ? 'Done' : 'Next'; }
$('#bTutPrev').addEventListener('click', () => { app.tut = Math.max(0, app.tut - 1); renderTut(); });
$('#bTutNext').addEventListener('click', () => { if (app.tut === TUT.length - 1) show(app.tutBack || 'menu'); else { app.tut++; renderTut(); } });
$('#bTutClose').addEventListener('click', () => show(app.tutBack || 'menu'));

// ------------------------------------------------------------------ stats
function openStats() {
  const s = stats;
  $('#statsBody').innerHTML = `<p>Matches ${s.played} · won ${s.won} · lost ${s.lost} · tied ${s.tied}</p><p>Runs ${s.runs} · best innings ${s.best} · balls faced ${s.balls}</p><p>Fours ${s.fours} · sixes ${s.sixes} · practice balls ${s.practiceBalls}</p>`;
  show('stats');
}
$('#bStatsReset').addEventListener('click', () => { for (const k of Object.keys(stats)) stats[k] = 0; store.set('crease3d.stats', stats); openStats(); });

// -------------------------------------------------------------------- boot
(function boot() {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) { fatal('Your browser or device does not support WebGL, which this game needs.'); return; }
  setLoad('Ready', 1);
  show('menu');
})();
