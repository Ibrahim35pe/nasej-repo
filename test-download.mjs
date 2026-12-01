// Local only (port 9251). Download routes: .mjs as attachment, zip valid, only project files (no keys/data).
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execSync } from "node:child_process";
import { Store, makeServer } from "./nasej-node.mjs";
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "dl"))); const srv = makeServer(store, { peers: [], publicUrl: "http://127.0.0.1:9251", readOnly: false }); srv.listen(9251, "127.0.0.1"); const U = "http://127.0.0.1:9251";
let r = await fetch(U + "/node/download/nasej-node.mjs"); let t = await r.text(); ok(r.status === 200 && /attachment/.test(r.headers.get("content-disposition")) && r.headers.get("content-type") === "application/octet-stream" && t.startsWith("#!/usr/bin/env node"), "nasej-node.mjs downloads as a file (attachment)");
r = await fetch(U + "/node/download/nasej-node.zip"); const b = Buffer.from(await r.arrayBuffer()); ok(r.status === 200 && r.headers.get("content-type") === "application/zip" && /attachment/.test(r.headers.get("content-disposition")), "zip served as attachment (" + b.length + " bytes)");
const f = path.join(os.tmpdir(), "dl-test.zip"); fs.writeFileSync(f, b); let out = ""; try { out = execSync("unzip -t " + f + " 2>&1").toString(); } catch (e) { out = String(e.stdout || e); } ok(/No errors detected/.test(out), "zip passes unzip -t");
const names = execSync("unzip -Z1 " + f).toString().split("\n").filter(Boolean); ok(names.includes("nasej-node/nasej-node.mjs") && names.every((n) => !/key|keystore|\.json$|data/i.test(n) || n === "nasej-node/package.json" || n === "nasej-node/vercel.json"), "zip has only project files: " + names.length + " files");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "dz")); execSync("unzip -q " + f + " -d " + d); ok(fs.readFileSync(d + "/nasej-node/nasej-node.mjs", "utf8") === fs.readFileSync("./nasej-node.mjs", "utf8"), "zipped node file is identical to the running one");
ok((await (await fetch(U + "/gateways")).text()).includes("/node/download/nasej-node.zip"), "gateways page has the zip button and download link");
srv.close(); console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
