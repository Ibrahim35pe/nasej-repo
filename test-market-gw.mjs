// Local only (ports 9420-9421, 9429). Market sync between a gateway and a node, offers with retry.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http"; import { createHash, webcrypto } from "node:crypto"; import { DatabaseSync } from "node:sqlite";
import { Store, makeServer, signedMsg, canon, flushOfferOutbox } from "./nasej-node.mjs";
const worker = (await import(process.argv[2] || "/downloads/pagesdir5/pack/wpack6_new.js")).default;
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; }; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sq = new DatabaseSync(":memory:");
const DB = { exec: async (q) => { sq.exec(q); }, prepare: (q) => { let args = []; const st = { bind: (...a) => { args = a; return st; }, run: async () => { const r = sq.prepare(q).run(...args); return { meta: { changes: Number(r.changes) }, success: true }; }, first: async () => sq.prepare(q).get(...args) || null, all: async () => ({ results: sq.prepare(q).all(...args) }) }; return st; } };
const env = { DB, SEQ_URL: "" }; const ctx = { waitUntil: (p) => p.catch(() => {}) };
const gw = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks); const r = await worker.fetch(new Request("http://127.0.0.1:9410" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }), env, ctx); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); }).listen(9410);const G = "http://127.0.0.1:9410", NU = "http://127.0.0.1:9411", DEAD = "http://127.0.0.1:9429";
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "mg"))); const peers = [G, DEAD]; const opts = { peers, publicUrl: NU, readOnly: false }; const srv = makeServer(store, opts); srv.listen(9411, "127.0.0.1");
await fetch(G + "/api/peers"); sq.prepare("INSERT OR REPLACE INTO nodes (url, ts) VALUES (?, ?)").run(NU, Math.floor(Date.now() / 1000));
const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const pub = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
const kp2 = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const pub2 = b64u(await webcrypto.subtle.exportKey("raw", kp2.publicKey));
const sg = async (m, k = kp) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.privateKey, te.encode(m))); const pow = (m) => { let n = 0; while (!sha(m + "|" + n).startsWith("0000")) n++; return String(n); };
const post = async (u, p, o) => { const r = await fetch(u + p, { method: "POST", body: JSON.stringify(o) }); return { code: r.status, j: await r.json().catch(() => ({})) }; };
const now = () => Math.floor(Date.now() / 1000);
const reg = async (u, label) => { const value = "<h1>" + label + "</h1>", ts = now(), msg = signedMsg({ label, owner: pub, type: "SITE", vhash: sha(value), ts }); return post(u, "/api/register", { label, type: "SITE", value, owner: pub, ts, nonce: pow(msg), sig: await sg(msg) }); };
const list = async (u, label, del = false, price = "10 EGP", ts = now(), key = kp, owner = pub) => { const lm = canon({ action: del ? "delist" : "list", label, owner, price: del ? "" : price, contact: del ? "" : "wa", ts }); const b = { label, owner, ts, nonce: pow(lm), sig: await sg(lm, key) }; if (del) b.delist = true; else { b.price = price; b.contact = "wa"; } return post(u, "/api/list", b); };
const inbox = async (u, clear = false, read = false) => { const ts = now(); return post(u, "/api/inbox", { owner: pub, ts, read, clear, sig: await sg(canon({ action: "inbox", owner: pub, read, clear, ts })) }); };
const gl = async () => (await (await fetch(G + "/api/listings")).json()).listings.map((l) => l.label);
let r = await reg(G, "mg-one"); ok(r.code === 200, "name registered on the gateway"); await wait(2500); ok(!!store.names["mg-one"], "the node has the name");
// 1 gateway listing reaches the node
r = await list(G, "mg-one"); ok(r.code === 200, "listed on the gateway"); await wait(2500);
ok(!!(store.state.market && store.state.market.listings["mg-one"]), "the node got the gateway listing (gateway market export works)");
{ const e = await (await fetch(G + "/api/market/export")).json(); ok(e.v === 1 && e.listings.length === 1 && e.listings[0].nonce && e.listings[0].owner === pub, "gateway export carries the signed listing with its proof"); }
// 2 node listing reaches the gateway
r = await reg(NU, "mg-two"); ok(r.code === 200, "name registered on the node"); await wait(800);
r = await list(NU, "mg-two"); ok(r.code === 200, "listed on the node"); await wait(1500);
ok((await gl()).includes("mg-two"), "the gateway shows the node listing (gateway market ingest works)");
// 3 delist on the node removes it on the gateway
r = await list(NU, "mg-two", true, "", now() + 2); ok(r.code === 200, "delisted on the node"); await wait(1500);
ok(!(await gl()).includes("mg-two"), "the gateway dropped it");
r = await list(G, "mg-two", false, "5 EGP", now() - 1); ok(r.code === 403, "an older listing can not bring it back (" + r.code + ")");
// 4 forged or wrong-owner ingest refused by the gateway
{ const ts = now(), lm = canon({ action: "list", label: "mg-one", owner: pub2, price: "1", contact: "x", ts }); r = await post(G, "/api/market/ingest", { label: "mg-one", owner: pub2, price: "1", contact: "x", ts, nonce: pow(lm), sig: await sg(lm, kp2) }); ok(r.code === 400, "a stranger can not list a name he does not own (" + r.code + ")"); }
{ const ts = now(), lm = canon({ action: "list", label: "mg-one", owner: pub, price: "1", contact: "x", ts }); r = await post(G, "/api/market/ingest", { label: "mg-one", owner: pub, price: "1", contact: "x", ts, nonce: pow(lm), sig: await sg(lm, kp2) }); ok(r.code === 400, "a bad signature is refused (" + r.code + ")"); }
{ r = await post(G, "/api/market/ingest", { label: "mg-one", owner: pub, price: "1", contact: "x", ts: now(), nonce: "1", sig: "x" }); ok(r.code === 400, "no proof of work is refused"); }
// 5 gateway offer reaches the node inbox
r = await post(G, "/api/interest", { label: "mg-one", contact: "buyer@x", msg: "hi" }); ok(r.code === 200, "offer sent on the gateway"); await wait(2500);
r = await inbox(NU); ok(r.j.offers && r.j.offers.length === 1 && r.j.offers[0].contact === "buyer@x", "the owner sees it on the node");
r = await inbox(G); ok(r.j.offers && r.j.offers.length === 1, "and on the gateway (exactly one each)");
// 6 node offer: dead host gets it later (retry queue), gateway gets it at once
r = await list(NU, "mg-two", false, "7 EGP"); ok(r.code === 200, "listed again on the node"); await wait(1500);
r = await post(NU, "/api/interest", { label: "mg-two", contact: "b2@x", msg: "yo" }); ok(r.code === 200, "offer sent on the node"); await wait(1500);
ok(Object.keys(store.state.offerOutbox || {}).length >= 1, "the dead host is in the retry queue");
r = await inbox(G); ok(r.j.offers.some((o) => o.contact === "b2@x"), "the gateway got the node offer at once");
const got = []; const dead = http.createServer(async (rq, rs) => { const c = []; for await (const x of rq) c.push(x); got.push(JSON.parse(Buffer.concat(c).toString())); rs.writeHead(200); rs.end('{"ok":true}'); }).listen(9429);
await flushOfferOutbox(store); ok(got.length === 1 && got[0].contact === "b2@x" && /^[0-9a-f]{8,32}$/.test(got[0].uid), "the retry delivered the offer when the host came back, with its offer id");
ok(Object.keys(store.state.offerOutbox || {}).length === 0, "the queue is empty after delivery"); dead.close();
// 7 cleared offers do not come back, a repeat does not double
{ const uid = (await inbox(NU)).j.offers[0].uid; const before = (await inbox(NU)).j.offers.length; await post(NU, "/api/interest?relay=1", { label: "mg-one", contact: "buyer@x", msg: "hi", uid }); ok((await inbox(NU)).j.offers.length === before, "a repeat of the same offer id adds nothing");
  await inbox(NU, true); r = await post(NU, "/api/interest?relay=1", { label: "mg-one", contact: "buyer@x", msg: "hi", uid }); ok((await inbox(NU)).j.offers.length === 0, "a cleared offer does not come back on the node");
  const gu = (await inbox(G)).j.offers; await inbox(G, true); await post(G, "/api/interest?relay=1", { label: "mg-two", contact: "b2@x", msg: "yo", uid: got[0].uid }); ok((await inbox(G)).j.offers.length === 0, "a cleared offer does not come back on the gateway"); }
srv.close(); gw.close(); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
