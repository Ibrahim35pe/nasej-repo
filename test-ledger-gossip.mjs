// Local only (ports 9241-9245). Ledger gossip: entries come from peers, only a chain that ends at the sequencer head hash is accepted.
process.env.NASEJ_ALLOW_LOCAL = "1";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, syncLedger } from "./nasej-node.mjs";
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url");
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const keyOf = async () => { const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey)); };
const ZERO = "0".repeat(64); const lh = (p, s, l, o, k, t) => sha([p, s, l, o, k, t].join("|"));
const chain = []; let prev = ZERO; const add = async (label, kind) => { const seq = chain.length + 1, owner = kind === "release" ? "-" : await keyOf(), ts = 1796000000 + seq; const hash = lh(prev, seq, label, owner, kind, ts); chain.push({ seq, label, owner, kind, ts, prev, hash }); prev = hash; };
await add("kanz", "genesis"); for (let i = 0; i < 5; i++) await add("nm" + i + "x", "claim"); await add("nm1x", "release");
let seqBig = 0, seqHead = 0; const view = (arr) => (req, res) => { const u = new URL(req.url, "http://x"); if (u.pathname !== "/api/ledger") { res.statusCode = 404; return res.end("{}"); } const a = +u.searchParams.get("after") || 0, l = +u.searchParams.get("limit") || 200; l > 1 ? seqBig++ : seqHead++; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ v: 1, entries: arr().slice(a, a + l), head: { seq: chain.length, hash: chain[chain.length - 1].hash } })); };
const S = http.createServer(view(() => chain)).listen(9241, "127.0.0.1");
// malicious peer: valid-looking extra entry beyond the sequencer head + a rewritten entry
const evil = http.createServer((req, res) => { const u = new URL(req.url, "http://x"); if (u.pathname !== "/api/ledger") { res.statusCode = 404; return res.end("{}"); } const forged = chain.map((e) => ({ ...e })); forged[2] = { ...forged[2], owner: "AAAA" }; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ v: 1, entries: forged.slice(+u.searchParams.get("after") || 0), head: { seq: chain.length, hash: chain[chain.length - 1].hash } })); }).listen(9242, "127.0.0.1");
const mk = (port, peers) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lg")); const store = new Store(dir); store.ledgerUrl = "http://127.0.0.1:9241"; const opts = { peers, publicUrl: "http://127.0.0.1:" + port, readOnly: false }; const srv = makeServer(store, opts); srv.listen(port, "127.0.0.1"); return { store, srv, opts, url: "http://127.0.0.1:" + port }; };
const A = mk(9243, []); let r = await syncLedger(A.store, A.store.ledgerUrl, () => {}, []); ok(r.head === chain.length && r.from === "sequencer", "A (no peers) gets the whole chain from the sequencer: " + JSON.stringify(r));
const B = mk(9244, [A.url]); seqBig = 0; r = await syncLedger(B.store, B.store.ledgerUrl, () => {}, [A.url]); ok(r.head === chain.length && r.from.startsWith("peer"), "B catches up from peer A: " + r.from); ok(seqBig === 0, "sequencer served no bulk pages for B (only the tiny head check)");
ok(B.store.state.ledger.owners["nm1x"] === undefined && B.store.state.ledger.owners["nm2x"] === chain[3].owner, "B has the same owners (release applied)");
const Cn = mk(9245, [A.url]); let r2 = await syncLedger(Cn.store, Cn.store.ledgerUrl, () => {}, ["http://127.0.0.1:9242"]); ok(r2.head === chain.length && r2.from === "sequencer", "a rewriting peer is rejected, the node falls back to the sequencer: " + r2.from); ok(Cn.store.state.ledger.owners["nm1x"] === undefined && Cn.store.state.ledger.entries[2].owner === chain[2].owner, "forged entry did not get in");
const d = await (await fetch(B.url + "/api/ledger?after=2&limit=3")).json(); ok(d.entries.length === 3 && d.entries[0].seq === 3, "node serves a bounded page");
const d2 = await (await fetch(B.url + "/api/ledger?after=0&limit=99999")).json(); ok(d2.entries.length <= 200, "page size capped at 200");
// sequencer grows, A is behind, B pulls only the new part from A after A updated
await add("late-one", "claim"); r = await syncLedger(A.store, A.store.ledgerUrl, () => {}, []); r = await syncLedger(B.store, B.store.ledgerUrl, () => {}, [A.url]); ok(r.head === chain.length && B.store.state.ledger.entries.length === chain.length, "incremental catch-up after downtime");
// sequencer rewrites history -> stop following
chain.length = 3; let t2 = false; try { await syncLedger(B.store, B.store.ledgerUrl, () => {}, [A.url]); } catch { t2 = true; } ok(t2 && B.store.state.ledger.fork === true, "sequencer going back / rewriting makes the node stop following");
// rate limit
let c429 = 0; for (let i = 0; i < 130; i++) { const x = await fetch(A.url + "/api/ledger?after=0&limit=1"); if (x.status === 429) c429++; } ok(c429 > 0, "ledger pulls are rate limited (" + c429 + " refused)");
[S, evil, A.srv, B.srv, Cn.srv].forEach((s) => s.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
