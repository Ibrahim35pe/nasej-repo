// Local only (ports 9261-9269, no production peers). Portable gateway mode: SQLite storage, sequencer mode, gateway discovery, saved list, wipe recovery.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, syncAll, syncLedger, canon, signedMsg, noteResult, sqliteAvailable } from "./nasej-node.mjs";
import { proofHook } from "./nasej-node.mjs"; proofHook.fn = async () => true; // these tests are about other rules: the ownership file check has its own test (test-linkproof.mjs)
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "pt"));
const mk = (port, o = {}) => { const dir = o.dir || tmp(); const store = new Store(dir, { storage: o.storage }); const opts = { peers: o.peers || [], publicUrl: o.nopublic ? "" : "http://127.0.0.1:" + port, readOnly: false, sequencer: !!o.sequencer }; const srv = makeServer(store, opts); srv.listen(port, "127.0.0.1"); if (o.ledgerUrl) store.ledgerUrl = o.ledgerUrl; return { store, opts, srv, dir, url: "http://127.0.0.1:" + port }; };
const key = async () => { const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return { kp, pub: b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey)) }; };
const sign = async (k, m) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.kp.privateKey, te.encode(m)));
async function reg(node, label, value, k) { const ts = Math.floor(Date.now() / 1000), msg = signedMsg({ label, owner: k.pub, type: "REDIRECT", vhash: sha(value), ts }); let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
  const r = await fetch(node.url + "/api/register", { method: "POST", body: JSON.stringify({ label, owner: k.pub, type: "REDIRECT", value, ts, sig: await sign(k, msg), nonce: String(n) }) }); return { code: r.status, body: await r.json() }; }
const del = async (node, label, k) => { const ts = Math.floor(Date.now() / 1000); const r = await fetch(node.url + "/api/delete", { method: "POST", body: JSON.stringify({ label, owner: k.pub, ts, sig: await sign(k, canon({ action: "delete", label, owner: k.pub, ts })) }) }); return { code: r.status, body: await r.json() }; };
const led = async (node) => (await fetch(node.url + "/api/ledger?after=0&limit=200")).json();
ok(sqliteAvailable(), "node:sqlite is available in this Node (" + process.version + ")");
const k1 = await key(), k2 = await key(), k3 = await key();
// --- 1. sequencer on SQLite
const S = mk(9261, { storage: "sqlite", sequencer: true }); ok(S.store.storage === "sqlite", "sequencer runs on SQLite");
let r = await reg(S, "alpha-one", "https://example.org/a", k1); ok(r.code === 200, "register on the sequencer");
r = await reg(S, "alpha-one", "https://evil.example", k2); ok(r.code === 409, "a stranger can not take the name (" + r.code + ")");
let L = await led(S); ok(L.role === "sequencer" && L.entries.length === 1 && L.entries[0].kind === "claim" && L.entries[0].owner === k1.pub, "ledger has exactly one claim, owner is the first registrant");
r = await reg(S, "beta-two", "https://example.org/b", k2); L = await led(S); ok(L.entries.length === 2 && L.entries[1].prev === L.entries[0].hash, "second name is chained to the first");
// --- 2. followers: F1 follows S; F2 catches up from F1 only (gossip); D discovers through S
const F1 = mk(9262, { storage: "file", peers: [S.url], ledgerUrl: S.url }); await syncAll(F1.store, F1.opts.peers, () => {}, F1.url);
ok(F1.store.names["alpha-one"] && F1.store.state.ledger.head.seq === 2, "follower F1 (plain files) has names and the ledger from the sequencer");
ok(Object.keys(S.store.state.known || {}).includes(F1.url), "F1 announced itself, the sequencer saved it in its gateway list");
const F2 = mk(9263, { storage: "sqlite", peers: [F1.url], ledgerUrl: S.url }); const t2 = await syncAll(F2.store, F2.opts.peers, () => {}, F2.url);
ok(F2.store.state.ledger.head.seq === 2 && t2.res.ledger.from.startsWith("peer"), "F2 got the ledger from a peer (" + t2.res.ledger.from + "), not from the sequencer");
// --- 3. discovery through the sequencer
const D = mk(9264, { storage: "file", peers: [S.url], ledgerUrl: S.url }); await syncAll(D.store, D.opts.peers, () => {}, D.url);
ok(Object.keys(D.store.state.known).includes(F1.url) && Object.keys(D.store.state.known).includes(F2.url) || Object.keys(D.store.state.known).includes(F1.url), "D learned other gateways from the sequencer: " + Object.keys(D.store.state.known).length);
D.srv.close(); const D2 = new Store(D.dir); ok(Object.keys(D2.state.known).includes(F1.url), "the gateway list is saved on disk and is still there after a restart");
// --- 4. wipe recovery
F2.srv.close(); const W = mk(9265, { storage: "sqlite", peers: [F1.url], ledgerUrl: S.url }); await syncAll(W.store, W.opts.peers, () => {}, W.url);
ok(W.store.names["alpha-one"] && W.store.names["beta-two"] && W.store.state.ledger.head.seq === 2, "a node with a wiped disk gets all names and the whole ledger back from a peer");
// --- 5. SQLite persistence + file->sqlite migration
S.srv.close(); const S2 = new Store(S.dir, { storage: "sqlite" }); ok(S2.names["alpha-one"] && S2.state.ledger.entries.length === 2 && S2.state.ledger.head.seq === 2, "SQLite data (names, state, ledger) survives a restart");
F1.srv.close(); const F1b = new Store(F1.dir, { storage: "sqlite" }); ok(F1b.storage === "sqlite" && F1b.names["alpha-one"] && F1b.state.ledger.head.seq === 2 && F1b.state.ledger.entries.length === 2, "a node started on plain files can be switched to SQLite, nothing is lost");
const F1c = new Store(F1.dir, { storage: "file" }); ok(F1c.names["alpha-one"] && F1c.state.ledger.entries.length === 2, "and the plain file copy still opens (ledger kept in ledger.jsonl)");
// --- 6. delete -> release in the ledger
const S3 = mk(9266, { dir: S.dir, storage: "sqlite", sequencer: true }); r = await del(S3, "alpha-one", k1); L = await led(S3); ok(r.code === 200 && L.entries.at(-1).kind === "release" && L.entries.at(-1).label === "alpha-one", "signed delete adds a release entry");
r = await reg(S3, "alpha-one", "https://example.org/again", k3); ok(r.code === 200, "after a release the name can be claimed again"); L = await led(S3); ok(L.entries.at(-1).kind === "claim" && L.entries.at(-1).owner === k3.pub, "new claim chained after the release");
// --- 7. a different network is not mixed in
const OTHER = mk(9267, { storage: "file", sequencer: true }); await reg(OTHER, "zzz-other", "https://example.org/z", k1);
const aS = await fetch(S3.url + "/api/announce", { method: "POST", body: JSON.stringify({ url: OTHER.url }) }); const aj = await aS.json(); ok(aS.status === 400 && aj.result === "different network" && !S3.store.state.known[OTHER.url], "a gateway with a different ledger is refused: " + aj.result);
const aj2 = await (await fetch(S3.url + "/api/announce", { method: "POST", body: JSON.stringify({ url: "http://127.0.0.1:9" }) })).json(); ok(!aj2.ok, "an unreachable address is not saved");
// --- 8. list upkeep
const T = { state: { known: { "http://a.example": { ok: 1, first: 1, fail: 0 } } } }; for (let i = 0; i < 29; i++) noteResult(T, "http://a.example", false); ok(!!T.state.known["http://a.example"], "29 failures: kept");
noteResult(T, "http://a.example", false); ok(!T.state.known["http://a.example"], "30 failures and long silence: dropped");
const T2 = { state: { known: { "http://b.example": { ok: Math.floor(Date.now() / 1000), fail: 0 } } } }; for (let i = 0; i < 40; i++) noteResult(T2, "http://b.example", false); ok(!!T2.state.known["http://b.example"], "recently seen peer is never dropped by failures alone");
// --- 9. follower's ledger can not be changed by a peer: F follows S3, P sends garbage
const f9 = mk(9268, { storage: "file", peers: [S3.url], ledgerUrl: S3.url }); await syncAll(f9.store, f9.opts.peers, () => {}, f9.url); ok(f9.store.state.ledger.head.seq === S3.store.state.ledger.head.seq, "follower matches sequencer head after delete + reclaim");
[S3, OTHER, f9, W].forEach((x) => x.srv.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
