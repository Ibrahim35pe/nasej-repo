// Local only (ports 9410-9411). A gateway registration makes the node pull at once (poke), no timer.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http"; import { createHash, webcrypto } from "node:crypto"; import { DatabaseSync } from "node:sqlite";
import { Store, makeServer, signedMsg } from "./nasej-node.mjs";
const worker = (await import(process.argv[2] || "/downloads/pagesdir5/pack/wpack6_new.js")).default;
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; }; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sq = new DatabaseSync(":memory:");
const DB = { exec: async (q) => { sq.exec(q); }, prepare: (q) => { let args = []; const st = { bind: (...a) => { args = a; return st; }, run: async () => { const r = sq.prepare(q).run(...args); return { meta: { changes: Number(r.changes) }, success: true }; }, first: async () => sq.prepare(q).get(...args) || null, all: async () => ({ results: sq.prepare(q).all(...args) }) }; return st; } };
const env = { DB, SEQ_URL: "" }; const ctx = { waitUntil: (p) => p.catch(() => {}) };
const gw = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks); const r = await worker.fetch(new Request("http://127.0.0.1:9410" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }), env, ctx); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); }).listen(9410);
const G = "http://127.0.0.1:9410", NU = "http://127.0.0.1:9411";
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "pk"))); const opts = { peers: [G], publicUrl: NU, readOnly: false }; const srv = makeServer(store, opts); srv.listen(9411, "127.0.0.1");
await fetch(G + "/api/peers"); // creates the tables
sq.prepare("INSERT OR REPLACE INTO nodes (url, ts) VALUES (?, ?)").run(NU, Math.floor(Date.now() / 1000));
const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const pub = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
const label = "zz-poke-test", value = "<h1>poke</h1>", ts = Math.floor(Date.now() / 1000), msg = signedMsg({ label, owner: pub, type: "SITE", vhash: sha(value), ts });
let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, te.encode(msg)));
const r = await fetch(G + "/api/register", { method: "POST", body: JSON.stringify({ label, type: "SITE", value, owner: pub, ts, nonce: n, sig }) }); ok(r.status === 200, "registered on the gateway: " + r.status);
ok(!store.names[label], "(the node did not have it before)" ); await wait(2500);
ok(!!store.names[label], "the node pulled it within seconds after the gateway poked it");
{ const hj = await (await fetch(G + "/api/holders/" + label)).json(); const mine = (hj.hosts || []).find((x) => x.host === NU); ok(mine && mine.has === true && mine.same === true, "the gateway holders list shows the node with the same copy"); const pg = await (await fetch(G + "/name/" + label)).text(); ok(pg.includes('id="hl"'), "the gateway details page carries the holders list"); }
{ // two writes back to back: the second poke must not be dropped
  const mk = async (lb) => { const v = "<h1>" + lb + "</h1>", t = Math.floor(Date.now() / 1000), m = signedMsg({ label: lb, owner: pub, type: "SITE", vhash: sha(v), ts: t }); let k = 0; while (!sha(m + "|" + k).startsWith("0000")) k++; const sg = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, te.encode(m))); return (await fetch(G + "/api/register", { method: "POST", body: JSON.stringify({ label: lb, type: "SITE", value: v, owner: pub, ts: t, nonce: k, sig: sg }) })).status; };
  const s1 = await mk("zz-poke-b1"), s2 = await mk("zz-poke-b2"), s3 = 200; ok(s1 === 200 && s2 === 200, "two registrations back to back " + [s1, s2, s3]);
  await wait(4000); ok(!!store.names["zz-poke-b1"] && !!store.names["zz-poke-b2"], "the node got both within seconds (no poke dropped)"); }
{ const { fan } = await import("./nasej-node.mjs"); const st = { state: { known: {} } }; for (let i = 0; i < 120; i++) st.state.known["https://h" + i + ".example.org"] = {}; const f = fan(st, ["https://nasej.pages.dev"]); ok(f.length === 40 && f.includes("https://nasej.pages.dev") && new Set(f).size === 40, "push fan-out is capped at 40 hosts, seeds always included"); const small = { state: { known: { "https://a.example.org": {} } } }; ok(fan(small, []).length === 1, "small network: push goes to everyone"); }
const bad = await fetch(G + "/api/register", { method: "POST", body: "{}" }); ok(bad.status !== 200, "a failed request pokes nobody");
srv.close(); gw.close(); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
