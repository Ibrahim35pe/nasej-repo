// Two separate nodes syncing. Node A pulls from the live gateway (read-only), node B pulls only from A.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { Store, makeServer, syncAll, canon, signedMsg, checkRecord, wins } from "./nasej-node.mjs";
import { createHash, webcrypto } from "node:crypto";
const subtle = webcrypto.subtle, enc = new TextEncoder();
const sha = (b) => createHash("sha256").update(b).digest("hex");
const b64u = (u) => Buffer.from(u).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let fail = 0; const ok = (c, m) => { console.log(c ? "PASS" : "FAIL", m); if (!c) fail++; };
const mk = async () => { const kp = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); return { kp, owner: b64u(await subtle.exportKey("raw", kp.publicKey)) }; };
const sign = async (k, m) => b64u(await subtle.sign({ name: "Ed25519" }, k.kp.privateKey, enc.encode(m)));
const pow = (m) => { let n = 0; while (!sha(enc.encode(m + "|" + n)).startsWith("0000")) n++; return n; };
async function reg(base, k, label, type, value, extra = {}) {
  const ts = Math.floor(Date.now() / 1000), vhash = sha(enc.encode(value)), msg = signedMsg({ label, owner: k.owner, type, vhash, ts });
  const r = await fetch(base + "/api/register", { method: "POST", body: JSON.stringify({ label, type, value, owner: k.owner, ts, sig: await sign(k, msg), nonce: pow(msg), ...extra }) });
  return [r.status, await r.json()];
}
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), "nasej-" + n + "-"));
const A = new Store(tmp("A")), B = new Store(tmp("B"));
const sa = makeServer(A, { peers: [] }).listen(9101), sb = makeServer(B, { peers: ["http://127.0.0.1:9101"] }).listen(9102);
const a = "http://127.0.0.1:9101", b = "http://127.0.0.1:9102";
// 1. A pulls the real registry (read only)
let r = await syncAll(A, ["https://nasej.pages.dev"]); console.log(JSON.stringify(r));
ok(!!A.names.kanz, "node A imported kanz from the live gateway and re-verified its signature");
ok(A.names.kanz && A.names.kanz.type === "REDIRECT", "kanz kept as REDIRECT");
// 2. B only knows A
await syncAll(B, [a]); ok(!!B.names.kanz, "node B got kanz from node A (not from the gateway)");
ok((await (await fetch(b + "/api/resolve/kanz")).json()).target === "https://ibra8y3-web.github.io/kanz", "node B resolves kanz");
// 3. register on A directly (no gateway involved): SITE + PACK with a file
const k1 = await mk(); const site = "<h1>hello from node A</h1>";
let [s1, j1] = await reg(a, k1, "zzsyncsite", "SITE", site); ok(s1 === 200, "register SITE on node A: " + JSON.stringify(j1));
const css = Buffer.from("body{color:#123}"), idx = Buffer.from("<link rel=stylesheet href=s.css><h1>pack</h1>");
const man = JSON.stringify({ v: 1, files: { "index.html": { h: sha(idx), s: idx.length }, "s.css": { h: sha(css), s: css.length } } });
let [s2] = await reg(a, k1, "zzsyncpack", "PACK", man); ok(s2 === 400, "PACK without uploaded files is refused");
for (const x of [idx, css]) await fetch(a + "/api/blob/" + sha(x), { method: "PUT", body: x });
let bad = await fetch(a + "/api/blob/" + sha(idx), { method: "PUT", body: "tampered" }); ok(bad.status === 400, "blob upload with wrong hash refused");
let [s3, j3] = await reg(a, k1, "zzsyncpack", "PACK", man); ok(s3 === 200, "register PACK on node A: " + JSON.stringify(j3));
// 4. B syncs from A: record + blobs
r = await syncAll(B, [a]); console.log(JSON.stringify(r));
ok(!!B.names.zzsyncsite && !!B.names.zzsyncpack, "node B received both new names from node A");
ok((await (await fetch(b + "/n/zzsyncsite/")).text()) === site, "node B serves the SITE");
const pcss = await fetch(b + "/n/zzsyncpack/s.css"); ok(pcss.status === 200 && (await pcss.text()) === "body{color:#123}", "node B serves the PACK file (blob copied by hash)");
ok((await fetch(b + "/n/zzsyncpack/s.css")).headers.get("content-security-policy").includes("sandbox"), "sandbox CSP kept on node");
// 5. Hostile peer: tampered record + forged owner are rejected
const rec = (await (await fetch(a + "/api/record/zzsyncsite")).json()).record;
const C = new Store(tmp("C"));
ok((await C.offer({ ...rec, value: "<h1>evil</h1>" }, Math.floor(Date.now() / 1000))).startsWith("rejected"), "tampered value rejected (vhash mismatch)");
const k2 = await mk();
ok((await C.offer({ ...rec, owner: k2.owner }, Math.floor(Date.now() / 1000))).startsWith("rejected"), "forged owner rejected (bad signature)");
ok((await C.offer({ ...rec, type: "PROXY" }, Math.floor(Date.now() / 1000))).startsWith("rejected"), "PROXY type refused by nodes");
ok(await C.offer(rec, Math.floor(Date.now() / 1000)) === "added", "genuine record accepted");
// 6. Conflict: same label registered by two owners on two nodes before they meet. Earlier ts wins on both.
const k3 = await mk(), k4 = await mk();
await reg(a, k3, "zzclash", "SITE", "<p>first</p>"); await new Promise((x) => setTimeout(x, 1200));
await reg(b, k4, "zzclash", "SITE", "<p>second</p>");
await syncAll(A, [b]); await syncAll(B, [a]);
ok(A.names.zzclash.owner === k3.owner && B.names.zzclash.owner === k3.owner, "both nodes converge to the earlier claim (owner k3)");
// 7. Update by same owner propagates; hand-off rule
await new Promise((x) => setTimeout(x, 1100)); await reg(a, k1, "zzsyncsite", "SITE", "<h1>v2</h1>"); await syncAll(B, [a]);
ok((await (await fetch(b + "/n/zzsyncsite/")).text()) === "<h1>v2</h1>", "owner update (newer signature) propagates");
const ts2 = Math.floor(Date.now() / 1000) + 5, vh = sha(enc.encode("<h1>v2</h1>"));
const sigFrom = await sign(k1, canon({ action: "transfer", label: "zzsyncsite", from: k1.owner, to: k2.owner, type: "SITE", vhash: vh, ts: ts2 }));
const sigTo = await sign(k2, signedMsg({ label: "zzsyncsite", owner: k2.owner, type: "SITE", vhash: vh, ts: ts2 }));
const moved = { label: "zzsyncsite", owner: k2.owner, type: "SITE", value: "<h1>v2</h1>", vhash: vh, ts: ts2, sig: sigTo, tproof: { from: k1.owner, to: k2.owner, type: "SITE", vhash: vh, ts: ts2, sigFrom } };
ok(await B.offer(moved, ts2) === "updated" && B.names.zzsyncsite.owner === k2.owner, "valid signed hand-off moves the name to the new owner");
ok(await B.offer({ ...moved, owner: k1.owner, sig: (await B.names.zzsyncsite.sig), tproof: null }, ts2).then((x) => x.startsWith("rejected") || x === "kept"), "old owner cannot take it back");
// 8. failover: dead peer first, live peer second
const D = new Store(tmp("D")); r = await syncAll(D, ["http://127.0.0.1:9", a]); ok(!!D.names.zzsyncsite && !!r.res["http://127.0.0.1:9"].error, "sync survives a dead peer and uses the next one");
sa.close(); sb.close(); console.log(fail ? fail + " FAILED" : "ALL PASSED"); process.exit(fail ? 1 : 0);
