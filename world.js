import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TOUCH = matchMedia('(pointer: coarse)').matches;
export const LOW = TOUCH || (navigator.hardwareConcurrency || 4) <= 4;
export const ORIGIN = { x: 0, z: -8 };          // centre of the flower bed
export const ARCH_Z = -9;
export const POND = { x: -17, z: 7, r: 6.6 };
export const WORLD = 34;
export const FLOWERS = [
  { name: 'Rose' }, { name: 'Lily' }, { name: 'Tulip' }, { name: 'Sunflower' }, { name: 'White blossom' },
];
export const PALETTE = [0xe58f8f, 0xf0c070, 0x8fc79a, 0x8fb4e5, 0xb79be0, 0xe9a0c8, 0xf3a46b, 0x9bd0d0];
export const colliders = [];
export const timeU = { value: 0 };

let waterN;
/* ---------- helpers ---------- */
export const rng = (seed) => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; };
const fract = (x) => x - Math.floor(x);
const h2 = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const h3 = (x, y, z) => fract(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const vnoise = (x, y) => {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return h2(xi, yi) * (1 - u) * (1 - v) + h2(xi + 1, yi) * u * (1 - v) + h2(xi, yi + 1) * (1 - u) * v + h2(xi + 1, yi + 1) * u * v;
};
export const groundY = (x, z) => { const d = Math.hypot(x, z); return d < WORLD ? 0 : 18 * smooth(WORLD, 110, d) * (0.35 + 0.65 * vnoise(x * 0.03 + 5, z * 0.03)); };

const mx = (px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
function part(geo, color, m) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (m) g.applyMatrix4(m);
  g.deleteAttribute('uv');
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const merge = (ps) => { const g = mergeGeometries(ps); g.computeVertexNormals(); return g; };
const ico = (r, seed = 0) => {
  const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), s = 1 + (h3(x * 5 + seed, y * 5, z * 5) - 0.5) * 0.28;
    p.setXYZ(i, x * s, y * s, z * s);
  }
  g.computeVertexNormals();
  return g;
};
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), S = new THREE.Vector3();
function instanced(geo, mat, items) {
  const m = new THREE.InstancedMesh(geo, mat, items.length), c = new THREE.Color();
  items.forEach((it, i) => {
    const s = it.s ?? 1;
    M.compose(V.set(it.x, it.y || 0, it.z), Q.setFromEuler(E.set(it.rx || 0, it.ry || 0, it.rz || 0)), S.set(it.sx ?? s, it.sy ?? s, it.sz ?? s));
    m.setMatrixAt(i, M);
    if (it.c != null) m.setColorAt(i, c.set(it.c));
  });
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
  m.frustumCulled = false;
  scene.add(m);
  return m;
}
function patchSway(m, k) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeU;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float hh=position.y*instanceMatrix[1][1]+instanceMatrix[3].y;
vec3 wob=vec3(sin(uTime*1.6+instanceMatrix[3].x*.6+instanceMatrix[3].z*.4),0.,cos(uTime*1.2+instanceMatrix[3].z*.5))*${k.toFixed(3)}*hh;`)
      .replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex.replace('mvPosition = instanceMatrix * mvPosition;', 'mvPosition = instanceMatrix * mvPosition;\nmvPosition.xyz += wob;'));
  };
}
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();

/* ---------- renderer, scene, camera ---------- */
export const canvas = document.getElementById('c');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, LOW ? 1.5 : 2));
renderer.shadowMap.enabled = !LOW;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0xf0c9a8);
export const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xf2c8a6, 0.0125);
export const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 500);
export function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w / h < 0.8 ? 74 : 58;
  camera.updateProjectionMatrix();
}
resize();
addEventListener('resize', resize);

/* ---------- sky & light (sunset) ---------- */
const SUN = new THREE.Vector3(0.55, 0.42, -0.36).normalize();
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uSun: { value: SUN } },
  vertexShader: 'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `varying vec3 vD;uniform vec3 uSun;
void main(){vec3 d=normalize(vD);float h=d.y;
vec3 hor=vec3(1.,.80,.60),mid=vec3(.96,.62,.64),top=vec3(.34,.44,.74);
vec3 c=mix(hor,mid,smoothstep(0.,.22,h));c=mix(c,top,smoothstep(.12,.75,h));
c=mix(c,hor*.92,smoothstep(0.,-.12,h));
float s=max(dot(d,uSun),0.);c+=vec3(1.,.72,.42)*pow(s,18.)*.55+vec3(1.,.93,.75)*pow(s,300.)*2.;
gl_FragColor=vec4(c,1.);}`,
}));
const envScene = new THREE.Scene(); envScene.add(sky.clone());
const pm = new THREE.PMREMGenerator(renderer);
const envTex = pm.fromScene(envScene, 0, 0.1, 1000).texture;
pm.dispose();
scene.add(sky);
{ // soft clouds
  const r = rng(11);
  for (let i = 0; i < 9; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: i % 2 ? 0xffd2c4 : 0xffe6cf, opacity: 0.5, transparent: true, depthWrite: false, fog: false }));
    const a = r() * 6.283, d = 240;
    s.position.set(Math.cos(a) * d, 55 + r() * 60, Math.sin(a) * d);
    s.scale.set(110 + r() * 80, 22 + r() * 14, 1);
    scene.add(s);
  }
}
scene.add(new THREE.HemisphereLight(0xffe6c8, 0x6b8f55, 2.0));
const sun = new THREE.DirectionalLight(0xffd2a0, 2.6);
sun.castShadow = !LOW;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 160 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);

/* ---------- ground ---------- */
{
  const seg = LOW ? 100 : 150;
  const g = new THREE.PlaneGeometry(300, 300, seg, seg); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  const c1 = new THREE.Color(0x88ba5e), c2 = new THREE.Color(0x61a04a), c3 = new THREE.Color(0x4f8a45), t = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z);
    const n = vnoise(x * 0.08, z * 0.08) * 0.6 + vnoise(x * 0.4, z * 0.4) * 0.4;
    t.copy(c1).lerp(c2, n).lerp(c3, smooth(30, 90, d) * 0.7);
    col.set([t.r, t.g, t.b], i * 3);
    p.setY(i, groundY(x, z));
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  m.receiveShadow = !LOW; scene.add(m);
}
const flat = (geo, color, x, y, z, po = true) => {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, polygonOffset: po, polygonOffsetFactor: -2 }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = !LOW; scene.add(m); return m;
};
flat(new THREE.CircleGeometry(12.9, 56, -Math.PI / 2 - 1.45, 2.9), 0x5b8a3d, ORIGIN.x, 0.02, ORIGIN.z); // memorial flower bed

/* ---------- flowers (persistent ones are instanced) ---------- */
const SPH = new THREE.SphereGeometry(1, 6, 4);
const pet = (col, a, r, hy, tilt, L, T, W) => part(SPH, col, mx(Math.cos(a) * r, hy, Math.sin(a) * r, 0, -a, tilt, L, T, W));
const ring = (n, col, r, hy, tilt, L, T, W, off = 0) => Array.from({ length: n }, (_, i) => pet(col, off + (i / n) * Math.PI * 2, r, hy, tilt, L, T, W));
const ball = (col, x, y, z, s) => part(SPH, col, mx(x, y, z, 0, 0, 0, s, s, s));
const stemParts = (h, L = 0.1) => [
  part(new THREE.CylinderGeometry(0.016, 0.024, h, 5), 0x4f9a45, mx(0, h / 2, 0)),
  pet(0x6bb356, 0.5, L * 0.9, h * 0.3, 0.5, L, 0.012, 0.035), pet(0x6bb356, 3.6, L * 0.9, h * 0.45, 0.5, L, 0.012, 0.035),
];
const flowerGeo = [
  () => { const h = 0.55; return merge([...stemParts(h), ball(0xb82a43, 0, h + 0.02, 0, 0.08), ...ring(5, 0xd6384f, 0.055, h + 0.03, 0.9, 0.085, 0.045, 0.07), ...ring(5, 0xe5566c, 0.085, h, 0.35, 0.1, 0.04, 0.08, 0.6), ball(0xf08a9a, 0, h + 0.07, 0, 0.045)]); },
  () => { const h = 0.7; return merge([...stemParts(h, 0.14), ...ring(6, 0xfff7f2, 0.1, h + 0.05, 0.6, 0.16, 0.03, 0.055), ...ring(3, 0xffd9e4, 0.08, h + 0.07, 0.95, 0.12, 0.025, 0.04, 0.5), ball(0xf0a830, 0, h + 0.1, 0, 0.03), ball(0xf0a830, 0.04, h + 0.14, 0.02, 0.022), ball(0xf0a830, -0.03, h + 0.13, -0.03, 0.022)]); },
  () => { const h = 0.6; return merge([...stemParts(h, 0.2), ...ring(5, 0xf06c9b, 0.04, h + 0.08, 1.3, 0.12, 0.04, 0.06), ...ring(3, 0xd94d85, 0.02, h + 0.06, 1.45, 0.1, 0.04, 0.05, 0.3)]); },
  () => {
    const h = 0.95;
    const head = [...ring(14, 0xffc42e, 0.15, 0, 0, 0.09, 0.015, 0.04), ...ring(14, 0xf2a900, 0.12, 0.01, 0.1, 0.07, 0.015, 0.035, 0.22), part(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 10), 0x5a3a1e, mx(0, 0.02, 0))];
    head.forEach((g) => g.applyMatrix4(mx(0, h, 0.02, 1.15, 0, 0)));
    return merge([...stemParts(h, 0.16), ...head]);
  },
  () => { const h = 0.45; return merge([...stemParts(h, 0.09), ...ring(8, 0xffffff, 0.06, h, 0.12, 0.065, 0.014, 0.028), ball(0xffd54a, 0, h + 0.01, 0, 0.032)]); },
].map((f) => f());
const flowerMat = new THREE.MeshLambertMaterial({ vertexColors: true });
patchSway(flowerMat, 0.07);
const CAP = 600;
const fMeshes = flowerGeo.map((g) => { const m = new THREE.InstancedMesh(g, flowerMat, CAP); m.count = 0; m.frustumCulled = false; scene.add(m); return m; });
export function setFlowers(list) {
  const cnt = FLOWERS.map(() => 0);
  for (const r of list) {
    const k = r.k, i = cnt[k]++, R = rng(r.i * 7 + 13), s = 0.85 + R() * 0.4;
    M.compose(V.set(r.x, 0, r.z), Q.setFromEuler(E.set((R() - 0.5) * 0.25, R() * 6.28, (R() - 0.5) * 0.25)), S.set(s, s, s));
    fMeshes[k].setMatrixAt(i, M);
  }
  fMeshes.forEach((m, k) => { m.count = cnt[k]; m.instanceMatrix.needsUpdate = true; });
}

/* ---------- memorial arch + plaque ---------- */
const STONE = 0xebe3d4;
{
  const P = [];
  P.push(part(new THREE.BoxGeometry(5.8, 0.3, 1.7), STONE, mx(0, 0.15, ARCH_Z)));
  for (const sx of [-2.4, 2.4]) {
    P.push(part(new THREE.CylinderGeometry(0.26, 0.3, 3.2, 10), STONE, mx(sx, 1.9, ARCH_Z)));
    P.push(part(new THREE.BoxGeometry(0.72, 0.16, 0.72), STONE, mx(sx, 0.38, ARCH_Z)));
    P.push(part(new THREE.BoxGeometry(0.72, 0.16, 0.72), STONE, mx(sx, 3.48, ARCH_Z)));
    colliders.push({ x: sx, z: ARCH_Z, r: 0.45 });
  }
  P.push(part(new THREE.TorusGeometry(2.4, 0.2, 8, 28, Math.PI), STONE, mx(0, 3.5, ARCH_Z)));
  P.push(part(new THREE.BoxGeometry(4.0, 2.7, 0.14), 0xd9cfbc, mx(0, 1.85, ARCH_Z)));
  [-1.4, 0, 1.4].forEach((x) => colliders.push({ x, z: ARCH_Z, r: 0.5 }));
  const r = rng(5), blossom = [0xf4b6c8, 0xf9d9e2, 0xeaa0b8, 0xffffff, 0x7fb35f];
  for (let i = 0; i < 34; i++) { // blossoms and leaves woven through the arch
    const t = (i / 33) * Math.PI, a = 2.4 + (r() - 0.5) * 0.5;
    P.push(ball(blossom[Math.floor(r() * 5)], Math.cos(t) * a, 3.5 + Math.sin(t) * a, ARCH_Z + (r() - 0.5) * 0.5, 0.12 + r() * 0.12));
  }
  for (let i = 0; i < 12; i++) P.push(ball(blossom[Math.floor(r() * 4)], (i % 2 ? 1 : -1) * 2.4 + (r() - 0.5) * 0.4, 0.5 + r() * 2.6, ARCH_Z + (r() - 0.5) * 0.5, 0.1 + r() * 0.1));
  const arch = new THREE.Mesh(merge(P), new THREE.MeshLambertMaterial({ vertexColors: true }));
  arch.castShadow = !LOW; arch.receiveShadow = !LOW; scene.add(arch);

  const bulbs = [];
  for (let i = 0; i < 11; i++) { const t = (i / 10) * Math.PI; bulbs.push(ball(0xfff0c0, Math.cos(t) * 2.18, 3.5 + Math.sin(t) * 2.18, ARCH_Z + 0.32, 0.055)); }
  scene.add(new THREE.Mesh(merge(bulbs), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  const warm = new THREE.PointLight(0xffd8a0, 9, 11, 1.6); warm.position.set(0, 2.6, ARCH_Z + 1.5); scene.add(warm);
}
export const plaqueCanvas = document.createElement('canvas');
plaqueCanvas.width = 1024; plaqueCanvas.height = 700;
const plaqueTex = new THREE.CanvasTexture(plaqueCanvas); plaqueTex.colorSpace = THREE.SRGBColorSpace; plaqueTex.anisotropy = 4;
function drawPlaque() {
  const x = plaqueCanvas.getContext('2d'), F = '"Cormorant Garamond", Georgia, serif';
  const g = x.createLinearGradient(0, 0, 0, 700); g.addColorStop(0, '#faf3e6'); g.addColorStop(1, '#efe3cd');
  x.fillStyle = g; x.fillRect(0, 0, 1024, 700);
  x.strokeStyle = '#c9a45c'; x.lineWidth = 3; x.strokeRect(26, 26, 972, 648);
  x.lineWidth = 1.2; x.strokeRect(38, 38, 948, 624);
  x.textAlign = 'center'; x.fillStyle = '#5a4636';
  x.font = `600 62px ${F}`; if ('letterSpacing' in x) x.letterSpacing = '7px';
  x.fillText('IN LOVING MEMORY', 512, 132); x.fillText('OF NABILA', 512, 208);
  if ('letterSpacing' in x) x.letterSpacing = '0px';
  x.strokeStyle = '#c9a45c'; x.lineWidth = 1.5;
  x.beginPath(); x.moveTo(330, 255); x.lineTo(470, 255); x.moveTo(554, 255); x.lineTo(694, 255); x.stroke();
  x.fillStyle = '#d9a8b6'; for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; x.beginPath(); x.arc(512 + Math.cos(a) * 9, 255 + Math.sin(a) * 9, 7, 0, 7); x.fill(); }
  x.fillStyle = '#e6bd62'; x.beginPath(); x.arc(512, 255, 5, 0, 7); x.fill();
  x.fillStyle = '#5a4636'; x.font = `italic 500 39px ${F}`;
  const words = 'I wish you knew how much you mattered. A life that deserved so much more time. You’ll always be remembered, noob.'.split(' ');
  let line = '', y = 335;
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (x.measureText(t).width > 790 && line) { x.fillText(line, 512, y); line = w; y += 54; } else line = t;
  }
  x.fillText(line, 512, y);
  x.fillStyle = '#b08d4a'; x.font = `600 20px ${F}`; if ('letterSpacing' in x) x.letterSpacing = '6px';
  x.fillText('MEMORIAL 341', 512, 640);
  plaqueTex.needsUpdate = true;
}
drawPlaque();
document.fonts?.load(`600 62px "Cormorant Garamond"`).then(() => document.fonts.load(`italic 500 39px "Cormorant Garamond"`)).then(drawPlaque).catch(() => {});
{
  const p = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 2.6), new THREE.MeshBasicMaterial({ map: plaqueTex }));
  p.position.set(0, 1.85, ARCH_Z + 0.075); scene.add(p);
}

/* ---------- trees ---------- */
const blob = (col, x, y, z, r, sy = 0.85, seed = 0) => part(ico(1, seed), col, mx(x, y, z, 0, 0, 0, r, r * sy, r));
function treeGeo(kind, seed) {
  const R = rng(seed), P = [];
  const trunk = (r0, r1, h, col) => P.push(part(new THREE.CylinderGeometry(r1, r0, h, 7), col, mx(0, h / 2, 0)));
  if (kind === 0) {
    trunk(0.42, 0.25, 3.4, 0x72513a);
    const gs = [0x5fa14a, 0x6bb356, 0x509441, 0x79bd5d];
    [[0, 4.6, 0, 2.2], [1.4, 4, 0.5, 1.6], [-1.3, 4.1, -0.6, 1.7], [0.3, 5.8, 0.2, 1.5], [0.4, 3.9, -1.5, 1.5], [-0.5, 4.2, 1.5, 1.5]].forEach(([x, y, z, r], i) => P.push(blob(gs[i % 4], x, y, z, r, 0.85, seed + i)));
  } else if (kind === 1) {
    trunk(0.38, 0.2, 2.2, 0x6a4a34);
    const gs = [0x3f7f4a, 0x4a8c52, 0x3a7646];
    for (let i = 0; i < 4; i++) P.push(part(new THREE.ConeGeometry(2.3 - i * 0.5, 2.6, 7), gs[i % 3], mx(0, 2.2 + i * 1.35, 0)));
  } else {
    trunk(1.1, 0.55, 6, 0x6e4d38);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.3; P.push(part(new THREE.CylinderGeometry(0.18, 0.34, 4.2, 6), 0x6e4d38, mx(Math.cos(a) * 1.5, 6.8, Math.sin(a) * 1.5, Math.sin(a) * 0.8, 0, -Math.cos(a) * 0.8))); }
    const pk = [0xf4b6c8, 0xf7c9d6, 0xeaa0b8, 0xf9d9e2, 0xe58fa9, 0xf4b6c8, 0x86bd68];
    for (let i = 0; i < 17; i++) {
      const a = R() * 6.283, rr = Math.sqrt(R()) * 5.2;
      P.push(blob(pk[Math.floor(R() * pk.length)], Math.cos(a) * rr, 8.4 + R() * 3.2 - rr * 0.12, Math.sin(a) * rr, 2.1 + R() * 1.7, 0.8, seed + i));
    }
  }
  return merge(P);
}
const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const treeG = [treeGeo(0, 1), treeGeo(0, 2), treeGeo(1, 3)];
function addTree(g, x, z, s, solid) {
  const m = new THREE.Mesh(g, treeMat);
  m.position.set(x, groundY(x, z), z); m.scale.setScalar(s); m.rotation.y = (x * 7 + z * 3) % 6.28;
  m.castShadow = !LOW; scene.add(m);
  if (solid) colliders.push({ x, z, r: 0.45 * s });
}
{
  const big = new THREE.Mesh(treeGeo(2, 9), treeMat); // the memorial tree
  big.position.set(0, 0, -19); big.castShadow = !LOW; scene.add(big);
  colliders.push({ x: 0, z: -19, r: 1.2 });
  const r = rng(21), nRing = LOW ? 30 : 52;
  for (let i = 0; i < nRing; i++) {
    const a = (i / nRing) * 6.283 + r() * 0.1, d = 37 + r() * 16;
    addTree(treeG[r() < 0.35 ? 2 : Math.floor(r() * 2)], Math.cos(a) * d, Math.sin(a) * d, 1.2 + r() * 0.9, false);
  }
  const nIn = LOW ? 8 : 13;
  for (let i = 0, tries = 0; i < nIn && tries < 400; tries++) {
    const a = r() * 6.283, d = 14 + r() * 18, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.hypot(x - POND.x, z - POND.z) < 11 || Math.abs(x) < 5 || Math.hypot(x - ORIGIN.x, z - ORIGIN.z) < 17 || Math.hypot(x, z + 19) < 9) continue;
    addTree(treeG[Math.floor(r() * 3)], x, z, 0.9 + r() * 0.6, true); i++;
  }
}

/* ---------- benches, path, rocks, wildflowers ---------- */
for (const [bx, bz] of [[-14.5, -11], [14.5, -11]]) {
  const b = new THREE.Mesh(merge([
    part(new THREE.BoxGeometry(2.2, 0.12, 0.6), 0x9a7350, mx(0, 0.5, 0)), part(new THREE.BoxGeometry(2.2, 0.5, 0.09), 0x9a7350, mx(0, 0.85, -0.28, -0.12)),
    part(new THREE.BoxGeometry(0.1, 0.5, 0.5), 0x6f5a44, mx(-0.95, 0.25, 0)), part(new THREE.BoxGeometry(0.1, 0.5, 0.5), 0x6f5a44, mx(0.95, 0.25, 0)),
  ]), new THREE.MeshLambertMaterial({ vertexColors: true }));
  b.position.set(bx, 0, bz); b.rotation.y = Math.atan2(ORIGIN.x - bx, ORIGIN.z + 3 - bz); b.castShadow = !LOW; scene.add(b);
  colliders.push({ x: bx, z: bz, r: 1.0 });
}
{ // stone path from the entrance to the memorial
  const r = rng(3), items = [];
  for (let z = 22; z > -7.6; z -= 0.95) for (const sx of [-0.55, 0.55]) {
    items.push({ x: sx + (r() - 0.5) * 0.25, y: 0.03, z: z + (r() - 0.5) * 0.3, ry: r() * 3, sx: 0.8 + r() * 0.25, sy: 0.4, sz: 0.7 + r() * 0.2, c: [0xcfc6b4, 0xd9d0bd, 0xbdb4a2][Math.floor(r() * 3)] });
  }
  const m = instanced(new THREE.CylinderGeometry(0.55, 0.6, 0.12, 7), new THREE.MeshLambertMaterial(), items); m.receiveShadow = !LOW;
}
{ // pond
  flat(new THREE.RingGeometry(5, POND.r + 1.7, 40), 0xb8a77c, POND.x, 0.02, POND.z);
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const cx = c.getContext('2d'), id = cx.createImageData(N, N);
  const hgt = (i, j) => Math.sin((i / N) * Math.PI * 8) * Math.cos((j / N) * Math.PI * 6) * 0.5 + Math.sin(((i + j) / N) * Math.PI * 10) * 0.5;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const dx = hgt(i + 1, j) - hgt(i - 1, j), dy = hgt(i, j + 1) - hgt(i, j - 1), l = Math.hypot(dx * 1.5, dy * 1.5, 1), k = (j * N + i) * 4;
    id.data[k] = ((-dx * 1.5) / l * 0.5 + 0.5) * 255; id.data[k + 1] = ((-dy * 1.5) / l * 0.5 + 0.5) * 255; id.data[k + 2] = (1 / l * 0.5 + 0.5) * 255; id.data[k + 3] = 255;
  }
  cx.putImageData(id, 0, 0);
  const nm = new THREE.CanvasTexture(c); nm.wrapS = nm.wrapT = THREE.RepeatWrapping; nm.repeat.set(3, 3);
  waterN = nm;
  const w = new THREE.Mesh(new THREE.CircleGeometry(POND.r + 0.3, 48), new THREE.MeshStandardMaterial({
    color: 0x4d93b0, roughness: 0.06, metalness: 0, envMap: envTex, envMapIntensity: 1.2, normalMap: nm, normalScale: new THREE.Vector2(0.28, 0.28), transparent: true, opacity: 0.92,
  }));
  w.rotation.x = -Math.PI / 2; w.position.set(POND.x, 0.06, POND.z); scene.add(w);
  colliders.push({ x: POND.x, z: POND.z, r: POND.r + 0.2 });
  const r = rng(17), reeds = [], pads = [], lotus = [];
  for (let i = 0; i < 90; i++) { const a = r() * 6.283, d = POND.r + 0.1 + r() * 1.3; reeds.push({ x: POND.x + Math.cos(a) * d, z: POND.z + Math.sin(a) * d, ry: r() * 3, sy: 0.6 + r() * 0.9, sx: 1, sz: 1, c: [0x6fa85a, 0x84b866, 0x5c9a4e][Math.floor(r() * 3)] }); }
  const rm = new THREE.MeshLambertMaterial(); patchSway(rm, 0.09);
  instanced(new THREE.ConeGeometry(0.03, 1.4, 4).translate(0, 0.7, 0), rm, reeds);
  for (let i = 0; i < 9; i++) { const a = r() * 6.283, d = r() * (POND.r - 1.2); pads.push({ x: POND.x + Math.cos(a) * d, y: 0.075, z: POND.z + Math.sin(a) * d, ry: r() * 6, s: 0.7 + r() * 0.6, c: 0x5aa04c }); if (i % 3 === 0) lotus.push({ x: POND.x + Math.cos(a) * d, y: 0.14, z: POND.z + Math.sin(a) * d, s: 1, c: i % 2 ? 0xf6b8cb : 0xffffff }); }
  instanced(new THREE.CircleGeometry(0.5, 10).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), pads);
  instanced(new THREE.SphereGeometry(0.15, 6, 4), new THREE.MeshLambertMaterial(), lotus);
}
{ // rocks: pond rim, bed border, scattered
  const r = rng(29), items = [], grey = [0x9c9a95, 0xb0aca3, 0x8a8984, 0xc2bdb0];
  for (let i = 0; i < 38; i++) { const a = (i / 38) * 6.283 + r() * 0.1, d = POND.r + 0.5 + r() * 0.5; items.push({ x: POND.x + Math.cos(a) * d, y: 0.05, z: POND.z + Math.sin(a) * d, ry: r() * 6, sx: 0.3 + r() * 0.4, sy: 0.22 + r() * 0.25, sz: 0.3 + r() * 0.4, c: grey[Math.floor(r() * 4)] }); }
  for (let i = 0; i < 46; i++) { const th = (i / 45 - 0.5) * 2.85, d = 13.1; items.push({ x: ORIGIN.x + Math.sin(th) * d, y: 0.05, z: ORIGIN.z + Math.cos(th) * d, ry: r() * 6, sx: 0.32 + r() * 0.2, sy: 0.22, sz: 0.32 + r() * 0.2, c: 0xd4ccbb }); }
  for (let i = 0; i < 24; i++) { const a = r() * 6.283, d = 8 + r() * 24, x = Math.cos(a) * d, z = Math.sin(a) * d; if (Math.hypot(x - POND.x, z - POND.z) < 9 || Math.abs(x) < 3) continue; const s = 0.3 + r() * 0.6; items.push({ x, y: 0.05, z, ry: r() * 6, sx: s, sy: s * 0.7, sz: s, c: grey[Math.floor(r() * 4)] }); }
  instanced(ico(1, 4), new THREE.MeshLambertMaterial(), items).castShadow = false;
}
{ // wild flowers (decorative, not persistent)
  const r = rng(41), cl = [[-6, 13, 3.5], [6, 13, 3.5], [-8, 18, 3], [8, 18.5, 3], [-11, 1, 2.5], [-10, 12, 2.5], [10, -1, 3], [11, 6, 3], [-8, -17, 3], [8, -17, 3], [-5, 5, 2], [5, 5, 2], [-24, 8, 2.5], [-14, 15, 2]];
  const n = LOW ? 230 : 450, cols = [0xf7a8c4, 0xffe27a, 0xffffff, 0xc9b3f2, 0xffb36b, 0xa9d0f5], stems = [], heads = [];
  for (let i = 0, t = 0; i < n && t < 3000; t++) {
    const c = cl[Math.floor(r() * cl.length)], a = r() * 6.283, d = Math.sqrt(r()) * c[2], x = c[0] + Math.cos(a) * d, z = c[1] + Math.sin(a) * d;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 1.6 || (Math.abs(x) < 1.4 && z > -8) || (Math.hypot(x - ORIGIN.x, z - ORIGIN.z) < 13.4 && z > -9)) continue;
    const h = 0.25 + r() * 0.25;
    stems.push({ x, z, sx: 1, sy: h, sz: 1 }); heads.push({ x, y: h, z, c: cols[Math.floor(r() * 6)] }); i++;
  }
  const sm = new THREE.MeshLambertMaterial({ color: 0x5aa04c }), hm = new THREE.MeshLambertMaterial(); patchSway(sm, 0.1); patchSway(hm, 0.1);
  instanced(new THREE.CylinderGeometry(0.01, 0.014, 1, 4).translate(0, 0.5, 0), sm, stems);
  instanced(new THREE.SphereGeometry(0.075, 6, 4), hm, heads);
}
{ // grass tufts
  const tuft = merge([0, 1, 2].map((i) => part(new THREE.ConeGeometry(0.045, 0.5, 3), 0xffffff, mx(Math.cos(i * 2.1) * 0.07, 0.25, Math.sin(i * 2.1) * 0.07, (i - 1) * 0.18, i, (i - 1) * 0.2))));
  const r = rng(7), items = [], cols = [0x8bc765, 0x74b350, 0x9ccf6a, 0x68a64c];
  const n = LOW ? 1800 : 3800;
  for (let i = 0; items.length < n && i < n * 3; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * 37, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 0.4 || (Math.abs(x) < 1.3 && z > -8) || (Math.hypot(x - ORIGIN.x, z - ORIGIN.z) < 13.2 && z > ORIGIN.z - 1)) continue;
    const s = 0.7 + r() * 0.9;
    items.push({ x, y: 0, z, ry: r() * 6, sx: s, sy: s * (0.8 + r() * 0.8), sz: s, c: cols[Math.floor(r() * 4)] });
  }
  const gm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); patchSway(gm, 0.16);
  instanced(tuft, gm, items);
}

/* ---------- ambient life: petals, fireflies, butterflies ---------- */
const PET = LOW ? 40 : 75;
const petalMesh = (() => {
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.11, 0.07), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), PET), c = new THREE.Color();
  for (let i = 0; i < PET; i++) m.setColorAt(i, c.set([0xffc9d9, 0xffe0ea, 0xf6b0c6][i % 3]));
  m.frustumCulled = false; scene.add(m); return m;
})();
const pt = Array.from({ length: PET }, () => ({ x: 0, y: -1, z: 0, ph: Math.random() * 6, sp: 0.4 + Math.random() * 0.4 }));
const respawn = (p, any) => { const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * 6; p.x = Math.cos(a) * d; p.z = -19 + Math.sin(a) * d; p.y = any ? Math.random() * 11 : 8 + Math.random() * 4; };
pt.forEach((p) => respawn(p, true));
const FF = LOW ? 40 : 80, ffBase = [], ffGeo = new THREE.BufferGeometry(), ffPos = new Float32Array(FF * 3);
for (let i = 0; i < FF; i++) { const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * 30; ffBase.push([Math.cos(a) * d, 0.6 + Math.random() * 2.4, Math.sin(a) * d]); }
ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
const fireflies = new THREE.Points(ffGeo, new THREE.PointsMaterial({ map: glowTex, size: 0.45, color: 0xffe3a0, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
fireflies.frustumCulled = false; scene.add(fireflies);
const flies = Array.from({ length: LOW ? 4 : 7 }, (_, i) => {
  const g = new THREE.Group(), col = [0xffd45e, 0xffffff, 0xf7a1c4, 0xa6d4ff][i % 4];
  const wm = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
  const wl = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.17).rotateX(-Math.PI / 2).translate(-0.1, 0, 0), wm);
  const wr = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.17).rotateX(-Math.PI / 2).translate(0.1, 0, 0), wm);
  g.add(wl, wr); scene.add(g);
  return { g, wl, wr, cx: (Math.random() - 0.5) * 22, cz: -4 + Math.random() * 16, rad: 3 + Math.random() * 5, sp: 0.25 + Math.random() * 0.25, ph: Math.random() * 6 };
});

export function updateWorld(dt, t, fx, fz) {
  timeU.value = t;
  waterN.offset.set(t * 0.012, t * 0.007);
  const sx = Math.round(fx / 2) * 2, sz = Math.round(fz / 2) * 2;
  sun.position.set(sx + SUN.x * 70, SUN.y * 70, sz + SUN.z * 70); sun.target.position.set(sx, 0, sz); sun.target.updateMatrixWorld();
  for (let i = 0; i < PET; i++) {
    const p = pt[i];
    p.y -= dt * p.sp; p.x += dt * (0.5 + Math.sin(t * 0.6 + p.ph) * 0.3); p.z += dt * Math.cos(t * 0.5 + p.ph) * 0.3;
    if (p.y < 0.05) respawn(p, false);
    M.compose(V.set(p.x, p.y, p.z), Q.setFromEuler(E.set(t * 1.3 + p.ph, t * 0.9 + p.ph * 2, p.ph)), S.set(1, 1, 1));
    petalMesh.setMatrixAt(i, M);
  }
  petalMesh.instanceMatrix.needsUpdate = true;
  for (let i = 0; i < FF; i++) {
    const b = ffBase[i];
    ffPos[i * 3] = b[0] + Math.sin(t * 0.3 + i * 3) * 1.5; ffPos[i * 3 + 1] = b[1] + Math.sin(t * 0.8 + i) * 0.4; ffPos[i * 3 + 2] = b[2] + Math.cos(t * 0.27 + i * 2) * 1.5;
  }
  ffGeo.attributes.position.needsUpdate = true;
  for (const f of flies) {
    const a = t * f.sp + f.ph, x = f.cx + Math.cos(a) * f.rad, z = f.cz + Math.sin(a * 1.3) * f.rad * 0.7;
    f.g.position.set(x, 1.1 + Math.sin(t * 1.3 + f.ph) * 0.35, z);
    f.g.rotation.y = Math.atan2(-Math.sin(a) * f.rad, Math.cos(a * 1.3) * f.rad * 0.91);
    const w = 0.25 + Math.abs(Math.sin(t * 14 + f.ph)) * 0.9;
    f.wl.rotation.z = -w; f.wr.rotation.z = w;
  }
}

export function resolve(p) {
  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), m = c.r + 0.4;
    if (d < m && d > 1e-4) { p.x = c.x + (dx / d) * m; p.z = c.z + (dz / d) * m; }
  }
  const d = Math.hypot(p.x, p.z);
  if (d > WORLD) { p.x *= WORLD / d; p.z *= WORLD / d; }
}
