/*
 * Cricket Batting — rendering, input, audio and game flow.
 * All rules / physics live in engine.js (window.CricketEngine).
 */
(function () {
  'use strict';
  const E = window.CricketEngine;
  const C = E.C;
  const $ = (s) => document.querySelector(s);
  const canvas = $('#game');
  const ctx = canvas.getContext('2d');

  // ------------------------------------------------------------ persistence
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  const settings = Object.assign({ difficulty: 'medium', overs: 2, wickets: 3, muted: false }, store.get('crease.settings', {}));
  // Sanitise anything read from storage so a corrupted value can never break a match.
  if (!E.DIFFICULTY[settings.difficulty]) settings.difficulty = 'medium';
  if (![1, 2, 5].includes(Number(settings.overs))) settings.overs = 2;
  if (![3, 5, 10].includes(Number(settings.wickets))) settings.wickets = 3;
  settings.overs = Number(settings.overs); settings.wickets = Number(settings.wickets);
  const bestKey = () => `crease.best.${settings.difficulty}.${settings.overs}.${settings.wickets}`;

  // ------------------------------------------------------------------ timing
  const RUNUP = 1.15;         // s bowler run-up before release
  const RESULT_HOLD = 1.9;    // s outcome shown before the next ball
  const BATTER_Z = 0.9;

  // ------------------------------------------------------------------ state
  const G = {
    screen: 'menu',           // menu | playing | paused | over
    phase: 'idle',            // runup | delivery | result
    match: null,
    rng: E.createRng((Date.now() ^ (Math.random() * 1e9)) >>> 0),
    sim: 0, phaseT: 0, hold: RESULT_HOLD,
    delivery: null, ball: null, ballLive: false, trail: [],
    swingTime: null, swingSim: null, lofted: false,
    batX: C.BATTER_X, moveKeys: new Set(),
    judged: false, flight: null, outcome: null, stumpsHit: null, padHit: false,
    view: null, W: 0, H: 0, lastWall: 0, shake: 0,
    debug: { autoplay: null, autoOffsetMs: 0, timeScale: 1, autoSwingAt: null, lastJudge: null },
  };

  // ------------------------------------------------------------------ audio
  let actx = null;
  function audio() {
    if (settings.muted) return null;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  function noiseBurst(dur, freq, q, gain, type) {
    const a = audio(); if (!a) return;
    const len = Math.max(1, Math.floor(a.sampleRate * dur));
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = a.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(a.destination); src.start();
  }
  const sfx = {
    bat: (power) => { noiseBurst(0.09, 1800, 1.2, 0.9 * power); noiseBurst(0.05, 600, 2, 0.5 * power); },
    bounce: () => noiseBurst(0.06, 300, 1, 0.35),
    stumps: () => { noiseBurst(0.12, 900, 4, 0.8); noiseBurst(0.2, 2500, 6, 0.4); },
    pad: () => noiseBurst(0.08, 400, 0.8, 0.5),
    crowd: (amt) => {
      const a = audio(); if (!a) return;
      const dur = 1.6, len = Math.floor(a.sampleRate * dur);
      const buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) { const t = i / len; d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * t) * 0.9; }
      const src = a.createBufferSource(); src.buffer = buf;
      const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 0.5;
      const g = a.createGain(); g.gain.value = 0.25 * amt;
      src.connect(f).connect(g).connect(a.destination); src.start();
    },
  };

  // ---------------------------------------------------------------- layout
  const safeProbe = document.createElement('div');
  safeProbe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px)';
  document.body.appendChild(safeProbe);
  let safeTop = 0;
  function resize() {
    safeTop = parseFloat(getComputedStyle(safeProbe).paddingTop) || 0;
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    G.W = Math.max(1, r.width); G.H = Math.max(1, r.height);
    canvas.width = Math.round(G.W * dpr);
    canvas.height = Math.round(G.H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    G.view = E.computeView(G.W, G.H);
    bakeBackground();
  }
  const P = (x, y, z) => E.project(G.view, x, y, z);

  // --------------------------------------------------------------- UI glue
  const ui = {
    hud: $('#hud'), controls: $('#controls'), top: $('#topbtns'), menu: $('#menu'), pause: $('#pause'), over: $('#over'),
    banner: $('#banner'), timing: $('#timing'), runs: $('#runs'), wkts: $('#wkts'), overs: $('#overs'), maxOvers: $('#maxOvers'),
    rr: $('#rr'), recent: $('#recent'), ballinfo: $('#ballinfo'), mute: $('#btnMute'),
  };
  let bannerUntil = 0, timingUntil = 0;
  function showBanner(text, cls, secs) {
    ui.banner.textContent = text;
    ui.banner.className = 'banner show ' + (cls || '');
    bannerUntil = G.sim + (secs || 1.6);
  }
  function showTiming(text, cls) {
    ui.timing.textContent = text;
    ui.timing.className = 'timing show ' + (cls || '');
    timingUntil = G.sim + 1.5;
  }
  function clearOverlays() {
    ui.banner.className = 'banner'; ui.timing.className = 'timing';
    bannerUntil = timingUntil = 0;
  }
  function setScreen(name) {
    G.screen = name;
    const inGame = name === 'playing' || name === 'paused';
    ui.hud.classList.toggle('hidden', !(inGame || name === 'over'));
    ui.controls.classList.toggle('hidden', name !== 'playing');
    ui.top.classList.toggle('hidden', !inGame);
    ui.menu.classList.toggle('hidden', name !== 'menu');
    ui.pause.classList.toggle('hidden', name !== 'paused');
    ui.over.classList.toggle('hidden', name !== 'over');
  }
  function renderHud() {
    const m = G.match; if (!m) return;
    ui.runs.textContent = m.runs;
    ui.wkts.textContent = m.wickets;
    ui.overs.textContent = E.formatOvers(m.balls);
    ui.maxOvers.textContent = m.overs;
    ui.rr.textContent = E.runRate(m.runs, m.balls).toFixed(2);
    ui.recent.innerHTML = m.recent.slice(-8).map((s) => `<span class="b${s === '•' ? '0' : s}">${s}</span>`).join('');
  }
  function syncMenu() {
    document.querySelectorAll('.seg').forEach((seg) => {
      const key = seg.dataset.setting;
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(settings[key]) === b.dataset.value));
    });
    const best = store.get(bestKey(), null);
    $('#bestMenu').textContent = best ? `${best.runs}/${best.wickets} (${settings.difficulty}, ${settings.overs} ov)` : '—';
    ui.mute.textContent = settings.muted ? '🔇' : '🔊';
  }

  // ------------------------------------------------------------- game flow
  function startMatch() {
    G.match = E.createMatch({ overs: settings.overs, wickets: settings.wickets, difficulty: settings.difficulty });
    G.sim = 0;
    G.moveKeys.clear();
    clearOverlays();
    setScreen('playing');
    renderHud();
    nextBall();
  }
  function nextBall() {
    G.phase = 'runup'; G.phaseT = 0; G.hold = RESULT_HOLD;
    G.delivery = E.createDelivery(G.match.difficulty, G.rng);
    G.ball = null; G.ballLive = false; G.trail = [];
    G.swingTime = null; G.swingSim = null; G.lofted = false;
    G.batX = C.BATTER_X; G.judged = false; G.flight = null; G.outcome = null;
    G.stumpsHit = null; G.padHit = false; G.debug.autoSwingAt = null; G.debug.lastJudge = null;
    ui.ballinfo.textContent = '';
  }
  function release() {
    G.ball = E.createBall(G.delivery);
    G.ballLive = true;
    G.phase = 'delivery'; G.phaseT = 0;
    const d = G.delivery;
    ui.ballinfo.textContent = `${Math.round(d.speedKmh)} km/h · ${d.lengthType}`;
    if (G.debug.autoplay) {
      const cross = E.predictCrossing(G.ball, C.CONTACT_Z);
      if (cross) G.debug.autoSwingAt = cross.t - C.SWING_LEAD + G.debug.autoOffsetMs / 1000;
    }
  }
  function commit(outcome, hold) {
    G.outcome = outcome;
    G.match = E.applyOutcome(G.match, outcome);
    G.phase = 'result'; G.phaseT = 0; G.hold = hold || RESULT_HOLD;
    renderHud();
  }
  function endMatch() {
    const m = G.match;
    const prev = store.get(bestKey(), null);
    const isBest = !prev || m.runs > prev.runs || (m.runs === prev.runs && m.wickets < prev.wickets);
    if (isBest) store.set(bestKey(), { runs: m.runs, wickets: m.wickets, balls: m.balls });
    $('#overTitle').textContent = m.result === 'all out' ? 'All out!' : 'Innings complete';
    $('#fRuns').textContent = m.runs; $('#fWkts').textContent = m.wickets;
    $('#fOvers').textContent = E.formatOvers(m.balls);
    $('#fFours').textContent = m.fours; $('#fSixes').textContent = m.sixes;
    $('#fSR').textContent = E.strikeRate(m.runs, m.balls).toFixed(1);
    $('#fDots').textContent = m.dots;
    const best = store.get(bestKey(), null);
    $('#fBest').innerHTML = isBest ? '<b>New best score!</b>' : `Best: <b>${best.runs}/${best.wickets}</b>`;
    clearOverlays();
    G.moveKeys.clear();
    setScreen('over');
    syncMenu();
  }
  function pause() { if (G.screen === 'playing') { G.moveKeys.clear(); setScreen('paused'); } }
  function resume() { if (G.screen === 'paused') { setScreen('playing'); G.lastWall = performance.now(); } }
  function toMenu() {
    G.match = null; G.phase = 'idle'; G.ball = null; G.flight = null; G.moveKeys.clear();
    clearOverlays(); setScreen('menu'); syncMenu();
  }

  // ---------------------------------------------------------------- batting
  function swing(lofted) {
    if (G.screen !== 'playing' || G.phase !== 'delivery' || G.swingTime != null || !G.ball) return false;
    audio(); // unlock audio on first gesture
    // Credit the part of the current frame that has already elapsed so input is not quantised to frames.
    const intra = Math.min(0.05, Math.max(0, (performance.now() - G.lastWall) / 1000 * G.debug.timeScale));
    G.swingTime = G.ball.t + intra;
    G.swingSim = G.sim + intra;
    G.lofted = !!lofted;
    return true;
  }

  const TIMING_TEXT = { perfect: ['Perfect timing', 'perfect'], early: ['Early', 'good'], late: ['Late', 'good'], edge: ['Edged!', 'bad'], miss: ['Missed', 'bad'] };

  function onContactPlane(ev) {
    G.judged = true;
    const j = E.judgeContact({
      crossing: ev, swingTime: G.swingTime, lofted: G.lofted, batX: G.batX,
      diffKey: G.match.difficulty, rng: G.rng, ballSpeed: Math.abs(G.delivery.vz),
    });
    G.debug.lastJudge = j;
    if (j.timing) {
      const t = j.type === 'contact' || j.timing === 'miss' ? TIMING_TEXT[j.timing]
        : [j.offsetMs > 0 ? 'Too early' : 'Too late', 'bad'];
      const ms = Math.round(j.offsetMs);
      showTiming(`${t[0]} ${j.type === 'contact' ? '' : '· '}${ms > 0 ? '+' : ''}${ms} ms`, t[1]);
    }
    if (j.type === 'contact') {
      const s = j.shot;
      startFlight(ev, s);
      sfx.bat(s.timing === 'perfect' ? 1 : 0.6);
      if (s.out) {
        commit({ kind: 'out', dismissal: 'caught' }, 2.2);
        showBanner(s.label, 'out', 2);
      } else {
        commit({ kind: 'runs', runs: s.runs }, s.runs === 6 ? 2.5 : s.runs === 4 ? 2.2 : RESULT_HOLD);
        const cls = s.runs === 6 ? 'six' : s.runs === 4 ? 'four' : 'runs';
        showBanner(s.label, cls, 1.8);
        if (s.boundary) { sfx.crowd(s.runs === 6 ? 1 : 0.7); G.shake = s.runs === 6 ? 0.35 : 0.2; }
      }
      return true;
    }
    if (j.type === 'pad' || j.type === 'body') {
      G.padHit = true; sfx.pad();
      // Ball drops dead off the pad/body.
      G.ball.vz = 1.2; G.ball.vx *= 0.2; G.ball.vy = 1.0; G.ball.ax = 0;
      if (j.type === 'pad' && j.lbw) {
        commit({ kind: 'out', dismissal: 'lbw' }, 2.2);
        showBanner('OUT! LBW', 'out', 2);
      } else {
        commit({ kind: 'runs', runs: 0 });
        showBanner(j.type === 'pad' ? 'Struck on the pad' : 'Hit on the body', 'runs', 1.4);
      }
      return true;
    }
    return false;
  }
  function onStumpsPlane(ev) {
    const r = E.judgeStumps(ev);
    G.debug.lastJudge = Object.assign({}, G.debug.lastJudge, { stumps: r });
    if (r === 'bowled') {
      G.stumpsHit = { t: G.sim, x: ev.x };
      G.ball.vz *= -0.25; G.ball.vx *= 0.3;
      sfx.stumps(); G.shake = 0.25;
      commit({ kind: 'out', dismissal: 'bowled' }, 2.3);
      showBanner('BOWLED!', 'out', 2);
    } else if (r === 'wide') {
      commit({ kind: 'wide' });
      showBanner('Wide +1', 'extra', 1.4);
    } else {
      commit({ kind: 'runs', runs: 0 });
      showBanner(G.swingTime != null ? 'Beaten!' : 'Left alone', 'runs', 1.3);
    }
  }

  function startFlight(ev, s) {
    const th = s.angle * Math.PI / 180, la = s.launch * Math.PI / 180;
    const vh = s.exitSpeed * Math.cos(la);
    G.ballLive = false;
    G.flight = {
      x: ev.x, y: Math.max(ev.y, C.BALL_R), z: C.CONTACT_Z, ox: ev.x, oz: C.CONTACT_Z,
      vx: vh * Math.sin(th), vz: vh * Math.cos(th), vy: s.exitSpeed * Math.sin(la),
      target: Math.max(4, s.distance), caught: s.out, stopped: false, travelled: 0, shot: s, t: 0,
    };
  }
  function updateFlight(dt) {
    const f = G.flight; if (!f || f.stopped) return;
    const steps = Math.ceil(dt / 0.004);
    const h = dt / steps;
    for (let i = 0; i < steps && !f.stopped; i++) {
      f.t += h;
      f.vy -= C.G * h;
      f.x += f.vx * h; f.z += f.vz * h; f.y += f.vy * h;
      if (f.y < C.BALL_R) {
        f.y = C.BALL_R;
        if (f.vy < -1.5) { f.vy = -f.vy * 0.35; f.vx *= 0.7; f.vz *= 0.7; } else f.vy = 0;
      }
      if (f.y <= C.BALL_R + 0.001) { // rolling friction
        const sp = Math.hypot(f.vx, f.vz), dec = Math.min(sp, 4.5 * h);
        if (sp > 0) { f.vx -= f.vx / sp * dec; f.vz -= f.vz / sp * dec; }
      }
      f.travelled = Math.hypot(f.x - f.ox, f.z - f.oz);
      if (f.travelled >= f.target) {
        f.stopped = true;
        if (f.caught) f.y = Math.max(f.y, 1.4);
      }
      if (Math.hypot(f.vx, f.vz) < 0.05 && f.y <= C.BALL_R + 0.001) f.stopped = true;
    }
  }

  // ------------------------------------------------------------------ update
  function update(dt) {
    G.sim += dt;
    if (G.shake > 0) G.shake = Math.max(0, G.shake - dt);
    if (bannerUntil && G.sim > bannerUntil) { ui.banner.className = 'banner'; bannerUntil = 0; }
    if (timingUntil && G.sim > timingUntil) { ui.timing.className = 'timing'; timingUntil = 0; }

    // Footwork until the batter commits to a shot.
    if ((G.phase === 'runup' || G.phase === 'delivery') && G.swingTime == null && !G.judged) {
      let dir = 0;
      for (const t of G.moveKeys) dir += t[0] === 'L' ? -1 : 1;
      dir = Math.sign(dir);
      G.batX = E.clamp(G.batX + dir * C.BATTER_SPEED * dt, C.BATTER_MIN_X, C.BATTER_MAX_X);
    }

    if (G.phase === 'runup') {
      G.phaseT += dt;
      if (G.phaseT >= RUNUP) release();
      return;
    }
    if (G.ball && G.ballLive) {
      if (G.phase === 'delivery' && G.debug.autoplay && G.swingTime == null && G.debug.autoSwingAt != null &&
          G.ball.t + dt >= G.debug.autoSwingAt) {
        G.swingTime = Math.max(G.ball.t, G.debug.autoSwingAt);
        G.swingSim = G.sim;
        G.lofted = G.debug.autoplay === 'loft';
      }
      const { events } = E.advanceBall(G.ball, dt);
      G.trail.push({ x: G.ball.x, y: G.ball.y, z: G.ball.z });
      if (G.trail.length > 8) G.trail.shift();
      for (const ev of events) {
        if (ev.type === 'bounce' && G.phase === 'delivery') sfx.bounce();
        if (G.phase !== 'delivery') continue;
        if (ev.type === 'contactPlane' && !G.judged) {
          if (onContactPlane(ev)) break;
        } else if (ev.type === 'stumpsPlane') {
          onStumpsPlane(ev);
        }
      }
      if (G.phase === 'delivery' && G.ball.t > 3) commit({ kind: 'runs', runs: 0 }); // safety net
      if (G.ball.z < -4 || G.ball.z > 25) G.ballLive = false;
    }
    if (G.flight) updateFlight(dt);
    if (G.phase === 'result') {
      G.phaseT += dt;
      if (G.phaseT >= G.hold) {
        if (G.match.complete) endMatch();
        else nextBall();
      }
    }
  }

  // ------------------------------------------------------------------ render
  let bg = null; // offscreen static background
  function bakeBackground() {
    const W = G.W, H = G.H, v = G.view;
    const dpr = canvas.width / W;
    bg = document.createElement('canvas');
    bg.width = canvas.width; bg.height = canvas.height;
    const b = bg.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Sky
    const skyBottom = Math.max(0, v.hy);
    if (skyBottom > 0) {
      const g = b.createLinearGradient(0, 0, 0, skyBottom);
      g.addColorStop(0, '#5aa7e6'); g.addColorStop(1, '#bfe1f5');
      b.fillStyle = g; b.fillRect(0, 0, W, skyBottom + 1);
    }
    // Grass base
    b.fillStyle = '#2f8a3f'; b.fillRect(0, Math.max(0, v.hy), W, H);
    // Mowing stripes (bands of constant z)
    for (let z = -5; z < 80; z += 4) {
      const a = P(-200, 0, z), c = P(-200, 0, z + 2);
      if (!a || !c) continue;
      b.fillStyle = 'rgba(255,255,255,0.045)';
      b.fillRect(0, c.y, W, a.y - c.y);
    }
    // Stands beyond the rope
    b.beginPath();
    let first = true;
    for (let deg = -80; deg <= 80; deg += 4) {
      const r = 74, t = deg * Math.PI / 180;
      const p = P(r * Math.sin(t), 0, C.CONTACT_Z + r * Math.cos(t));
      if (!p) continue;
      if (first) { b.moveTo(p.x, p.y); first = false; } else b.lineTo(p.x, p.y);
    }
    for (let deg = 80; deg >= -80; deg -= 4) {
      const r = 74, t = deg * Math.PI / 180;
      const p = P(r * Math.sin(t), 14, C.CONTACT_Z + r * Math.cos(t));
      if (p) b.lineTo(p.x, p.y);
    }
    b.closePath();
    b.fillStyle = '#2a3442'; b.fill();
    // Crowd speckle
    const rng = E.createRng(7);
    for (let i = 0; i < 900; i++) {
      const t = (rng() * 160 - 80) * Math.PI / 180, h = 1 + rng() * 12, r = 74 + h * 0.2;
      const p = P(r * Math.sin(t), h, C.CONTACT_Z + r * Math.cos(t));
      if (!p) continue;
      b.fillStyle = ['#e9d8a6', '#ee9b00', '#ca6702', '#94d2bd', '#f8f9fa', '#ae2012'][(rng() * 6) | 0];
      b.fillRect(p.x, p.y, Math.max(1, p.s * 0.35), Math.max(1, p.s * 0.35));
    }
    // Sight screen behind the bowler
    const s1 = P(-5, 0, 76), s2 = P(5, 6, 76);
    if (s1 && s2) { b.fillStyle = '#f5f5f0'; b.fillRect(s1.x, s2.y, s2.x - s1.x, s1.y - s2.y); }
    // Boundary rope
    b.beginPath(); first = true;
    for (let deg = -88; deg <= 88; deg += 2) {
      const t = deg * Math.PI / 180;
      const p = P(C.BOUNDARY * Math.sin(t), 0, C.CONTACT_Z + C.BOUNDARY * Math.cos(t));
      if (!p) continue;
      if (first) { b.moveTo(p.x, p.y); first = false; } else b.lineTo(p.x, p.y);
    }
    b.strokeStyle = '#f2f2f2'; b.lineWidth = 2; b.stroke();
    // 30-yard circle (dashed)
    b.beginPath(); first = true;
    for (let deg = -90; deg <= 90; deg += 2) {
      const t = deg * Math.PI / 180;
      const p = P(27.4 * Math.sin(t), 0, C.PITCH_LEN / 2 + 27.4 * Math.cos(t));
      if (!p) continue;
      if (first) { b.moveTo(p.x, p.y); first = false; } else b.lineTo(p.x, p.y);
    }
    b.setLineDash([6, 8]); b.strokeStyle = 'rgba(255,255,255,0.35)'; b.lineWidth = 1.5; b.stroke(); b.setLineDash([]);
    // Pitch strip
    const quad = (x1, x2, z1, z2, fill) => {
      const a = P(x1, 0, z1), c = P(x2, 0, z1), d = P(x2, 0, z2), e = P(x1, 0, z2);
      if (!a || !c || !d || !e) return;
      b.beginPath(); b.moveTo(a.x, a.y); b.lineTo(c.x, c.y); b.lineTo(d.x, d.y); b.lineTo(e.x, e.y); b.closePath();
      b.fillStyle = fill; b.fill();
    };
    quad(-1.6, 1.6, -2.2, C.PITCH_LEN + 2.2, '#c9b27a');
    quad(-1.4, 1.4, -1.2, C.PITCH_LEN + 1.2, '#d8c38d');
    // Crease markings
    const line = (x1, z1, x2, z2, w) => {
      const a = P(x1, 0, z1), c = P(x2, 0, z2);
      if (!a || !c) return;
      b.beginPath(); b.moveTo(a.x, a.y); b.lineTo(c.x, c.y);
      b.strokeStyle = '#fbfbf5'; b.lineWidth = Math.max(1, w * a.s); b.stroke();
    };
    for (const end of [0, C.PITCH_LEN]) {
      const dir = end === 0 ? 1 : -1;
      line(-1.32, end, 1.32, end, 0.05);                              // bowling crease
      line(-1.6, end + dir * C.POPPING_Z, 1.6, end + dir * C.POPPING_Z, 0.05); // popping crease
      line(-1.32, end, -1.32, end + dir * C.POPPING_Z, 0.05);         // return creases
      line(1.32, end, 1.32, end + dir * C.POPPING_Z, 0.05);
    }
  }

  function drawStumps(z, hit) {
    const xs = [-C.STUMP_HALF + 0.018, 0, C.STUMP_HALF - 0.018];
    const base = P(0, 0, z); if (!base) return;
    const w = Math.max(1.5, 0.036 * base.s);
    const tt = hit ? Math.min(1, (G.sim - hit.t) / 0.25) : 0;
    xs.forEach((x, i) => {
      const a = P(x, 0, z), t = P(x, C.STUMP_H, z);
      ctx.save();
      ctx.translate(a.x, a.y);
      if (hit) ctx.rotate((i - 1 + (hit.x > 0 ? 0.6 : -0.6)) * 0.35 * tt);
      ctx.fillStyle = '#f3e3b8'; ctx.fillRect(-w / 2, t.y - a.y, w, a.y - t.y);
      ctx.fillStyle = '#c64b35'; ctx.fillRect(-w / 2, (t.y - a.y) * 0.35, w, (a.y - t.y) * 0.06);
      ctx.restore();
    });
    // Bails
    const l = P(-C.STUMP_HALF, C.STUMP_H + 0.01, z), r = P(C.STUMP_HALF, C.STUMP_H + 0.01, z);
    if (!hit) {
      ctx.fillStyle = '#f3e3b8';
      ctx.fillRect(l.x, l.y - w * 0.4, r.x - l.x, w * 0.5);
    } else {
      const k = (G.sim - hit.t);
      for (const sgn of [-1, 1]) {
        const bx = (l.x + r.x) / 2 + sgn * (r.x - l.x) * 0.25 + sgn * k * 160 * (base.s / 100);
        const by = l.y - k * 220 * (base.s / 100) + k * k * 900 * (base.s / 100);
        ctx.save(); ctx.translate(bx, by); ctx.rotate(k * 12 * sgn);
        ctx.fillStyle = '#f3e3b8'; ctx.fillRect(-(r.x - l.x) / 4, -w * 0.25, (r.x - l.x) / 2, w * 0.5);
        ctx.restore();
      }
    }
  }

  function limb(ax, ay, bx, by, w, col) {
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  }

  function drawPerson(x, z, opts) {
    const o = opts || {};
    const feet = P(x, 0, z); if (!feet) return null;
    const s = feet.s, X = feet.x, Y = feet.y;
    const phase = o.run || 0;
    const kit = o.kit || '#f7f7f2', skin = o.skin || '#a8714a';
    const legSw = Math.sin(phase) * 0.22 * s;
    // Legs
    limb(X - 0.1 * s, Y - 0.9 * s, X - 0.1 * s + legSw, Y, 0.13 * s, kit);
    limb(X + 0.1 * s, Y - 0.9 * s, X + 0.1 * s - legSw, Y, 0.13 * s, kit);
    // Torso
    ctx.fillStyle = o.shirt || kit;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(X - 0.2 * s, Y - 1.5 * s, 0.4 * s, 0.65 * s, 0.08 * s) : ctx.rect(X - 0.2 * s, Y - 1.5 * s, 0.4 * s, 0.65 * s);
    ctx.fill();
    // Arms
    const armA = o.arm != null ? o.arm : Math.sin(phase + Math.PI) * 0.6;
    limb(X - 0.18 * s, Y - 1.42 * s, X - 0.18 * s - Math.sin(armA) * 0.55 * s, Y - 1.42 * s + Math.cos(armA) * 0.55 * s, 0.09 * s, o.shirt || kit);
    limb(X + 0.18 * s, Y - 1.42 * s, X + 0.18 * s + Math.sin(-armA * 0.6) * 0.55 * s, Y - 1.42 * s + Math.cos(armA * 0.6) * 0.55 * s, 0.09 * s, o.shirt || kit);
    // Head
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(X, Y - 1.66 * s, 0.12 * s, 0, Math.PI * 2); ctx.fill();
    if (o.cap) { ctx.fillStyle = o.cap; ctx.beginPath(); ctx.arc(X, Y - 1.69 * s, 0.12 * s, Math.PI, 0); ctx.fill(); }
    return feet;
  }

  function batAngle() {
    // radians; 0 = bat pointing down, negative = raised to leg side (backlift), positive = follow-through
    if (G.swingSim != null) {
      const p = E.clamp((G.sim - G.swingSim) / C.SWING_DUR, 0, 1);
      const ps = C.SWING_LEAD / C.SWING_DUR;
      const end = G.lofted ? 2.7 : 2.2;
      if (p < ps) { const k = p / ps; return -2.3 + 2.3 * (k * k); }
      const k = (p - ps) / (1 - ps);
      return end * (1 - (1 - k) * (1 - k));
    }
    if (G.phase === 'runup') return -0.25 - 0.9 * E.clamp((G.phaseT - RUNUP * 0.5) / (RUNUP * 0.5), 0, 1);
    if (G.phase === 'delivery') return -1.15 - 0.3 * Math.sin(G.sim * 6) * 0.1;
    return -0.25;
  }

  function drawBatter() {
    const x = G.batX, z = BATTER_Z;
    const feet = P(x, 0, z); if (!feet) return;
    const s = feet.s, X = feet.x, Y = feet.y;
    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath(); ctx.ellipse(X + 0.1 * s, Y, 0.45 * s, 0.09 * s, 0, 0, Math.PI * 2); ctx.fill();
    // Legs with pads
    const stance = 0.17 * s;
    for (const dx of [-stance, stance]) {
      ctx.fillStyle = '#f4f4ef'; ctx.fillRect(X + dx - 0.075 * s, Y - 0.6 * s, 0.15 * s, 0.6 * s);
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      for (let k = 1; k < 4; k++) ctx.fillRect(X + dx - 0.075 * s + k * 0.037 * s, Y - 0.58 * s, 1, 0.52 * s);
      ctx.fillStyle = '#e8e8e2'; ctx.fillRect(X + dx - 0.07 * s, Y - 0.95 * s, 0.14 * s, 0.36 * s);
      ctx.fillStyle = '#222'; ctx.fillRect(X + dx - 0.08 * s, Y - 0.05 * s, 0.16 * s, 0.05 * s);
    }
    // Torso (back to camera, slightly side-on)
    ctx.fillStyle = '#1d4ea8';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(X - 0.24 * s, Y - 1.5 * s, 0.48 * s, 0.6 * s, 0.1 * s); else ctx.rect(X - 0.24 * s, Y - 1.5 * s, 0.48 * s, 0.6 * s);
    ctx.fill();
    ctx.fillStyle = '#ffcf3f'; ctx.font = `800 ${Math.round(0.2 * s)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('7', X, Y - 1.2 * s);
    // Helmet
    ctx.fillStyle = '#132a5a'; ctx.beginPath(); ctx.arc(X + 0.02 * s, Y - 1.66 * s, 0.14 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0c1b3c'; ctx.fillRect(X - 0.15 * s, Y - 1.66 * s, 0.32 * s, 0.03 * s);
    // Bat: pivot at the hands
    const hx = X + 0.16 * s, hy = Y - 1.02 * s;
    const a = batAngle();
    const dx = Math.sin(a), dy = Math.cos(a);
    // Arms to hands
    limb(X - 0.2 * s, Y - 1.42 * s, hx, hy, 0.09 * s, '#1d4ea8');
    limb(X + 0.2 * s, Y - 1.42 * s, hx, hy, 0.09 * s, '#1d4ea8');
    ctx.fillStyle = '#f0f0f0'; ctx.beginPath(); ctx.arc(hx, hy, 0.06 * s, 0, Math.PI * 2); ctx.fill();
    // Handle + blade
    limb(hx, hy, hx + dx * 0.28 * s, hy + dy * 0.28 * s, 0.035 * s, '#222');
    ctx.save();
    ctx.translate(hx + dx * 0.28 * s, hy + dy * 0.28 * s);
    ctx.rotate(-a);
    ctx.fillStyle = '#e8c88a'; ctx.fillRect(-0.055 * s, 0, 0.11 * s, 0.58 * s);
    ctx.fillStyle = '#c9a563'; ctx.fillRect(-0.055 * s, 0, 0.025 * s, 0.58 * s);
    ctx.restore();
  }

  function drawBowler() {
    const d = G.delivery; if (!d) return;
    let z, run = 0, arm = null;
    if (G.phase === 'runup') {
      const k = G.phaseT / RUNUP;
      z = 31 - 10.4 * k; run = G.phaseT * 14;
      if (k > 0.75) arm = -Math.PI * ((k - 0.75) / 0.25) * 1.1;
    } else {
      const k = G.ball ? Math.min(1, G.ball.t / 0.35) : 1;
      z = 20.6 - 0.8 * k; run = 0; arm = -Math.PI * (1.1 + 0.6 * k);
    }
    drawPerson(d.x0 - 0.35, z, { run, arm, shirt: '#e9e5d8', cap: '#7a1e1e' });
  }

  function drawFielders() {
    for (const f of E.FIELD) {
      const t = f.angle * Math.PI / 180;
      const x = f.radius * Math.sin(t), z = C.CONTACT_Z + f.radius * Math.cos(t);
      if (z - G.view.camZ < 3) continue;
      drawPerson(x, z, { shirt: '#ecebe4', cap: '#7a1e1e', arm: 0.3 });
    }
    // Keeper crouched behind the stumps is behind the camera's near plane in most layouts — skip.
  }

  function drawBallAt(x, y, z, alpha) {
    const p = P(x, y, z), sh = P(x, 0, z);
    if (!p || !sh) return;
    const r = Math.max(3, C.BALL_R * p.s * 1.35);
    ctx.globalAlpha = (alpha == null ? 1 : alpha) * E.clamp(0.45 - y * 0.08, 0.08, 0.45);
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.ellipse(sh.x, sh.y, r, r * 0.35, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    const g = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, '#ff8a7a'); g.addColorStop(0.5, '#c4161c'); g.addColorStop(1, '#6d0b0f');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,240,220,0.8)'; ctx.lineWidth = Math.max(0.6, r * 0.15);
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.75, -0.6, 0.9); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawBall() {
    if (G.flight) { const f = G.flight; drawBallAt(f.x, f.y, f.z); return; }
    if (!G.ball) return;
    G.trail.forEach((t, i) => drawBallAt(t.x, t.y, t.z, (i + 1) / (G.trail.length + 1) * 0.25));
    drawBallAt(G.ball.x, G.ball.y, G.ball.z);
  }

  function drawPitchMarker() {
    const b = G.ball && G.ball.firstBounce;
    if (!b || G.phase === 'runup') return;
    const p = P(b.x, 0, b.z); if (!p) return;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(p.x, p.y, 0.12 * p.s, 0.04 * p.s, 0, 0, Math.PI * 2); ctx.stroke();
  }

  // Keep in sync with #topbtns placement in style.css (max(38px, 11vmin)).
  const radarRadius = () => Math.max(38, Math.min(G.W, G.H) * 0.11);
  function drawRadar() {
    const R = radarRadius();
    const cx = G.W - R - 14, cy = R + 14 + safeTop;
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = 'rgba(8,22,16,0.72)'; ctx.beginPath(); ctx.arc(cx, cy, R + 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2f8a3f'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.5; ctx.stroke();
    const k = R / (C.BOUNDARY + 4);
    // circle & pitch (batter at centre, straight = up, off side = right)
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.arc(cx, cy - 10 * k, 30 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#d8c38d'; ctx.fillRect(cx - 1.6 * k * 2, cy - 20 * k, 3.2 * k * 2, 20 * k);
    for (const f of E.FIELD) {
      const t = f.angle * Math.PI / 180;
      ctx.fillStyle = '#fff'; ctx.beginPath();
      ctx.arc(cx + Math.sin(t) * f.radius * k, cy - Math.cos(t) * f.radius * k, 2.4, 0, Math.PI * 2); ctx.fill();
    }
    if (G.flight) {
      const s = G.flight.shot, t = s.angle * Math.PI / 180;
      const d = Math.min(G.flight.travelled, s.distance) * k;
      ctx.strokeStyle = s.out ? '#ff7a70' : s.runs === 6 ? '#d6b6ff' : s.runs === 4 ? '#8ec5ff' : '#ffcf3f';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(t) * d, cy - Math.cos(t) * d); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(cx + Math.sin(t) * d, cy - Math.cos(t) * d, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#e2483d'; ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function render() {
    const W = G.W, H = G.H;
    ctx.save();
    if (G.shake > 0) ctx.translate((Math.random() - 0.5) * 10 * G.shake, (Math.random() - 0.5) * 10 * G.shake);
    if (bg) ctx.drawImage(bg, 0, 0, W, H); else { ctx.fillStyle = '#2f8a3f'; ctx.fillRect(0, 0, W, H); }

    // Depth-sorted dynamic objects (far → near)
    const items = [];
    items.push({ d: 1000, fn: drawFielders });
    items.push({ d: C.PITCH_LEN, fn: () => drawStumps(C.PITCH_LEN, null) });
    if (G.delivery) items.push({ d: G.phase === 'runup' ? 30 : 20.5, fn: drawBowler });
    items.push({ d: 15, fn: drawPitchMarker });
    items.push({ d: BATTER_Z, fn: drawBatter });
    items.push({ d: 0, fn: () => drawStumps(0, G.stumpsHit) });
    const bz = G.flight ? G.flight.z : G.ball ? G.ball.z : null;
    if (bz != null) items.push({ d: bz - 0.001, fn: drawBall });
    items.sort((a, b) => b.d - a.d);
    for (const it of items) it.fn();
    ctx.restore();
    if (G.screen !== 'menu') drawRadar();
  }

  // -------------------------------------------------------------------- loop
  function frame(now) {
    const dtReal = Math.min(0.05, Math.max(0, (now - (G.lastWall || now)) / 1000));
    G.lastWall = now;
    if (G.screen === 'playing') update(dtReal * G.debug.timeScale);
    render();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------- input
  function bindHold(btn, onDown, onUp) {
    const down = (e) => { e.preventDefault(); btn.classList.add('down'); onDown(); if (btn.setPointerCapture && e.pointerId != null) { try { btn.setPointerCapture(e.pointerId); } catch (_) { /* noop */ } } };
    const up = (e) => { e && e.preventDefault(); btn.classList.remove('down'); if (onUp) onUp(); };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', () => { btn.classList.remove('down'); if (onUp) onUp(); });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  bindHold($('#btnHit'), () => swing(false));
  bindHold($('#btnLoft'), () => swing(true));
  document.querySelectorAll('.move').forEach((b) => {
    const token = (Number(b.dataset.move) < 0 ? 'L' : 'R') + ':btn';
    bindHold(b, () => { G.moveKeys.add(token); }, () => { G.moveKeys.delete(token); });
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (G.screen !== 'playing') return;
    e.preventDefault();
    swing(false);
  });

  const KEY_MOVE = { ArrowLeft: 'L:key', KeyA: 'L:key', ArrowRight: 'R:key', KeyD: 'R:key' };
  window.addEventListener('keydown', (e) => {
    if (e.code in KEY_MOVE) { G.moveKeys.add(KEY_MOVE[e.code]); e.preventDefault(); return; }
    if (e.repeat) return;
    switch (e.code) {
      case 'Space': case 'KeyJ': case 'Enter':
        if (G.screen === 'playing') { swing(false); e.preventDefault(); }
        else if (G.screen === 'menu' && e.code !== 'Space' && !(e.target && e.target.closest && e.target.closest('button'))) startMatch();
        break;
      case 'KeyL': case 'KeyK': case 'ArrowUp':
        if (G.screen === 'playing') { swing(true); e.preventDefault(); }
        break;
      case 'KeyP': case 'Escape':
        if (G.screen === 'playing') pause(); else if (G.screen === 'paused') resume();
        break;
      case 'KeyM': toggleMute(); break;
      case 'KeyR': if (G.screen === 'over' || G.screen === 'paused') startMatch(); break;
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code in KEY_MOVE) { G.moveKeys.delete(KEY_MOVE[e.code]); }
  });
  window.addEventListener('blur', () => { G.moveKeys.clear(); pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  function toggleMute() {
    settings.muted = !settings.muted;
    store.set('crease.settings', settings);
    ui.mute.textContent = settings.muted ? '🔇' : '🔊';
  }

  document.querySelectorAll('.seg').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const key = seg.dataset.setting;
      settings[key] = key === 'difficulty' ? b.dataset.value : Number(b.dataset.value);
      store.set('crease.settings', settings);
      syncMenu();
    });
  });
  $('#btnStart').addEventListener('click', () => { audio(); startMatch(); });
  $('#btnPause').addEventListener('click', pause);
  $('#btnMute').addEventListener('click', toggleMute);
  $('#btnResume').addEventListener('click', resume);
  $('#btnRestartP').addEventListener('click', startMatch);
  $('#btnMenuP').addEventListener('click', toMenu);
  $('#btnAgain').addEventListener('click', startMatch);
  $('#btnMenuO').addEventListener('click', toMenu);
  // Never leave a clicked button focused: Space/Enter are batting keys and must not re-press it.
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b) b.blur(); });
  document.addEventListener('gesturestart', (e) => e.preventDefault()); // iOS pinch zoom
  document.addEventListener('dblclick', (e) => e.preventDefault());

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120));
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);

  // -------------------------------------------------------------- test hooks
  window.cricketGame = {
    start(opts) { Object.assign(settings, opts || {}); syncMenu(); startMatch(); },
    restart: startMatch, toMenu, pause, resume, swing,
    seed(n) { G.rng = E.createRng(n); },
    state() {
      return {
        screen: G.screen, phase: G.phase, match: G.match && JSON.parse(JSON.stringify(G.match)),
        batX: G.batX, view: G.view, W: G.W, H: G.H, canvasW: canvas.width, canvasH: canvas.height,
        swung: G.swingTime != null, flight: !!G.flight, lastJudge: G.debug.lastJudge,
      };
    },
    debug: G.debug,
  };

  resize();
  syncMenu();
  setScreen('menu');
  requestAnimationFrame(frame);
})();
