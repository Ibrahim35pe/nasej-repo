// Local only (ports 9221-9223, no production peers). Transfer + ownership list on nodes, with the chain and the ledger rule.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, syncAll, canon, signedMsg } from "./nasej-node.mjs";
import { proofHook } from "./nasej-node.mjs"; proofHook.fn = async () => true; // these tests are about other rules: the ownership file check has its own test (test-linkproof.mjs)
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const mk = (port, peers) => { const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "nt"))); const opts = { peers, publicUrl: "http://127.0.0.1:" + port, readOnly: false }; const srv = makeServer(store, opts); srv.listen(port, "127.0.0.1"); return { store, opts, srv, url: "http://127.0.0.1:" + port }; };
const A = mk(9221, ["http://127.0.0.1:9222"]), B = mk(9222, ["http://127.0.0.1:9221"]), C = mk(9223, []);
const key = async () => { const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return { kp, pub: b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey)) }; };
const sg = async (k, m) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, k.kp.privateKey, te.encode(m)));
const [k1, k2, k3] = [await key(), await key(), await key()];
const value = "https://example.org/t", vhash = sha(value), label = "move-me";
{ const ts = Math.floor(Date.now() / 1000), msg = signedMsg({ label, owner: k1.pub, type: "REDIRECT", vhash, ts }); let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
  const r = await fetch(A.url + "/api/register", { method: "POST", body: JSON.stringify({ label, owner: k1.pub, type: "REDIRECT", value, ts, sig: await sg(k1, msg), nonce: String(n) }) }); ok(r.status === 200, "k1 registered on A"); }
const xfer = async (node, from, to, extra = {}) => { const rec = node.store.names[label]; const ts = Math.max(Math.floor(Date.now() / 1000), rec.ts + 1);
  const sigFrom = await sg(from, canon({ action: "transfer", label, from: from.pub, to: to.pub, type: rec.type, vhash: rec.vhash, ts })), sigTo = await sg(to, signedMsg({ label, owner: to.pub, type: rec.type, vhash: rec.vhash, ts }));
  const r = await fetch(node.url + "/api/transfer", { method: "POST", body: JSON.stringify({ label, from: from.pub, to: to.pub, ts, sigFrom, sigTo, ...extra }) }); return { code: r.status, j: await r.json() }; };
let o = await (await fetch(A.url + "/api/owned/" + k1.pub)).json(); ok(o.names.length === 1 && o.names[0].label === label, "owned list shows the name for k1");
let t = await xfer(A, k2, k3); ok(t.code === 403, "a stranger can not transfer someone else's name (" + t.code + ")");
t = await xfer(A, k1, k2, { sigTo: "AAAA" }); ok(t.code === 403, "bad acceptance signature refused (" + t.code + ")");
t = await xfer(A, k1, k2); ok(t.code === 200 && t.j.pushed && Object.values(t.j.pushed).includes("ok"), "k1 -> k2 on A, pushed to peers: " + JSON.stringify(t.j.pushed));
ok(A.store.names[label].owner === k2.pub && B.store.names[label].owner === k2.pub, "A and B both show k2 as owner");
o = await (await fetch(A.url + "/api/owned/" + k1.pub)).json(); ok(o.names.length === 0, "k1 no longer owns it");
t = await xfer(B, k2, k3); ok(t.code === 200, "k2 -> k3 on B");
ok(A.store.names[label].owner === k3.pub, "A learned k3 from the push");
const tp = A.store.names[label].tproof; ok(tp && tp.from === k2.pub && tp.chain && tp.chain.length === 1 && tp.chain[0].from === k1.pub, "full chain k1 -> k2 -> k3 on A");
// C has never seen the name: it takes the final record by syncing, chain verified
await syncAll(C.store, [A.url], () => {}, C.url); ok(C.store.names[label] && C.store.names[label].owner === k3.pub && C.store.names[label].tproof.chain && C.store.names[label].tproof.chain.length === 1, "node C synced the transferred name with its chain");
// old owner can not come back
const back = { label, owner: k1.pub, type: "REDIRECT", value, vhash, ts: Math.floor(Date.now() / 1000) - 600 }; back.sig = await sg(k1, signedMsg(back));
ok((await A.store.offer(back, Math.floor(Date.now() / 1000))) === "kept", "the previous owner's old record can not take it back");
// ledger rule: a node that follows a ledger still takes a hand-off from the ledger owner
const D = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "nt"))); D.state.ledger = { head: { seq: 1, hash: "x" }, owners: { [label]: k2.pub } };
await D.offer({ label, owner: k2.pub, type: "REDIRECT", value, vhash, ts: A.store.names[label].tproof.chain[0].ts + 1 }, Math.floor(Date.now() / 1000)); // may be rejected (no sig); only checks no crash
const rec3 = { ...A.store.names[label], tproof: A.store.names[label].tproof }; D.names[label] = undefined; delete D.names[label];
const res = await D.offer(rec3, Math.floor(Date.now() / 1000)); ok(res === "added" || res === "updated", "ledger says k2, a valid hand-off k2 -> k3 is accepted provisionally (" + res + ")");
// page
const page = await (await fetch(A.url + "/register-lite")).text(); ok(page.includes('id=mo') && page.includes('id=ac') && page.includes("/api/transfer"), "register page has the transfer and receive controls");
const scr = page.match(/<script>([\s\S]*?)<\/script>/)[1]; fs.writeFileSync("/tmp/pagejs.mjs", scr); 
[A, B, C].forEach((n) => n.srv.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
