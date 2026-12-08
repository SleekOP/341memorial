import * as THREE from 'three';
import { startMusic, setMuted, isMuted } from './audio.js';
import { TOUCH, ORIGIN, FLOWERS, PALETTE, scene, camera, renderer, canvas, updateWorld, setFlowers, resolve, rng } from './world.js';

const $ = (s) => document.querySelector(s);
const CFG = window.MEMORIAL || {};
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const SERVER = !CFG.server || CFG.server.includes('YOUR-SUBDOMAIN') ? (LOCAL ? 'ws://localhost:8787/ws' : '') : CFG.server;
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
if (TOUCH) document.body.classList.add('touch');

/* ---------- avatars ---------- */
const SKIN = [0xf1c9a5, 0xe0ac82, 0xc68863, 0x9a6643, 0x7a4e33];
const HAIR = [0x2b2118, 0x4a3022, 0x6b4a2f, 0x1d1a22, 0x8a5a3a, 0x3a2a3a, 0x5a3a2a, 0x241a14];
const mcache = new Map();
const lam = (c) => { if (!mcache.has(c)) mcache.set(c, new THREE.MeshLambertMaterial({ color: c })); return mcache.get(c); };
const G = {
  body: new THREE.CylinderGeometry(0.17, 0.34, 0.78, 10), leg: new THREE.CylinderGeometry(0.05, 0.05, 0.34, 6).translate(0, -0.17, 0),
  head: new THREE.SphereGeometry(0.24, 12, 10), hair: new THREE.SphereGeometry(0.265, 12, 8, 0, Math.PI * 2, 0, 1.75),
  eye: new THREE.SphereGeometry(0.028, 6, 4), arm: new THREE.CylinderGeometry(0.045, 0.04, 0.46, 6).translate(0, -0.23, 0), hand: new THREE.SphereGeometry(0.055, 6, 4),
};
function makeLabel(text) {
  const c = document.createElement('canvas'); c.width = 320; c.height = 72;
  const x = c.getContext('2d'); x.font = '600 32px Inter, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = Math.min(300, x.measureText(text).width + 34);
  x.fillStyle = 'rgba(28,24,40,.58)'; x.beginPath();
  if (x.roundRect) x.roundRect(160 - w / 2, 10, w, 52, 26); else x.rect(160 - w / 2, 10, w, 52);
  x.fill(); x.fillStyle = '#fff6e8'; x.fillText(text, 160, 37, 280);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false }));
  s.scale.set(2.2, 0.495, 1); s.position.y = 2.05; s.renderOrder = 10;
  return s;
}
function makeAvatar(name, ci) {
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const skin = lam(SKIN[(ci * 3 + 1) % 5]), add = (geo, mat, x, y, z, p = inner) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = !TOUCH; p.add(m); return m; };
  const cloth = lam(PALETTE[ci % 8]), dark = lam(0x3a3445);
  add(G.body, cloth, 0, 0.72, 0);
  const pivot = (x, y) => { const p = new THREE.Group(); p.position.set(x, y, 0); inner.add(p); return p; };
  const legL = pivot(-0.1, 0.34), legR = pivot(0.1, 0.34); add(G.leg, dark, 0, 0, 0, legL); add(G.leg, dark, 0, 0, 0, legR);
  const armL = pivot(-0.24, 1.08), armR = pivot(0.24, 1.08);
  for (const a of [armL, armR]) { add(G.arm, cloth, 0, 0, 0, a); add(G.hand, skin, 0, -0.47, 0, a); }
  add(G.head, skin, 0, 1.32, 0);
  const hair = add(G.hair, lam(HAIR[ci % 8]), 0, 1.34, -0.02); hair.rotation.x = -0.4;
  add(G.eye, dark, -0.085, 1.33, 0.215); add(G.eye, dark, 0.085, 1.33, 0.215);
  const label = makeLabel(name); g.add(label);
  return { g, inner, legL, legR, armL, armR, label, phase: 0, act: null, actT: 0 };
}
function animAv(a, dt, speed) {
  a.phase += dt * Math.min(speed, 8) * 1.9;
  const k = Math.min(1, speed / 2.5), sw = Math.sin(a.phase) * 0.75 * k;
  a.legL.rotation.x = sw; a.legR.rotation.x = -sw;
  a.armL.rotation.x = -sw * 0.8; a.armR.rotation.x = sw * 0.8; a.armL.rotation.z = -0.06; a.armR.rotation.z = 0.06;
  a.inner.position.y = Math.abs(Math.sin(a.phase)) * 0.05 * k; a.inner.rotation.x = 0;
  if (a.act) {
    a.actT += dt;
    const T = a.act === 'wave' ? 2.4 : 2.2;
    if (a.actT > T) a.act = null;
    else if (a.act === 'wave') { a.armR.rotation.x = 0; a.armR.rotation.z = Math.PI * 0.82 + Math.sin(a.actT * 11) * 0.28; }
    else { const k2 = Math.sin((Math.PI * a.actT) / T); a.inner.rotation.x = 0.55 * k2; a.inner.position.y = -0.28 * k2; a.armL.rotation.x = a.armR.rotation.x = -0.9 * k2; }
  }
}
const doAct = (a, kind) => { a.act = kind; a.actT = 0; };

/* ---------- state ---------- */
let state = 'intro', name = 'Visitor', ci = 0, me = null, myId = null;
const remotes = new Map();
const cam = { yaw: 0, pitch: 0.38, dist: 7.5, tyaw: 0, tpitch: 0.38, tdist: 7.5 };
const camPos = new THREE.Vector3(0, 6, 28), camLook = new THREE.Vector3(0, 2, -9);
const keys = {}, stick = { x: 0, y: 0 };

/* ---------- flowers: client mirror of the server state ---------- */
const flowerStore = new Map(), groups = new Map();
function refreshFlowers() {
  const list = [...flowerStore.values()];
  setFlowers(list);
  groups.clear();
  for (const r of list) {
    let g = groups.get(r.g); if (!g) groups.set(r.g, (g = { n: r.n, m: '', t: r.t, ks: [] }));
    g.ks.push(r.k); if (r.m) g.m = r.m;
  }
}
const kname = (ks) => { const n = [...new Set(ks)].map((k) => FLOWERS[k].name.toLowerCase()); return n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n.slice(-1) : n[0]; };

/* ---------- UI ---------- */
function toast(text, sub) {
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = text;
  if (sub) { const e = document.createElement('em'); e.textContent = '“' + sub + '”'; d.append(e); }
  const f = $('#feed'); f.append(d); while (f.children.length > 3) f.firstChild.remove();
  setTimeout(() => d.classList.add('out'), sub ? 8000 : 5000); setTimeout(() => d.remove(), 8800);
}
const banner = (t) => { const b = $('#banner'); b.hidden = !t; if (t) b.textContent = t; };
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago'; };

function icon(k) {
  const c = document.createElement('canvas'); c.width = c.height = 112;
  const x = c.getContext('2d'); x.translate(56, 48); x.scale(1.1, 1.1);
  const petals = (n, r, len, wid, col, rot = 0) => { for (let i = 0; i < n; i++) { x.save(); x.rotate(rot + (i / n) * Math.PI * 2); x.fillStyle = col; x.strokeStyle = 'rgba(0,0,0,.14)'; x.lineWidth = 1; x.beginPath(); x.ellipse(0, -r, wid, len, 0, 0, 7); x.fill(); x.stroke(); x.restore(); } };
  const dot = (r, col) => { x.fillStyle = col; x.beginPath(); x.arc(0, 0, r, 0, 7); x.fill(); };
  x.strokeStyle = '#4f9a45'; x.lineWidth = 4; x.lineCap = 'round'; x.beginPath(); x.moveTo(0, k === 3 ? 16 : 6); x.lineTo(0, 46); x.stroke();
  x.fillStyle = '#6bb356'; x.beginPath(); x.ellipse(10, 34, 10, 4, -0.6, 0, 7); x.fill(); x.beginPath(); x.ellipse(-10, 28, 10, 4, 0.6, 0, 7); x.fill();
  if (k === 0) { petals(5, 12, 13, 10, '#c42d47'); petals(5, 6, 9, 8, '#e0526a', 0.6); dot(7, '#a82039'); x.strokeStyle = '#7a1428'; x.lineWidth = 1.5; x.beginPath(); x.arc(0, 0, 3, 0, 4.5); x.stroke(); }
  else if (k === 1) { petals(6, 15, 19, 7, '#fff7f2'); petals(3, 11, 12, 4, '#ffd3e0', 0.5); dot(3, '#f0a830'); }
  else if (k === 2) { x.fillStyle = '#d94d85'; x.beginPath(); x.ellipse(-8, -6, 8, 17, -0.25, 0, 7); x.fill(); x.beginPath(); x.ellipse(8, -6, 8, 17, 0.25, 0, 7); x.fill(); x.fillStyle = '#f06c9b'; x.beginPath(); x.ellipse(0, -8, 9, 19, 0, 0, 7); x.fill(); x.strokeStyle = 'rgba(0,0,0,.12)'; x.stroke(); }
  else if (k === 3) { petals(14, 21, 12, 5, '#ffc42e'); petals(14, 18, 10, 4, '#f2a900', 0.22); dot(14, '#5a3a1e'); x.fillStyle = '#8a5a2a'; for (let i = 0; i < 8; i++) { x.beginPath(); x.arc(Math.cos(i) * 7, Math.sin(i * 1.7) * 7, 1.5, 0, 7); x.fill(); } }
  else { petals(8, 14, 13, 6, '#ffffff'); dot(6, '#ffd54a'); }
  return c.toDataURL();
}
const sel = [];
function buildPanels() {
  FLOWERS.forEach((f, k) => {
    const b = document.createElement('button'); b.dataset.k = k;
    const im = new Image(); im.src = icon(k); im.alt = ''; b.append(im, document.createTextNode(f.name));
    b.onclick = () => { const i = sel.indexOf(k); if (i >= 0) sel.splice(i, 1); else { sel.push(k); if (sel.length > 3) sel.shift(); } syncSel(); };
    $('#fgrid').append(b);
  });
  $('#fmsg').oninput = (e) => { $('#fcount').textContent = e.target.value.length + ' / 140'; };
  $('#fclose').onclick = closePanels; $('#bclose').onclick = closePanels;
  document.querySelectorAll('.sheet').forEach((s) => s.addEventListener('pointerdown', (e) => { if (e.target === s) closePanels(); }));
  $('#fsend').onclick = () => {
    if (!sel.length) return;
    if (!ws || ws.readyState !== 1 || !myId) { toast('Not connected to the garden yet. Please try again in a moment.'); return; }
    ws.send(JSON.stringify({ t: 'flower', k: sel.slice(), m: $('#fmsg').value }));
    sel.length = 0; syncSel(); $('#fmsg').value = ''; $('#fcount').textContent = '0 / 140'; closePanels();
  };
}
function syncSel() {
  document.querySelectorAll('#fgrid button').forEach((b) => b.classList.toggle('on', sel.includes(+b.dataset.k)));
  $('#fsend').disabled = !sel.length;
}
const closePanels = () => { $('#fpanel').hidden = true; $('#bpanel').hidden = true; };
const openFlowers = () => { if (state === 'play') { $('#bpanel').hidden = true; $('#fpanel').hidden = false; } };
function openBook() {
  const list = $('#blist'); list.replaceChildren();
  const msgs = [...groups.values()].filter((g) => g.m).sort((a, b) => b.t - a.t).slice(0, 120);
  if (!msgs.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'No messages yet. Be the first to leave a few words.'; list.append(p); }
  for (const g of msgs) {
    const d = document.createElement('div'); d.className = 'm';
    const p = document.createElement('p'); p.textContent = '“' + g.m + '”';
    const s = document.createElement('small'); s.textContent = `${g.n} left ${kname(g.ks)} · ${ago(g.t)}`;
    d.append(p, s); list.append(d);
  }
  $('#fpanel').hidden = true; $('#bpanel').hidden = false;
}
let cardT;
function showCard(rec) {
  const g = groups.get(rec.g) || { n: rec.n, m: rec.m, t: rec.t, ks: [rec.k] }, c = $('#card');
  c.replaceChildren();
  const b = document.createElement('b'); b.textContent = `${g.n} left ${kname(g.ks)}`; c.append(b);
  if (g.m) { const p = document.createElement('p'); p.textContent = '“' + g.m + '”'; c.append(p); }
  const s = document.createElement('small'); s.textContent = ago(g.t); c.append(s);
  c.hidden = false; clearTimeout(cardT); cardT = setTimeout(() => (c.hidden = true), 8000);
}

/* ---------- networking ---------- */
let ws = null, retry = 0, pingT = 0, joined = false, visitsN = 0, lastSend = { x: 0, z: 0, r: 0, m: 0 }, netT = 0;
function setCounts(o, v) { if (o != null) $('#online').textContent = o; if (v != null) $('#visits').textContent = v; }
function addRemote(p) {
  if (remotes.has(p.id)) return;
  const av = makeAvatar(p.n, p.c); av.g.position.set(p.x, 0, p.z); av.g.rotation.y = p.r; scene.add(av.g);
  remotes.set(p.id, { id: p.id, n: p.n, av, tx: p.x, tz: p.z, tr: p.r });
}
function dropRemote(id) {
  const r = remotes.get(id); if (!r) return;
  scene.remove(r.av.g); r.av.label.material.map.dispose(); r.av.label.material.dispose(); remotes.delete(id);
}
function connect() {
  if (!SERVER) { banner('The garden server isn’t connected, so you’re exploring alone.'); return; }
  let sock;
  try { sock = new WebSocket(SERVER); } catch { return; }
  ws = sock; joined = false;
  sock.onopen = () => {
    retry = 0; banner('');
    const seen = +store.get('m341.seen') || 0, fresh = Date.now() - seen > 12 * 3600 * 1000;
    if (fresh) store.set('m341.seen', Date.now());
    sock.send(JSON.stringify({ t: 'join', n: name, c: ci, v: fresh ? 1 : 0 }));
    clearInterval(pingT); pingT = setInterval(() => { if (sock.readyState === 1) sock.send('ping'); }, 30000);
  };
  sock.onmessage = (e) => { if (e.data === 'pong') return; let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
  sock.onclose = () => {
    clearInterval(pingT); joined = false; myId = null;
    [...remotes.keys()].forEach(dropRemote); setCounts(1);
    if (ws !== sock) return;
    banner('Reconnecting to the garden…');
    setTimeout(connect, Math.min(10000, 800 * 2 ** retry++));
  };
}
function handle(m) {
  switch (m.t) {
    case 'init':
      myId = m.id; joined = true; flowerStore.clear(); m.f.forEach((f) => flowerStore.set(f.s, f)); refreshFlowers();
      m.p.forEach(addRemote); setCounts(m.o, m.visits); lastSend = { x: 1e9, z: 0, r: 0, m: 0 }; break;
    case 'join': addRemote(m.p); setCounts(m.o); toast(`${m.p.n} entered the garden`); break;
    case 'leave': { const r = remotes.get(m.id); if (r) toast(`${r.n} left the garden`); dropRemote(m.id); setCounts(m.o); break; }
    case 'mvs': for (const [id, x, z, r] of m.p) { const p = remotes.get(id); if (p) { p.tx = x; p.tz = z; p.tr = r; } } break;
    case 'act': { const r = remotes.get(m.id); if (r && m.a === 'wave') doAct(r.av, 'wave'); break; }
    case 'flowers': {
      m.f.forEach((f) => flowerStore.set(f.s, f)); refreshFlowers();
      const mine = m.by === myId, who = mine ? 'You' : m.f[0].n;
      toast(`${who} left ${kname(m.f.map((f) => f.k))} for Nabila`, m.f[0].m);
      const a = mine ? me?.av : remotes.get(m.by)?.av; if (a) doAct(a, 'place');
      break;
    }
    case 'rm': flowerStore.delete(m.s); refreshFlowers(); break;
    case 'clear': flowerStore.clear(); refreshFlowers(); break;
    case 'err': toast(m.m); break;
    case 'full': banner('The garden is full right now. Please try again in a moment.'); break;
  }
}

/* ---------- input ---------- */
addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea')) { if (e.code === 'Escape') e.target.blur(); return; }
  if (e.code === 'Escape') { closePanels(); return; }
  keys[e.code] = true;
  if (state !== 'play') return;
  if (e.code === 'KeyE') wave();
  if (e.code === 'KeyF' && nearMemorial) openFlowers();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
function wave() { if (!me || me.av.act) return; doAct(me.av, 'wave'); if (ws && ws.readyState === 1 && joined) ws.send(JSON.stringify({ t: 'act', a: 'wave' })); }

const looks = new Map(); let pinch = 0;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
canvas.addEventListener('pointerdown', (e) => { if (state !== 'play') return; canvas.setPointerCapture(e.pointerId); looks.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() }); });
canvas.addEventListener('pointermove', (e) => {
  const l = looks.get(e.pointerId); if (!l) return;
  const dx = e.clientX - l.x, dy = e.clientY - l.y; l.x = e.clientX; l.y = e.clientY;
  if (looks.size === 2) { const [a, b] = [...looks.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) cam.tdist = clamp(cam.tdist * (pinch / d), 3.5, 14); pinch = d; return; }
  cam.tyaw -= dx * 0.006; cam.tpitch = clamp(cam.tpitch + dy * 0.005, 0.08, 1.25);
});
const endLook = (e) => {
  const l = looks.get(e.pointerId); if (!l) return;
  looks.delete(e.pointerId); if (looks.size < 2) pinch = 0;
  if (e.type === 'pointerup' && Math.hypot(e.clientX - l.sx, e.clientY - l.sy) < 8 && performance.now() - l.t < 400) tap(e.clientX, e.clientY);
};
canvas.addEventListener('pointerup', endLook); canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.tdist = clamp(cam.tdist + e.deltaY * 0.008, 3.5, 14); }, { passive: false });
function tap(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  if (!ray.ray.intersectPlane(plane, hit)) return;
  let best = null, bd = 0.8;
  for (const r of flowerStore.values()) { const d = Math.hypot(r.x - hit.x, r.z - hit.z); if (d < bd) { bd = d; best = r; } }
  if (best) showCard(best);
}
if (TOUCH) {
  const base = $('#stick'), knob = $('#knob'), R = 46; let pid = null;
  const move = (e) => {
    const b = base.getBoundingClientRect(); let dx = e.clientX - (b.left + b.width / 2), dy = e.clientY - (b.top + b.height / 2); const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = `translate(${dx}px,${dy}px)`; stick.x = dx / R; stick.y = dy / R;
  };
  base.addEventListener('pointerdown', (e) => { pid = e.pointerId; base.setPointerCapture(pid); move(e); });
  base.addEventListener('pointermove', (e) => { if (e.pointerId === pid) move(e); });
  const end = (e) => { if (e.pointerId !== pid) return; pid = null; stick.x = stick.y = 0; knob.style.transform = ''; };
  base.addEventListener('pointerup', end); base.addEventListener('pointercancel', end);
}

/* ---------- main loop ---------- */
let nearMemorial = false, t = 0, last = performance.now();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
function updateMe(dt) {
  let f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - stick.y;
  let r = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + stick.x;
  const mag = Math.hypot(f, r); if (mag > 1) { f /= mag; r /= mag; }
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), dx = -sy * f + cy * r, dz = -cy * f - sy * r;
  const sp = keys.ShiftLeft || keys.ShiftRight ? 7.5 : 4.6, px = me.x, pz = me.z;
  me.x += dx * sp * dt; me.z += dz * sp * dt; resolve(me);
  const speed = Math.hypot(me.x - px, me.z - pz) / Math.max(dt, 0.001);
  if (mag > 0.05) me.r = lerpAngle(me.r, Math.atan2(dx, dz), 1 - Math.exp(-14 * dt));
  me.av.g.position.set(me.x, 0, me.z); me.av.g.rotation.y = me.r; animAv(me.av, dt, speed);
  netT += dt;
  if (netT > 0.125 && ws && ws.readyState === 1 && joined) {
    const mv = speed > 0.3 ? 1 : 0;
    if (Math.hypot(me.x - lastSend.x, me.z - lastSend.z) > 0.02 || Math.abs(me.r - lastSend.r) > 0.05 || mv !== lastSend.m) {
      ws.send(JSON.stringify({ t: 'mv', x: +me.x.toFixed(2), z: +me.z.toFixed(2), r: +me.r.toFixed(2), m: mv }));
      lastSend = { x: me.x, z: me.z, r: me.r, m: mv }; netT = 0;
    }
  }
  const near = Math.hypot(me.x - ORIGIN.x, me.z - ORIGIN.z) < 11;
  if (near !== nearMemorial) { nearMemorial = near; $('#leave').hidden = !near; }
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
  let fx = 0, fz = 0;
  if (state === 'intro') {
    const a = Math.sin(t * 0.1) * 0.9;
    tmpA.set(Math.sin(a) * 15, 4.2 + Math.sin(t * 0.07) * 0.8, ARCH_ORBIT_Z + Math.cos(a) * 15); tmpB.set(0, 2.6, -9); fx = 0; fz = -4;
    const k = 1 - Math.exp(-3 * dt); camPos.lerp(tmpA, k); camLook.lerp(tmpB, k);
  } else {
    updateMe(dt);
    const k = 1 - Math.exp(-12 * dt);
    cam.yaw += (cam.tyaw - cam.yaw) * k; cam.pitch += (cam.tpitch - cam.pitch) * k; cam.dist += (cam.tdist - cam.dist) * k;
    tmpB.set(me.x, 1.5, me.z);
    tmpA.set(me.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, Math.max(0.5, 1.5 + Math.sin(cam.pitch) * cam.dist), me.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist);
    const k2 = 1 - Math.exp(-6 * dt); camPos.lerp(tmpA, k2); camLook.lerp(tmpB, k2);
    fx = me.x; fz = me.z;
  }
  camera.position.copy(camPos); camera.lookAt(camLook);
  for (const r of remotes.values()) {
    const g = r.av.g, k = 1 - Math.exp(-9 * dt), ox = g.position.x, oz = g.position.z;
    if (Math.hypot(r.tx - ox, r.tz - oz) > 8) { g.position.x = r.tx; g.position.z = r.tz; } else { g.position.x += (r.tx - ox) * k; g.position.z += (r.tz - oz) * k; }
    g.rotation.y = lerpAngle(g.rotation.y, r.tr, k);
    r.sp = (r.sp || 0) * 0.8 + (Math.hypot(g.position.x - ox, g.position.z - oz) / Math.max(dt, 0.001)) * 0.2;
    animAv(r.av, dt, r.sp);
  }
  updateWorld(dt, t, fx, fz);
  renderer.render(scene, camera);
}
const ARCH_ORBIT_Z = -4;

/* ---------- start ---------- */
function init() {
  buildPanels();
  const sw = $('#swatches'); ci = +store.get('m341.color') || Math.floor(Math.random() * 8);
  PALETTE.forEach((c, i) => {
    const b = document.createElement('button'); b.style.background = '#' + c.toString(16).padStart(6, '0'); b.setAttribute('aria-label', 'Colour ' + (i + 1));
    b.onclick = () => { ci = i; [...sw.children].forEach((x, j) => x.classList.toggle('on', j === i)); }; sw.append(b);
  });
  sw.children[ci].classList.add('on');
  const input = $('#name'); input.value = store.get('m341.name') || '';
  const enter = $('#enter'); enter.disabled = false; enter.textContent = 'Enter the garden';
  const go = () => {
    if (state === 'play') return;
    name = input.value.trim().replace(/\s+/g, ' ').slice(0, 16) || 'Visitor';
    store.set('m341.name', name); store.set('m341.color', ci);
    startMusic(); setMuted(isMuted());
    me = { x: 0, z: 19, r: Math.PI, av: makeAvatar(name, ci) }; me.av.g.position.set(me.x, 0, me.z); scene.add(me.av.g);
    cam.yaw = cam.tyaw = 0; state = 'play';
    $('#intro').classList.add('gone'); setTimeout(() => ($('#intro').hidden = true), 1300);
    $('#hud').hidden = false; $('#stick').hidden = !TOUCH; $('#hint').textContent = TOUCH ? 'Left stick to walk · drag to look · pinch to zoom' : 'WASD to walk · drag to look · scroll to zoom · E to wave · Shift to run';
    setTimeout(() => ($('#hint').style.opacity = 0), 14000);
    connect();
  };
  enter.onclick = go; input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const snd = $('#sound'); const syncSnd = () => (snd.textContent = isMuted() ? 'Sound off' : 'Sound on');
  snd.onclick = () => { setMuted(!isMuted()); startMusic(); syncSnd(); }; syncSnd();
  $('#book').onclick = openBook; $('#leave').onclick = openFlowers; $('#wave').onclick = wave;
  addEventListener('pagehide', () => { try { ws && ws.close(); } catch {} });
  requestAnimationFrame(frame);
}
init();
