// Local only. Runs the shipped confirm gate (taken out of the node's own mine page) against stand-in browser objects.
process.env.NASEJ_ALLOW_LOCAL = "1"; process.env.NASEJ_LEDGER = "none";
import fs from "node:fs"; import zlib from "node:zlib";
let fails = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const src = fs.readFileSync(new URL("./nasej-node.mjs", import.meta.url), "utf8"); const ui = JSON.parse(zlib.gunzipSync(Buffer.from(src.match(/UI_B64\s*=\s*"([^"]+)"/)[1], "base64")).toString());
for (const pg of ["mine.html", "market.html"]) ok(ui[pg].includes("async function nasejGate("), pg + " carries the confirm gate");
ok(/nasejGate\("الحذف النهائي"/.test(ui["mine.html"]), "delete asks for the gate before signing");
ok(/nasejGate\(del\?/.test(ui["market.html"]) && /nasejGate\("نقل الاسم"/.test(ui["market.html"]), "selling, delisting and transfer ask for the gate before signing");
ok(ui["mine.html"].includes('id="kbk"') && ui["mine.html"].includes('id="kimp"') && ui["mine.html"].includes("احفظه في مكان خاص"), "My Names has the key backup and import with the private-file warning");
ok(ui["mine.html"].includes('"/register?edit="') && ui["register.html"].includes("__edit") && /nasejGate\("تعديل الاسم"/.test(ui["register.html"]), "My Names has an Edit button, and editing asks for the gate before signing");
ok(/nasejGate\("تنزيل نسخة المفتاح"\)/.test(ui["mine.html"]), "downloading the key file asks for the gate too");
const code = ui["mine.html"].match(/async function nasejGate[\s\S]*?\n}\n/)[0];
const mkGate = (env) => new Function("window", "navigator", "localStorage", "confirm", "prompt", "PublicKeyCredential", "crypto", code + "; return nasejGate;")(env.window || {}, env.navigator || {}, env.ls, env.confirm || (() => true), env.prompt || (() => null), env.PKC, globalThis.crypto);
const mem = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }, m }; };
// no biometrics: type the name
let g = mkGate({ ls: mem(), prompt: () => "my-name", window: {}, navigator: {} }); ok((await g("x", "My-Name")) === true, "no biometrics: typing the right name confirms");
g = mkGate({ ls: mem(), prompt: () => "other", window: {}, navigator: {} }); ok((await g("x", "my-name")) === false, "no biometrics: a wrong name is refused");
g = mkGate({ ls: mem(), prompt: () => null, window: {}, navigator: {} }); ok((await g("x", "my-name")) === false, "no biometrics: cancel is refused");
g = mkGate({ ls: mem(), prompt: () => "نعم", window: {}, navigator: {} }); ok((await g("x", "")) === true, "no name known: typing the confirm word works");
// biometrics available
const PKC = { isUserVerifyingPlatformAuthenticatorAvailable: async () => true };
let seen = null; const ls = mem();
let nav = { credentials: { create: async (o) => { seen = o; return { rawId: new Uint8Array([1, 2, 3]).buffer }; }, get: async (o) => { seen = o; return { id: "ok" }; } } };
g = mkGate({ ls, window: { PublicKeyCredential: PKC }, navigator: nav, PKC, confirm: () => true });
ok((await g("x", "n")) === true && seen.publicKey.authenticatorSelection.userVerification === "required", "first use enrols a passkey that requires user verification (fingerprint or screen lock)");
ok(!!ls.getItem("nasej-passkey"), "the passkey id is remembered on the device");
seen = null; ok((await g("x", "n")) === true && seen.publicKey.userVerification === "required" && seen.publicKey.allowCredentials.length === 1, "next use asks the device for the fingerprint with verification required");
nav.credentials.get = async () => { throw new Error("NotAllowedError"); }; ok((await g("x", "n")) === false, "a refused or failed fingerprint cancels the action (it does not fall back to typing)");
g = mkGate({ ls: mem(), window: { PublicKeyCredential: PKC }, navigator: nav, PKC, confirm: () => false }); ok((await g("x", "n")) === false, "declining the one-time setup cancels the action");
console.log(fails ? "SOME FAILED" : "ALL PASSED"); process.exit(fails ? 1 : 0);
