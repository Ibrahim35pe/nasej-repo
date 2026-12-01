#!/usr/bin/env node
// NASEJ node v0.1 (prototype, NOT security reviewed). Zero dependencies, Node 20+.
// A node keeps signed name records and content-addressed file blobs, serves them over HTTP,
// and syncs with any other node or gateway that exposes /api/export and /api/blob/<sha256>.
// Anyone can run one on any host that runs Node (a VPS, a free host, a phone with Termux).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import { Readable } from "node:stream";
import { Buffer } from "node:buffer";
import process from "node:process";
const subtle = webcrypto.subtle;
const enc = new TextEncoder();

// ---------- rules (the same rules the gateways use) ----------
const LABEL = /^[a-z0-9][a-z0-9-]{2,29}$/;
const RESERVED = new Set(["www","admin","api","register","nasej","root","gateway","mail","ftp","ns","dns","registry","about","help","test"]);
const TYPES = ["SITE", "REDIRECT", "BUNDLE", "PACK"]; // PROXY is not accepted by nodes
const MAX_VALUE = 500000, YEAR = 365 * 86400, POW_PREFIX = "0000";
const PACK_MAX_FILES = 200, PACK_MAX_TOTAL = 5000000, PACK_MAX_FILE = 1400000;
const PACK_TYPES = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", svg: "image/svg+xml", xml: "application/xml; charset=utf-8", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", ico: "image/x-icon", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", mp3: "audio/mpeg", mp4: "video/mp4", webm: "video/webm", pdf: "application/pdf" };
const SANDBOX = { "content-security-policy": "sandbox allow-scripts allow-popups; default-src 'self' 'unsafe-inline' data: https:; form-action 'none'; base-uri 'self'", "x-robots-tag": "noindex" };

export function canon(o) {
  if (Array.isArray(o)) return "[" + o.map(canon).join(",") + "]";
  if (o && typeof o === "object") return "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + canon(o[k])).join(",") + "}";
  return JSON.stringify(o);
}
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const b64u = (s) => Uint8Array.from(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
export async function verify(pub, sig, msg) {
  try { const k = await subtle.importKey("raw", b64u(pub), { name: "Ed25519" }, false, ["verify"]); return await subtle.verify({ name: "Ed25519" }, k, b64u(sig), enc.encode(msg)); } catch { return false; }
}
const validKey = (k) => typeof k === "string" && k.length >= 40 && k.length <= 50 && /^[A-Za-z0-9_=-]+$/.test(k);
export const signedMsg = (r) => canon({ action: "register", label: r.label, owner: r.owner, type: r.type, vhash: r.vhash, ts: r.ts });
const metaMsg = (o) => canon({ action: "meta", label: o.label, owner: o.owner, type: o.type, vhash: o.vhash, meta: o.meta, ts: o.ts });
const transferMsg = (o) => canon({ action: "transfer", label: o.label, from: o.from, to: o.to, type: o.type, vhash: o.vhash, ts: o.ts });
function checkMeta(raw) {
  if (raw === null || raw === undefined || raw === "") return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const keys = Object.keys(raw); if (keys.length > 8) return null;
  const out = {};
  for (const k of keys) { const key = String(k).trim().toLowerCase(), v = raw[k]; if (!/^[a-z0-9_-]{1,32}$/.test(key) || typeof v !== "string" || v.length > 128) return null; if (v.trim()) out[key] = v.trim(); }
  return out;
}
export function parsePack(v) {
  let o; try { o = JSON.parse(v); } catch { return null; }
  if (!o || o.v !== 1 || !o.files || typeof o.files !== "object" || Array.isArray(o.files)) return null;
  const f = Object.entries(o.files); if (f.length < 1 || f.length > PACK_MAX_FILES || !o.files["index.html"]) return null;
  let total = 0;
  for (const [p, e] of f) {
    if (!/^[a-z0-9][a-z0-9._\/-]{0,99}$/.test(p) || p.includes("..") || p.includes("//") || !PACK_TYPES[p.split(".").pop()]) return null;
    if (!e || typeof e.h !== "string" || !/^[0-9a-f]{64}$/.test(e.h) || !Number.isInteger(e.s) || e.s < 1) return null;
    if (e.c !== undefined) { if (!Array.isArray(e.c) || e.c.length < 2 || e.c.length > 8 || !e.c.every((x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)) || e.s > PACK_MAX_TOTAL) return null; } else if (e.s > PACK_MAX_FILE) return null;
    total += e.s;
  }
  return total > PACK_MAX_TOTAL ? null : { files: o.files };
}
function parseBundle(v) {
  let o; try { o = JSON.parse(v); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const f = Object.entries(o); if (f.length < 1 || f.length > 20 || !("index.html" in o)) return null;
  for (const [p, c] of f) if (typeof c !== "string" || !/^[a-z0-9][a-z0-9._\/-]{0,59}$/.test(p) || p.includes("..") || p.includes("//") || !/\.(html|css|js|json|txt|svg)$/.test(p)) return null;
  return o;
}
function okTarget(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const h = u.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(h) || !h.includes(".") || h.endsWith(".") || /^[0-9.]+$/.test(h)) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet|onion|arpa)$/.test(h)) return null;
  return u;
}
const packHashes = (pk) => [...new Set(Object.values(pk.files).flatMap((e) => (e.c ? e.c : [e.h])))];

// ---------- record verification (a node never trusts a peer: it re-checks every signature) ----------
// Returns {ok, rec, handoffFrom} or {ok:false, why}. expires is derived (ts + 1 year), never taken from the peer.
export async function checkRecord(r, now = Math.floor(Date.now() / 1000)) {
  const bad = (why) => ({ ok: false, why });
  if (!r || typeof r !== "object") return bad("not an object");
  const label = String(r.label || "").toLowerCase();
  if (!LABEL.test(label) || RESERVED.has(label)) return bad("bad label");
  if (!TYPES.includes(r.type)) return bad("type not accepted");
  if (typeof r.value !== "string" || !r.value || enc.encode(r.value).length > MAX_VALUE) return bad("bad value");
  if (!validKey(r.owner) || typeof r.sig !== "string" || r.sig.length > 100) return bad("bad key");
  const ts = Number(r.ts); if (!Number.isInteger(ts) || ts > now + 600 || ts < 1600000000) return bad("bad ts");
  if (ts + YEAR < now) return bad("expired");
  const vhash = sha(enc.encode(r.value)); if (r.vhash !== vhash) return bad("vhash mismatch");
  if (r.type === "PACK" && !parsePack(r.value)) return bad("bad pack");
  if (r.type === "BUNDLE" && !parseBundle(r.value)) return bad("bad bundle");
  if (r.type === "REDIRECT" && !okTarget(r.value)) return bad("bad redirect");
  if (!(await verify(r.owner, r.sig, signedMsg({ label, owner: r.owner, type: r.type, vhash, ts })))) return bad("bad signature");
  let meta = "", metasig = "";
  if (r.meta) {
    let m; try { m = typeof r.meta === "string" ? JSON.parse(r.meta) : r.meta; } catch { return bad("bad meta"); }
    const clean = checkMeta(m); if (clean === null) return bad("bad meta");
    if (Object.keys(clean).length) {
      if (typeof r.metasig !== "string" || !(await verify(r.owner, r.metasig, metaMsg({ label, owner: r.owner, type: r.type, vhash, meta: clean, ts })))) return bad("bad meta signature");
      meta = canon(clean); metasig = r.metasig;
    }
  }
  let handoffFrom = null, tproof = null;
  if (r.tproof) {
    const t = typeof r.tproof === "string" ? (() => { try { return JSON.parse(r.tproof); } catch { return null; } })() : r.tproof;
    if (t && t.to === r.owner && validKey(t.from) && Number(t.ts) === ts && t.type === r.type && t.vhash === vhash && typeof t.sigFrom === "string" &&
        await verify(t.from, t.sigFrom, transferMsg({ label, from: t.from, to: r.owner, type: r.type, vhash, ts }))) {
      handoffFrom = t.from; tproof = { from: t.from, to: r.owner, type: r.type, vhash, ts, sigFrom: t.sigFrom };
    } // a bad hand-off proof is ignored, the record is then just a normal claim
  }
  return { ok: true, handoffFrom, rec: { label, owner: r.owner, type: r.type, value: r.value, vhash, ts, expires: ts + YEAR, sig: r.sig, meta, metasig, tproof } };
}

// ---------- conflict rule (deterministic, so every node converges to the same answer) ----------
// 1) same owner: newer ts wins. 2) a record carrying a valid hand-off FROM the local owner replaces it.
// 3) a local record that was handed off TO the incoming owner stays. 4) otherwise the earlier ts wins, tie: smaller owner key.
export function wins(incoming, handoffFrom, local) {
  if (!local) return true;
  if (incoming.owner === local.owner) return incoming.ts > local.ts;
  if (handoffFrom && handoffFrom === local.owner && incoming.ts > local.ts) return true;
  if (local.tproof && local.tproof.from === incoming.owner) return false;
  if (incoming.ts !== local.ts) return incoming.ts < local.ts;
  return incoming.owner < local.owner;
}

// ---------- storage: one JSON file + one file per blob ----------
export class Store {
  constructor(dir) { this.dir = dir; fs.mkdirSync(path.join(dir, "blobs"), { recursive: true }); this.f = path.join(dir, "names.json"); this.sf = path.join(dir, "state.json");
    this.names = fs.existsSync(this.f) ? JSON.parse(fs.readFileSync(this.f, "utf8")) : {}; this.state = fs.existsSync(this.sf) ? JSON.parse(fs.readFileSync(this.sf, "utf8")) : { cursors: {}, id: randomBytes(6).toString("hex") }; this.saveState(); }
  save() { const t = this.f + ".tmp"; fs.writeFileSync(t, JSON.stringify(this.names)); fs.renameSync(t, this.f); }
  saveState() { const t = this.sf + ".tmp"; fs.writeFileSync(t, JSON.stringify(this.state)); fs.renameSync(t, this.sf); }
  hasBlob(h) { return /^[0-9a-f]{64}$/.test(h) && fs.existsSync(path.join(this.dir, "blobs", h)); }
  getBlob(h) { return this.hasBlob(h) ? fs.readFileSync(path.join(this.dir, "blobs", h)) : null; }
  putBlob(h, buf) { if (sha(buf) !== h) return false; if (!this.hasBlob(h)) { const p = path.join(this.dir, "blobs", h); fs.writeFileSync(p + ".tmp", buf); fs.renameSync(p + ".tmp", p); } return true; }
  live(now) { return Object.values(this.names).filter((r) => r.expires >= now); }
  async offer(raw, now) { // verify, apply the conflict rule, store. Returns "added" | "updated" | "kept" | reason
    const c = await checkRecord(raw, now); if (!c.ok) return "rejected: " + c.why;
    const cur = this.names[c.rec.label];
    const localLive = cur && cur.expires >= now ? cur : null;
    if (!wins(c.rec, c.handoffFrom, localLive)) return "kept";
    this.names[c.rec.label] = c.rec; this.save(); return localLive ? "updated" : "added";
  }
  missingBlobs() { const out = []; for (const r of Object.values(this.names)) if (r.type === "PACK") { const pk = parsePack(r.value); if (pk) for (const h of packHashes(pk)) if (!this.hasBlob(h)) out.push(h); } return [...new Set(out)]; }
}

// ---------- sync ----------
async function getJson(url, ms = 15000) { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(url + " -> " + r.status); return r.json(); }
export async function syncPeer(store, peer, log = () => {}) {
  peer = peer.replace(/\/+$/, "");
  let cursor = store.state.cursors[peer] || "0:", total = { added: 0, updated: 0, kept: 0, rejected: 0 };
  for (let page = 0; page < 500; page++) {
    const d = await getJson(peer + "/api/export?after=" + encodeURIComponent(cursor) + "&limit=20");
    if (!d || d.v !== 1 || !Array.isArray(d.records)) throw new Error("not a NASEJ export");
    for (const r of d.records) { const res = await store.offer(r, Math.floor(Date.now() / 1000)); if (res.startsWith("rejected")) { total.rejected++; log("reject", r && r.label, res); } else total[res]++; }
    if (!d.next || d.next === cursor) break;
    cursor = d.next; store.state.cursors[peer] = cursor; store.saveState();
  }
  return total;
}
export async function fetchMissingBlobs(store, peers, log = () => {}) {
  let got = 0;
  for (const h of store.missingBlobs()) {
    for (const p of peers) { // failover: any peer that has the bytes will do, the hash proves them
      try { const r = await fetch(p.replace(/\/+$/, "") + "/api/blob/" + h, { signal: AbortSignal.timeout(20000) }); if (!r.ok) continue; const buf = Buffer.from(await r.arrayBuffer()); if (buf.length <= PACK_MAX_FILE && store.putBlob(h, buf)) { got++; break; } } catch {}
    }
  }
  return got;
}
export async function syncAll(store, peers, log = () => {}) {
  const res = {};
  for (const p of peers) { try { res[p] = await syncPeer(store, p, log); } catch (e) { res[p] = { error: String(e.message || e) }; } }
  const blobs = await fetchMissingBlobs(store, peers, log);
  store.state.lastSync = { at: Math.floor(Date.now() / 1000), res, blobs }; store.saveState();
  return store.state.lastSync;
}

// ---------- HTTP ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function makeServer(store, opts) {
  const peers = opts.peers || [];
  const hits = new Map();
  const limited = (ip, key, cap) => { const k = key + ip + Math.floor(Date.now() / 3600000); const n = (hits.get(k) || 0) + 1; hits.set(k, n); if (hits.size > 5000) hits.clear(); return n > cap; };
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,PUT,POST,OPTIONS", "access-control-allow-headers": "content-type" };
  const send = (res, code, body, headers = {}) => { res.writeHead(code, { ...headers }); res.end(body); };
  const json = (res, code, o) => send(res, code, JSON.stringify(o), { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS });
  const exportRow = (r) => ({ label: r.label, owner: r.owner, type: r.type, value: r.value, vhash: r.vhash, ts: r.ts, sig: r.sig, meta: r.meta || "", metasig: r.metasig || "", tproof: r.tproof || null });
  const readBody = (req, max) => new Promise((ok, no) => { const a = []; let n = 0; req.on("data", (c) => { n += c.length; if (n > max) { no(new Error("too large")); req.destroy(); } else a.push(c); }); req.on("end", () => ok(Buffer.concat(a))); req.on("error", no); });
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, "http://x"), now = Math.floor(Date.now() / 1000), ip = req.socket.remoteAddress || "";
      if (req.method === "OPTIONS") return send(res, 204, "", CORS);
      const p = u.pathname;
      if (p === "/health") return json(res, 200, { ok: true });
      if (p === "/api/node") return json(res, 200, { app: "nasej-node", version: "0.1", id: store.state.id, names: store.live(now).length, peers, registration: !opts.readOnly, lastSync: store.state.lastSync || null, publicUrl: opts.publicUrl || null });
      if (p === "/api/peers") return json(res, 200, { peers });
      if (p === "/api/names") return json(res, 200, { names: store.live(now).map((r) => r.label).sort() });
      if (p === "/api/export") {
        const after = String(u.searchParams.get("after") || "0:"), i = after.indexOf(":"), ats = Number(after.slice(0, i)) || 0, alab = after.slice(i + 1);
        const limit = Math.min(Math.max(Number(u.searchParams.get("limit")) || 20, 1), 50);
        const rows = store.live(now).filter((r) => r.ts > ats || (r.ts === ats && r.label > alab)).sort((a, b) => a.ts - b.ts || (a.label < b.label ? -1 : 1)).slice(0, limit + 1);
        const more = rows.length > limit, page = rows.slice(0, limit), last = page[page.length - 1];
        return json(res, 200, { v: 1, node: store.state.id, now, records: page.map(exportRow), next: more && last ? last.ts + ":" + last.label : null });
      }
      let m = p.match(/^\/api\/record\/([a-z0-9-]+)$/);
      if (m) { const r = store.names[m[1]]; return r && r.expires >= now ? json(res, 200, { v: 1, record: exportRow(r) }) : json(res, 404, { error: "not found" }); }
      m = p.match(/^\/api\/resolve\/([a-z0-9-]+)$/);
      if (m) { const r = store.names[m[1]]; if (!r || r.expires < now) return json(res, 404, { error: "not found" });
        return json(res, 200, { name: r.label + ".nasej", source: "node", owner: r.owner, type: r.type, vhash: r.vhash, meta: r.meta ? JSON.parse(r.meta) : {}, ...(r.type === "REDIRECT" ? { target: r.value } : {}), expires: r.expires }); }
      m = p.match(/^\/api\/blob\/([0-9a-f]{64})$/);
      if (m) {
        if (req.method === "PUT") {
          if (opts.readOnly) return json(res, 403, { ok: false, error: "read-only node" });
          if (limited(ip, "b", 200)) return json(res, 429, { ok: false, error: "too many uploads" });
          const buf = await readBody(req, PACK_MAX_FILE); if (buf.length < 1) return json(res, 400, { ok: false, error: "empty" });
          return store.putBlob(m[1], buf) ? json(res, 200, { ok: true, h: m[1] }) : json(res, 400, { ok: false, error: "hash does not match the bytes" });
        }
        const b = store.getBlob(m[1]); if (!b) return json(res, 404, { error: "unknown blob" });
        return send(res, 200, b, { "content-type": "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "public, max-age=31536000, immutable", ...CORS });
      }
      if (p === "/api/register" && req.method === "POST") {
        if (opts.readOnly) return json(res, 403, { ok: false, error: "this node is read-only" });
        if (limited(ip, "r", 20)) return json(res, 429, { ok: false, error: "too many attempts from your network" });
        let r; try { r = JSON.parse((await readBody(req, 2 * MAX_VALUE + 100000)).toString("utf8")); } catch { return json(res, 400, { ok: false, error: "bad json" }); }
        if (!r || typeof r !== "object") return json(res, 400, { ok: false, error: "bad json" });
        const ts = Number(r.ts); if (!Number.isInteger(ts) || Math.abs(ts - now) > 600) return json(res, 400, { ok: false, error: "clock off, retry" });
        const label = String(r.label || "").toLowerCase();
        const msg = signedMsg({ label, owner: r.owner, type: r.type, vhash: sha(enc.encode(String(r.value || ""))), ts });
        if (!/^[0-9]{1,12}$/.test(String(r.nonce)) || !sha(enc.encode(msg + "|" + r.nonce)).startsWith(POW_PREFIX)) return json(res, 400, { ok: false, error: "proof of work missing" });
        r = { ...r, label, vhash: sha(enc.encode(String(r.value || ""))) }; delete r.nonce; const c = await checkRecord(r, now); if (!c.ok) return json(res, 400, { ok: false, error: c.why });
        if (c.rec.type === "PACK") { const pk = parsePack(c.rec.value); const miss = packHashes(pk).filter((h) => !store.hasBlob(h)).length; if (miss) return json(res, 400, { ok: false, error: miss + " files not uploaded yet (PUT /api/blob/<sha256>)", missing: miss }); }
        const cur = store.names[label]; if (cur && cur.expires >= now && cur.owner !== c.rec.owner) return json(res, 409, { ok: false, error: "name is taken" });
        const out = await store.offer(r, now); if (out === "kept") return json(res, 409, { ok: false, error: "old request" });
        return json(res, 200, { ok: true, label, url: "/n/" + label + "/", result: out });
      }
      m = p.match(/^\/n\/([a-z0-9-]+)(\/.*)?$/);
      if (m) {
        const r = store.names[m[1]]; if (!r || r.expires < now) return send(res, 404, "<h1>404</h1><p>Name not found on this node.</p>", { "content-type": "text/html; charset=utf-8", ...SANDBOX });
        const sub = m[2] || "/"; if (!m[2]) return send(res, 302, "", { location: "/n/" + m[1] + "/" });
        if (r.type === "REDIRECT") return send(res, 200, "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>" + esc(r.label) + ".nasej</title><body style='font-family:sans-serif;padding:24px'><h2>" + esc(r.label) + ".nasej</h2><p>This name points to an external site that Nasej does not review.</p><p><a rel='noopener noreferrer nofollow' href='" + esc(r.value) + "'>" + esc(r.value) + "</a></p>", { "content-type": "text/html; charset=utf-8", ...SANDBOX });
        if (r.type === "SITE") return send(res, 200, r.value, { "content-type": "text/html; charset=utf-8", ...SANDBOX, "access-control-allow-origin": "*" });
        let key = sub.slice(1); if (key === "" || key.endsWith("/")) key += "index.html";
        if (r.type === "BUNDLE") { const b = parseBundle(r.value); const k = b[key] !== undefined ? key : null; if (!k) return send(res, 404, "404", { ...SANDBOX }); return send(res, 200, b[k], { "content-type": PACK_TYPES[k.split(".").pop()], "x-content-type-options": "nosniff", ...SANDBOX, "access-control-allow-origin": "*" }); }
        const pk = parsePack(r.value); const e = pk && (pk.files[key] || pk.files[key.replace(/\/?$/, "/index.html")]); if (!e) return send(res, 404, "404", { ...SANDBOX });
        const ext = (pk.files[key] ? key : key.replace(/\/?$/, "/index.html")).split(".").pop();
        const parts = (e.c || [e.h]).map((h) => store.getBlob(h)); if (parts.some((x) => !x)) return send(res, 404, "file not synced yet", { ...SANDBOX });
        return send(res, 200, Buffer.concat(parts), { "content-type": PACK_TYPES[ext], "x-content-type-options": "nosniff", etag: '"' + e.h + '"', ...SANDBOX, "access-control-allow-origin": "*" });
      }
      if (p === "/") { const names = store.live(now).map((r) => r.label).sort();
        return send(res, 200, "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>NASEJ node</title><body style='font-family:sans-serif;max-width:640px;margin:24px auto;padding:0 14px'><h1>NASEJ node</h1><p>An independent node. " + names.length + " names. Not security reviewed.</p><ul>" + names.map((n) => "<li><a href='/n/" + esc(n) + "/'>" + esc(n) + ".nasej</a></li>").join("") + "</ul><p>API: /api/node /api/export /api/names /api/resolve/&lt;name&gt;</p>", { "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY" }); }
      return json(res, 404, { error: "not found" });
    } catch (e) { try { json(res, 500, { error: "server error" }); } catch {} }
  });
}

// ---------- serverless adapter ----------
// For hosts that run a fetch handler instead of a long-lived server (Val Town, Deno Deploy, Vercel, Netlify...):
//   import { makeFetchHandler } from "<this file>"; export default makeFetchHandler({ peers: [...] });
// Data lives in /tmp and is rebuilt from the peers after a cold start (names are re-verified, files re-fetched by hash).
export function makeFetchHandler(o = {}) {
  const opts = { peers: o.peers || ["https://nasej.pages.dev", "https://nasej-net-gw.pages.dev"], readOnly: o.readOnly !== false, publicUrl: o.publicUrl || "" };
  let store = null, listener = null, lastSync = 0, running = null;
  const ensure = async () => {
    if (!store) { store = new Store(o.data || "/tmp/nasej-data"); listener = makeServer(store, opts).listeners("request")[0]; }
    const now = Date.now();
    if (!running && (!lastSync || now - lastSync > 300000)) { const first = !lastSync; lastSync = now; running = syncAll(store, opts.peers).catch(() => {}).finally(() => { running = null; }); if (first) await Promise.race([running, new Promise((r) => setTimeout(r, 9000))]); }
  };
  return async (request) => {
    await ensure();
    const u = new URL(request.url), body = Buffer.from(await request.arrayBuffer());
    const req = Readable.from(body.length ? [body] : []);
    req.url = u.pathname + u.search; req.method = request.method; req.headers = Object.fromEntries(request.headers);
    req.socket = { remoteAddress: (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "x" };
    return new Promise((resolve) => {
      let code = 200, h = {};
      const res = { writeHead(c, hh) { code = c; h = hh || {}; }, end(b) { resolve(new Response(code === 204 || code === 304 ? null : b, { status: code, headers: h })); }, setHeader(k, v) { h[k] = v; } };
      listener(req, res);
    });
  };
}

// ---------- CLI ----------
if (typeof Deno === "undefined" && (import.meta.url === "file://" + process.argv[1] || process.argv[1]?.endsWith("nasej-node.mjs"))) {
  const a = process.argv.slice(2), opt = { peers: [], port: Number(process.env.PORT) || 8787, data: process.env.NASEJ_DATA || "./data", interval: 300, readOnly: false, once: false, publicUrl: process.env.NASEJ_PUBLIC_URL || "" };
  for (let i = 0; i < a.length; i++) { const k = a[i]; if (k === "--peer") opt.peers.push(a[++i]); else if (k === "--port") opt.port = Number(a[++i]); else if (k === "--data") opt.data = a[++i]; else if (k === "--interval") opt.interval = Number(a[++i]); else if (k === "--read-only") opt.readOnly = true; else if (k === "--once") opt.once = true; else if (k === "--public-url") opt.publicUrl = a[++i]; }
  if (process.env.NASEJ_PEERS) opt.peers.push(...process.env.NASEJ_PEERS.split(",").map((s) => s.trim()).filter(Boolean));
  const store = new Store(opt.data), log = (...x) => console.log(new Date().toISOString(), ...x);
  const tick = async () => { if (!opt.peers.length) return; const r = await syncAll(store, opt.peers, log); log("sync", JSON.stringify(r)); };
  if (opt.once) { await tick(); process.exit(0); }
  makeServer(store, opt).listen(opt.port, () => log("nasej-node on :" + opt.port, "id", store.state.id, "peers", opt.peers.length));
  tick().catch((e) => log("sync error", e.message)); setInterval(() => tick().catch((e) => log("sync error", e.message)), Math.max(60, opt.interval) * 1000);
}
