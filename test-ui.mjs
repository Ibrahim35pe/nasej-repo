// Local only (port 9231). The node serves the whole website and the market/discover APIs by itself, no gateway.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createHash, webcrypto } from "node:crypto";
import { Store, makeServer, canon, signedMsg } from "./nasej-node.mjs";
import { proofHook } from "./nasej-node.mjs"; proofHook.fn = async () => true; // these tests are about other rules: the ownership file check has its own test (test-linkproof.mjs)
const sha = (s) => createHash("sha256").update(s).digest("hex"); const b64u = (b) => Buffer.from(b).toString("base64url"); const te = new TextEncoder();
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const store = new Store(process.env.NODE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "nu"))); const opts = { peers: [], publicUrl: "http://127.0.0.1:9231", readOnly: false }; const srv = makeServer(store, opts); srv.listen(9231, "127.0.0.1"); const U = "http://127.0.0.1:9231";
for (const [p, needle] of [["/", "اسمك على الإنترنت"], ["/register", "تسجيل اسم جديد"], ["/market", "قواعد السوق"], ["/mine", "أسمائي"], ["/discover", "اكتشف الأسماء"], ["/developers", "للمبرمجين"], ["/gateways", "البوابات"], ["/i18n.js", "function"], ["/sdk/nasej-client.mjs", "export"]]) { const r = await fetch(U + p); const t = await r.text(); ok(r.status === 200 && t.includes(needle), "page " + p + " served by the node (" + r.status + ", " + t.length + " bytes)"); }
const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const pub = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
const sg = async (m) => b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, te.encode(m))); const pow = (m) => { let n = 0; while (!sha(m + "|" + n).startsWith("0000")) n++; return String(n); };
const post = async (p, o) => { const r = await fetch(U + p, { method: "POST", body: JSON.stringify(o) }); return { code: r.status, j: await r.json().catch(() => ({})) }; };
{ const label = "ui-test", value = "https://example.org/ui", ts = Math.floor(Date.now() / 1000), vhash = sha(value), msg = signedMsg({ label, owner: pub, type: "REDIRECT", vhash, ts });
  const r = await post("/api/register", { label, owner: pub, type: "REDIRECT", value, ts, sig: await sg(msg), nonce: pow(msg) }); ok(r.code === 200, "register through the node API"); }
let r = await (await fetch(U + "/api/discover?q=ui-t")).json(); ok(r.count === 1 && r.results[0].label === "ui-test", "discover finds the name");
r = await (await fetch(U + "/api/discover?owner=" + pub)).json(); ok(r.count === 1, "discover by owner (my names page)");
ok((await fetch(U + "/ui-test", { redirect: "manual" })).status === 200, "short link /ui-test opens the same page as /n/ui-test/ (address stays)");
ok((await (await fetch(U + "/name/ui-test")).text()).includes("ui-test.nasej"), "name info page");
const ts1 = Math.floor(Date.now() / 1000), lm = canon({ action: "list", label: "ui-test", owner: pub, price: "100 EGP", contact: "tg:me", ts: ts1 });
r = await post("/api/list", { label: "ui-test", owner: pub, price: "100 EGP", contact: "tg:me", ts: ts1, sig: await sg(lm), nonce: pow(lm) }); ok(r.code === 200 && r.j.listed === "ui-test", "owner lists the name for sale");
const kp2 = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const other = b64u(await webcrypto.subtle.exportKey("raw", kp2.publicKey));
{ const lm2 = canon({ action: "list", label: "ui-test", owner: other, price: "1", contact: "x", ts: ts1 + 1 }); const s2 = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp2.privateKey, te.encode(lm2))); r = await post("/api/list", { label: "ui-test", owner: other, price: "1", contact: "x", ts: ts1 + 1, sig: s2, nonce: pow(lm2) }); ok(r.code === 403, "a stranger can not list someone else's name (" + r.code + ")"); }
r = await (await fetch(U + "/api/listings")).json(); ok(r.listings.length === 1 && r.listings[0].price === "100 EGP", "listing shows in the market");
r = await post("/api/interest", { label: "ui-test", contact: "buyer@example.org", msg: "interested" }); ok(r.code === 200 && r.j.ok, "buyer leaves interest");
const ts2 = Math.floor(Date.now() / 1000); r = await post("/api/inbox", { owner: pub, read: false, clear: false, ts: ts2, sig: await sg(canon({ action: "inbox", owner: pub, read: false, clear: false, ts: ts2 })) }); ok(r.j.ok && r.j.offers.length === 1 && r.j.unread === 1, "owner sees the offer in the inbox");
r = await post("/api/inbox", { owner: other, read: false, clear: false, ts: ts2, sig: b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp2.privateKey, te.encode(canon({ action: "inbox", owner: other, read: false, clear: false, ts: ts2 })))) }); ok(r.j.ok && r.j.offers.length === 0, "a stranger sees no offers");
r = await post("/api/blobs/have", { hashes: [sha("nothing")] }); ok(r.j.ok && r.j.have.length === 0, "blobs/have answers");
const ts3 = Math.floor(Date.now() / 1000) + 1, dl = canon({ action: "delist", label: "ui-test", owner: pub, price: "", contact: "", ts: ts3 }); r = await post("/api/list", { label: "ui-test", owner: pub, delist: true, ts: ts3, sig: await sg(dl), nonce: pow(dl) }); ok(r.code === 200, "owner removes the listing");
if (!process.env.KEEP) { srv.close(); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0); } else { console.log("kept running"); }
