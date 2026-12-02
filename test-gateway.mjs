// Local gateway (the real worker code on a sqlite stand-in for D1) + two nodes.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http"; import { createHash, webcrypto } from "node:crypto"; import { DatabaseSync } from "node:sqlite";
import { Store, makeServer, signedMsg, canon, syncAll, syncLedger } from "./nasej-node.mjs";
const worker = (await import(process.argv[2] || "/downloads/pagesdir5/pack/wpack6_new.js")).default;
const sq = new DatabaseSync(":memory:");
const DB = { exec: async (q) => { sq.exec(q); }, prepare: (q) => { let args = []; const st = { bind: (...a) => { args = a; return st; }, run: async () => { const r = sq.prepare(q).run(...args); return { meta: { changes: Number(r.changes) }, success: true }; }, first: async () => sq.prepare(q).get(...args) || null, all: async () => ({ results: sq.prepare(q).all(...args) }) }; return st; } };
const env = { DB, SEQ_URL: "" };
const gw = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks); const r = await worker.fetch(new Request("http://127.0.0.1:9400" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }), env); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); }).listen(9400);
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url");
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const mk = (port, peers) => { const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "gn"))); const opts = { peers, publicUrl: "http://127.0.0.1:" + port, readOnly: false }; const srv = makeServer(store, opts); srv.listen(port); return { store, srv, url: "http://127.0.0.1:" + port }; };
const X = mk(9401, []), Y = mk(9402, ["http://127.0.0.1:9400"]);
async function reg(node, label, value, type = "SITE") {
  const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const owner = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
  const ts = Math.floor(Date.now() / 1000), vhash = sha(value), msg = signedMsg({ label, owner, type, vhash, ts });
  const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, new TextEncoder().encode(msg)));
  let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
  const r = await fetch(node.url + "/api/register", { method: "POST", body: JSON.stringify({ label, owner, type, value, ts, sig, nonce: String(n) }) }); return { code: r.status, body: await r.json(), kp, owner };
}
// 1) push: register on node Y, which lists the gateway as a peer
let r = await reg(Y, "push-to-gw", "<h1>pushed</h1>");
ok(r.code === 200 && r.body.pushed && r.body.pushed["http://127.0.0.1:9400"] === "ok", "node pushed to the gateway: " + JSON.stringify(r.body.pushed));
let g = await (await fetch("http://127.0.0.1:9400/api/resolve/push-to-gw")).json(); ok(g.name === "push-to-gw.nasej", "gateway resolves the pushed name");
// 2) pull on a miss: register on node X (no peers), gateway only knows X from its node table
await DB.exec("CREATE TABLE IF NOT EXISTS nodes (url TEXT PRIMARY KEY, ts INTEGER NOT NULL)"); sq.prepare("INSERT OR REPLACE INTO nodes VALUES (?, ?)").run("http://127.0.0.1:9401", 1);
r = await reg(X, "pulled-name", "<h1>from X</h1>"); ok(r.code === 200 && r.body.ok, "registered on node X");
const t0 = Date.now(); g = await (await fetch("http://127.0.0.1:9400/api/resolve/pulled-name")).json(); ok(g.name === "pulled-name.nasej", "gateway found it by pulling from node X on a miss (" + (Date.now() - t0) + " ms)");
const page = await fetch("http://127.0.0.1:9400/n/pulled-name/"); ok(page.status === 200 && (await page.text()).includes("from X"), "gateway serves the pulled site");
// 3) bulk pull
r = await reg(X, "bulk-one", "<h1>b1</h1>"); r = await reg(X, "bulk-two", "<h1>b2</h1>");
const p = await (await fetch("http://127.0.0.1:9400/api/pull")).json(); ok(p.ok && JSON.stringify(p.pulled).includes('"added":2'), "bulk pull added the two new names: " + JSON.stringify(p.pulled["http://127.0.0.1:9401"]));
// 4) a forged record (bad signature) from a node is refused
const fake = { ...X.store.names["bulk-one"], label: "forged-name", nonce: X.store.names["bulk-one"].nonce }; X.store.names["forged-name"] = { ...fake, label: "forged-name" };
const p2 = await (await fetch("http://127.0.0.1:9400/api/record/forged-name")).status; // gateway has no such name
const q = await (await fetch("http://127.0.0.1:9400/api/resolve/forged-name")); ok(q.status === 404, "forged record on a node is not accepted by the gateway (" + q.status + ")");
// 5) announce rejects a non-public url
const an = await fetch("http://127.0.0.1:9400/api/announce", { method: "POST", body: JSON.stringify({ url: "http://127.0.0.1:9401" }) }); ok(an.status === 400, "announce refuses a local/non-https url");
// 6) synced delete: owner deletes on node Y (peer = gateway) -> the gateway drops it too
const delOn = async (node, label, k) => { const ts = Math.floor(Date.now() / 1000), sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.kp.privateKey, new TextEncoder().encode(canon({ action: "delete", label, owner: k.owner, ts })))); const rr = await fetch(node.url + "/api/delete", { method: "POST", body: JSON.stringify({ label, owner: k.owner, ts, sig }) }); return { code: rr.status, body: await rr.json() }; };
const k1 = await reg(Y, "del-on-gw", "<h1>x</h1>"); g = await fetch("http://127.0.0.1:9400/api/resolve/del-on-gw"); ok(g.status === 200, "gateway has del-on-gw");
const d1 = await delOn(Y, "del-on-gw", k1); ok(d1.code === 200 && d1.body.pushed["http://127.0.0.1:9400"] === "ok", "node delete pushed to the gateway: " + JSON.stringify(d1.body.pushed));
g = await fetch("http://127.0.0.1:9400/api/resolve/del-on-gw?x=1"); ok(g.status === 404, "gateway no longer resolves the deleted name (" + g.status + ")");
const ex = await (await fetch("http://127.0.0.1:9400/api/export")).json(); ok(Array.isArray(ex.tombs) && ex.tombs.some((t) => t.label === "del-on-gw"), "gateway export carries the delete for other nodes");
// 7) gateway learns a delete by pulling from a node (X has no peers)
const k2 = await reg(X, "del-by-pull", "<h1>y</h1>"); sq.exec("DELETE FROM hits"); await (await fetch("http://127.0.0.1:9400/api/pull")).json();
g = await fetch("http://127.0.0.1:9400/api/resolve/del-by-pull"); ok(g.status === 200, "gateway pulled del-by-pull");
const d2 = await delOn(X, "del-by-pull", k2); ok(d2.code === 200, "deleted on X");
sq.exec("DELETE FROM hits"); const pp = await (await fetch("http://127.0.0.1:9400/api/pull")).json(); g = await fetch("http://127.0.0.1:9400/api/resolve/del-by-pull?x=2"); ok(g.status === 404, "gateway applied the delete by pulling (" + g.status + ")");
// 8) a node learns a delete done on the gateway: Y syncs from the gateway
const k3 = await reg(X, "del-gw-first", "<h1>z</h1>"); sq.exec("DELETE FROM hits"); await (await fetch("http://127.0.0.1:9400/api/pull")).json();
await syncAll(Y.store, ["http://127.0.0.1:9400"], () => {}, Y.url); ok(!!Y.store.names["del-gw-first"], "Y synced del-gw-first from the gateway");
{ const ts = Math.floor(Date.now() / 1000), msg = canon({ action: "delete", label: "del-gw-first", owner: k3.owner, ts }); const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k3.kp.privateKey, new TextEncoder().encode(msg))); let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
  const rr = await fetch("http://127.0.0.1:9400/api/delete", { method: "POST", body: JSON.stringify({ label: "del-gw-first", owner: k3.owner, ts, sig, nonce: String(n) }) }); ok(rr.status === 200, "delete done directly on the gateway"); }
await syncAll(Y.store, ["http://127.0.0.1:9400"], () => {}, Y.url); ok(!Y.store.names["del-gw-first"], "Y dropped it by syncing the gateway export");
// 9) transfer twice on the gateway, the second record carries the full chain
{ const te = new TextEncoder(), sg = async (k, m) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.privateKey, te.encode(m)));
  const nk = async () => { const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return { privateKey: kp.privateKey, pub: b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey)) }; };
  const o = await reg(Y, "chain-t1", "<h1>c</h1>"); const A1 = { privateKey: o.kp.privateKey, pub: o.owner }, B1 = await nk(), C1 = await nk(); const vh = sha("<h1>c</h1>");
  const hop = async (from, to, ts) => { const sigFrom = await sg(from, canon({ action: "transfer", label: "chain-t1", from: from.pub, to: to.pub, type: "SITE", vhash: vh, ts })); const sigTo = await sg(to, signedMsg({ label: "chain-t1", owner: to.pub, type: "SITE", vhash: vh, ts })); const rr = await fetch("http://127.0.0.1:9400/api/transfer", { method: "POST", body: JSON.stringify({ label: "chain-t1", from: from.pub, to: to.pub, ts, sigFrom, sigTo }) }); return { code: rr.status, j: await rr.json() }; };
  const now0 = Math.floor(Date.now() / 1000); await new Promise((r) => setTimeout(r, 1100));
  let h1 = await hop(A1, B1, now0 + 1); ok(h1.code === 200, "first transfer A->B: " + JSON.stringify(h1.j)); let h2 = await hop(B1, C1, now0 + 3); ok(h2.code === 200, "second transfer B->C: " + JSON.stringify(h2.j));
  const rec = (await (await fetch("http://127.0.0.1:9400/api/record/chain-t1")).json()).record; ok(rec && rec.tproof && rec.tproof.from === B1.pub && rec.tproof.chain && rec.tproof.chain.length === 1 && rec.tproof.chain[0].from === A1.pub, "gateway export shows the full chain A->B->C"); }
// ---- shared ledger tests ----
const sq2 = new DatabaseSync(":memory:");
const DB2 = { exec: async (q) => { sq2.exec(q); }, prepare: (q) => { let args = []; const st = { bind: (...a) => { args = a; return st; }, run: async () => { const r = sq2.prepare(q).run(...args); return { meta: { changes: Number(r.changes) }, success: true }; }, first: async () => sq2.prepare(q).get(...args) || null, all: async () => ({ results: sq2.prepare(q).all(...args) }) }; return st; } };
const env2 = { DB: DB2, SEQ_URL: "http://127.0.0.1:9400" };
const gw2 = http.createServer(async (req, res) => { const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks); const r = await worker.fetch(new Request("http://127.0.0.1:9500" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }), env2); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); }).listen(9500);
const te = new TextEncoder(); const nk = async () => { const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return { kp, pub: b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey)) }; };
const mkrec = async (k, label, value, ts, type = "SITE") => { const vhash = sha(value), msg = signedMsg({ label, owner: k.pub, type, vhash, ts }); const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.kp.privateKey, te.encode(msg))); let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++; return { label, owner: k.pub, type, vhash, value, ts, sig, nonce: String(n), expires: ts + 31536000 }; };
const post = async (base, p0, rec) => { const rr = await fetch(base + p0, { method: "POST", body: JSON.stringify(rec) }); return { code: rr.status, j: await rr.json().catch(() => ({})) }; };
const G1 = "http://127.0.0.1:9400", G2 = "http://127.0.0.1:9500", t0n = Math.floor(Date.now() / 1000);
const clearHits = () => { sq2.exec('CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL)'); sq.exec("DELETE FROM hits WHERE k LIKE 'ls:%' OR k LIKE 'pm:%' OR k LIKE 'pa:%'"); sq2.exec("DELETE FROM hits WHERE k LIKE 'ls:%' OR k LIKE 'pm:%' OR k LIKE 'pa:%'"); };
// L1 old names get a ledger entry (genesis), in order
const kOld = await nk(), oldR = await mkrec(kOld, "settled-nm", "<h1>old</h1>", t0n - 7200);
sq.prepare("INSERT INTO names (label, owner, type, value, vhash, ts, expires, sig) VALUES (?,?,?,?,?,?,?,?)").run("settled-nm", kOld.pub, "SITE", oldR.value, oldR.vhash, oldR.ts, oldR.expires, oldR.sig);
let led = await (await fetch(G1 + "/api/ledger?after=0")).json(); ok(led.role === "sequencer" && led.entries.some((e) => e.label === "settled-nm" && e.kind === "genesis"), "existing names get a ledger entry (genesis), ledger entries so far: " + led.entries.length);
{ let pv = "0".repeat(64), good = true; for (const e of led.entries) { if (e.prev !== pv || sha([e.prev, e.seq, e.label, e.owner, e.kind, e.ts].join("|")) !== e.hash) good = false; pv = e.hash; } ok(good, "ledger chain verifies from the start"); }
// L2 back-dated claim is useless: first come at the sequencer, whatever time is written
const kBack = await nk(), back = await mkrec(kBack, "settled-nm", "<h1>back</h1>", t0n - 9000);
let x = await post(G1, "/api/register", back); ok(x.code >= 400 && x.code < 500, "back-dated claim on a taken name is refused at the sequencer (" + x.code + ")");
const kLate = await nk(), kEarly = await nk(); const late = await mkrec(kLate, "race-name", "<h1>late</h1>", t0n), early = await mkrec(kEarly, "race-name", "<h1>early</h1>", t0n - 120);
x = await post(G1, "/api/register", late); ok(x.code === 200, "first arrival registered on the sequencer");
x = await post(G1, "/api/register", early); ok(x.code === 409, "an earlier written time does not win after the fact (" + x.code + ")");
// L3 follower gateway: registered something the ledger gives to someone else -> it drops it and refuses
clearHits(); x = await post(G2, "/api/register", early); ok(x.code === 409 || x.code === 200, "follower answered for the clashing registration (" + x.code + ")");
clearHits(); const f1 = await (await fetch(G2 + "/api/resolve/race-name?z=1")).json().catch(() => ({}));
ok(f1.owner === undefined || f1.owner === kLate.pub, "follower never shows the later-ledger loser as owner");
// force the follower into the bad state (it holds the loser provisionally, as if it was cut off), then let it sync
sq2.exec("DELETE FROM ledger"); sq2.exec("DELETE FROM names WHERE label='race-name'");
sq2.prepare("INSERT INTO names (label, owner, type, value, vhash, ts, expires, sig, nonce) VALUES (?,?,?,?,?,?,?,?,?)").run("race-name", kEarly.pub, "SITE", early.value, early.vhash, early.ts, early.expires, early.sig, early.nonce);
clearHits(); await fetch(G2 + "/api/resolve/other-miss?z=2"); const own2 = sq2.prepare("SELECT owner FROM names WHERE label='race-name'").get(); ok(!own2, "follower dropped the name the ledger gives to someone else after syncing");
clearHits(); const rr2 = await post(G2, "/api/register", early); ok(rr2.code === 409, "follower now refuses the ledger loser (" + rr2.code + ")");
const lf = sq2.prepare("SELECT count(*) c FROM ledger").get().c, ls1 = sq.prepare("SELECT count(*) c FROM ledger").get().c; ok(lf > 0 && lf <= ls1, "follower copied the ledger (" + lf + " of " + ls1 + " entries)");
// L4 node follows the ledger
const kA = await nk(), kB = await nk(); const rA = await mkrec(kA, "nr-name", "<h1>a</h1>", t0n), rB = await mkrec(kB, "nr-name", "<h1>b</h1>", t0n - 500);
x = await post(G1, "/api/register", rA); ok(x.code === 200, "kA claimed nr-name at the sequencer");
X.store.ledgerUrl = G1; await X.store.offer(rB, t0n); ok(X.store.names["nr-name"] && X.store.names["nr-name"].owner === kB.pub, "node X first held the back-dated loser (it did not know the ledger yet)");
const _r = await syncAll(X.store, [], () => {}, X.url);  ok(!X.store.names["nr-name"] || X.store.names["nr-name"].owner === kA.pub, "after syncing the ledger node X dropped the loser (it may already have the ledger owner from the gateway it now discovers)");
ok((await X.store.offer(rB, t0n)) === "kept", "node X refuses the back-dated loser from now on");
{ const o = await X.store.offer(rA, t0n); ok((o === "added" || o === "kept") && X.store.names["nr-name"] && X.store.names["nr-name"].owner === kA.pub, "node X accepts the ledger owner (" + o + ")"); }
// L5 history rewrite is detected
Y.store.ledgerUrl = G1; await syncLedger(Y.store, G1); const heads = Y.store.state.ledger.head.seq; sq.exec("DELETE FROM ledger WHERE seq=(SELECT max(seq) FROM ledger)");
let forkErr = ""; try { await syncLedger(Y.store, G1); } catch (e) { forkErr = String(e.message); } ok(/changed|fit/.test(forkErr) && Y.store.state.ledger.fork === true, "a rewritten ledger is detected and the node stops following it: " + forkErr);
// r13: instant-join additions in the worker code itself
const wsrc = fs.readFileSync(process.argv[2] || "/downloads/pagesdir5/pack/wpack6_new.js", "utf8");
ok(wsrc.includes('function addGw(g,kind,st,extra)'), "gateways page lists every host with a kind badge");
ok(!wsrc.includes('/api/names?cb='), "gateways panel status is same-origin (no cross-origin ping that phone networks can break)");
ok(wsrc.includes('hosts: rows.map((x) => ({ url: x.url, ts: x.ts }))'), "worker /api/peers reports per-host last-seen times");
ok(wsrc.includes('d.app !== "nasej-node" && d.app !== "nasej-gateway"'), "gateways can announce to each other");
ok(wsrc.includes('const SELF_GW = '), "worker knows its own gateway address for re-announcing");
ok(wsrc.includes('"pp:" + Math.floor(nowSec / 20)'), "worker probes the other hosts before answering /api/peers");
ok(wsrc.includes('fetch("/api/peers")'), "gateways page merges the announced hosts from /api/peers at once");
ok(wsrc.includes('"/api/announce", "/api/market/ingest"].includes'), "a new host announcement pokes the nodes so they list it at once");
ok(!wsrc.includes("in the periodic sync"), "no stale 'periodic sync' wording left in the worker");
gw2.close();
gw.close(); X.srv.close(); Y.srv.close(); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
