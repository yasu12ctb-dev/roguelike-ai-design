// 実ブラウザ E2E（段階1・1a）：新しいセーブ形式と、版どうしの同居。設計書 docs/stage-1-foundation-design.md §11.1。
//   同じ配信元に3つの版を並べる＝/old/（v0.176.0）・/new/（いまのソース）・/next/（いまのソースの世代と版の組だけを v2 と 11 に替えたもの）。
//   A 通常の再開と扉／B 旧キーがある起動／C 版11・壊れた世界・盤面の版違い／D 取り込みの拒否と往復／E 旧版との同居と戻し／
//   F 次の世代との同居（ア再開・イ取り込み・ウ削除。イとウは潜行中と扉の後の2通り）／G CLI。
//   ローカル専用（CI 外・playwright は package.json に入れない規約）。作業ツリーの web/ は変えない（一時フォルダに組み立てる）。
// 実行: PW_CHROMIUM=<chromium> node --experimental-strip-types tools/e2e-save-gen.mjs
import { chromium } from "playwright";
import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { KEYS, decodeDive, encodeDive, encodeWorld, openWorld, seal } from "../src/save-format.ts";
import { awardSeal, createCharacter, fossilizeCurrent, newWorld } from "../src/world.ts";
import { genFloor } from "../src/dungeon.ts";
import { maxHp } from "../src/progression.ts";

const ROOT = decodeURIComponent(new URL("..", import.meta.url).pathname);
const EXEC = process.env.PW_CHROMIUM || process.env.EXEC || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const OLD_REF = process.env.OLD_REF || "2f7c515"; // v0.176.0 を配信した main
const PORT = 42900 + Math.floor(Math.random() * 900);
let pass = 0; const fails = [];
const ok = (name, cond, extra = "") => { if (cond) pass++; else fails.push(name); console.log(`${cond ? "✅" : "❌"} ${name}${!cond && extra ? "  " + extra : ""}`); };

// ---------- 3つの版を組み立てる ----------
const TMP = mkdtempSync(join(tmpdir(), "save-gen-"));
process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));
const esbuild = join(ROOT, "node_modules", ".bin", "esbuild");
const build = (dir) => execFileSync(esbuild, ["src/web/main.ts", "--bundle", "--format=esm", "--charset=utf8", "--outfile=web/app.js", "--log-level=error"], { cwd: dir });
const copyProto = (to) => { mkdirSync(to, { recursive: true }); for (const d of ["src", "web", "content"]) cpSync(join(ROOT, d), join(to, d), { recursive: true }); writeFileSync(join(to, "package.json"), '{"type":"module"}'); };
const swap = (p, a, b) => { const s = readFileSync(p, "utf-8"); if (s.split(a).length !== 2) throw new Error(`置換先が1か所でない: ${p}: ${a}`); writeFileSync(p, s.replace(a, b)); };
const dirs = { old: join(TMP, "oldsrc", "proto"), new: join(TMP, "new"), next: join(TMP, "next") };
mkdirSync(join(TMP, "oldsrc"));
execFileSync("tar", ["-x", "-C", join(TMP, "oldsrc")], { input: execFileSync("git", ["-C", join(ROOT, ".."), "archive", OLD_REF, "proto"], { maxBuffer: 1 << 28 }) });
copyProto(dirs.new); copyProto(dirs.next);
swap(join(dirs.next, "src/world.ts"), "export const SAVE_VERSION = 10;", "export const SAVE_VERSION = 11;");
swap(join(dirs.next, "src/save-format.ts"), 'export const SAVE_GEN = "v1";', 'export const SAVE_GEN = "v2";');
for (const d of Object.values(dirs)) build(d);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };
const server = createServer(async (req, res) => {
  const m = /^\/(old|new|next)\/([^?]*)/.exec(req.url || "");
  if (req.url === "/blank") { res.writeHead(200, { "Content-Type": "text/html" }); res.end("<!doctype html><title>blank</title>"); return; }
  try { if (!m) throw 0; const f = m[2] || "index.html"; const b = await readFile(join(dirs[m[1]], "web", f)); res.writeHead(200, { "Content-Type": MIME[extname(f)] || "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(req.url === "/favicon.ico" ? 204 : 404); res.end(); }
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${PORT}`;
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });

// ---------- 操作 ----------
const V0 = ["sekitsui.world.v0", "sekitsui.world.v0.bak", "sekitsui.dive.v0", "sekitsui.portal.v0"];
const V1 = Object.values(KEYS), V2 = V1.map((k) => k.replace(".v1", ".v2"));
const SETUP = { "sekitsui.dbg": "1", "sekitsui.bgm": "0", "sekitsui.mute": "1" };
/** 空の記憶域に init を入れた、新しい利用者の端末。 */
async function device(init = {}) {
  const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, serviceWorkers: "block" });
  const errors = [];
  const tool = await ctx.newPage(); await tool.goto(`${BASE}/blank`);
  await tool.evaluate((kv) => { localStorage.clear(); for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { ...SETUP, ...init });
  return {
    ctx, errors,
    open: async (ver) => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(`${ver}: ${e.message}`)); await p.goto(`${BASE}/${ver}/`, { waitUntil: "load" }); await p.waitForTimeout(250); return p; },
    read: (keys) => tool.evaluate((ks) => Object.fromEntries(ks.map((k) => [k, localStorage.getItem(k)])), keys),
    put: (kv) => tool.evaluate((o) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); }, kv),
  };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const view = (p) => p.evaluate(() => ({
  title: !!document.querySelector("#title")?.classList.contains("show"), items: [...document.querySelectorAll("#titleMenu button")].map((b) => (b.textContent || "").trim()),
  shown: !!document.querySelector("#overlay")?.classList.contains("show"), input: !!document.querySelector("#sheetInputRow")?.classList.contains("show"),
  head: document.querySelector("#sheetHead")?.textContent || "", text: document.querySelector("#sheetText")?.textContent || "", btns: [...document.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
  st: window.__hazTest?.state?.() ?? null,
}));
/** 窓の釦を押す（出たての 300ms は効かないので待つ）。 */
async function press(p, re) {
  for (let i = 0; i < 25; i++) {
    const v = await view(p);
    const k = v.shown ? v.btns.findIndex((t) => re.test(t)) : -1;
    if (k >= 0) { await p.waitForTimeout(330); await p.locator("#sheetButtons button").nth(k).click(); await p.waitForTimeout(120); return true; }
    await p.waitForTimeout(80);
  }
  return false;
}
/** タイトルから遊べる状態まで進める。choice は押す項目。 */
async function enter(p, choice) {
  for (let i = 0; i < 120; i++) {
    const v = await view(p);
    if (!v.title && !v.shown && (v.st?.mode === "town" || v.st?.mode === "dive")) return v.st;
    if (v.title) { const k = v.items.findIndex((t) => choice.test(t)); await p.locator("#titleMenu button").nth(Math.max(0, k)).click({ timeout: 2000 }).catch(() => {}); }
    else if (v.shown) { if (v.input) await p.fill("#sheetInput", "検証者"); await p.waitForTimeout(320); await p.locator("#sheetButtons button").first().click({ timeout: 2000 }).catch(() => {}); }
    await p.waitForTimeout(130);
  }
  throw new Error("遊べる状態に着かない: " + JSON.stringify(await view(p)));
}
const toTitle = async (p) => { for (let i = 0; i < 40; i++) { const v = await view(p); if (v.title) return true; if (v.shown) return false; await p.waitForTimeout(80); } return false; };
const step = async (p, key) => { await p.keyboard.press(key); await p.waitForTimeout(180); };
async function settings(p) { // タイトルでは項目から、遊んでいる間は歯車から開く
  await p.waitForTimeout(350); const v = await view(p);
  if (v.title) await p.locator("#titleMenu button").nth(v.items.findIndex((t) => /設定/.test(t))).click(); else await p.locator("#cogBtn").click();
  await p.waitForTimeout(350);
}
async function importText(p, text) {
  await settings(p); await press(p, /セーブを読み込む/); await p.waitForTimeout(350);
  await p.fill("#sheetInput", text); await press(p, /^読み込む$/); await p.waitForTimeout(350);
  return view(p);
}
/** 街の慰霊碑の傍の扉まで歩いて、くぐる。見えない障害物は、ぶつかって覚える。 */
async function townDoor(p) {
  const D = [[0, -1, "ArrowUp"], [0, 1, "ArrowDown"], [-1, 0, "ArrowLeft"], [1, 0, "ArrowRight"], [-1, -1, "y"], [1, -1, "u"], [-1, 1, "b"], [1, 1, "n"]];
  const blocked = new Set();
  const goal = await p.evaluate(() => { const g = window.__dbg().grid; return [[28, 30], [28, 32], [27, 31], [29, 31], [27, 32], [29, 32]].find(([x, y]) => g[y]?.[x] === "floor"); });
  for (let i = 0; i < 260; i++) {
    const v = await view(p);
    if (v.shown) { if (/あの階へ戻る/.test(v.head)) return press(p, /扉をくぐる/); await p.waitForTimeout(320); await p.locator("#sheetButtons button").last().click(); await p.waitForTimeout(120); continue; }
    const s = await p.evaluate(() => { const d = window.__dbg(); return { at: d.townPlayer, grid: d.grid }; });
    const k = (x, y) => `${x},${y}`, prev = new Map([[k(s.at.x, s.at.y), null]]), q = [[s.at.x, s.at.y]];
    while (q.length && !prev.has(k(...goal))) { const [x, y] = q.shift(); for (const [dx, dy, key] of D) { const nx = x + dx, ny = y + dy; if (prev.has(k(nx, ny)) || blocked.has(k(nx, ny)) || !["floor", "noble", "ngate"].includes(s.grid[ny]?.[nx])) continue; prev.set(k(nx, ny), [x, y, key]); q.push([nx, ny]); } }
    let cur = goal, mv = null; while (prev.get(k(...cur))) { const pr = prev.get(k(...cur)); mv = { key: pr[2], to: cur }; cur = [pr[0], pr[1]]; }
    if (!mv) { if (!blocked.size) return false; blocked.clear(); continue; }
    await p.keyboard.press(mv.key); await p.waitForTimeout(70);
    const at = await p.evaluate(() => window.__dbg().townPlayer);
    if (at.x === s.at.x && at.y === s.at.y && !/あの階へ戻る/.test((await view(p)).head)) blocked.add(k(...mv.to)); // 壁・置物・住人（会話が開く）は避けて通る
  }
  return false;
}

// ---------- 材料 ----------
function worldOf(seed, name, gens = 1) {
  const w = newWorld(seed); w.difficulty = "easy"; w.flags = ["intro_seen"];
  for (let g = 0; g < gens; g++) { createCharacter(w, `先代${g}`, "wanderer", { relation: "none" }).depth = 5; fossilizeCurrent(w, "combat", { choice: "accept" }); }
  const ch = createCharacter(w, name, "wanderer", { relation: "none" }); ch.level = 30; ch.stats = { body: 16, power: 14, reason: 14, heart: 12 }; ch.depth = 8; w.diveCount = 1;
  awardSeal(w, "abyss_boss");
  return w;
}
/** 主を倒して扉が立った深度8。全階を訪れている。盤面の指紋に使う階はそのまま、現在の階だけ扉のまわりを片付ける。 */
function deepDive(w) {
  const cache = []; for (let d = 1; d <= 8; d++) cache.push([d, genFloor(w, d)]);
  const f = cache[7][1];
  f.monsters = []; f.fossils = []; f.chests = []; f.shrines = []; f.hazards = []; f.traps = [];
  const at = { x: 12, y: 12 };
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) f.tiles[(at.y + dy) * f.w + at.x + dx] = 1;
  f.stairsUp = { x: at.x - 3, y: at.y - 3 }; f.stairsDown = { x: at.x + 3, y: at.y - 3 };
  f.returnDoor = { x: at.x + 2, y: at.y };
  return { depth: 8, hp: maxHp(w.current), inAbyss: false, player: at, floor: f, cache, pursuerCount: 0, turnsSinceFloor: 1, setPieceCooldown: 0, quietDescents: 0, wanderTurns: 0, wanderCount: 0 };
}
const floorsOf = (s) => s?.cache.filter(([d]) => d < 8).map(([d, f]) => [d, f.monsters.length, f.tiles.join("")].join(":")).join("|");
const startWorld = worldOf(101, "新版の者"), startSnap = deepDive(startWorld), startFloors = floorsOf(startSnap);
const start = { [KEYS.world]: encodeWorld(startWorld), [KEYS.dive]: encodeDive("dive", startSnap), [KEYS.worldBak]: "退避の目印" };
const other = worldOf(202, "取り込む者", 4); other.current.depth = 0; const otherText = encodeWorld(other);
const nameOf = (raw) => { const o = openWorld(raw ?? ""); return o.state === "ok" ? `${o.world.current?.name}/${o.world.generation}` : o.state; };
const legacy = { "sekitsui.world.v0": JSON.stringify({ ...worldOf(7, "旧い者"), version: 9 }), "sekitsui.world.v0.bak": "旧い退避", "sekitsui.dive.v0": '{"depth":3}', "sekitsui.portal.v0": '{"depth":8}' };
const nextText = (() => { // 次の世代の版に実際に書かせた文字列
  const code = `import{encodeWorld}from"./src/save-format.ts";import{newWorld,createCharacter}from"./src/world.ts";const w=newWorld(5);w.difficulty="normal";createCharacter(w,"次の者","wanderer",{relation:"none"});process.stdout.write(encodeWorld(w));`;
  writeFileSync(join(dirs.next, "gen.ts"), code);
  return execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dirs.next, "gen.ts")], { encoding: "utf8" });
})();
async function doorToTown(p) { // 12,12 から右へ2歩で扉
  const y = (await view(p)).st; for (let i = y.px; i < 14; i++) await step(p, "ArrowRight");
  await press(p, /扉をくぐる/);
  for (let i = 0; i < 40; i++) { const v = await view(p); if (v.st?.mode === "town" && !v.shown) return true; if (v.shown) await press(p, /./); await p.waitForTimeout(80); }
  return false;
}

try {
  // ---------- A 再開と扉 ----------
  {
    const d = await device(start); let p = await d.open("new");
    const s0 = await enter(p, /続き/);
    ok("A1 入れた潜行から同じ盤面で再開する", s0.mode === "dive" && s0.depth === 8 && s0.px === 12 && s0.py === 12, JSON.stringify([s0.mode, s0.depth, s0.px, s0.py]));
    await step(p, "ArrowDown"); await p.close(); p = await d.open("new");
    const s1 = await enter(p, /続き/), r1 = decodeDive("dive", (await d.read([KEYS.dive]))[KEYS.dive]);
    ok("A2 1歩進んで開き直すと、その位置・その階から続く", s1.mode === "dive" && s1.depth === 8 && s1.px === 12 && s1.py === 13 && r1?.cache.length === 8 && floorsOf(r1) === startFloors, JSON.stringify([s1.px, s1.py, r1?.cache.length]));
    await step(p, "ArrowUp");
    ok("A3 帰還の扉で街へ戻る", await doorToTown(p));
    const k3 = await d.read(V1), pr = decodeDive("portal", k3[KEYS.portal] ?? "");
    ok("A4 扉の盤面が残り、潜行は消える", pr?.depth === 8 && pr.cache.length === 8 && k3[KEYS.dive] === null && openWorld(k3[KEYS.world]).world?.town.returnPortal?.depth === 8);
    await p.close(); p = await d.open("new"); const s4 = await enter(p, /続き/);
    ok("A5 開き直しても街に居て、扉から同じ盤面へ戻れる", s4.mode === "town" && (await townDoor(p)));
    await p.waitForTimeout(300);
    const s5 = (await view(p)).st, k5 = await d.read(V1), r5 = decodeDive("dive", k5[KEYS.dive] ?? "");
    ok("A6 扉の階・訪れた階が元のまま。扉の記録は消える", s5.mode === "dive" && s5.depth === 8 && s5.px === 14 && s5.py === 12 && r5?.cache.length === 8 && floorsOf(r5) === startFloors && k5[KEYS.portal] === null, JSON.stringify([s5.mode, s5.depth, s5.px, s5.py, r5?.cache.length]));
    ok("A7 例外ゼロ", !d.errors.length, d.errors[0]); await d.ctx.close();
  }
  // ---------- B 旧キーだけがある起動 ----------
  {
    const d = await device(legacy); const p = await d.open("new");
    const v = await view(p);
    ok("B1 旧い世界は引き継がれない、の知らせが出る", v.shown && /旧い版の世界は引き継がれません/.test(v.text) && /端末に残っています/.test(v.text), v.text);
    await press(p, /閉じる/); await toTitle(p);
    ok("B2 知らせは1回で閉じ、新しい世界のタイトルになる", !(await view(p)).shown && !(await view(p)).items.some((t) => /続き/.test(t)));
    await enter(p, /物語/); await p.evaluate(() => window.__hazTest.forceDive()); await p.waitForTimeout(250); await step(p, "ArrowRight"); await step(p, "ArrowDown");
    ok("B3 遊んで保存しても、旧キー4つは1文字も変わらない", same(await d.read(V0), legacy));
    const k = await d.read(V1); ok("B4 新しいキーに保存されている", openWorld(k[KEYS.world] ?? "").state === "ok" && !!decodeDive("dive", k[KEYS.dive] ?? ""));
    const p2 = await d.open("new"); ok("B5 新しい世界ができたあとは、知らせは出ない", await toTitle(p2));
    ok("B6 例外ゼロ", !d.errors.length, d.errors[0]); await d.ctx.close();
  }
  { const d = await device(); const p = await d.open("new"); ok("B7 旧キーが無ければ知らせは出ない", await toTitle(p)); await d.ctx.close(); }
  // ---------- C 始めてはいけない世界・使えない記録 ----------
  for (const [n, raw] of [["実際に書かせた版11", nextText], ["検査値の合わない版11", "sekitsui-save 11 world 0000000000000000 {}"]]) {
    const init = { ...start, [KEYS.world]: raw, [KEYS.portal]: encodeDive("portal", startSnap) };
    const d = await device(init); const p = await d.open("new"); const v = await view(p);
    ok(`C1 ${n}: 更新の知らせだけが出て、釦は再読み込みだけ`, v.shown && /新しい版のデータです。アプリを更新してください/.test(v.text) && same(v.btns, ["再読み込み"]) && !v.title, JSON.stringify(v.btns));
    for (const k of ["ArrowRight", "Escape", "Enter", "g"]) await p.keyboard.press(k);
    await Promise.all([p.waitForEvent("load"), press(p, /再読み込み/)]); await p.waitForTimeout(250);
    ok(`C2 ${n}: 再読み込みしても始まらず、どのキーも変わらない`, /新しい版のデータです/.test((await view(p)).text) && same(await d.read(V1), Object.fromEntries(V1.map((k) => [k, init[k]]))));
    await d.ctx.close();
  }
  {
    const broken = start[KEYS.world].replace("新版の者", "新版の物"); const d = await device({ ...start, [KEYS.world]: broken }); const p = await d.open("new");
    ok("C3 壊れた世界は退避され、新しい世界のタイトルになる", (await toTitle(p)) && (await d.read([KEYS.worldBak]))[KEYS.worldBak] === broken && !(await view(p)).items.some((t) => /続き/.test(t)));
    await d.ctx.close();
  }
  { // 退避も書けない端末
    const broken = start[KEYS.world].replace("新版の者", "新版の物"), init = { ...start, [KEYS.world]: broken }; const d = await device(init);
    await d.ctx.addInitScript((bak) => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === bak) throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); }; }, KEYS.worldBak);
    const p = await d.open("new"); const v = await view(p);
    ok("C4 退避できなければ始めない。釦は書き出しと再読み込みだけ", v.shown && /退避もできませんでした/.test(v.text) && same(v.btns, ["データを書き出す", "再読み込み"]) && !v.title, JSON.stringify(v.btns));
    const [dl] = await Promise.all([p.waitForEvent("download"), press(p, /書き出す/)]);
    ok("C5 生の文字列がそのまま書き出され、どのキーも変わらない", readFileSync(await dl.path(), "utf-8") === broken && same(await d.read(V1), Object.fromEntries(V1.map((k) => [k, init[k] ?? null]))));
    await p.waitForTimeout(400); ok("C6 書き出したあとも同じ知らせのまま", /退避もできませんでした/.test((await view(p)).text)); await d.ctx.close();
  }
  for (const ver of [9, 11]) {
    const body = start[KEYS.dive].slice(start[KEYS.dive].indexOf("{")); const w = worldOf(101, "新版の者"); w.town.returnPortal = { depth: 8 };
    const init = { [KEYS.world]: encodeWorld(w), [KEYS.dive]: seal("dive", body, ver), [KEYS.portal]: seal("portal", body, ver) };
    const d = await device(init); const p = await d.open("new"); await toTitle(p);
    const before = (await d.read(V1))[KEYS.world] === init[KEYS.world]; const s = await enter(p, /続き/);
    ok(`C7 潜行の記録が版${ver}なら使わず、街から始まる。世界は変わらない`, s.mode === "town" && before && nameOf((await d.read(V1))[KEYS.world]) === nameOf(init[KEYS.world]), s.mode);
    await townDoor(p); await p.waitForTimeout(300); const s2 = (await view(p)).st, r = decodeDive("dive", (await d.read([KEYS.dive]))[KEYS.dive] ?? "");
    ok(`C8 扉の記録が版${ver}なら使わず、深度だけで作り直す`, s2.mode === "dive" && s2.depth === 8 && r?.cache.length === 1, JSON.stringify([s2.mode, s2.depth, r?.cache.length]));
    ok(`C9 版${ver}: 例外ゼロ`, !d.errors.length, d.errors[0]); await d.ctx.close();
  }
  // ---------- D 取り込み ----------
  {
    const init = { ...start, [KEYS.portal]: encodeDive("portal", startSnap) }; const d = await device(init); const p = await d.open("new"); await toTitle(p);
    const bogus = JSON.parse(otherText.slice(otherText.indexOf("{"))); bogus.difficulty = "bogus";
    for (const [n, t] of [["旧い版の文字列", legacy["sekitsui.world.v0"]], ["1文字替えた文字列", otherText.replace("取り込む者", "取り込む物")], ["見出しだけ10にした次の世代", nextText.replace("sekitsui-save 11 ", "sekitsui-save 10 ")], ["次の世代そのまま", nextText], ["検査値を計算し直した bogus", seal("world", JSON.stringify(bogus))]]) {
      const v = await importText(p, t);
      ok(`D1 ${n}は「読み込めません」で断り、どのキーも変わらない`, /このデータは読み込めません/.test(v.text) && same(await d.read(V1), Object.fromEntries(V1.map((k) => [k, init[k]]))), v.text);
      await press(p, /閉じる/); for (let i = 0; i < 4 && (await view(p)).shown; i++) await press(p, /^閉じる$|やめる/);
    }
    await settings(p); await press(p, /セーブを書き出す/); await p.waitForTimeout(350);
    const [dl] = await Promise.all([p.waitForEvent("download"), press(p, /ファイル/)]);
    const text = readFileSync(await dl.path(), "utf-8");
    ok("D2 書き出しは .txt で、中身は世界の記録", /\.txt$/.test(dl.suggestedFilename()) && nameOf(text) === nameOf(start[KEYS.world]), dl.suggestedFilename());
    const d2 = await device(); const q = await d2.open("new"); await toTitle(q);
    const v = await importText(q, `  ${text} `); ok("D3 別の端末で、書き出した文字列（前後に空白）の確認が出る", /世界を読み込みます/.test(v.text), v.text);
    await Promise.all([q.waitForEvent("load"), press(q, /はい、読み込む/)]); await toTitle(q);
    ok("D4 読み込んだ世界で「続きから」が出る", (await view(q)).items.some((t) => /続き/.test(t)) && nameOf((await d2.read(V1))[KEYS.world]) === nameOf(text));
    ok("D5 例外ゼロ", !d.errors.length && !d2.errors.length, d.errors[0] ?? d2.errors[0]); await d.ctx.close(); await d2.ctx.close();
  }
  // ---------- E 旧版との同居 ----------
  {
    const d = await device(); const o = await d.open("old"); await enter(o, /物語/); await o.evaluate(() => window.__hazTest.forceDive()); await o.waitForTimeout(250); await step(o, "ArrowRight");
    await d.put({ "sekitsui.world.v0.bak": "旧い退避の目印" }); await o.evaluate(() => window.__hazTest.parkPortalNow()); await o.evaluate(() => window.__hazTest.saveDiveNow());
    const v0a = await d.read(V0);
    const n = await d.open("new"); await press(n, /閉じる/); await enter(n, /物語/); await n.evaluate(() => window.__hazTest.forceDive()); await n.waitForTimeout(250); await step(n, "ArrowLeft"); await step(n, "ArrowDown");
    await d.put({ [KEYS.worldBak]: "新しい退避の目印" }); await n.evaluate(() => window.__hazTest.parkPortalNow());
    ok("E1 新版で遊んで保存しても、旧形式の4つは変わらない", Object.values(v0a).every((x) => x !== null) && same(await d.read(V0), v0a));
    const v1a = await d.read(V1); await o.evaluate(() => window.__hazTest.setHp(33)); await step(o, "ArrowDown"); await step(o, "ArrowLeft"); await step(o, "."); await o.evaluate(() => window.__hazTest.saveDiveNow());
    const v0b = await d.read(V0);
    ok("E2 開いたままの旧版で操作して保存しても、新形式の4つは変わらない", Object.values(v1a).every((x) => x !== null) && !same(v0a, v0b) && same(await d.read(V1), v1a));
    const at = (await view(o)).st; await n.close(); await o.close(); const o2 = await d.open("old"); const s = await enter(o2, /続き/);
    ok("E3 旧版を開き直すと、旧い世界と旧い潜行で再開する", s.mode === "dive" && s.depth === at.depth && s.px === at.px && s.py === at.py, JSON.stringify([at.px, at.py, s.px, s.py]));
    ok("E4 例外ゼロ", !d.errors.length, d.errors[0]); await d.ctx.close();
  }
  // ---------- F 次の世代との同居 ----------
  async function withNext(fromTown) { // 支度：新版を開いたまま、次の世代で遊んで4つとも保存する
    const d = await device(start); const p = await d.open("new"); await enter(p, /続き/); await step(p, "ArrowDown"); await step(p, "ArrowUp");
    if (fromTown && !(await doorToTown(p))) throw new Error("支度: 扉で街へ戻れない");
    const v1 = await d.read(V1); const x = await d.open("next"); await enter(x, /物語/); await x.evaluate(() => window.__hazTest.forceDive()); await x.waitForTimeout(250); await step(x, "ArrowRight"); await step(x, "ArrowDown");
    await d.put({ [V2[1]]: "次の世代の退避の目印" }); await x.evaluate(() => { window.__hazTest.parkPortalNow(); window.__hazTest.saveDiveNow(); });
    const v2 = await d.read(V2);
    ok(`F0 支度（${fromTown ? "扉の後" : "潜行中"}）: 次の世代で保存しても …v1 は変わらない`, same(await d.read(V1), v1) && Object.values(v2).every((s) => s !== null) && v2[V2[0]].startsWith("sekitsui-save 11 world ") && (fromTown ? v1[KEYS.portal] !== null && v1[KEYS.dive] === null : v1[KEYS.dive] !== null));
    return { d, p, x, v2 };
  }
  {
    const { d, p, x, v2 } = await withNext(false);
    await step(p, "ArrowDown"); await step(p, "ArrowUp"); const a = await doorToTown(p), b = await townDoor(p); await p.waitForTimeout(300); await step(p, "ArrowDown");
    const at = (await view(p)).st, raw = await d.read(V1); await x.close(); await p.close(); const q = await d.open("new"); const s = await enter(q, /続き/), r = decodeDive("dive", (await d.read(V1))[KEYS.dive] ?? "");
    ok("F1 ア再開: 扉で往復して1歩進んだ、その状態で再開する", a && b && s.mode === "dive" && s.depth === 8 && s.px === at.px && s.py === at.py && at.py === 13 && r?.cache.length === 8 && floorsOf(r) === startFloors && nameOf(raw[KEYS.world]) === nameOf(start[KEYS.world]), JSON.stringify([a, b, s.px, s.py, at.px, at.py]));
    ok("F2 ア再開: …v2 は4つとも元のまま", same(await d.read(V2), v2)); ok("F3 ア再開: 例外ゼロ", !d.errors.length, d.errors[0]); await d.ctx.close();
  }
  for (const fromTown of [false, true]) {
    const tag = fromTown ? "扉の後" : "潜行中";
    {
      const { d, p, v2 } = await withNext(fromTown); await importText(p, otherText); await Promise.all([p.waitForEvent("load"), press(p, /はい、読み込む/)]); await toTitle(p); await p.close(); const q = await d.open("new"); await toTitle(q); const k = await d.read(V1);
      ok(`F4 イ取り込み（${tag}）: 世界が替わり、潜行と扉が消え、退避は残る`, nameOf(k[KEYS.world]) === nameOf(otherText) && k[KEYS.dive] === null && k[KEYS.portal] === null && k[KEYS.worldBak] === "退避の目印", nameOf(k[KEYS.world]));
      ok(`F5 イ取り込み（${tag}）: …v2 は4つとも元のまま・例外ゼロ`, same(await d.read(V2), v2) && !d.errors.length, d.errors[0]); await d.ctx.close();
    }
    {
      const { d, p, v2 } = await withNext(fromTown); await settings(p); await press(p, /世界を最初からやり直す/); await press(p, /^最初からやり直す$/); await Promise.all([p.waitForEvent("load"), press(p, /はい、消す/)]); await toTitle(p); await p.close(); const q = await d.open("new"); await toTitle(q); const k = await d.read(V1);
      ok(`F6 ウ削除（${tag}）: 世界・潜行・扉が消え、退避は残る`, k[KEYS.world] === null && k[KEYS.dive] === null && k[KEYS.portal] === null && k[KEYS.worldBak] === "退避の目印", JSON.stringify(Object.values(k).map((s) => s?.slice(0, 20))));
      ok(`F7 ウ削除（${tag}）: …v2 は4つとも元のまま・例外ゼロ`, same(await d.read(V2), v2) && !d.errors.length, d.errors[0]); await d.ctx.close();
    }
  }
} catch (e) { ok(`途中で止まった: ${e.message}`, false, e.stack?.split("\n")[1]); }
await browser.close(); server.close();

// ---------- G CLI ----------
{
  const save = join(dirs.new, "save"), file = join(save, "world.v1.txt"), old = join(save, "world.json"); mkdirSync(save, { recursive: true });
  const cli = (...a) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dirs.new, "src", "cli.ts"), ...a], { input: "", encoding: "utf8", timeout: 20000 });
  const ls = () => readdirSync(save).sort();
  writeFileSync(old, legacy["sekitsui.world.v0"]);
  const r0 = cli(); ok("G1 旧い world.json は読まず、変えない", !/世界を読み込/.test(r0.stdout) && readFileSync(old, "utf-8") === legacy["sekitsui.world.v0"], r0.stdout.slice(0, 200) + r0.stderr.slice(0, 200));
  const bad = otherText.replace("取り込む者", "取り込む物"); writeFileSync(file, bad); const r1 = cli();
  ok("G2 検査値の合わない世界では、エラーで止まり、変えない", r1.status === 1 && /読み込めません/.test(r1.stderr) && readFileSync(file, "utf-8") === bad && same(ls(), ["world.json", "world.v1.txt"]), `${r1.status} ${r1.stderr.slice(0, 200)}`);
  writeFileSync(file, otherText); cli("--new"); const second = readFileSync(file, "utf-8"); cli("--new");
  ok("G3 --new を2回続けると退避が2つ残り、前の退避を置き換えない", readFileSync(join(save, "world.v1.bak-1.txt"), "utf-8") === otherText && existsSync(join(save, "world.v1.bak-2.txt")) && readFileSync(join(save, "world.v1.bak-2.txt"), "utf-8") === second, ls().join(","));
  writeFileSync(file, otherText); chmodSync(save, 0o555); const r2 = cli("--new"); chmodSync(save, 0o755);
  ok("G4 退避できなければ、エラーで止まり、元のまま", r2.status === 1 && /退避できません/.test(r2.stderr) && readFileSync(file, "utf-8") === otherText, `${r2.status} ${r2.stderr.slice(0, 200)}`);
}
console.log(`\n=== e2e-save-gen：${pass}/${pass + fails.length} pass ===`);
process.exit(fails.length ? 1 : 0);
