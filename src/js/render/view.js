// Rendering layer: builds the scene from a GameSim and draws it. Never changes gameplay state.
import * as THREE from '../../vendor/three.module.js';
import { buildStadium } from './stadium.js';
import { createPlayer, createBat, placeBat } from './character.js';
import { setAnisotropy } from './textures.js';
import { PITCH } from '../physics/ball.js';

const SKINS = [0x8d5a3b, 0xb98a68, 0xe0b48f, 0x6b4430, 0xc9956f, 0x5a3825, 0xf0c8a5, 0xa6714f];
const HAIR = [0x1a120d, 0x2b1b10, 0x0f0f0f, 0x4a3220, 0x6b4a2a];

export const QUALITY = {
  low: { pixelRatio: 1, shadows: false, mesh: 'low', aa: false },
  medium: { pixelRatio: 1.5, shadows: true, mesh: 'low', aa: true },
  high: { pixelRatio: 2, shadows: true, mesh: 'high', aa: true },
};

export class GameView {
  constructor(canvas, sim, opts = {}) {
    this.sim = sim; this.opts = opts;
    this.qualityKey = opts.quality || 'high';
    const q = QUALITY[this.qualityKey];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.aa, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.renderer.shadowMap.enabled = q.shadows; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping; // flatter, truer colours (classic look) this.renderer.toneMappingExposure = opts.time === 'night' ? 1.15 : 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    setAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    this.scene = new THREE.Scene();
    this.stadium = buildStadium(this.scene, { quality: this.qualityKey, time: opts.time || 'day', pitch: sim.cfg.pitch });
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 600);
    this.camMode = opts.camera || 'broadcast';
    this.camState = { pos: new THREE.Vector3(0, 6, -60), look: new THREE.Vector3(0, 1, -2), fov: 11 };
    this._buildActors();
    this.ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.036, 18, 12), new THREE.MeshStandardMaterial({ color: opts.time === 'night' ? 0xf4f4f0 : 0xa3111b, roughness: 0.35 }));
    this.ballMesh.castShadow = true; this.scene.add(this.ballMesh);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.0362, 0.0025, 4, 24), new THREE.MeshStandardMaterial({ color: 0xf6efe0, roughness: 0.6 }));
    this.ballMesh.add(seam);
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.05, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    this.ballShadow.rotation.x = -Math.PI / 2; this.scene.add(this.ballShadow);
    // Pitch marker for the last bounce
    // Where the ball pitched: a clear yellow scuff that stays until the next delivery.
    this.pitchMark = new THREE.Group();
    const spot = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), new THREE.MeshBasicMaterial({ color: 0xffcf3f, transparent: true, opacity: 0.55, depthWrite: false }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.2, 32), new THREE.MeshBasicMaterial({ color: 0xffcf3f, transparent: true, opacity: 0.9, depthWrite: false }));
    this.pitchMark.add(spot, ring);
    this.pitchMark.rotation.x = -Math.PI / 2; this.pitchMark.position.y = 0.01; this.pitchMark.visible = false; this.scene.add(this.pitchMark);
    this.bailsFlying = null;
    this.replay = { frames: [], playing: false, idx: 0 };
    this.shake = 0;
    this.resize();
  }

  _buildActors() {
    const s = this.sim, quality = QUALITY[this.qualityKey].mesh;
    const r = (i) => SKINS[i % SKINS.length];
    this.meshes = new Map();
    const add = (actor, look) => {
      const p = createPlayer({ height: actor.height, ...look }, look.role === 'batter' || look.role === 'bowler' ? QUALITY[this.qualityKey].mesh === 'low' ? 'low' : 'high' : quality, actor.rig);
      this.scene.add(p.group);
      this.meshes.set(actor, p);
      return p;
    };
    const teamBat = { shirt: 0x1d4ea8, trousers: 0xf4f4ef, accent: 0xffcf3f, accentCss: '#ffcf3f', helmetColor: 0x132a5a }; // classic blue kit
    const teamField = { shirt: 0xecebe4, accent: 0x7a1e1e, accentCss: '#7a1e1e' }; // classic whites, maroon caps
    s.batters.forEach((b, i) => { add(b, { role: 'batter', helmet: true, skin: r(i + 1), hair: HAIR[i % 5], number: [18, 45][i], ...teamBat }); b.bat = createBat(); this.scene.add(b.bat); });
    add(s.bowlers.pace, { role: 'bowler', cap: 'cap', skin: r(3), hair: HAIR[1], number: 11, ...teamField, shirt: 0xe9e5d8 });
    add(s.bowlers.spin, { role: 'bowler', cap: 'cap', skin: r(5), hair: HAIR[2], number: 99, ...teamField, shirt: 0xe9e5d8 });
    add(s.keeper, { role: 'keeper', helmet: true, skin: r(6), number: 7, ...teamField, accent: 0x7a1e1e });
    s.fielders.forEach((f, i) => add(f, { role: 'fielder', cap: 'cap', skin: r(i + 2), hair: HAIR[i % 5], number: 20 + i, build: (i * 37 % 10) / 10, ...teamField }));
    s.umpires.forEach((u, i) => add(u, { role: 'umpire', cap: 'hat', skin: r(i + 4), shirt: 0x223a5e, trousers: 0x2b2b2b, longSleeves: true, number: null, accent: 0x223a5e }));
  }

  resize() {
    const c = this.renderer.domElement;
    const w = c.clientWidth || window.innerWidth, h = c.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.aspect = w / h;
  }

  /** Off side on screen: +1 if the batter's off side appears on the right of the screen. */
  offSideOnScreen() {
    const m = this.sim.m;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    return Math.sign(right.x * m) || 1;
  }

  // ---------------------------------------------------------------- frame
  render(dt) {
    const s = this.sim;
    if (this.replay.playing) return this._renderReplay(dt);
    s.poseRigs();
    for (const b of s.batters) { const pose = b.pose; if (pose && pose.bat) { placeBat(b.bat, pose.bat); b.bat.visible = true; } }
    // Hide the bowler who is not bowling this over (off the field).
    for (const k of ['pace', 'spin']) { const m = this.meshes.get(s.bowlers[k]); if (m) m.group.visible = s.bowlers[k] === s.bowler; }
    // Ball
    const ball = s.ball;
    const showBall = !!ball && s.phase !== 'between';
    this.ballMesh.visible = showBall; this.ballShadow.visible = showBall;
    if (ball) {
      this.ballMesh.position.set(ball.x, ball.y, ball.z);
      this.ballMesh.rotation.x += (Math.hypot(ball.vx, ball.vz) * dt) / 0.036 * 0.2;
      this.ballShadow.position.set(ball.x, 0.012, ball.z);
      this.ballShadow.material.opacity = Math.max(0.08, 0.38 - ball.y * 0.05);
      if (ball.firstBounce && s.ballState && !s.ballState.markSet) { s.ballState.markSet = true; this.pitchMark.position.set(ball.firstBounce.x, 0.012, ball.firstBounce.z); this.pitchMark.visible = true; this.pitchMark.scale.setScalar(1); this.pitchMark.children[0].material.opacity = 0.55; this.pitchMark.children[1].material.opacity = 0.9; }
      // Keep the ball at least ~7 px on screen so it can be followed on phones / telephoto views.
      const d = this.camera.position.distanceTo(this.ballMesh.position);
      const px = (0.072 / (2 * d * Math.tan(this.camera.fov * Math.PI / 360))) * this.renderer.domElement.clientHeight;
      this.ballMesh.scale.setScalar(Math.max(1, Math.min(3, 7 / Math.max(px, 0.1))));
    }
    if (s.phase === 'runup' || (s.phase === 'live' && s.ball && s.ball.bounces === 0)) {
      // Preview: pulsing ring where the ball is going to pitch (optional aid).
      const pb = s.predictedBounce;
      if (pb && this.opts.previewPitch !== false) {
        this.pitchMark.visible = true;
        this.pitchMark.position.set(pb.x, 0.012, pb.z);
        // Bigger than the bounce mark and stretched down the pitch (local y = world z),
        // because the low camera foreshortens the pitch and a plain circle reads as a sliver.
        const k = 1 + 0.15 * Math.sin(performance.now() / 160);
        this.pitchMark.scale.set(1.9 * k, 3.4 * k, 1);
        this.pitchMark.children[0].material.opacity = 0.35;   // "will pitch here"
        this.pitchMark.children[1].material.opacity = 1;
      } else this.pitchMark.visible = false;
    }
    // Bowled: stumps lean and bails fly
    this._animateWicket(dt);
    this.stadium.update(s.t);
    this._camera(dt);
    this._record();
    this.renderer.render(this.scene, this.camera);
  }

  breakWicket(endName, impactX) {
    const w = this.stadium.wickets[endName];
    this.bailsFlying = { w, t: 0, dir: Math.sign(impactX || 0.01) };
  }
  resetWickets() {
    for (const w of Object.values(this.stadium.wickets)) {
      w.stumps.forEach((st, i) => { st.rotation.set(0, 0, 0); st.position.set(PITCH.STUMP_X[i], PITCH.STUMP_H / 2, 0); });
      w.bails.forEach((b, i) => { b.position.set([-0.0476, 0.0476][i], PITCH.STUMP_H + 0.008, 0); b.rotation.set(0, 0, 0); });
    }
    this.bailsFlying = null;
  }
  _animateWicket(dt) {
    const f = this.bailsFlying; if (!f) return;
    f.t += dt;
    const k = Math.min(1, f.t / 0.25);
    f.w.stumps.forEach((st, i) => { st.rotation.x = -0.35 * k * (1 - i * 0.2); st.rotation.z = 0.1 * k * (i - 1); });
    f.w.bails.forEach((b, i) => {
      const s = i ? 1 : -1;
      b.position.set([-0.0476, 0.0476][i] + s * f.t * 1.4, PITCH.STUMP_H + 0.008 + f.t * 3.2 - 4.9 * f.t * f.t, f.t * 2.4);
      b.rotation.set(f.t * 14, f.t * 9 * s, 0);
      if (b.position.y < 0.01) b.position.y = 0.01;
    });
  }

  // -------------------------------------------------------------- cameras
  setCameraMode(m) { this.camMode = m; }
  _camera(dt) {
    const s = this.sim, cs = this.camState, m = s.m;
    let pos, look, fov;
    const hit = s.ballState && s.ballState.hit && s.phase !== 'between';
    const b = s.ball;
    if (hit && b && s.phaseT > 0.25) {
      // Ball tracking: elevated wide shot that follows the ball; boundary camera near the rope.
      const r = Math.hypot(b.x, b.z - PITCH.CENTRE_Z);
      if (r > PITCH.BOUNDARY_R - 14 && !s.ballState.fieldedBy) {
        const dir = new THREE.Vector2(b.x, b.z - PITCH.CENTRE_Z).normalize();
        pos = new THREE.Vector3(dir.x * (PITCH.BOUNDARY_R + 3), 1.6, PITCH.CENTRE_Z + dir.y * (PITCH.BOUNDARY_R + 3)).add(new THREE.Vector3(-dir.y * 14, 0, dir.x * 14));
        look = new THREE.Vector3(b.x, Math.max(0.5, b.y), b.z); fov = 38;
      } else {
        pos = new THREE.Vector3(b.x * 0.3, 26, -PITCH.LENGTH - 38);
        look = new THREE.Vector3(b.x, Math.max(0, b.y * 0.5), b.z); fov = 34;
      }
    } else {
      switch (this.camMode) {
        case 'batter': pos = new THREE.Vector3(0.1 * m, 2.35, 6.2); look = new THREE.Vector3(0, 0.9, -12); fov = this.aspect < 1 ? 62 : 44; break;
        case 'bowler': pos = new THREE.Vector3(-0.6 * m, 2.6, -27); look = new THREE.Vector3(0, 0.9, -1.2); fov = this.aspect < 1 ? 30 : 20; break;
        case 'side': pos = new THREE.Vector3(24 * m, 3, -7); look = new THREE.Vector3(0, 0.9, -7); fov = this.aspect < 1 ? 64 : 42; break;
        default: // broadcast: high behind the bowler's end, telephoto
          pos = new THREE.Vector3(-0.4 * m, 7.5, -66); look = new THREE.Vector3(0, 0.9, -2.5); fov = this.aspect < 1 ? 20 : 11.5;
      }
    }
    const k = hit ? 1 - Math.exp(-dt * 3.5) : (this._snapCam ? 1 : 1 - Math.exp(-dt * 6));
    this._snapCam = false;
    cs.pos.lerp(pos, k); cs.look.lerp(look, k); cs.fov += (fov - cs.fov) * k;
    this.camera.position.copy(cs.pos);
    if (this.shake > 0 && !this.opts.reducedMotion) { this.shake = Math.max(0, this.shake - dt); this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.2; }
    this.camera.lookAt(cs.look);
    this.camera.fov = cs.fov; this.camera.updateProjectionMatrix();
  }
  snapCamera() { this._snapCam = true; }

  // -------------------------------------------------------------- replays
  _record() {
    const s = this.sim;
    if (s.phase === 'runup' && s.phaseT < 0.05) this.replay.frames = [];
    if (!(s.phase === 'live' || s.phase === 'runup' || (s.phase === 'dead' && s.phaseT < 1.2))) return;
    const fr = { ball: s.ball ? [s.ball.x, s.ball.y, s.ball.z] : null, actors: [] };
    for (const [actor, p] of this.meshes) {
      if (!p.group.visible) { fr.actors.push(null); continue; }
      const q = new Float32Array(actor.rig.list.length * 4 + 3);
      actor.rig.list.forEach((b, i) => { q[i * 4] = b.quaternion.x; q[i * 4 + 1] = b.quaternion.y; q[i * 4 + 2] = b.quaternion.z; q[i * 4 + 3] = b.quaternion.w; });
      const hp = actor.rig.bones.hips.position; q.set([hp.x, hp.y, hp.z], actor.rig.list.length * 4);
      fr.actors.push(q);
    }
    fr.bats = s.batters.map((b) => [b.bat.position.clone(), b.bat.quaternion.clone()]);
    if (this.replay.frames.length < 900) this.replay.frames.push(fr);
  }
  canReplay() { return this.replay.frames.length > 20; }
  startReplay() {
    if (!this.canReplay()) return false;
    // Start ~1.2 s before the end of the delivery (bat contact or ball passing).
    const n = this.replay.frames.length;
    this.replay.playing = true; this.replay.idx = Math.max(0, n - 150); this.replay.t = 0;
    return true;
  }
  stopReplay() { this.replay.playing = false; }
  _renderReplay(dt) {
    const R = this.replay;
    R.t += dt * 0.28;                       // slow motion
    const fi = R.idx + R.t * 60;
    const i0 = Math.floor(fi), i1 = Math.min(R.frames.length - 1, i0 + 1), u = fi - i0;
    if (i0 >= R.frames.length - 1) { R.playing = false; this.onReplayEnd && this.onReplayEnd(); return; }
    const f0 = R.frames[i0], f1 = R.frames[i1];
    let k = 0;
    const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
    for (const [actor] of this.meshes) {
      const a0 = f0.actors[k], a1 = f1.actors[k]; k++;
      if (!a0 || !a1) continue;
      actor.rig.list.forEach((b, i) => { q0.fromArray(a0, i * 4); q1.fromArray(a1, i * 4); b.quaternion.slerpQuaternions(q0, q1, u); });
      const n = actor.rig.list.length * 4;
      actor.rig.bones.hips.position.set(a0[n] + (a1[n] - a0[n]) * u, a0[n + 1] + (a1[n + 1] - a0[n + 1]) * u, a0[n + 2] + (a1[n + 2] - a0[n + 2]) * u);
      actor.rig.root.updateMatrixWorld(true);
    }
    this.sim.batters.forEach((b, j) => { b.bat.position.lerpVectors(f0.bats[j][0], f1.bats[j][0], u); b.bat.quaternion.slerpQuaternions(f0.bats[j][1], f1.bats[j][1], u); });
    if (f0.ball && f1.ball) { this.ballMesh.visible = true; this.ballMesh.position.set(...f0.ball.map((v, j) => v + (f1.ball[j] - v) * u)); this.ballShadow.position.set(this.ballMesh.position.x, 0.012, this.ballMesh.position.z); }
    // Cinematic side-on camera at the batter
    const m = this.sim.m;
    this.camera.position.set(6.5 * m, 1.3, -2.2); this.camera.lookAt(0, 0.8, -1.3); this.camera.fov = 30; this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }

  stats() { const i = this.renderer.info; return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures }; }
  dispose() { this.renderer.dispose(); this.scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
}
