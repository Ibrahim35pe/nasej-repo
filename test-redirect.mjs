// Local only (port 9441). A REDIRECT name on a node opens a page inside nasej (a gateway page when reachable, else a local card) with a button to the site (https only).
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { Store, makeServer } from "./nasej-node.mjs";
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "rd"))); const srv = makeServer(store, { peers: [], publicUrl: "http://127.0.0.1:9441", readOnly: false }); srv.listen(9441, "127.0.0.1");
const far = Math.floor(Date.now() / 1000) + 99999;
const put = (label, value) => { store.names[label] = { label, type: "REDIRECT", value, owner: "x".repeat(43), expires: far, ts: 1, vhash: "0".repeat(64) }; };
put("rd-ok", "https://example.org/site?a=1&b=2"); put("rd-js", "javascript:alert(1)"); put("rd-data", "data:text/html,<script>alert(1)</script>"); put("rd-http", "http://example.org/"); put("rd-xss", "https://example.org/\"><script>alert(1)</script>");
const get = async (n) => { const r = await fetch("http://127.0.0.1:9441/n/" + n + "/", { redirect: "manual" }); return { code: r.status, body: await r.text(), loc: r.headers.get("location") || "", csp: r.headers.get("content-security-policy") || "" }; };
let g = await get("rd-ok"); ok(g.code === 200 && !g.loc && g.body.includes("https://example.org/site?a=1&amp;b=2"), "valid https link: opens inside nasej (no silent redirect), with the exact target shown");
ok(g.body.includes("href='https://example.org/site?a=1&amp;b=2'") && g.body.includes("مش تابع لنسج"), "the fallback page keeps the notice and a plain link");
ok(g.csp.includes("default-src 'none'") && !g.csp.includes("script-src"), "the fallback page runs no script");
for (const n of ["rd-js", "rd-data", "rd-http"]) { g = await get(n); ok(g.code === 502 && !g.loc, n + ": refused, no redirect"); }
g = await get("rd-xss"); ok(!g.body.includes("<script>alert(1)") && !/<script/i.test(g.body), "a quote or tag in the link can not break out of the page");
srv.close(); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
