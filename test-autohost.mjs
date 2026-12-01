// Local only (ports 9281-9284). Host auto-detection and automatic joining.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http";
import { Store, makeServer, syncAll, detectHost } from "./nasej-node.mjs";
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ah"));
const cases = [[{ RENDER_EXTERNAL_URL: "https://a.onrender.com" }, "Render", "https://a.onrender.com"], [{ VERCEL_PROJECT_PRODUCTION_URL: "b.vercel.app" }, "Vercel", "https://b.vercel.app"], [{ FLY_APP_NAME: "c" }, "Fly.io", "https://c.fly.dev"], [{ RAILWAY_PUBLIC_DOMAIN: "d.up.railway.app" }, "Railway", "https://d.up.railway.app"], [{ HEROKU_APP_NAME: "e" }, "Heroku", "https://e.herokuapp.com"], [{ KOYEB_PUBLIC_DOMAIN: "f.koyeb.app" }, "Koyeb", "https://f.koyeb.app"], [{ NETLIFY: "true", URL: "https://g.netlify.app" }, "Netlify", "https://g.netlify.app"], [{ PUBLIC_URL: "https://my.example.org/" }, "configured", "https://my.example.org"], [{}, "", ""]];
for (const [env, name, url] of cases) { const d = detectHost(env); ok(d.name === name && d.url === url, "detects " + (name || "unknown host (no address)") + (url ? " -> " + url : "")); }
// sequencer S, then a node N that knows nothing about its own address
const S = (() => { const store = new Store(tmp()); const opts = { peers: [], publicUrl: "http://127.0.0.1:9281", readOnly: false, sequencer: true }; const srv = makeServer(store, opts); srv.listen(9281, "127.0.0.1"); return { store, opts, srv, url: "http://127.0.0.1:9281" }; })();
const N = (() => { const store = new Store(tmp()); const opts = { peers: [S.url], publicUrl: "", readOnly: false }; const srv = makeServer(store, opts); srv.listen(9282, "127.0.0.1"); return { store, opts, srv, url: "http://127.0.0.1:9282" }; })();
// a forged Host header pointing at some other server must not be believed
const FAKE = http.createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ app: "nasej-node", id: "not-the-same-node" })); }).listen(9283, "127.0.0.1");
await new Promise((rs) => { const q = http.request({ host: "127.0.0.1", port: 9282, path: "/api/node", headers: { host: "127.0.0.1:9283" } }, (r) => { r.resume(); r.on("end", rs); }); q.end(); }); await new Promise((r) => setTimeout(r, 400));
ok(!N.opts.publicUrl, "a forged Host header does not become the node's address (the address must answer with this node's own id)");
let r = await fetch(N.url + "/api/node"); await r.json(); await new Promise((r) => setTimeout(r, 600));
ok(N.opts.publicUrl === N.url, "the node learned its own address from the first real visit: " + N.opts.publicUrl);
await syncAll(N.store, N.opts.peers, () => {}, N.opts.publicUrl);
ok(Object.keys(S.store.state.known || {}).includes(N.url), "it announced itself and the network saved it in its gateway list");
// a seed list that contains the node itself is not synced with itself
const res = await syncAll(N.store, [S.url, N.url], () => {}, N.url); ok(!(N.url in res), "the node never syncs with itself");
[S.srv, N.srv, FAKE].forEach((x) => x.close()); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
