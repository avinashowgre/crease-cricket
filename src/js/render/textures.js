// Procedurally generated textures (canvas). No external image assets are required.
import * as THREE from '../../vendor/three.module.js';

const cache = new Map();
let maxAniso = 4;
export function setAnisotropy(n) { maxAniso = n; }

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, { repeat = 1, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Height field → tangent-space normal map. */
function normalFromHeight(h, w, hh, strength = 2) {
  const c = canvas(w, hh), ctx = c.getContext('2d'), img = ctx.createImageData(w, hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const H = (xx, yy) => h[((yy + hh) % hh) * w + ((xx + w) % w)];
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (-dy / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function weaveNormal() {
  if (cache.has('weave')) return cache.get('weave');
  const w = 128, h = new Float32Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const warp = Math.sin((x / w) * Math.PI * 64) * 0.5 + 0.5, weft = Math.sin((y / w) * Math.PI * 64) * 0.5 + 0.5;
    h[y * w + x] = ((Math.floor(x / 2) + Math.floor(y / 2)) % 2 ? warp : weft) * 0.6;
  }
  const t = tex(normalFromHeight(h, w, w, 1.6), { repeat: 6, srgb: false });
  cache.set('weave', t);
  return t;
}

/** Shirt/trouser colour maps with subtle fabric tone, collar trim and a back number. */
export function fabricTextures(look = {}) {
  const key = 'fab' + (look.number || '') + (look.accentCss || '') + (look.role || '');
  if (cache.has(key)) return cache.get(key);
  const r = rng((look.number || 7) * 131 + 7);
  const shirt = canvas(512, 512), sc = shirt.getContext('2d');
  sc.fillStyle = '#ffffff'; sc.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2500; i++) { sc.fillStyle = `rgba(0,0,0,${0.01 + r() * 0.02})`; sc.fillRect(r() * 512, r() * 512, 1 + r() * 3, 1); }
  // Folds: soft vertical shading streaks
  for (let i = 0; i < 18; i++) {
    const x = r() * 512, g = sc.createLinearGradient(x - 20, 0, x + 20, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, 'rgba(0,0,0,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    sc.fillStyle = g; sc.fillRect(x - 20, 0, 40, 512);
  }
  // Collar trim near the top (v ≈ 1) and accent stripes on the shoulders
  const acc = look.accentCss || '#14213d';
  sc.fillStyle = acc; sc.fillRect(0, 0, 512, 14);
  sc.fillRect(0, 40, 512, 5);
  // Back number: tube u = 0.5 is the back (cos = -1)
  if (look.number != null) {
    // flipY maps canvas-top to the shirt's top; u increases to the viewer's right when seen from behind.
    sc.save(); sc.translate(256, 150);
    sc.fillStyle = acc; sc.font = 'bold 120px system-ui, sans-serif'; sc.textAlign = 'center'; sc.textBaseline = 'middle';
    sc.fillText(String(look.number), 0, 0); sc.restore();
  }
  const trousers = canvas(256, 256), tc = trousers.getContext('2d');
  tc.fillStyle = '#ffffff'; tc.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) { tc.fillStyle = `rgba(0,0,0,${0.012 + r() * 0.02})`; tc.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1); }
  // Face: brows, lips, subtle stubble/shading around the jaw (UV from spherical mapping)
  const face = canvas(256, 256), fc = face.getContext('2d');
  fc.fillStyle = '#ffffff'; fc.fillRect(0, 0, 256, 256);
  const fx = (u, v) => [u * 256, v * 256];
  fc.fillStyle = 'rgba(40,25,20,0.55)';
  for (const du of [-0.055, 0.055]) { const [x, y] = fx(0.5 + du, 0.39); fc.beginPath(); fc.ellipse(x, y, 11, 2.5, du > 0 ? -0.15 : 0.15, 0, Math.PI * 2); fc.fill(); }
  fc.fillStyle = 'rgba(120,50,45,0.45)'; { const [x, y] = fx(0.5, 0.635); fc.beginPath(); fc.ellipse(x, y, 10, 3, 0, 0, Math.PI * 2); fc.fill(); }
  const jaw = fc.createRadialGradient(128, 190, 10, 128, 175, 60); jaw.addColorStop(0, 'rgba(60,45,40,0.12)'); jaw.addColorStop(1, 'rgba(0,0,0,0)');
  fc.fillStyle = jaw; fc.fillRect(60, 140, 136, 90);
  const out = { shirt: tex(shirt), trousers: tex(trousers, { repeat: 2 }), weaveNormal: weaveNormal(), face: tex(face) };
  out.face.wrapS = out.face.wrapT = THREE.ClampToEdgeWrapping;
  out.shirt.wrapS = out.shirt.wrapT = THREE.ClampToEdgeWrapping;
  cache.set(key, out);
  return out;
}

export function skinTexture() {
  if (cache.has('skin')) return cache.get('skin');
  const c = canvas(128, 128), x = c.getContext('2d'), r = rng(3);
  x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1500; i++) { x.fillStyle = `rgba(${120 + r() * 60},${70 + r() * 40},60,${0.03 + r() * 0.04})`; x.fillRect(r() * 128, r() * 128, 1 + r() * 2, 1 + r() * 2); }
  const t = tex(c, { repeat: 3 }); cache.set('skin', t); return t;
}

/** Outfield grass: fine blade noise (tiles), sRGB colour + normal. */
export function grassTextures(quality = 'high') {
  const k = 'grass' + quality; if (cache.has(k)) return cache.get(k);
  const n = quality === 'low' ? 256 : 512, r = rng(11);
  const c = canvas(n, n), x = c.getContext('2d');
  x.fillStyle = '#2f8a3f'; x.fillRect(0, 0, n, n); // classic Crease grass
  const h = new Float32Array(n * n);
  for (let i = 0; i < n * n * 0.9; i++) {
    const px = (r() * n) | 0, py = (r() * n) | 0, l = 2 + r() * 6;
    const g = 128 + r() * 30, rr = 40 + r() * 20, b = 55 + r() * 15;
    x.fillStyle = `rgba(${rr | 0},${g | 0},${b | 0},${0.12 + r() * 0.15})`;
    x.fillRect(px, py, 1, l);
    for (let j = 0; j < l; j++) h[((py + j) % n) * n + px] += 0.12;
  }
  // a few clover/darker patches
  for (let i = 0; i < 0; i++) { x.fillStyle = `rgba(30,60,25,${0.05 + r() * 0.08})`; x.beginPath(); x.arc(r() * n, r() * n, 6 + r() * 20, 0, Math.PI * 2); x.fill(); }
  const out = { map: tex(c, { repeat: 1 }), normal: tex(normalFromHeight(h, n, n, 3), { srgb: false }) };
  cache.set(k, out); return out;
}

/** Pitch strip: rolled clay with cracks, worn patches and painted creases (1 texel ≈ 1 cm). */
export function pitchTexture(kind = 'balanced') {
  const k = 'pitch' + kind; if (cache.has(k)) return cache.get(k);
  const W = 512, H = 2048, r = rng(21);
  const c = canvas(W, H), x = c.getContext('2d');
  const base = { balanced: '#d8c38d', green: '#c4c08a', dry: '#ddc893', hard: '#d6c18e', dusty: '#e0ca98' }[kind] || '#d8c38d';
  x.fillStyle = base; x.fillRect(0, 0, W, H);
  // outer strip shading like the classic pitch
  x.fillStyle = '#c9b27a'; x.fillRect(0, 0, W * 0.06, H); x.fillRect(W * 0.94, 0, W * 0.06, H);
  for (let i = 0; i < 12000; i++) { x.fillStyle = `rgba(${r() < 0.5 ? '90,70,40' : '255,245,220'},${0.015 + r() * 0.025})`; x.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 2); }
  if (kind === 'green') for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(70,110,40,${0.1 + r() * 0.2})`; x.fillRect(r() * W, r() * H, 1, 2 + r() * 3); }
  // Cracks (more on dry/dusty pitches)
  const cracks = kind === 'dry' || kind === 'dusty' ? 70 : 20;
  x.strokeStyle = 'rgba(70,50,30,0.25)'; x.lineWidth = 1;
  for (let i = 0; i < cracks; i++) {
    let px = r() * W, py = r() * H; x.beginPath(); x.moveTo(px, py);
    for (let j = 0; j < 6; j++) { px += (r() - 0.5) * 30; py += (r() - 0.5) * 30; x.lineTo(px, py); }
    x.stroke();
  }
  // Worn bowlers' footmarks and good-length scuffs at each end
  const yOf = (zFromBatter) => H * (1 - (zFromBatter + 2.2) / (20.12 + 4.4));
  for (const [z0, z1] of [[4, 8], [12.1, 16.1]]) {
    const g = x.createLinearGradient(0, yOf(z1), 0, yOf(z0));
    g.addColorStop(0, 'rgba(120,90,55,0)'); g.addColorStop(0.5, 'rgba(120,90,55,0.18)'); g.addColorStop(1, 'rgba(120,90,55,0)');
    x.fillStyle = g; x.fillRect(W * 0.3, yOf(z1), W * 0.4, yOf(z0) - yOf(z1));
  }
  for (const z of [-1.0, 21.0]) { x.fillStyle = 'rgba(110,85,55,0.35)'; x.beginPath(); x.ellipse(W * 0.42, yOf(z), 30, 60, 0, 0, Math.PI * 2); x.fill(); }
  // Creases (white): bowling crease at 0 and 20.12, popping 1.22 in front of each, return creases
  x.fillStyle = 'rgba(250,250,245,0.95)';
  const px = (m) => W / 2 + (m / 3.05) * W;
  const line = (zA, w = 5) => x.fillRect(0, yOf(zA) - w / 2, W, w);
  for (const zz of [0, 20.12]) { x.fillRect(px(-1.32), yOf(zz) - 2.5, px(1.32) - px(-1.32), 5); }
  line(1.22); line(20.12 - 1.22);
  for (const xx of [-1.32, 1.32]) {
    x.fillRect(px(xx) - 2.5, yOf(1.22 + 0.4), 5, yOf(-1.22) - yOf(1.22 + 0.4));
    x.fillRect(px(xx) - 2.5, yOf(20.12 + 1.22), 5, yOf(20.12 - 1.22 - 0.4) - yOf(20.12 + 1.22));
  }
  // wide guidelines
  for (const xx of [-0.89, 0.89]) { x.fillRect(px(xx) - 1.5, yOf(1.22 + 0.3), 3, yOf(1.22) - yOf(1.22 + 0.3) + 2); x.fillRect(px(xx) - 1.5, yOf(20.12 - 1.22), 3, yOf(20.12 - 1.22 - 0.3) - yOf(20.12 - 1.22)); }
  const t = tex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  cache.set(k, t); return t;
}

/** Advertising board strip with original, fictitious brands. */
export function adBoardTexture() {
  if (cache.has('ads')) return cache.get('ads');
  const c = canvas(2048, 128), x = c.getContext('2d');
  const brands = [['CREASE', '#14213d', '#ffcf3f'], ['SUMMIT TEA', '#0f5132', '#f8f9fa'], ['NORTHWIND AIR', '#1d4ea8', '#ffffff'], ['GOLDLEAF BANK', '#7a1e1e', '#ffd28a'], ['RIVERSTONE', '#212529', '#94d2bd'], ['PIXEL MOBILE', '#5a189a', '#ffffff']];
  const w = 2048 / brands.length;
  brands.forEach(([n, bg, fg], i) => {
    x.fillStyle = bg; x.fillRect(i * w, 0, w, 128);
    x.fillStyle = fg; x.font = 'bold 54px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(n, i * w + w / 2, 66);
  });
  const t = tex(c); t.repeat.set(1, 1); cache.set('ads', t); return t;
}

export function skyTexture(time = 'day') {
  const k = 'sky' + time; if (cache.has(k)) return cache.get(k);
  const c = canvas(1024, 512), x = c.getContext('2d'), r = rng(5);
  const g = x.createLinearGradient(0, 0, 0, 512);
  /* day = classic Crease palette */ const cols = { day: ['#5aa7e6', '#8fc5ee', '#bfe1f5'], evening: ['#24345f', '#c7735a', '#f3c58b'], night: ['#020611', '#0b1730', '#1b2a44'] }[time];
  g.addColorStop(0, cols[0]); g.addColorStop(0.55, cols[1]); g.addColorStop(1, cols[2]);
  x.fillStyle = g; x.fillRect(0, 0, 1024, 512);
  if (time === 'evening') {
    for (let i = 0; i < 25; i++) {
      const cx = r() * 1024, cy = 120 + r() * 200, w = 40 + r() * 140;
      for (let j = 0; j < 8; j++) { x.fillStyle = `rgba(255,255,255,${0.04 + r() * 0.05})`; x.beginPath(); x.ellipse(cx + (r() - 0.5) * w, cy + (r() - 0.5) * 18, w * 0.4, 10 + r() * 12, 0, 0, Math.PI * 2); x.fill(); }
    }
  } else {
    for (let i = 0; i < 300; i++) { x.fillStyle = `rgba(255,255,255,${r() * 0.7})`; x.fillRect(r() * 1024, r() * 250, 1, 1); }
  }
  const t = tex(c); t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.mapping = THREE.EquirectangularReflectionMapping;
  cache.set(k, t); return t;
}

/** Spectator silhouette (head + shoulders + torso), white so instance colours tint the clothing. */
export function spectatorTexture() {
  if (cache.has('spect')) return cache.get('spect');
  const c = canvas(64, 112), x = c.getContext('2d');
  x.fillStyle = '#ffffff';
  x.beginPath(); x.ellipse(32, 72, 26, 40, 0, Math.PI, 0); x.fill();       // shoulders/torso
  x.fillRect(6, 72, 52, 40);
  x.fillStyle = '#ffffff'; x.beginPath(); x.arc(32, 22, 14, 0, Math.PI * 2); x.fill(); // head (tinted with the clothing)
  const t = tex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  cache.set('spect', t); return t;
}
