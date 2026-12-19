// Input: keyboard (remappable), mouse, touch and gamepad mapped to one action set.
export const ACTIONS = ['stroke', 'slog', 'dirAuto', 'dirLeg', 'dirStraight', 'dirOff', 'attack', 'loft', 'defend', 'sweep', 'leave', 'aimLeg', 'aimOff', 'frontFoot', 'backFoot', 'power', 'run', 'back', 'pause', 'camera', 'replay'];
export const DEFAULT_KEYS = {
  stroke: ['KeyJ', 'Space'], slog: ['KeyK'],
  attack: ['KeyU'], loft: ['KeyI'], defend: ['KeyL'], sweep: ['KeyH'], leave: ['KeyN'],
  aimLeg: ['ArrowLeft', 'KeyA'], aimOff: ['ArrowRight', 'KeyD'], frontFoot: ['ArrowUp', 'KeyW'], backFoot: ['ArrowDown', 'KeyS'],
  dirAuto: ['Digit1'], dirLeg: ['Digit2'], dirStraight: ['Digit3'], dirOff: ['Digit4'],
  power: ['ShiftLeft', 'ShiftRight'], run: ['KeyR', 'KeyE'], back: ['KeyQ'], pause: ['Escape', 'KeyP'], camera: ['KeyC'], replay: ['KeyV'],
};

export class Input {
  constructor(keys) {
    this.keys = JSON.parse(JSON.stringify(keys || DEFAULT_KEYS));
    this.held = new Set();
    this.handlers = {};
    this.mouseAim = null;
    this._bind();
  }
  on(action, fn) { (this.handlers[action] ||= []).push(fn); }
  fire(action, ev) { (this.handlers[action] || []).forEach((f) => f(ev)); }
  actionFor(code) { return Object.keys(this.keys).filter((a) => this.keys[a].includes(code)); }
  isHeld(action) { return this.keys[action].some((k) => this.held.has(k)) || this.held.has('ui:' + action); }
  /** Direction from held keys / touch stick / mouse: -1 leg, 0 straight (none), +1 off, null auto. */
  aim() {
    const l = this.isHeld('aimLeg'), o = this.isHeld('aimOff');
    if (l && !o) return -1; if (o && !l) return 1;
    if (this.mouseAim != null) return this.mouseAim;
    return null;
  }
  foot() { const f = this.isHeld('frontFoot'), b = this.isHeld('backFoot'); return f && !b ? 'front' : b && !f ? 'back' : null; }
  _bind() {
    window.addEventListener('keydown', (e) => {
      if (e.target && /input|select|textarea/i.test(e.target.tagName)) return;
      if (this.capture) { e.preventDefault(); this.capture(e.code); this.capture = null; return; }
      const acts = this.actionFor(e.code);
      if (acts.length) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      for (const a of acts) this.fire(a, { source: 'key', time: performance.now() });
    });
    window.addEventListener('keyup', (e) => { this.held.delete(e.code); for (const a of this.actionFor(e.code)) this.fire(a + ':up', {}); });
    window.addEventListener('blur', () => this.held.clear());
  }
  /** Hold-buttons for touch/mouse (pointer events). */
  bindButton(el, action, { hold = false } = {}) {
    const down = (e) => { e.preventDefault(); el.classList.add('down'); if (hold) this.held.add('ui:' + action); this.fire(action, { source: 'touch', time: performance.now() }); try { el.setPointerCapture(e.pointerId); } catch (_) { /* */ } };
    const up = (e) => { if (e) e.preventDefault(); el.classList.remove('down'); if (hold) this.held.delete('ui:' + action); this.fire(action + ':up', {}); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', () => up());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  /** Mouse on the play area: horizontal position aims, left click = attack, right click = loft. */
  bindMouse(el, getOffSideSign) {
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = el.getBoundingClientRect(); const u = (e.clientX - r.left) / r.width - 0.5;
      const s = getOffSideSign();
      this.mouseAim = Math.abs(u) < 0.12 ? null : Math.sign(u) * s;
    });
    el.addEventListener('pointerleave', () => { this.mouseAim = null; });
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') { e.preventDefault(); this.fire(e.button === 2 ? 'slog' : e.button === 1 ? 'defend' : 'stroke', { source: 'mouse', time: performance.now() }); }
      else { e.preventDefault(); this.fire('stroke', { source: 'touch', time: performance.now() }); }
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  /** Gamepad polling (standard mapping): A attack, B defend, X loft, Y sweep, LB back, RB run, stick aim. */
  pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads && [...pads].find((p) => p && p.connected);
    if (!gp) return;
    const map = { 0: 'stroke', 1: 'defend', 2: 'slog', 3: 'sweep', 4: 'back', 5: 'run', 9: 'pause', 7: 'power' };
    this._gpPrev ||= {};
    for (const [i, a] of Object.entries(map)) {
      const p = gp.buttons[i] && gp.buttons[i].pressed;
      if (p && !this._gpPrev[i]) this.fire(a, { source: 'gamepad', time: performance.now() });
      if (a === 'power') { if (p) this.held.add('ui:power'); else this.held.delete('ui:power'); }
      this._gpPrev[i] = p;
    }
    const x = gp.axes[0] || 0, y = gp.axes[1] || 0;
    for (const [a, on] of [['aimLeg', x < -0.4], ['aimOff', x > 0.4], ['frontFoot', y < -0.5], ['backFoot', y > 0.5]]) { if (on) this.held.add('ui:' + a); else this.held.delete('ui:' + a); }
  }
}
