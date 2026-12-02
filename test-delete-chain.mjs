// Local only (ports 9211-9213, no production peers). Synced delete + full transfer chain.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, syncAll, canon, signedMsg, checkRecord } from "./nasej-node.mjs";
import { proofHook } from "./nasej-node.mjs"; proofHook.fn = async () => true; // these tests are about other rules: the ownership file check has its own test (test-linkproof.mjs)
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const mk = (port, peers) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nd")); const store = new Store(dir); const opts = { peers, publicUrl: "http://127.0.0.1:" + port, readOnly: false }; const srv = makeServer(store, opts); srv.listen(port, "127.0.0.1"); return { store, opts, srv, url: "http://127.0.0.1:" + port }; };
const A = mk(9211, ["http://127.0.0.1:9212"]), B = mk(9212, ["http://127.0.0.1:9211"]), C = mk(9213, ["http://127.0.0.1:9212"]);
const key = async () => { const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return { kp, pub: b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey)) }; };
const sign = async (k, msg) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.kp.privateKey, te.encode(msg)));
const k1 = await key(), k2 = await key(), k3 = await key();
async function reg(node, label, value, k) {
  const ts = Math.floor(Date.now() / 1000), vhash = sha(value), msg = signedMsg({ label, owner: k.pub, type: "REDIRECT", vhash, ts }); const sig = await sign(k, msg);
  let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
  const r = await fetch(node.url + "/api/register", { method: "POST", body: JSON.stringify({ label, owner: k.pub, type: "REDIRECT", value, ts, sig, nonce: String(n) }) }); return { code: r.status, body: await r.json() };
}
const del = async (node, label, k, ts = Math.floor(Date.now() / 1000)) => { const sig = await sign(k, canon({ action: "delete", label, owner: k.pub, ts })); const r = await fetch(node.url + "/api/delete", { method: "POST", body: JSON.stringify({ label, owner: k.pub, ts, sig }) }); return { code: r.status, body: await r.json() }; };
// --- delete ---
let r = await reg(C, "del-test", "https://example.org/d", k1); ok(r.code === 200, "registered del-test on C");
await syncAll(A.store, A.opts.peers, () => {}, A.url); ok(!!A.store.names["del-test"], "A has it");
r = await del(C, "del-test", k2); ok(r.code === 400 || !r.body.ok || r.body.result === "kept", "wrong key can not delete: " + JSON.stringify(r.body)); ok(!!C.store.names["del-test"], "name still on C after a wrong-key delete");
r = await del(C, "del-test", k1); ok(r.code === 200 && r.body.result === "deleted", "owner delete accepted on C");
ok(!C.store.names["del-test"] && !B.store.names["del-test"], "gone from C and from B (pushed at once)");
await syncAll(A.store, A.opts.peers, () => {}, A.url); ok(!A.store.names["del-test"], "A drops it by syncing (A was not pushed to)");
r = await fetch(C.url + "/api/ingest", { method: "POST", body: "{}" }); 
// old record can not come back
const old = { label: "del-test", owner: k1.pub, type: "REDIRECT", value: "https://example.org/d", vhash: sha("https://example.org/d"), ts: Math.floor(Date.now() / 1000) - 5 }; old.sig = await sign(k1, signedMsg(old));
ok((await B.store.offer(old, Math.floor(Date.now() / 1000))) === "kept", "older copy of a deleted record is refused");
// --- full chain k1 -> k2 -> k3 ---
const now = Math.floor(Date.now() / 1000), value = "https://example.org/chain", vhash = sha(value), label = "chain-test";
const tm = (from, to, ts) => canon({ action: "transfer", label, from, to, type: "REDIRECT", vhash, ts });
const hop1 = { from: k1.pub, to: k2.pub, type: "REDIRECT", vhash, ts: now - 100, sigFrom: await sign(k1, tm(k1.pub, k2.pub, now - 100)) };
const base = { label, owner: k3.pub, type: "REDIRECT", value, vhash, ts: now };
base.sig = await sign(k3, signedMsg({ ...base }));
const sigFrom = await sign(k2, tm(k2.pub, k3.pub, now));
let c = await checkRecord({ ...base, tproof: { from: k2.pub, to: k3.pub, type: "REDIRECT", vhash, ts: now, sigFrom, chain: [hop1] } }, now);
ok(c.ok && c.rec.tproof && c.rec.tproof.chain && c.rec.tproof.chain.length === 1 && c.rec.tproof.chain[0].from === k1.pub, "valid 2-hop chain kept (k1 -> k2 -> k3)");
const forged = { ...hop1, sigFrom: hop1.sigFrom.slice(0, -4) + "AAAA" };
c = await checkRecord({ ...base, tproof: { from: k2.pub, to: k3.pub, type: "REDIRECT", vhash, ts: now, sigFrom, chain: [forged] } }, now);
ok(c.ok && c.rec.tproof && !c.rec.tproof.chain, "forged earlier hop: chain dropped, last hop still valid");
c = await checkRecord({ ...base, tproof: { from: k2.pub, to: k3.pub, type: "REDIRECT", vhash, ts: now, sigFrom, chain: [{ ...hop1, to: k3.pub }] } }, now);
ok(c.ok && !c.rec.tproof.chain, "chain that does not end at the last giver is dropped");
[A, B, C].forEach((n) => n.srv.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
