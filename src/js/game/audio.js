// Synthesised audio (Web Audio): bat impacts by quality, bounces, stumps, footsteps, crowd ambience
// and reactions, a soft menu pad. Separate buses for effects / crowd / music.
export class Audio {
  constructor(settings) {
    this.s = settings; this.ctx = null; this.crowdNode = null; this.excite = 0;
  }
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      this.ctx = new C();
      const c = this.ctx;
      this.master = c.createGain(); this.master.connect(c.destination);
      this.fx = c.createGain(); this.fx.connect(this.master);
      this.crowdBus = c.createGain(); this.crowdBus.connect(this.master);
      this.music = c.createGain(); this.music.connect(this.master);
      this.apply();
      this._startCrowd();
      this._startMusic();
    } catch (e) { this.ctx = null; }
  }
  apply() {
    if (!this.ctx) return;
    const v = (k) => Math.max(0, Math.min(1, (this.s[k] ?? 80) / 100));
    this.master.gain.value = this.s.muted ? 0 : v('volMaster');
    this.fx.gain.value = v('volEffects'); this.crowdBus.gain.value = v('volCrowd') * 0.7; this.music.gain.value = v('volMusic') * 0.35;
  }
  _noise(dur) {
    const c = this.ctx, n = Math.max(1, Math.floor(c.sampleRate * dur)), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  _burst({ dur = 0.1, f = 1000, q = 1, gain = 0.5, type = 'bandpass', decay = 3, bus }) {
    if (!this.ctx) return;
    const c = this.ctx, src = c.createBufferSource(); src.buffer = this._noise(dur);
    const flt = c.createBiquadFilter(); flt.type = type; flt.frequency.value = f; flt.Q.value = q;
    const g = c.createGain(); const t = c.currentTime;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt).connect(g).connect(bus || this.fx); src.start(t); src.stop(t + dur + 0.02);
    void decay;
  }
  _tone(freqs, dur, gain) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    for (const [f, a] of freqs) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(gain * a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur * (0.6 + a * 0.4));
      o.connect(g).connect(this.fx); o.start(t); o.stop(t + dur);
    }
  }
  /** Bat–ball: crisp woody "tock" from the middle, thin click from an edge, dull thud off the handle. */
  bat(c) {
    const q = c.quality ?? 0.5;
    if (c.edge) { this._burst({ dur: 0.05, f: 3200, q: 4, gain: 0.5 }); this._tone([[2400, 1], [3900, 0.5]], 0.06, 0.12); return; }
    if (c.region === 'handle') { this._burst({ dur: 0.07, f: 500, q: 1, gain: 0.5 }); return; }
    const loud = Math.min(1, 0.4 + c.speedOut / 40);
    this._burst({ dur: 0.04, f: 2200, q: 1.5, gain: 0.8 * loud });
    this._tone([[620 + q * 140, 1], [1450 + q * 260, 0.6], [2650, 0.35 * q]], 0.12 + q * 0.08, 0.35 * loud);
  }
  bounce(hard = 0.5) { this._burst({ dur: 0.06, f: 380, q: 1.2, gain: 0.25 + hard * 0.2 }); }
  pad() { this._burst({ dur: 0.09, f: 260, q: 0.8, gain: 0.55 }); }
  stumps() { this._burst({ dur: 0.12, f: 1300, q: 5, gain: 0.7 }); this._tone([[880, 1], [1320, 0.7], [2050, 0.4]], 0.25, 0.18); }
  step() { this._burst({ dur: 0.05, f: 180, q: 0.7, gain: 0.12 }); }
  catchBall() { this._burst({ dur: 0.05, f: 700, q: 1, gain: 0.35 }); }
  ui() { this._tone([[880, 1]], 0.06, 0.05); }
  _startCrowd() {
    const c = this.ctx, src = c.createBufferSource(); src.buffer = this._noise(4); src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.4;
    const g = c.createGain(); g.gain.value = 0.08;
    src.connect(f).connect(g).connect(this.crowdBus); src.start();
    this.crowdGain = g; this.crowdFilter = f;
  }
  /** Soft ambient pad (procedural, no audio files): slow chord with a drifting filter. */
  _startMusic() {
    const c = this.ctx, f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 0.7;
    const g = c.createGain(); g.gain.value = 0.06; f.connect(g).connect(this.music);
    for (const hz of [110, 164.8, 220, 277.2]) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = hz; o.detune.value = (Math.random() - 0.5) * 8; o.connect(f); o.start(); }
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.05; lg.gain.value = 300; lfo.connect(lg).connect(f.frequency); lfo.start();
  }
  /** Crowd reaction: level 0..1 rises quickly and decays. */
  roar(level, kind = 'cheer') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, g = this.crowdGain.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.08 + level * 0.55, t + 0.25); g.linearRampToValueAtTime(0.08, t + 2.8 + level * 1.5);
    this.crowdFilter.frequency.setValueAtTime(kind === 'groan' ? 500 : 1100, t);
    if (kind === 'applause') for (let i = 0; i < 30; i++) setTimeout(() => this._burst({ dur: 0.03, f: 2500, q: 2, gain: 0.05 + Math.random() * 0.05, bus: this.crowdBus }), i * 60 + Math.random() * 40);
  }
}
