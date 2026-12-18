// Animation inspector: one shot, three synchronised cameras (front / side / rear).
import * as THREE from '../../vendor/three.module.js';
import { createPlayer, createBat, placeBat } from '../render/character.js';
import { BatterController, SHOTS } from '../anim/batter.js';
import { STANCE, READY, LEAD } from '../anim/shots.js';
import { adaptShot } from '../anim/clip.js';
import { applyPose } from '../anim/pose.js';
import { fitShots } from '../anim/fit.js';
import { pitchTexture } from '../render/textures.js';

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x87a9c8);
scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a6a3a, 1.1));
const sun = new THREE.DirectionalLight(0xfff3dd, 2.6); sun.position.set(6, 12, -4); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 30 }); sun.shadow.bias = -0.0004;
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 24.52), new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; ground.position.z = -10.06; ground.receiveShadow = true; scene.add(ground);
const grass = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x4f8a3a, roughness: 1 }));
grass.rotation.x = -Math.PI / 2; grass.position.y = -0.002; grass.receiveShadow = true; scene.add(grass);
// stumps
for (const x of [-0.0953, 0, 0.0953]) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.711, 10), new THREE.MeshStandardMaterial({ color: 0xf0e2b8 })); s.position.set(x, 0.3555, 0); s.castShadow = true; scene.add(s); }

const player = createPlayer({ role: 'batter', helmet: true, height: 1.82, build: 0.45, skin: 0xa67c5b, number: 18, accent: 0x14213d, accentCss: '#14213d' });
scene.add(player.group);
const bat = createBat(); scene.add(bat);
const ball = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), new THREE.MeshStandardMaterial({ color: 0xb3121b, roughness: 0.4 })); scene.add(ball);
const report = fitShots(player.rig, SHOTS, STANCE, READY);
const cams = [new THREE.PerspectiveCamera(28, 1, 0.05, 100), new THREE.PerspectiveCamera(28, 1, 0.05, 100), new THREE.PerspectiveCamera(28, 1, 0.05, 100)];
cams[0].position.set(-0.1, 1.2, -7.5); cams[1].position.set(6.5, 1.2, -1.2); cams[2].position.set(-0.2, 1.4, 5.5);
for (const c of cams) c.lookAt(-0.05, 0.85, -1.15);

const sel = document.getElementById('shot');
for (const id of ['stance', ...Object.keys(SHOTS)]) sel.add(new Option(id === 'stance' ? 'Stance (breathing)' : SHOTS[id].name, id));
const st = { id: 'coverDrive', t: 0, play: true };
let ctrl = null;
function setup() {
  ctrl = new BatterController({ rig: player.rig, lefty: document.getElementById('lefty').checked });
  if (st.id === 'stance') return;
  ctrl.trigger(-1.0);
  const shot = SHOTS[st.id];
  const ad = adaptShot(shot, shot.contact ? { x: shot.contact[0], y: shot.contact[1] } : null, 0);
  ctrl.from = null; ctrl.shot = shot; ctrl.keys = ad.keys; ctrl.tPress = -LEAD; ctrl.tContact = 0; ctrl.state = 'shot';
}
sel.value = st.id; setup();
sel.onchange = () => { st.id = sel.value; setup(); };
document.getElementById('lefty').onchange = setup;
const tIn = document.getElementById('t'), tv = document.getElementById('tv');
tIn.oninput = () => { st.t = +tIn.value; st.play = false; document.getElementById('play').checked = false; };
document.getElementById('play').onchange = (e) => { st.play = e.target.checked; };

function frameAt(t) {
  // Re-run the controller from scratch for determinism when scrubbing backwards.
  if (st.id !== 'stance') { setup(); for (let x = -0.3; x < t; x += 1 / 120) ctrl.update(x); }
  const pose = ctrl.update(t);
  const d = applyPose(player.rig, pose);
  if (pose.bat) placeBat(bat, pose.bat);
  const sh = SHOTS[st.id];
  if (sh && sh.contact) {
    const lm = document.getElementById('lefty').checked ? -1 : 1;
    // Ball travelling along +z through the contact point (35 m/s), shown only near contact.
    ball.visible = t < 0.02; ball.position.set(sh.contact[0] * lm, sh.contact[1], sh.contact[2] + t * 35);
  } else ball.visible = false;
  return d;
}
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); for (const c of cams) { c.aspect = (w / 3) / h; c.updateProjectionMatrix(); } }
addEventListener('resize', resize); resize();
let last = performance.now();
function loop(now) {
  const dt = (now - last) / 1000; last = now;
  if (st.play) { st.t += dt * 0.25; if (st.t > 1.6) st.t = -0.3; tIn.value = st.t; }
  tv.textContent = st.t.toFixed(3);
  const diag = frameAt(st.t);
  window.__diag = diag;
  const w = innerWidth, h = innerHeight; renderer.setScissorTest(true);
  cams.forEach((c, i) => { renderer.setViewport(i * w / 3, 0, w / 3, h); renderer.setScissor(i * w / 3, 0, w / 3, h); renderer.render(scene, c); });
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.viewer = { set(id, t, lefty = false) { document.getElementById('lefty').checked = lefty; st.id = id; sel.value = id; st.play = false; st.t = t; setup(); frameAt(t); }, report, shots: Object.keys(SHOTS) };
