// Three local nodes. Register on C (client-style: sign + proof of work), check push, discovery and sync.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, syncAll, canon, signedMsg } from "./nasej-node.mjs";
import { proofHook } from "./nasej-node.mjs"; proofHook.fn = async () => true; // these tests are about other rules: the ownership file check has its own test (test-linkproof.mjs)
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url");
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const mk = (port, peers) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nn")); const store = new Store(dir); const opts = { peers, publicUrl: "http://127.0.0.1:" + port, readOnly: false }; const srv = makeServer(store, opts); srv.listen(port); return { store, srv, opts, url: "http://127.0.0.1:" + port }; };
const A = mk(9201, ["http://127.0.0.1:9202"]), B = mk(9202, ["http://127.0.0.1:9201"]), C = mk(9203, ["http://127.0.0.1:9202"]);
const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const pub = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
async function reg(node, label, value, type = "REDIRECT", key = kp, owner = pub) {
  const ts = Math.floor(Date.now() / 1000), vhash = sha(value), msg = signedMsg({ label, owner, type, vhash, ts });
  const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, key.privateKey, new TextEncoder().encode(msg)));
  let n = 0; while (!sha(msg + "|" + n).startsWith("0000")) n++;
  const r = await fetch(node.url + "/api/register", { method: "POST", body: JSON.stringify({ label, owner, type, value, ts, sig, nonce: String(n) }) });
  return { code: r.status, body: await r.json() };
}
let r = await reg(C, "hello-net", "https://example.org/hello");
ok(r.code === 200 && r.body.ok, "register on node C accepted: " + JSON.stringify(r.body.pushed));
ok(r.body.pushed && Object.values(r.body.pushed).filter((x) => x === "ok").length >= 1, "C pushed the new name to its peer B at once");
ok(!!B.store.names["hello-net"], "B has the name straight after the push");
ok(!A.store.names["hello-net"], "A does not have it yet (no direct push)");
await syncAll(A.store, A.opts.peers, () => {}, A.url);
ok(!!A.store.names["hello-net"], "A gets it by syncing from B (spread through the network)");
ok(A.store.names["hello-net"].nonce && A.store.names["hello-net"].nonce === C.store.names["hello-net"].nonce, "proof-of-work nonce travels with the record");
// discovery: C only knew B, learns A from B
await syncAll(C.store, C.opts.peers, () => {}, C.url);
ok(Object.keys(C.store.state.known || {}).includes(A.url), "C discovered node A through B");
// a record with a bad nonce is rejected on ingest and sync
const rec = { ...B.store.names["hello-net"], label: "other-name", nonce: "1" };
const bad = await fetch(A.url + "/api/ingest", { method: "POST", body: JSON.stringify({ ...rec, ts: Math.floor(Date.now() / 1000) }) });
ok(bad.status === 400, "ingest rejects a record that fails signature or proof of work (" + bad.status + ")");
// same name, other key, later: taken
const kp2 = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const pub2 = b64u(await webcrypto.subtle.exportKey("raw", kp2.publicKey));
r = await reg(B, "hello-net", "https://example.org/evil", "REDIRECT", kp2, pub2); ok(r.code === 409, "someone else cannot take a live name (" + r.code + ")");
// read-only node refuses registration but takes ingest
B.opts.readOnly = true;
r = await reg(B, "ro-test", "https://example.org/x"); ok(r.code === 403, "read-only node refuses registration");
const reg2 = await fetch(C.url + "/register"); ok(reg2.status === 200 && (await reg2.text()).includes("/api/register"), "node serves its own register page");
[A, B, C].forEach((n) => n.srv.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
