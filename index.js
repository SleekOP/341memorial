import { DurableObject } from 'cloudflare:workers';

const MAX_SLOTS = 600;     // flowers kept; the oldest are gently replaced
const MAX_PLAYERS = 60;
const ORIGIN = { x: 0, z: -8 };
const WORLD = 34;

/* ---------- moderation ---------- */
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i', '+': 't' };
const STRONG = ['fuck', 'shit', 'cunt', 'nigg', 'fagg', 'bitch', 'whore', 'asshole', 'pussy', 'dickhead', 'cocksuck', 'wank', 'slut', 'retard', 'killyourself', 'killurself', 'motherf'];
const WORDS = new Set(['ass', 'dick', 'cock', 'sex', 'porn', 'rape', 'kys', 'nazi', 'tits', 'boobs', 'penis', 'vagina', 'fag', 'cum', 'hoe', 'thot']);
export function bad(s) {
  const n = s.toLowerCase().replace(/[013457@$!+]/g, (c) => LEET[c]);
  if (n.split(/[^a-z]+/).some((w) => WORDS.has(w))) return true;
  const sq = n.replace(/[^a-z]/g, '');
  return STRONG.some((w) => sq.includes(w));
}
export function cleanText(s, max) {
  return String(s ?? '').normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060\ufeff<>`\\]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}
export function cleanName(raw) {
  let t = cleanText(raw, 16).replace(/[^\p{L}\p{N} ._'-]/gu, '').trim();
  if (t.length < 2 || bad(t) || /https?|www|\.(com|net|org|io)/i.test(t)) t = 'Visitor' + (100 + Math.floor(Math.random() * 900));
  return t;
}
export function cleanMessage(raw) {
  const t = cleanText(raw, 140);
  if (!t) return { text: '' };
  if (/(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|xyz|ru|me|ly|co|app|dev|tv|info|biz)\b)/i.test(t) || /\d[\d\s().-]{7,}\d/.test(t) || bad(t))
    return { err: 'Please keep messages kind: no links, contact details or harsh words.' };
  if (/(.)\1{7,}/.test(t) || /\b(\w+)(\s+\1){3,}\b/i.test(t)) return { err: 'That looks like spam. Please write it in your own words.' };
  return { text: t };
}

/* ---------- flower placement (slot -> position in the memorial bed) ---------- */
const fract = (x) => x - Math.floor(x);
const hash = (id, n) => fract(Math.sin(id * 12.9898 + n * 78.233) * 43758.5453);
export function slotPos(s, id) {
  const th = (fract(s * 0.6180339887) - 0.5) * 2.8;
  const r = 2.6 + 0.4 * Math.sqrt(s) + (hash(id, 1) - 0.5) * 0.25;
  let x = ORIGIN.x + Math.sin(th) * r;
  const z = ORIGIN.z + Math.cos(th) * r + (hash(id, 2) - 0.5) * 0.2;
  if (Math.abs(x) < 1) x = x < 0 ? -1 : 1;
  return [+x.toFixed(2), +z.toFixed(2)];
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pub = (a) => ({ id: a.id, n: a.n, c: a.c, x: a.x, z: a.z, r: a.r });
const key = (s) => 'f:' + String(s).padStart(3, '0');

/* ---------- Worker entry ---------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const stub = env.GARDEN.get(env.GARDEN.idFromName('main'));
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket connection', { status: 426 });
      const allow = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim());
      if (!allow.includes('*') && !allow.includes(request.headers.get('Origin') || '')) return new Response('Forbidden', { status: 403 });
      const headers = new Headers(request.headers);
      headers.set('x-ip', request.headers.get('CF-Connecting-IP') || '');
      return stub.fetch(new Request(request, { headers }));
    }
    if (url.pathname.startsWith('/admin')) return stub.fetch(request);
    return new Response('Memorial 341 garden server is running.', { headers: { 'content-type': 'text/plain' } });
  },
};

/* ---------- Durable Object: the one shared garden ---------- */
export class Garden extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.flowers = new Map();
    this.next = 0;
    this.visits = 0;
    this.pending = new Map();
    this.timer = null;
    this.recent = new Map();
    ctx.blockConcurrencyWhile(async () => {
      for (const [, v] of await ctx.storage.list({ prefix: 'f:' })) this.flowers.set(v.s, v);
      this.next = (await ctx.storage.get('next')) || 0;
      this.visits = (await ctx.storage.get('visits')) || 0;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/admin')) return this.admin(request, url);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: crypto.randomUUID().slice(0, 8), ip: request.headers.get('x-ip') || '', j: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }

  joined() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) { const a = ws.deserializeAttachment(); if (a && a.j) out.push([ws, a]); }
    return out;
  }
  send(ws, o) { try { ws.send(JSON.stringify(o)); } catch {} }
  broadcast(o, except) {
    const s = JSON.stringify(o);
    for (const [ws] of this.joined()) if (ws !== except) { try { ws.send(s); } catch {} }
  }
  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const p = [...this.pending.values()];
      this.pending.clear();
      if (p.length) this.broadcast({ t: 'mvs', p });
    }, 110);
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 1500) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const a = ws.deserializeAttachment() || {};
    const now = Date.now();

    if (m.t === 'join') {
      if (a.j) return;
      if (this.joined().length >= MAX_PLAYERS) { this.send(ws, { t: 'full' }); ws.close(1013, 'full'); return; }
      a.n = cleanName(m.n);
      a.c = (((m.c | 0) % 8) + 8) % 8;
      a.x = 0; a.z = 19; a.r = Math.PI; a.j = 1;
      ws.serializeAttachment(a);
      if (m.v) { this.visits++; await this.ctx.storage.put('visits', this.visits); }
      const others = this.joined().filter(([w]) => w !== ws).map(([, p]) => pub(p));
      const o = others.length + 1;
      this.send(ws, { t: 'init', id: a.id, p: others, f: [...this.flowers.values()], visits: this.visits, o });
      this.broadcast({ t: 'join', p: pub(a), o }, ws);
      return;
    }
    if (!a.j) return;

    if (m.t === 'mv') {
      if (now - (a.lm || 0) < 60) return;
      let x = num(m.x), z = num(m.z), r = num(m.r);
      if (x === null || z === null || r === null) return;
      x = Math.max(-WORLD - 2, Math.min(WORLD + 2, x));
      z = Math.max(-WORLD - 2, Math.min(WORLD + 2, z));
      a.x = x; a.z = z; a.r = r; a.lm = now;
      ws.serializeAttachment(a);
      this.pending.set(a.id, [a.id, +x.toFixed(2), +z.toFixed(2), +r.toFixed(2), m.m ? 1 : 0]);
      this.schedule();
    } else if (m.t === 'act') {
      if (m.a === 'wave' && now - (a.la || 0) > 1500) { a.la = now; ws.serializeAttachment(a); this.broadcast({ t: 'act', id: a.id, a: 'wave' }, ws); }
    } else if (m.t === 'flower') {
      await this.place(ws, a, m, now);
    }
  }

  async place(ws, a, m, now) {
    const ks = Array.isArray(m.k) ? [...new Set(m.k.map((v) => v | 0))].filter((v) => v >= 0 && v < 5).slice(0, 3) : [];
    if (!ks.length) return;
    const who = a.ip || a.id;
    const prev = this.recent.get(who);
    if (prev && now - prev.t < 12000) return this.send(ws, { t: 'err', m: 'Please wait a few seconds before leaving more flowers.' });
    let msg = '';
    if (m.m) {
      const r = cleanMessage(m.m);
      if (r.err) return this.send(ws, { t: 'err', m: r.err });
      msg = r.text;
      if (msg && prev && prev.m === msg && now - prev.t < 300000) return this.send(ws, { t: 'err', m: 'You already left that message.' });
    }
    this.recent.set(who, { t: now, m: msg });
    if (this.recent.size > 400) this.recent.delete(this.recent.keys().next().value);

    const g = this.next, recs = [], puts = {};
    ks.forEach((k, i) => {
      const id = this.next++, s = id % MAX_SLOTS;
      const [x, z] = slotPos(s, id);
      const rec = { i: id, s, k, x, z, n: a.n, m: i === 0 ? msg : '', t: now, g };
      this.flowers.set(s, rec); puts[key(s)] = rec; recs.push(rec);
    });
    puts.next = this.next;
    await this.ctx.storage.put(puts);
    this.broadcast({ t: 'flowers', f: recs, by: a.id });
  }

  gone(ws) {
    try {
      const a = ws.deserializeAttachment();
      if (a && a.j) {
        a.j = 0; ws.serializeAttachment(a);
        this.pending.delete(a.id);
        this.broadcast({ t: 'leave', id: a.id, o: this.joined().length });
      }
    } catch {}
  }
  async webSocketClose(ws) { this.gone(ws); try { ws.close(1000, 'bye'); } catch {} }
  async webSocketError(ws) { this.gone(ws); }

  /* Optional owner tools (need the ADMIN_KEY secret). */
  async admin(request, url) {
    const k = this.env.ADMIN_KEY;
    if (!k || request.headers.get('Authorization') !== 'Bearer ' + k) return new Response('Not found', { status: 404 });
    if (url.pathname === '/admin/list') return Response.json([...this.flowers.values()].sort((x, y) => y.i - x.i));
    if (url.pathname === '/admin/remove') {
      const slots = (url.searchParams.get('slot') || '').split(',').map(Number).filter((s) => this.flowers.has(s));
      for (const s of slots) { this.flowers.delete(s); await this.ctx.storage.delete(key(s)); this.broadcast({ t: 'rm', s }); }
      return Response.json({ removed: slots });
    }
    if (url.pathname === '/admin/clear') {
      await this.ctx.storage.deleteAll();
      this.flowers.clear(); this.next = 0;
      await this.ctx.storage.put('visits', this.visits);
      this.broadcast({ t: 'clear' });
      return Response.json({ cleared: true });
    }
    return new Response('Not found', { status: 404 });
  }
}
