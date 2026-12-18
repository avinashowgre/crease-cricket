// Procedural, skinned cricket player meshes built on the rig from anim/rig.js.
// Body = lofted anatomical cross-sections along the bones, skinned with smooth two-bone weights at
// every joint. Equipment (pads, gloves, helmet, cap, shoes) is rigidly attached to bones.
import * as THREE from '../../vendor/three.module.js';
import { buildRig, resetRig } from '../anim/rig.js';
import { fabricTextures, skinTexture } from './textures.js';
import { BAT, BAT_AXIS } from '../physics/collide.js';

const V3 = THREE.Vector3;

// ------------------------------------------------------------- geometry kit
class Builder {
  constructor(rig) {
    this.rig = rig;
    this.boneIndex = Object.fromEntries(rig.list.map((b, i) => [b.name, i]));
    this.pos = []; this.nor = []; this.uv = []; this.si = []; this.sw = []; this.idx = []; this.groups = [];
  }
  /** Start a material group. */
  group(mat) { this.groups.push({ start: this.idx.length, mat }); }
  vert(p, n, u, v, w) {
    // w: [[boneName, weight], ...] up to 4
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v);
    const ws = w.slice(0, 4); while (ws.length < 4) ws.push([w[0][0], 0]);
    const tot = ws.reduce((s, x) => s + x[1], 0) || 1;
    for (const [b, x] of ws) { this.si.push(this.boneIndex[b]); this.sw.push(x / tot); }
    return this.pos.length / 3 - 1;
  }
  /**
   * Loft a tube through stations [{c: center, rx, rz, w: weights, fwd?}] around axis (tangent),
   * with `seg` sides. Cross sections are ellipses: rx along `side`, rz along `front`.
   */
  tube(stations, seg, opts = {}) {
    const ring = [];
    const front0 = opts.front || new V3(0, 0, 1);
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      const a = stations[Math.max(0, i - 1)].c, b = stations[Math.min(stations.length - 1, i + 1)].c;
      const tan = b.clone().sub(a).normalize();
      const front = (s.front || front0).clone().sub(tan.clone().multiplyScalar((s.front || front0).dot(tan))).normalize();
      const side = new V3().crossVectors(tan, front).normalize();
      const row = [];
      for (let j = 0; j <= seg; j++) {
        const th = (j / seg) * Math.PI * 2;
        const cs = Math.cos(th), sn = Math.sin(th);
        // optional shape tweak: flatten back / bulge front
        const bulge = s.bulge ? 1 + s.bulge * Math.max(0, cs) : 1;
        const rx = s.rx, rz = s.rz * bulge * (cs < 0 && s.flatBack ? 1 - s.flatBack : 1);
        const p = s.c.clone().add(side.clone().multiplyScalar(rx * sn)).add(front.clone().multiplyScalar(rz * cs));
        const n = side.clone().multiplyScalar(sn / rx).add(front.clone().multiplyScalar(cs / rz)).normalize();
        row.push(this.vert(p, n, j / seg, opts.v0 != null ? opts.v0 + (opts.v1 - opts.v0) * i / (stations.length - 1) : i / (stations.length - 1), s.w));
      }
      ring.push(row);
    }
    for (let i = 0; i < ring.length - 1; i++) {
      for (let j = 0; j < seg; j++) {
        const a = ring[i][j], b = ring[i][j + 1], c = ring[i + 1][j], d = ring[i + 1][j + 1];
        this.idx.push(a, b, c, b, d, c); // outward-facing (CCW from outside)
      }
    }
    if (opts.capStart) this.cap(ring[0], stations[0], stations[1], true);
    if (opts.capEnd) this.cap(ring[ring.length - 1], stations[stations.length - 1], stations[stations.length - 2], false);
  }
  cap(row, s, nb, start) {
    const dir = s.c.clone().sub(nb.c).normalize();
    const tip = this.vert(s.c.clone().add(dir.clone().multiplyScalar(Math.min(s.rx, s.rz) * 0.6)), dir, 0.5, start ? 0 : 1, s.w);
    for (let j = 0; j < row.length - 1; j++) {
      if (start) this.idx.push(tip, row[j + 1], row[j]); else this.idx.push(tip, row[j], row[j + 1]);
    }
  }
  /** Ellipsoid-ish closed mesh with a displacement function d(dir)→scale, all skinned to one bone. */
  blob(center, radii, bone, seg = 18, rings = 14, disp = null, uvs = null) {
    const rows = [];
    for (let i = 0; i <= rings; i++) {
      const ph = (i / rings) * Math.PI;
      const row = [];
      for (let j = 0; j <= seg; j++) {
        const th = (j / seg) * Math.PI * 2;
        const dir = new V3(Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th));
        const k = disp ? disp(dir) : 1;
        const p = new V3(dir.x * radii.x * k, dir.y * radii.y * k, dir.z * radii.z * k).add(center);
        const n = new V3(dir.x / radii.x, dir.y / radii.y, dir.z / radii.z).normalize();
        row.push(this.vert(p, n, uvs ? uvs(dir).u : j / seg, uvs ? uvs(dir).v : i / rings, Array.isArray(bone) ? bone : [[bone, 1]]));
      }
      rows.push(row);
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
      const a = rows[i][j], b = rows[i][j + 1], c = rows[i + 1][j], d = rows[i + 1][j + 1];
      this.idx.push(a, c, b, b, c, d);
    }
  }
  build(materials) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    const mats = [];
    for (let i = 0; i < this.groups.length; i++) {
      const gr = this.groups[i], end = i + 1 < this.groups.length ? this.groups[i + 1].start : this.idx.length;
      let mi = mats.indexOf(materials[gr.mat]);
      if (mi < 0) { mats.push(materials[gr.mat]); mi = mats.length - 1; }
      g.addGroup(gr.start, end - gr.start, mi);
    }
    g.computeBoundingSphere();
    return { geometry: g, materials: mats };
  }
}

const W = (a, b, t) => (t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [[a, 1 - t], [b, t]]);
const smoothW = (x) => x * x * (3 - 2 * x);

// ------------------------------------------------------------------ the body
/**
 * Build a player. look = {height, build (0 slim..1 heavy), skin (hex), hair (hex), role: 'batter'|'bowler'|'fielder'|'keeper',
 * shirt, trousers, accent, number, lefty, helmet, cap ('cap'|'hat'|null)}
 * Returns {group, rig, mesh, attach{}, setQuality(q)}.
 */
export function createPlayer(look = {}, quality = 'high', existingRig = null) {
  const rig = existingRig || buildRig({ height: look.height || 1.82, shoulder: 0.96 + (look.build || 0.4) * 0.1, hip: 0.97 + (look.build || 0.4) * 0.06 });
  resetRig(rig);
  const R = rig.rest, s = rig.scale, bulk = 0.92 + (look.build || 0.4) * 0.22;
  const hi = quality === 'high', seg = hi ? 16 : 10;
  const b = new Builder(rig);
  const st = (c, rx, rz, w, extra = {}) => ({ c, rx: rx * s * bulk, rz: rz * s * bulk, w, ...extra });
  const lerpV = (a, c, t) => a.clone().lerp(c, t);

  // Torso (shirt): pelvis-top → neck, weights blended through the spine.
  b.group('shirt');
  const spineW = (y) => {
    const ys = [[R.hips.y, 'hips'], [R.spine.y, 'spine'], [R.spine1.y, 'spine1'], [R.chest.y, 'chest'], [R.neck.y, 'chest']];
    for (let i = 0; i < ys.length - 1; i++) {
      if (y <= ys[i + 1][0]) { const t = (y - ys[i][0]) / (ys[i + 1][0] - ys[i][0]); return W(ys[i][1], ys[i + 1][1], smoothW(Math.max(0, Math.min(1, t)))); }
    }
    return [['chest', 1]];
  };
  const torso = [
    [0.955, 0.168, 0.112], [1.0, 0.16, 0.108], [1.06, 0.148, 0.102], [1.13, 0.145, 0.104], [1.2, 0.152, 0.11],
    [1.28, 0.165, 0.118], [1.36, 0.175, 0.118], [1.42, 0.182, 0.112], [1.47, 0.168, 0.095], [1.505, 0.11, 0.078], [1.52, 0.072, 0.062],
  ].map(([y, rx, rz]) => st(new V3(0, y * s, (y > 1.2 ? -0.008 : 0) * s), rx, rz, spineW(y * s), { bulge: y > 1.2 && y < 1.45 ? 0.08 : 0, flatBack: y > 1.25 && y < 1.48 ? 0.08 : 0 }));
  b.tube(torso, seg + 4, { v0: 0, v1: 1 });

  // Pelvis / trousers block and legs.
  b.group('trousers');
  b.tube([
    st(new V3(0, 0.86 * s, 0.005), 0.15, 0.1, [['hips', 1]]), st(new V3(0, 0.92 * s, 0), 0.172, 0.114, [['hips', 1]]),
    st(new V3(0, 0.99 * s, 0), 0.165, 0.11, W('hips', 'spine', 0.1)), st(new V3(0, 1.03 * s, 0), 0.152, 0.104, W('hips', 'spine', 0.35)),
  ], seg + 4, { capStart: true });
  for (const sd of ['L', 'R']) {
    const hip = R['thigh_' + sd], knee = R['shin_' + sd], ankle = R['foot_' + sd];
    const out = sd === 'L' ? 1 : -1;
    const thighSt = [
      [0.0, 0.088, 0.09, W('hips', 'thigh_' + sd, 0.55)], [0.12, 0.084, 0.088, W('hips', 'thigh_' + sd, 0.92)], [0.35, 0.074, 0.078, [['thigh_' + sd, 1]]],
      [0.62, 0.064, 0.066, [['thigh_' + sd, 1]]], [0.86, 0.054, 0.058, W('thigh_' + sd, 'shin_' + sd, 0.25)], [1.0, 0.05, 0.054, W('thigh_' + sd, 'shin_' + sd, 0.5)],
    ].map(([t, rx, rz, w]) => st(lerpV(hip, knee, t).add(new V3(out * 0.006 * (1 - t), 0, 0)), rx, rz, w));
    b.tube(thighSt, seg);
    const shinSt = [
      [0.0, 0.05, 0.054, W('thigh_' + sd, 'shin_' + sd, 0.5)], [0.1, 0.048, 0.05, W('thigh_' + sd, 'shin_' + sd, 0.85)], [0.3, 0.047, 0.056, [['shin_' + sd, 1]]],
      [0.6, 0.04, 0.044, [['shin_' + sd, 1]]], [0.9, 0.032, 0.034, W('shin_' + sd, 'foot_' + sd, 0.2)], [1.0, 0.031, 0.033, W('shin_' + sd, 'foot_' + sd, 0.5)],
    ].map(([t, rx, rz, w]) => st(lerpV(knee, ankle, t), rx, rz, w, { bulge: t > 0.15 && t < 0.5 ? -0.12 : 0 }));
    b.tube(shinSt, seg);
  }

  // Shoes
  b.group('shoe');
  for (const sd of ['L', 'R']) {
    const ank = R['foot_' + sd], toe = R['toe_' + sd];
    const heel = ank.clone().add(new V3(0, -0.05 * s, -0.07 * s));
    const st2 = [
      [heel.clone().add(new V3(0, 0.0, -0.005)), 0.035, 0.03, [['foot_' + sd, 1]]],
      [ank.clone().add(new V3(0, -0.045 * s, 0.0)), 0.045, 0.052, [['foot_' + sd, 1]]],
      [ank.clone().lerp(toe, 0.6).add(new V3(0, -0.035 * s, 0)), 0.048, 0.035, [['foot_' + sd, 1]]],
      [toe.clone().add(new V3(0, -0.005 * s, 0)), 0.046, 0.025, W('foot_' + sd, 'toe_' + sd, 0.7)],
      [toe.clone().add(new V3(0, -0.008 * s, 0.065 * s)), 0.036, 0.018, [['toe_' + sd, 1]]],
    ].map(([c, rx, rz, w]) => ({ c, rx: rx * s, rz: rz * s, w, front: new V3(0, 1, 0) }));
    b.tube(st2, seg, { capStart: true, capEnd: true, front: new V3(0, 1, 0) });
  }

  // Arms: sleeves (shirt) then skin forearms, hands.
  for (const sd of ['L', 'R']) {
    const sh = R['upperArm_' + sd], el = R['forearm_' + sd], wr = R['hand_' + sd];
    const out = sd === 'L' ? 1 : -1;
    b.group('shirt');
    const armSt = [
      [0.0, 0.058, 0.06, [['clavicle_' + sd, 0.45], ['upperArm_' + sd, 0.55]], new V3(-out * 0.03 * s, 0.012 * s, 0)],
      [0.15, 0.055, 0.056, W('clavicle_' + sd, 'upperArm_' + sd, 0.85), new V3(0, 0, 0)],
      [0.45, 0.047, 0.05, [['upperArm_' + sd, 1]], new V3(0, 0, 0)],
      [0.8, 0.042, 0.043, [['upperArm_' + sd, 1]], new V3(0, 0, 0)],
      [1.0, 0.039, 0.04, W('upperArm_' + sd, 'forearm_' + sd, 0.5), new V3(0, 0, 0)],
    ].map(([t, rx, rz, w, o]) => st(lerpV(sh, el, t).add(o), rx, rz, w, { front: new V3(0, 0, 1) }));
    b.tube(armSt, seg - 2);
    b.group(look.longSleeves ? 'shirt' : 'skin');
    const foreSt = [
      [0.0, 0.039, 0.04, W('upperArm_' + sd, 'forearm_' + sd, 0.5)], [0.12, 0.041, 0.038, W('upperArm_' + sd, 'forearm_' + sd, 0.9)],
      [0.4, 0.038, 0.034, [['forearm_' + sd, 1]]], [0.85, 0.028, 0.022, [['forearm_' + sd, 1]]], [1.0, 0.026, 0.02, W('forearm_' + sd, 'hand_' + sd, 0.5)],
    ].map(([t, rx, rz, w]) => st(lerpV(el, wr, t), rx, rz, w, { front: new V3(0, 0, 1) }));
    b.tube(foreSt, seg - 2);
    // Hand in a gripping shape (closed fingers) — gloves cover it for batters/keepers.
    b.group(look.role === 'batter' || look.role === 'keeper' ? 'glove' : 'skin');
    const tip = rig.lm['handTip_' + sd];
    const hd = tip.clone().sub(wr).normalize();
    const palmIn = new V3(-out * Math.cos(20 * Math.PI / 180), -Math.sin(20 * Math.PI / 180), 0);
    const gl = look.role === 'batter' || look.role === 'keeper' ? 1.35 : 1;
    const handSt = [
      [0.0, 0.026, 0.02], [0.25, 0.042, 0.022], [0.55, 0.046, 0.03], [0.78, 0.042, 0.036], [0.95, 0.03, 0.03],
    ].map(([t, rx, rz]) => ({ c: wr.clone().add(hd.clone().multiplyScalar(t * 0.17 * s)).add(palmIn.clone().multiplyScalar(t > 0.5 ? (t - 0.5) * 0.04 : 0)), rx: rx * s * gl, rz: rz * s * gl, w: t < 0.1 ? W('forearm_' + sd, 'hand_' + sd, 0.6) : [['hand_' + sd, 1]], front: palmIn }));
    b.tube(handSt, seg - 2, { capEnd: true, front: palmIn });
  }

  // Neck
  b.group('skin');
  b.tube([
    st(new V3(0, R.chest.y + 0.12 * s, -0.01 * s), 0.058, 0.055, W('chest', 'neck', 0.3)),
    st(new V3(0, R.neck.y, -0.012 * s), 0.054, 0.052, W('chest', 'neck', 0.8)),
    st(new V3(0, R.head.y - 0.005, 0.0), 0.05, 0.05, W('neck', 'head', 0.7)),
    st(new V3(0, R.head.y + 0.03 * s, 0.01 * s), 0.05, 0.048, [['head', 1]]),
  ], seg - 2);

  // Head with facial structure (displacement over an ellipsoid).
  const hc = new V3(0, R.head.y + 0.095 * s, 0.012 * s);
  const hr = new V3(0.077 * s, 0.108 * s, 0.096 * s);
  const face = (d) => {
    let k = 1;
    const fz = Math.max(0, d.z);
    // jaw narrowing below, cranium fuller above/behind
    if (d.y < -0.2) k -= (-d.y - 0.2) * 0.22 * (1 - fz * 0.3);
    if (d.y > 0.3 && d.z < 0.3) k += (d.y - 0.3) * 0.05;
    // nose: ridge down the centre of the face
    const nose = Math.exp(-((d.x / 0.1) ** 2)) * Math.exp(-(((d.y + 0.05) / 0.22) ** 2)) * fz;
    k += nose * 0.2 * Math.max(0, 1 - Math.abs(d.y + 0.05) * 1.4);
    // brow ridge
    k += Math.exp(-(((d.y - 0.28) / 0.08) ** 2)) * Math.exp(-((d.x / 0.5) ** 2)) * fz * 0.05;
    // eye sockets
    for (const ex of [-0.34, 0.34]) k -= Math.exp(-(((d.x - ex) / 0.15) ** 2) - (((d.y - 0.16) / 0.1) ** 2)) * fz * 0.07;
    // cheekbones
    for (const ex of [-0.6, 0.6]) k += Math.exp(-(((d.x - ex) / 0.18) ** 2) - (((d.y - 0.0) / 0.15) ** 2)) * fz * 0.035;
    // lips and chin
    k += Math.exp(-((d.x / 0.22) ** 2) - (((d.y + 0.42) / 0.07) ** 2)) * fz * 0.04;
    k += Math.exp(-((d.x / 0.25) ** 2) - (((d.y + 0.68) / 0.1) ** 2)) * fz * 0.05;
    // ears (sides)
    if (Math.abs(d.x) > 0.93 && Math.abs(d.y) < 0.22 && d.z < 0.15 && d.z > -0.25) k += 0.08 * (Math.abs(d.x) - 0.93) * 12;
    return k;
  };
  b.group('face');
  b.blob(hc, hr, 'head', hi ? 30 : 18, hi ? 24 : 14, face, (d) => ({ u: 0.5 + Math.atan2(d.x, d.z) / (2 * Math.PI), v: 0.5 - Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI }));
  // Eyes
  b.group('eye');
  for (const ex of [-1, 1]) {
    const ec = hc.clone().add(new V3(ex * 0.031 * s, 0.017 * s, 0.083 * s));
    b.blob(ec, new V3(0.0115 * s, 0.0105 * s, 0.009 * s), 'head', 8, 6);
  }
  // Hair (short) as a slightly larger shell over the cranium
  if (!look.bald) {
    b.group('hair');
    b.blob(hc.clone().add(new V3(0, 0.012 * s, -0.008 * s)), new V3(hr.x * 1.04, hr.y * 0.98, hr.z * 1.03), 'head', hi ? 22 : 14, hi ? 12 : 8, (d) => (d.y > 0.05 && !(d.z > 0.55 && d.y < 0.55) ? 1 : 0.9),
    );
  }

  const textures = fabricTextures(look);
  const mats = {
    shirt: new THREE.MeshStandardMaterial({ color: look.shirt || 0xf3f1ea, map: textures.shirt, normalMap: textures.weaveNormal, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 0.82 }),
    trousers: new THREE.MeshStandardMaterial({ color: look.trousers || 0xeeece3, map: textures.trousers, normalMap: textures.weaveNormal, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.86 }),
    skin: new THREE.MeshStandardMaterial({ color: look.skin || 0xb98a68, roughness: 0.6, map: skinTexture() }),
    face: new THREE.MeshStandardMaterial({ color: look.skin || 0xb98a68, roughness: 0.58, map: textures.face }),
    eye: new THREE.MeshStandardMaterial({ color: 0x1d1410, roughness: 0.25 }),
    hair: new THREE.MeshStandardMaterial({ color: look.hair || 0x1c1410, roughness: 0.85 }),
    shoe: new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.55 }),
    glove: new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.7, normalMap: textures.weaveNormal, normalScale: new THREE.Vector2(0.6, 0.6) }),
  };
  const built = b.build(mats);
  const mesh = new THREE.SkinnedMesh(built.geometry, built.materials);
  mesh.add(rig.root);
  mesh.bind(rig.skeleton);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const group = new THREE.Group();
  group.add(mesh);
  const attach = {};
  // ---- equipment
  const B = rig.bones;
  const atBone = (bone, obj, restPos) => { obj.position.sub(R[bone.name] ? R[bone.name] : new V3()); bone.add(obj); return obj; };
  if (look.role === 'batter' || look.role === 'keeper') {
    for (const sd of ['L', 'R']) {
      const pad = bakeGroup(makePad(s, look.role === 'keeper'));
      pad.position.copy(R['shin_' + sd].clone().lerp(R['foot_' + sd], 0.42)).add(new V3(0, 0, 0.035 * s));
      atBone(B['shin_' + sd], pad);
      attach['pad_' + sd] = pad;
    }
  }
  if (look.helmet) {
    const helm = bakeGroup(makeHelmet(s, look.helmetColor || look.accent || 0x14213d));
    helm.position.copy(hc).add(new V3(0, 0.01 * s, 0));
    atBone(B.head, helm); attach.helmet = helm;
  } else if (look.cap) {
    const cap = bakeGroup(makeCap(s, look.capColor || look.accent || 0x14213d, look.cap === 'hat'));
    cap.position.copy(hc).add(new V3(0, 0.03 * s, 0));
    atBone(B.head, cap); attach.cap = cap;
  }
  for (const m of group.children[0].children) void m;
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { group, rig, mesh, attach, look };
}

// -------------------------------------------------------- draw-call merge
/** Bake a group of small meshes into one mesh per material (fewer draw calls). */
export function bakeGroup(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const byMat = new Map();
  group.traverse((o) => {
    if (!o.isMesh) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(g);
  });
  const out = new THREE.Group();
  out.position.copy(group.position); out.quaternion.copy(group.quaternion); out.scale.copy(group.scale);
  for (const [mat, geos] of byMat) {
    const merged = new THREE.BufferGeometry();
    for (const attr of ['position', 'normal', 'uv']) {
      if (!geos.every((g) => g.getAttribute(attr))) continue;
      const n = geos.reduce((a, g) => a + g.getAttribute(attr).array.length, 0);
      const arr = new Float32Array(n); let off = 0;
      for (const g of geos) { arr.set(g.getAttribute(attr).array, off); off += g.getAttribute(attr).array.length; }
      merged.setAttribute(attr, new THREE.BufferAttribute(arr, attr === 'uv' ? 2 : 3));
    }
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged, mat); m.castShadow = true; m.receiveShadow = true;
    out.add(m);
    geos.forEach((g) => g.dispose());
  }
  return out;
}

// -------------------------------------------------------------- equipment
function makePad(s, keeper) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.65 });
  const h = 0.56 * s, w = 0.15 * s;
  // Shin guard: a curved shell (half cylinder) with vertical bolsters.
  const shell = new THREE.CylinderGeometry(w * 0.62, w * 0.55, h, 14, 1, true, -Math.PI * 0.62, Math.PI * 1.24);
  const m = new THREE.Mesh(shell, mat); m.material.side = THREE.DoubleSide;
  g.add(m);
  for (let i = -2; i <= 2; i++) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.011 * s, 0.011 * s, h * 0.92, 6), mat);
    const a = i * 0.24;
    r.position.set(Math.sin(a) * w * 0.62, 0, Math.cos(a) * w * 0.62);
    g.add(r);
  }
  const knee = new THREE.Mesh(new THREE.SphereGeometry(w * 0.6, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat);
  knee.scale.set(1, 0.7, 0.9); knee.position.set(0, h / 2, 0.01); g.add(knee);
  // straps
  const strap = new THREE.MeshStandardMaterial({ color: keeper ? 0x333333 : 0x2a2a2a, roughness: 0.8 });
  for (const y of [-0.17, 0.05, 0.2]) {
    const st = new THREE.Mesh(new THREE.TorusGeometry(w * 0.56, 0.006 * s, 4, 16, Math.PI * 0.9), strap);
    st.rotation.x = Math.PI / 2; st.rotation.z = Math.PI * 1.05; st.position.y = y * s; g.add(st);
  }
  return g;
}

function makeHelmet(s, color) {
  const g = new THREE.Group();
  const shellMat = new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.1 });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.118 * s, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58), shellMat);
  shell.scale.set(0.9, 1.0, 1.05); g.add(shell);
  const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.105 * s, 0.112 * s, 0.012 * s, 20, 1, false, -Math.PI * 0.42, Math.PI * 0.84), shellMat);
  peak.position.set(0, 0.005 * s, 0.035 * s); peak.rotation.x = -0.12; g.add(peak);
  // Face grille: horizontal and vertical bars in front of the face.
  const bar = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.35, metalness: 0.8 });
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(0.105 * s, 0.0035 * s, 4, 18, Math.PI * 0.78), bar);
    t.rotation.set(Math.PI / 2, 0, Math.PI * 0.11); t.rotation.z = -Math.PI * 0.11 - Math.PI * 0.28;
    t.rotation.x = Math.PI / 2 - 0.05 * i; t.position.set(0, -(0.02 + i * 0.028) * s, 0.0);
    t.scale.set(0.82, 1.06, 1); g.add(t);
  }
  for (const x of [-0.035, 0, 0.035]) {
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.003 * s, 0.003 * s, 0.1 * s, 4), bar);
    v.position.set(x * s, -0.06 * s, 0.11 * s); g.add(v);
  }
  // Neck guard at the back
  const ng = new THREE.Mesh(new THREE.BoxGeometry(0.11 * s, 0.03 * s, 0.015 * s), shellMat);
  ng.position.set(0, -0.06 * s, -0.1 * s); g.add(ng);
  return g;
}

function makeCap(s, color, hat) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: hat ? 0xf1efe6 : color, roughness: 0.85 });
  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.105 * s, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), mat);
  crown.scale.set(0.95, 0.75, 1.02); g.add(crown);
  if (hat) {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * s, 0.17 * s, 0.008 * s, 24), mat);
    brim.position.y = 0.0; g.add(brim);
  } else {
    const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * s, 0.075 * s, 0.008 * s, 16, 1, false, -Math.PI / 2, Math.PI), mat);
    peak.scale.set(1, 1, 1.1); peak.position.set(0, 0.0, 0.085 * s); peak.rotation.x = 0.1; g.add(peak);
  }
  return g;
}

// ---------------------------------------------------------------------- bat
/** Cricket bat mesh. Local frame: origin = grip point, -Y = towards the toe, +Z = face normal. */
export function createBat() {
  const g = new THREE.Group();
  const willow = new THREE.MeshStandardMaterial({ color: 0xe6c88e, roughness: 0.55 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x1f3b73, roughness: 0.9 });
  const bladeLen = BAT.LENGTH - BAT.HANDLE;
  // Blade: lofted cross-sections (flat face, curved spine), thicker towards the sweet spot.
  const shape = (spine) => {
    const s = new THREE.Shape();
    const w = BAT.BLADE_W / 2, f = BAT.FACE_HALF_T;
    s.moveTo(-w, f); s.lineTo(w, f); s.lineTo(w, f - 0.012);
    s.quadraticCurveTo(w * 0.6, -spine, 0, -spine); s.quadraticCurveTo(-w * 0.6, -spine, -w, f - 0.012); s.lineTo(-w, f);
    return s;
  };
  const segs = 10;
  const geoms = [];
  for (let i = 0; i < segs; i++) {
    const u = i / segs;
    const spine = 0.012 + 0.024 * Math.sin(Math.PI * Math.min(1, (u + 0.15) / 1.05));
    const ext = new THREE.ExtrudeGeometry(shape(spine), { depth: bladeLen / segs + 0.0005, bevelEnabled: false });
    ext.rotateX(Math.PI / 2);
    ext.translate(0, -(BAT_AXIS.bladeStart + u * bladeLen), 0);
    geoms.push(ext);
  }
  for (const ge of geoms) g.add(new THREE.Mesh(ge, willow));
  // Toe cap and shoulders
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, BAT.HANDLE + 0.02, 12), grip);
  handle.position.y = (-BAT_AXIS.top - BAT_AXIS.bladeStart) / 2 + BAT_AXIS.top * 0 - (BAT_AXIS.bladeStart + BAT_AXIS.top) / 2 + (BAT_AXIS.bladeStart + BAT_AXIS.top) / 2;
  handle.position.y = -(BAT_AXIS.top + BAT_AXIS.bladeStart) / 2;
  g.add(handle);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), grip);
  knob.position.y = -BAT_AXIS.top; g.add(knob);
  // Sticker band (original design)
  const band = new THREE.Mesh(new THREE.PlaneGeometry(BAT.BLADE_W * 0.9, 0.06), new THREE.MeshStandardMaterial({ color: 0x14213d, roughness: 0.6 }));
  band.position.set(0, -(BAT_AXIS.bladeStart + 0.1), BAT.FACE_HALF_T + 0.0008); g.add(band);
  return bakeGroup(g);
}

const _m4 = new THREE.Matrix4();
/** Place a bat mesh from a physics bat pose {g,a,n} (frame of the given parent space). */
export function placeBat(bat, pose) {
  const a = new V3(...pose.a).normalize();
  const n = new V3(...pose.n); n.sub(a.clone().multiplyScalar(n.dot(a))).normalize();
  const w = new V3().crossVectors(a, n);
  // local X = -w? choose right-handed basis: X = w', Y = -a, Z = n with X = Y × Z
  const Y = a.clone().negate(), Z = n, X = new V3().crossVectors(Y, Z);
  _m4.makeBasis(X, Y, Z);
  bat.quaternion.setFromRotationMatrix(_m4);
  bat.position.set(...pose.g);
  void w;
}
