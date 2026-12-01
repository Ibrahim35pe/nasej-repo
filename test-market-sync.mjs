// Local only (ports 9331-9334). Instant push, market sync, full file copies, one node killed.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, canon, signedMsg, syncAll } from "./nasej-node.mjs";
const sha = (s) => createHash("sha256").update(s).digest("hex"); const shab = (b) => createHash("sha256").update(b).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ms")); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const URLS = [9331, 9332, 9333].map((p) => "http://127.0.0.1:" + p);
const mk = (i, peers) => { const store = new Store(tmp()); const opts = { peers, publicUrl: URLS[i], readOnly: false }; const srv = makeServer(store, opts); srv.listen(9331 + i, "127.0.0.1"); return { store, opts, srv, url: URLS[i] }; };
const N = [mk(0, [URLS[1], URLS[2]]), mk(1, [URLS[0], URLS[2]]), mk(2, [URLS[0], URLS[1]])];
const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const pub = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
const sg = async (m) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, te.encode(m))); const pow = (m) => { let n = 0; while (!sha(m + "|" + n).startsWith("0000")) n++; return String(n); };
const post = async (u, p, o) => { const r = await fetch(u + p, { method: "POST", body: JSON.stringify(o) }); return { code: r.status, j: await r.json().catch(() => ({})) }; };
const now = () => Math.floor(Date.now() / 1000);
const reg = async (u, label, type, value) => { const ts = now(); const msg = signedMsg({ label, owner: pub, type, vhash: sha(value), ts }); return post(u, "/api/register", { label, type, value, owner: pub, ts, nonce: pow(msg), sig: await sg(msg) }); };
// 1 instant push of a registration
let r = await reg(URLS[0], "ms-one", "SITE", "<h1>one</h1>"); ok(r.code === 200, "registered on node 1");
await wait(500); ok(!!N[1].store.names["ms-one"] && !!N[2].store.names["ms-one"], "nodes 2 and 3 have it at once, without waiting for a sync");
// 2 a site with files: bytes copied to every node
const html = "<h1>files</h1>", hb = Buffer.from(html), h = shab(hb);
const pr = await fetch(URLS[0] + "/api/blob/" + h, { method: "PUT", body: hb }); ok(pr.ok, "uploaded the file bytes");
const val = JSON.stringify({ v: 1, files: { "index.html": { h, s: hb.length } } });
r = await reg(URLS[0], "ms-pack", "PACK", val); ok(r.code === 200, "registered a PACK site: " + JSON.stringify(r.j).slice(0, 80)); await wait(800);
ok(N[1].store.hasBlob(h) && N[2].store.hasBlob(h), "every node holds its own copy of the file bytes");
// 2b which hosts hold the name (asked from node 1; the dead default seeds answer "no reply" and do not break it)
{ const hj = await (await fetch(URLS[0] + "/api/holders/ms-one")).json(); const by = Object.fromEntries(hj.hosts.map((x) => [x.host, x])); ok(by[URLS[1]] && by[URLS[1]].same === true && by[URLS[2]] && by[URLS[2]].same === true && by[URLS[0]].here === true, "the holders list shows node 1 (itself), 2 and 3 with the same copy"); const pg = await (await fetch(URLS[0] + "/name/ms-one")).text(); ok(pg.includes("api/holders/") && pg.includes("id=hl") && pg.includes("نسخ كل الروابط") && pg.includes("/n/"), "the details page carries the holders list"); }
// 3 market: list on node 2, seen on 1 and 3
{ const ts = now(), lm = canon({ action: "list", label: "ms-one", owner: pub, price: "10 EGP", contact: "wa", ts }); r = await post(URLS[1], "/api/list", { label: "ms-one", owner: pub, price: "10 EGP", contact: "wa", ts, nonce: pow(lm), sig: await sg(lm) }); ok(r.code === 200, "listed on node 2"); }
await wait(500);
for (const i of [0, 2]) { const j = await (await fetch(URLS[i] + "/api/listings")).json(); ok(j.listings.some((l) => l.label === "ms-one"), "node " + (i + 1) + " shows the listing"); }
// forged listing by a stranger is refused
{ const k2 = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const p2 = b64u(await webcrypto.subtle.exportKey("raw", k2.publicKey)); const ts = now(), lm = canon({ action: "list", label: "ms-pack", owner: p2, price: "1", contact: "x", ts }); const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k2.privateKey, te.encode(lm))); r = await post(URLS[0], "/api/market/ingest", { label: "ms-pack", owner: p2, price: "1", contact: "x", ts, nonce: pow(lm), sig }); ok(r.code === 400, "a listing from a stranger is refused"); }
// 4 offer sent on node 3 reaches the owner's inbox on node 1
r = await post(URLS[2], "/api/interest", { label: "ms-one", contact: "buyer@x", msg: "hi" }); ok(r.code === 200, "offer sent on node 3"); await wait(500);
{ const ts = now(); const sig = await sg(canon({ action: "inbox", owner: pub, read: false, clear: false, ts })); r = await post(URLS[0], "/api/inbox", { owner: pub, ts, sig, read: false, clear: false }); ok(r.j.offers && r.j.offers.length === 1 && r.j.offers[0].contact === "buyer@x", "the owner sees the offer on node 1 (exactly once)"); }
// 5 kill node 1: files and names still served by the others
N[0].srv.close(); N[0].srv.closeAllConnections && N[0].srv.closeAllConnections(); await wait(300);
for (const i of [1, 2]) { const t = await fetch(URLS[i] + "/n/ms-pack/"); const b = await t.text(); ok(t.status === 200 && b.includes("files"), "node " + (i + 1) + " still serves the files with node 1 down"); }
// 6 delist on node 3 reaches node 2 while node 1 is down; a brand-new node 4 pulls everything from node 2
{ const ts = now(), lm = canon({ action: "delist", label: "ms-one", owner: pub, price: "", contact: "", ts }); r = await post(URLS[2], "/api/list", { label: "ms-one", owner: pub, delist: true, ts, nonce: pow(lm), sig: await sg(lm) }); ok(r.code === 200, "delisted on node 3"); }
await wait(500); { const j = await (await fetch(URLS[1] + "/api/listings")).json(); ok(!j.listings.some((l) => l.label === "ms-one"), "node 2 dropped the listing"); }
const D = new Store(tmp()); await syncAll(D, [URLS[1]], () => {}, ""); ok(!!D.names["ms-pack"] && D.hasBlob(h), "a new node joins through node 2 alone and gets the names and the file bytes");
N.forEach((x) => x.srv.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
