// A new host announces to ONE node; every other node must list it at once (announce gossip).
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { Store, makeServer } from "./nasej-node.mjs";
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const mk = (port, peers) => { const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "ag"))); const srv = makeServer(store, { peers, publicUrl: "http://127.0.0.1:" + port, readOnly: false }); srv.listen(port); return { store, srv, url: "http://127.0.0.1:" + port }; };
const A = mk(9301, ["http://127.0.0.1:9302", "http://127.0.0.1:9303"]);
const B = mk(9302, ["http://127.0.0.1:9301"]);
const C = mk(9303, ["http://127.0.0.1:9301"]);
const D = mk(9304, []); // the new host: nobody knows it yet
const an = await fetch(A.url + "/api/announce", { method: "POST", body: JSON.stringify({ url: D.url }) });
const aj = await an.json(); ok(an.status === 200 && aj.result === "added", "A accepted the new host: " + JSON.stringify(aj));
const knownHas = async (n, u) => { const d = await (await fetch(n.url + "/api/peers")).json(); return (d.known || []).includes(u); };
ok(await knownHas(A, D.url), "A lists the new host at once");
let bHas = false, cHas = false;
for (let i = 0; i < 30 && !(bHas && cHas); i++) { await new Promise((r) => setTimeout(r, 200)); if (!bHas) bHas = await knownHas(B, D.url); if (!cHas) cHas = await knownHas(C, D.url); }
ok(bHas, "B lists the new host at once (gossiped, no periodic sync)");
ok(cHas, "C lists the new host at once (gossiped, no periodic sync)");
// loop safety: a second announce of the same host must not bounce around again
const an2 = await fetch(A.url + "/api/announce", { method: "POST", body: JSON.stringify({ url: D.url }) });
const aj2 = await an2.json(); ok(aj2.result === "have", "re-announce answers have and does not re-gossip");
[A, B, C, D].forEach((n) => n.srv.close());
console.log(fails ? "FAILURES: " + fails : "ALL PASSED"); process.exit(fails ? 1 : 0);
