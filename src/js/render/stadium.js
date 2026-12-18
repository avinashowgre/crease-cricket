// Stadium environment: outfield, pitch, stumps, rope, boards, sight screens, stands, crowd, lights.
import * as THREE from '../../vendor/three.module.js';
import { grassTextures, pitchTexture, adBoardTexture, skyTexture, spectatorTexture } from './textures.js';
import { PITCH } from '../physics/ball.js';

const LIGHTING = {
  day: { sun: 0xffffff, sunI: 1.45, sunPos: [-30, 60, 25], hemiSky: 0xffffff, hemiGround: 0x8fae80, hemiI: 1.25, exposure: 1.0, fog: 0xbfe1f5 },
  evening: { sun: 0xffb27a, sunI: 2.0, sunPos: [-70, 22, -40], hemiSky: 0xf0c7a6, hemiGround: 0x3d4a2a, hemiI: 0.75, exposure: 1.05, fog: 0xd9a98a },
  night: { sun: 0xeaf0ff, sunI: 1.9, sunPos: [20, 70, -15], hemiSky: 0x223355, hemiGround: 0x1a2410, hemiI: 0.55, exposure: 1.15, fog: 0x0a1220 },
};

export function buildStadium(scene, opts = {}) {
  const quality = opts.quality || 'high';
  const time = opts.time || 'day';
  const L = LIGHTING[time];
  const root = new THREE.Group(); root.name = 'stadium';
  scene.add(root);
  const C = PITCH.CENTRE_Z;

  // Sky
  scene.background = skyTexture(time);
  scene.fog = new THREE.Fog(L.fog, 160, 420);

  // Lights
  const hemi = new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemiI);
  root.add(hemi);
  const sun = new THREE.DirectionalLight(L.sun, L.sunI);
  sun.position.set(...L.sunPos);
  sun.target.position.set(0, 0, C);
  root.add(sun, sun.target);
  const sm = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512;
  if (quality !== 'low') {
    sun.castShadow = true;
    sun.shadow.mapSize.set(sm, sm);
    const sc = sun.shadow.camera; sc.left = -26; sc.right = 26; sc.top = 26; sc.bottom = -26; sc.near = 10; sc.far = 160;
    sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  }

  // Outfield with mowing stripes (shader patch on a standard material)
  const g = grassTextures(quality);
  g.map.repeat.set(60, 60); g.normal.repeat.set(60, 60);
  const fieldMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: g.map, normalMap: g.normal, normalScale: new THREE.Vector2(0.25, 0.25), roughness: 1 });
  fieldMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float stripe = step(0.5, fract((vWp.z + 200.0) / 8.0));
        float r = length(vec2(vWp.x, vWp.z - (${C.toFixed(2)})));
        diffuseColor.rgb *= mix(0.95, 1.07, stripe);
        diffuseColor.rgb *= mix(1.0, 0.82, smoothstep(${(PITCH.BOUNDARY_R + 1).toFixed(1)}, ${(PITCH.BOUNDARY_R + 3).toFixed(1)}, r));`);
  };
  const field = new THREE.Mesh(new THREE.CircleGeometry(95, quality === 'low' ? 48 : 96), fieldMat);
  field.rotation.x = -Math.PI / 2; field.position.set(0, 0, C); field.receiveShadow = true;
  root.add(field);

  // Pitch (3.05 m wide strip, extended past the creases)
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(3.05, PITCH.LENGTH + 4.4), new THREE.MeshStandardMaterial({ map: pitchTexture(opts.pitch || 'balanced'), roughness: 0.92 }));
  pitch.rotation.x = -Math.PI / 2; pitch.position.set(0, 0.004, C); pitch.receiveShadow = true;
  root.add(pitch);

  // Stumps and bails at both ends
  const stumpMat = new THREE.MeshStandardMaterial({ color: 0xeedfb4, roughness: 0.5 });
  const stumpGeo = new THREE.CylinderGeometry(PITCH.STUMP_R, PITCH.STUMP_R, PITCH.STUMP_H, 12);
  const bailGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.11, 6); bailGeo.rotateZ(Math.PI / 2);
  const wickets = {};
  for (const [name, z] of [['batter', 0], ['bowler', -PITCH.LENGTH]]) {
    const grp = new THREE.Group(); grp.position.z = z;
    const stumps = PITCH.STUMP_X.map((x) => { const s = new THREE.Mesh(stumpGeo, stumpMat); s.position.set(x, PITCH.STUMP_H / 2, 0); s.castShadow = true; grp.add(s); return s; });
    const bails = [-0.0476, 0.0476].map((x) => { const b = new THREE.Mesh(bailGeo, stumpMat); b.position.set(x, PITCH.STUMP_H + 0.008, 0); b.castShadow = true; grp.add(b); return b; });
    root.add(grp);
    wickets[name] = { group: grp, stumps, bails };
  }

  // Boundary rope
  const ropeCurve = new THREE.EllipseCurve(0, 0, PITCH.BOUNDARY_R, PITCH.BOUNDARY_R, 0, Math.PI * 2);
  const pts = ropeCurve.getPoints(160).map((p) => new THREE.Vector3(p.x, 0.05, p.y + C));
  const rope = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 320, 0.05, 6, true), new THREE.MeshStandardMaterial({ color: 0xf7f7f7, roughness: 0.6 }));
  root.add(rope);

  // Dashed 30-yard circle (classic)
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false });
  for (let k = 0; k < 2; k++) {
    const zc = k ? 0 : -PITCH.LENGTH;
    for (let a = 0; a < Math.PI; a += Math.PI / 30) {
      const ang = (k ? 0 : Math.PI) + a - Math.PI / 2;
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 1.6), dashMat);
      d.rotation.x = -Math.PI / 2; d.rotation.z = -ang;
      d.position.set(Math.sin(ang) * 27.4, 0.02, zc + Math.cos(ang) * 27.4 * (k ? 1 : 1));
      root.add(d);
    }
    const side = [-1, 1];
    for (const sx of side) for (let z = -PITCH.LENGTH; z <= 0; z += 2) { const d = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 1.0), dashMat); d.rotation.x = -Math.PI / 2; d.position.set(sx * 27.4, 0.02, z); root.add(d); }
  }

  // Advertising boards (ring just beyond the rope)
  const adTex = adBoardTexture(); adTex.repeat.set(-5, 1); // viewed from inside the ring
  const boards = new THREE.Mesh(new THREE.CylinderGeometry(PITCH.BOUNDARY_R + 4, PITCH.BOUNDARY_R + 4, 0.9, 120, 1, true), new THREE.MeshStandardMaterial({ map: adTex, side: THREE.BackSide, roughness: 0.5, emissive: time === 'night' ? 0xffffff : 0x000000, emissiveMap: time === 'night' ? adTex : null, emissiveIntensity: 0.35 }));
  boards.position.set(0, 0.45, C); if (time === 'night') root.add(boards);

  // Sight screens behind each bowler's end (white, on the boundary)
  for (const z of [C - PITCH.BOUNDARY_R - 6, C + PITCH.BOUNDARY_R + 6]) {
    const ss = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 0.5), new THREE.MeshBasicMaterial({ color: time === 'night' ? 0x101010 : 0xf5f5f0 }));
    ss.position.set(0, 3, z); root.add(ss);
  }

  // Stands: tiered rings (lathe profile) leaving gaps for the sight screens.
  const standMat = new THREE.MeshBasicMaterial({ color: 0x2a3442, side: THREE.DoubleSide }); // classic dark stands
  const profile = [];
  for (let k = 0; k <= 12; k++) { const r = PITCH.BOUNDARY_R + 9 + k * 2.2; profile.push(new THREE.Vector2(r, k * 1.35)); profile.push(new THREE.Vector2(r + 2.2, k * 1.35)); }
  profile.push(new THREE.Vector2(PITCH.BOUNDARY_R + 37, 17.5));
  const seats = [];
  for (const [a0, a1] of [[0.0, Math.PI], [Math.PI, 2 * Math.PI]]) { // full bowl behind the sight screens
    const st = new THREE.Mesh(new THREE.LatheGeometry(profile, 48, a0, a1 - a0), standMat);
    st.position.set(0, 0, C); st.receiveShadow = quality === 'high'; root.add(st);
    seats.push([a0, a1]);
  }
  // Roof canopies
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, roughness: 0.6, side: THREE.DoubleSide });
  if (time === 'night') for (const [a0, a1] of seats) {
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(PITCH.BOUNDARY_R + 38, PITCH.BOUNDARY_R + 26, 4, 48, 1, true, a0, a1 - a0), roofMat);
    roof.position.set(0, 21, C); root.add(roof);
  }

  // Crowd: instanced billboards on the terraces, animated by an excitement uniform.
  const nCrowd = quality === 'high' ? 9000 : quality === 'medium' ? 5000 : 2200;
  const crowdGeo = new THREE.PlaneGeometry(0.42, 0.72); crowdGeo.translate(0, 0.36, 0);
  const crowdMat = new THREE.MeshBasicMaterial({ map: spectatorTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
  const uniforms = { uTime: { value: 0 }, uExcite: { value: 0 } };
  crowdMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime; sh.uniforms.uExcite = uniforms.uExcite;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uExcite;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float ph = float(gl_InstanceID) * 1.618;
        float jump = uExcite * max(0.0, sin(uTime * 9.0 + ph)) * 0.35;
        transformed.y += jump + sin(uTime * 1.3 + ph) * 0.02;
        if (position.y > 0.7) transformed.x += uExcite * sin(uTime * 7.0 + ph) * 0.15;`);
  };
  const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, nCrowd);
  const mtx = new THREE.Matrix4(), col = new THREE.Color();
  const palette = [0xe9d8a6, 0xee9b00, 0xca6702, 0x94d2bd, 0xf8f9fa, 0xae2012]; // classic confetti crowd
  let n = 0; let s = 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  while (n < nCrowd) {
    const seg = seats[n % 2];
    const a = seg[0] + rnd() * (seg[1] - seg[0]);
    const k = Math.floor(rnd() * 12);
    const r = PITCH.BOUNDARY_R + 9 + k * 2.2 + 0.8;
    // LatheGeometry places vertices at (r·sin φ, y, r·cos φ) — match it exactly.
    const phi = a;
    const x = Math.sin(phi) * r, z = Math.cos(phi) * r + C;
    const yaw = Math.atan2(-x, C - z);
    mtx.makeRotationY(yaw); mtx.setPosition(x, k * 1.35 + 0.02, z);
    crowd.setMatrixAt(n, mtx);
    crowd.setColorAt(n, col.setHex(palette[Math.floor(rnd() * palette.length)]).multiplyScalar(0.75 + rnd() * 0.3));
    n++;
  }
  crowd.instanceMatrix.needsUpdate = true; root.add(crowd);

  // Floodlight towers (always present; lit at night)
  const towers = [];
  for (const a of time === 'night' ? [0.8, 2.35, 3.95, 5.5] : []) {
    const r = PITCH.BOUNDARY_R + 40;
    const x = Math.cos(a) * r, z = Math.sin(a) * r + C;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.1, 48, 8), new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.6 }));
    pole.position.set(x, 24, z); root.add(pole);
    const head = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 1), new THREE.MeshStandardMaterial({ color: 0x222222, emissive: time === 'night' ? 0xfff6e0 : 0x111111, emissiveIntensity: time === 'night' ? 2.5 : 0.1 }));
    head.position.set(x, 49, z); head.lookAt(0, 0, C); root.add(head);
    towers.push(head);
  }
  if (time === 'night') {
    for (const tw of towers) { const sp = new THREE.SpotLight(0xfff4e0, 900, 260, 0.5, 0.6, 1.6); sp.position.copy(tw.position); sp.target.position.set(0, 0, C); root.add(sp, sp.target); }
  }
  return { root, sun, hemi, wickets, crowd, uniforms, setExcitement: (v) => { uniforms.uExcite.value = v; }, update: (t) => { uniforms.uTime.value = t; } };
}
