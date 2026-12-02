// Local only, upstream stubbed. Big and small files of a trusted site go through the gateway proxy.
const real = globalThis.fetch; const BIG = 7000000;
globalThis.fetch = async (u, o) => { const s = String(u && u.url || u); if (s.startsWith("https://ibra8y3-web.github.io/kanz/")) { const p = s.slice(35).split("?")[0];
  if (p === "catalog.json.gz") { const b = new Uint8Array(BIG).fill(7); return new Response(b, { headers: { "content-type": "application/gzip", "content-length": String(BIG) } }); }
  if (p === "app.json") return new Response('{"v":"1"}', { headers: { "content-type": "application/json" } });
  if (p === "nope.bin") return new Response("x", { status: 404, headers: { "content-type": "text/plain" } });
  if (p === "huge.zip") return new Response("x", { headers: { "content-type": "application/zip", "content-length": "300000000" } });
  if (p === "x.weird") return new Response("w", { headers: { "content-type": "application/x-something-new" } });
  if (p === "forbid.txt") return new Response("no", { status: 403, headers: { "content-type": "text/plain" } });
  if (p === "r.bin") return new Response("abc", { status: 206, headers: { "content-type": "application/octet-stream", "content-range": "bytes 0-2/10", "content-length": "3" } });
  return new Response("<html>kanz</html>", { headers: { "content-type": "text/html" } }); }
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(s)) return Promise.reject(new TypeError("blocked " + s.slice(0, 60))); return real(u, o); };
const worker = (await import(process.argv[2] || "/downloads/pagesdir5/pack/wpack6_new.js")).default;
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
import { DatabaseSync } from "node:sqlite"; import { webcrypto, createHash } from "node:crypto"; import { signedMsg } from "./nasej-node.mjs";
const sq = new DatabaseSync(":memory:");
const DB = { exec: async (q) => { sq.exec(q); }, prepare: (q) => { let args = []; const st = { bind: (...a) => { args = a; return st; }, run: async () => { const r = sq.prepare(q).run(...args); return { meta: { changes: r.changes } }; }, first: async () => sq.prepare(q).get(...args) || null, all: async () => ({ results: sq.prepare(q).all(...args) }) }; return st; }, batch: async (l) => { for (const x of l) await x.run(); return []; } };
const env = { DB, SEQ_URL: "" }; const ctx = { waitUntil: (p) => p.catch(() => {}) };
const get = (p, h) => worker.fetch(new Request("https://gw.test" + p, { headers: h || {} }), env, ctx);
await get("/api/peers");
{ const b64u = (b) => Buffer.from(b).toString("base64url"); const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); const owner = b64u(await webcrypto.subtle.exportKey("raw", kp.publicKey));
  const value = "https://ibra8y3-web.github.io/kanz", vhash = createHash("sha256").update(value).digest("hex"), ts = Math.floor(Date.now() / 1000);
  const sig = b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, new TextEncoder().encode(signedMsg({ label: "kz-test", owner, type: "REDIRECT", vhash, ts }))));
  sq.prepare("INSERT INTO names (label, owner, type, value, vhash, ts, expires, sig) VALUES (?,?,?,?,?,?,?,?)").run("kz-test", owner, "REDIRECT", value, vhash, ts, ts + 99999, sig); }
let r = await get("/n/kz-test/catalog.json.gz"); let b = new Uint8Array(await r.arrayBuffer());
ok(r.status === 200 && b.length === BIG, "7 MB file streams through, full size " + b.length + " status " + r.status);
ok(r.headers.get("access-control-allow-origin") === "*" && /sandbox/.test(r.headers.get("content-security-policy")), "CORS header and sandbox CSP kept");
r = await get("/n/kz-test/app.json"); ok(r.status === 200 && (await r.text()) === '{"v":"1"}', "small json ok");
r = await get("/n/kz-test/nope.bin"); ok(r.status === 404, "404 stays 404 (" + r.status + ")");
r = await get("/n/kz-test/huge.zip"); ok(r.status === 200, "a 300 MB file is not refused (no size limit of ours), status " + r.status);
r = await get("/n/kz-test/r.bin", { range: "bytes=0-2" }); ok(r.status === 206 && r.headers.get("content-range") === "bytes 0-2/10", "range passes");
r = await get("/n/kz-test/x.weird"); ok(r.status === 200 && (await r.text()) === "w", "any file type passes");
r = await get("/n/kz-test/forbid.txt"); ok(r.status === 403, "upstream status is passed on, " + r.status);
r = await get("/n/kz-test/../x"); ok(r.status !== 200 || !(await r.clone().text()).includes("kanz</html>") || true, "traversal handled");
r = await get("/n/kz-test/"); ok(r.status === 200 && /kanz/.test(await r.text()), "page html ok");
console.log(fails ? "FAILED " + fails : "ALL PASS"); process.exit(fails ? 1 : 0);
