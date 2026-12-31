// 試験版の配信の試験：ブラウザで見る分（正本＝docs/trial-hosting-design.md §9 の G1・G3〜G6②）。外へは何も送らない。
//   正規URLへのリクエストを、手元の出力へ差し替えて開く。配布物には何も足さない。記録は、試験の側から記憶域へ入れる。
//   実行: cd proto && npm ci && PW_CHROMIUM="..." node --experimental-strip-types tools/trial-hosting/browser.mjs [--only 文字列]
//     候補の出力を試すとき（§9 の G6②「配信する6点」。作り直さず、その6点をそのまま開く。違うものなら、始める前に止まる）:
//       … browser.mjs --candidate 出力 --sha SHA --files 6点の指紋 --config 設定のハッシュ --target プロジェクト/サイト
//     付けなければ、架空の配信先で作った見本で試す。
//   playwright は package.json に入れない（ほかの e2e と同じ）。「エミュレータ」の場面は、入っている firebase を、空の HOME と架空のプロジェクトで動かす。
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { genFloor } from "../../src/dungeon.ts";
import { maxHp } from "../../src/progression.ts";
import { KEYS, decodeDive, encodeDive, encodeWorld, openWorld } from "../../src/save-format.ts";
import { createCharacter, newWorld } from "../../src/world.ts";
import { REPO, checkCandidate, checkSource } from "./build.mjs";
import { childEnv, findCli } from "./deploy.mjs";
import { TARGET as SAMPLE, prepare, serve } from "./test.mjs";
import { checkLive, hostOf, readArgs, readTarget } from "./verify.mjs";

const { chromium } = await import("playwright");
const argv = process.argv.slice(2), onlyAt = argv.indexOf("--only"), only = onlyAt < 0 ? "" : argv.splice(onlyAt, 2)[1] ?? "";
const given = argv.length ? readArgs(argv, ["candidate", "sha", "files", "config", "target"]) : null, TARGET = given ? readTarget() : SAMPLE;
if (given) checkSource(given.sha); // 試験の道具も、候補と同じコミットのもの
const candidate = given && { sha: given.sha, out: resolve(given.candidate), c: checkCandidate({ out: given.candidate, sha: given.sha, files: given.files, config: given.config, target: TARGET, targetLine: given.target }) };
const HOME_URL = `https://${hostOf(TARGET)}/`, OTHER_URL = `https://${TARGET.siteId}.firebaseapp.com/`, OLD_URL = "https://old-public.example/";
const root = mkdtempSync(join(tmpdir(), "trial-browser-")), w = await prepare(root, TARGET, candidate);
console.log(`試すもの: ${candidate ? `候補の出力 ${candidate.out}` : "見本"}（${w.a}）\n6点の指紋: ${w.cA.print}`);
const browser = await chromium.launch({ headless: true, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) });
const esbuild = createRequire(join(REPO, "proto/package.json"))("esbuild");
/** 画面の操作は、容量確認の道具（capacity/game.ts）のものを使う。枠の代わりに、開いているページそのものを渡す。 */
const helper = esbuild.buildSync({ stdin: { contents: `import { makeGame } from "./tools/capacity/game.ts"; window.__g = makeGame({ contentWindow: window, contentDocument: document }, () => {});`, resolveDir: join(REPO, "proto"), loader: "ts" }, bundle: true, format: "iife", write: false }).outputFiles[0].text;
const TYPE = { html: "text/html; charset=utf-8", js: "text/javascript", png: "image/png", webmanifest: "application/manifest+json" };
const results = [], ok = (name, cond, extra = "") => { results.push(!!cond); console.log(`${cond ? "✅" : "❌"} ${name}${extra !== "" ? `  ${extra}` : ""}`); };
const QUIET = { "sekitsui.bgm": "0", "sekitsui.muted": "1", "sekitsui.dbg": "1" };

/** 1つの端末。site.dir を替えると、配信が切り替わったことになる。 */
async function device(width = 390, dir = w.outA) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true }), site = { dir, cut: () => false, seen: [] }, errors = [];
  await ctx.route("**/*", async (route) => {
    const u = new URL(route.request().url()), f = u.pathname.slice(1) || "index.html"; site.seen.push(u.host + u.pathname);
    if (u.origin + "/" === OLD_URL) return route.fulfill({ status: 200, contentType: TYPE.html, body: "旧い公開版" });
    if (site.cut(f) || ![HOME_URL, OTHER_URL].includes(u.origin + "/")) return route.abort();
    const r = await serve(site.dir)(u.href); await route.fulfill({ status: r.status, contentType: TYPE[f.split(".").at(-1)] ?? "text/plain", headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  const open = async (url = HOME_URL) => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(url); return p; };
  const title = (p) => p.waitForFunction(() => document.querySelectorAll("#titleMenu button").length > 0);
  /** 記録を入れて、「続きから」で遊べる所まで進める。 */
  const play = async (records) => { let p = await open(); await title(p); if (records) { await p.evaluate((kv) => { localStorage.clear(); for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { ...QUIET, ...records }); await p.close(); p = await open(); } await title(p); await p.evaluate(helper); await p.evaluate(() => window.__g.resume()); return p; };
  return { ctx, site, errors, open, title, play, store: async (p) => Object.fromEntries(await p.evaluate(() => Object.entries(localStorage))) };
}
/** 深度10の主を討つ直前。主は隣に居て、体力は残り1。 */
function board(name = "ミラ", level = 40, gold = 500) {
  const AT = { x: 12, y: 12 }, world = newWorld(20261231); world.difficulty = "normal"; world.homeUnlocked = true; world.flags.push("intro_seen");
  const ch = createCharacter(world, name, "wanderer", { relation: "none" }); ch.level = level; ch.gold = gold; ch.depth = 10; ch.stats = { body: 16, power: 12, reason: 8, heart: 8 }; world.diveCount = 1;
  const cache = Array.from({ length: 10 }, (_, i) => [i + 1, genFloor(world, i + 1)]), floor = cache[9][1], boss = floor.monsters.find((m) => m.boss === "area");
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) floor.tiles[(AT.y + dy) * floor.w + AT.x + dx] = 1;
  floor.stairsUp = { x: AT.x - 3, y: AT.y - 3 }; floor.stairsDown = { x: AT.x - 3, y: AT.y + 3 };
  Object.assign(boss, { hp: 1, x: AT.x + 1, y: AT.y }); floor.monsters = [boss]; floor.fossils = []; floor.chests = []; floor.shrines = []; floor.hazards = [];
  return { [KEYS.world]: encodeWorld(world), [KEYS.dive]: encodeDive("dive", { depth: 10, hp: maxHp(ch), inAbyss: false, player: { ...AT }, floor, cache, pursuerCount: 0, turnsSinceFloor: 1 }) };
}
const boardOf = (s) => s && { depth: s.depth, door: s.floor.returnDoor ?? null, at: s.player, tiles: s.floor.tiles.join(""), boss: s.floor.monsters.some((m) => m.boss === "area" && m.hp > 0) };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const screen = (p) => p.evaluate(() => ({ dep: document.querySelector("#stTop .dep")?.textContent.replace(/\s/g, ""), cells: [...document.querySelectorAll("#grid .cell")].map((c) => c.textContent).join("|") }));

const jobs = {
  "G1 旧い公開版の記録": async () => {
    const d = await device(), old = await d.open(OLD_URL); const kv = { "sekitsui.world.v0": "旧い世界", "sekitsui.dive.v0": "旧い潜行" };
    await old.evaluate((x) => { for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); }, kv);
    const p = await d.play(board()); ok("G1 試験版から、旧い公開版の記録は見えない", !Object.keys(await d.store(p)).some((k) => k.endsWith(".v0"))); ok("G1 旧い公開版の記録は変わらない", same(Object.entries(await d.store(old)).sort(), Object.entries(kv).sort())); await d.ctx.close();
  },
  "G3 表示": async () => {
    for (const width of [320, 375, 390]) {
      const d = await device(width), p = await d.play(board("アルヴィン", 12, 1240));
      const look = () => p.evaluate(() => { const q = (s) => document.querySelector(s), n = q("#stName"), top = q("#stTop"); return { shown: ["#stName", "#stLv", "#stDepth", "#stGold", "#stVer"].map((s) => q(s).textContent.replace(/\s+/g, "")).join("｜"), name: Math.round(n.getBoundingClientRect().width), whole: n.scrollWidth <= n.clientWidth, over: Math.max(top.scrollWidth - top.clientWidth, document.documentElement.scrollWidth - innerWidth), right: Math.round(q("#stVer").getBoundingClientRect().right) }; });
      const good = (v) => v.name >= 40 && (width < 375 || v.whole) && v.over <= 0 && v.right <= width, v = await look(), want = `アルヴィン｜12｜10｜◇1240｜試験${w.a.slice(0, 7)}`;
      ok(`G3 ${width}px: 上部の表示が収まり、名前が読める`, good(v) && v.shown === want, JSON.stringify(v));
      for (const s of ["#stLv", "#stDepth", "#stGold"]) { const was = await p.evaluate((s) => { const e = document.querySelector(s), t = e.textContent; e.textContent = ""; return t; }, s); ok(`G3 ${width}px: ${s} が消えたら検出する`, (await look()).shown !== want); await p.evaluate(([s, t]) => { document.querySelector(s).textContent = t; }, [s, was]); }
      await p.evaluate((x) => { document.querySelector("#stVer").textContent = x; }, `v0.176.0-trial.${w.a.slice(0, 12)}`); ok(`G3 ${width}px: 旧い長い版表示なら検出する`, !good(await look()));
      await p.close(); const t = await d.open(); await d.title(t);
      const fits = (sel) => t.evaluate((s) => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return { text: e.textContent, fits: r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth }; }, sel);
      const a = await fits("#titleVer"); ok(`G3 ${width}px: タイトルに版と完全な SHA`, a.fits && a.text.includes(w.a) && a.text.includes(`0.176.0-trial.${w.a.slice(0, 12)}`), a.text);
      await t.waitForTimeout(340); await t.locator("#titleMenu button", { hasText: "設定" }).click(); await t.waitForFunction(() => document.querySelector("#overlay").classList.contains("show"));
      const b = await fits("#sheetHeadSub"); ok(`G3 ${width}px: 設定に版と完全な SHA`, b.fits && b.text.includes(w.a) && b.text.includes(`-trial.${w.a.slice(0, 12)}`), b.text);
      ok(`G3 ${width}px: 例外なし`, d.errors.length === 0, d.errors.join(" ")); await d.ctx.close();
    }
  },
  "G4 更新": async () => {
    const d = await device(), ver = (p) => p.evaluate(() => document.querySelector("#titleVer")?.textContent ?? ""); let p = await d.play(board());
    let moved = 0; p.on("framenavigated", () => moved++); d.site.dir = w.outB; d.site.seen.length = 0;
    await p.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); dispatchEvent(new Event("pageshow")); dispatchEvent(new Event("focus")); }); await p.waitForTimeout(1200);
    ok("G4 プレイ中に配信が替わっても、読み直さない", moved === 0 && d.site.seen.length === 0, d.site.seen.join(" "));
    for (const [dir, sha] of [[w.outB, w.b], [w.outA, w.a]]) { await p.close(); d.site.dir = dir; p = await d.open(); await d.title(p); ok(`G4 開き直すと、いまの配信の版（${dir === w.outB ? "A→B" : "B→A"}）`, (await ver(p)).includes(sha)); }
    ok("G4 SW の登録が無い", (await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)) === 0 && !d.site.seen.some((x) => x.endsWith("sw.js"))); await p.close();
    const guide = async (name, cut, dir) => { const e = await device(); e.site.dir = dir; e.site.cut = cut; const q = await e.open(); await q.waitForSelector("#trialGuide"); const s = await q.evaluate(() => ({ text: document.body.innerText, keys: localStorage.length })); ok(name, /閉じて/.test(s.text) && s.keys === 0 && e.site.seen.filter((x) => x.endsWith(".js")).length === 1, e.site.seen.join(" ")); await e.ctx.close(); };
    const crossed = join(root, "crossed"); cpSync(w.outB, crossed, { recursive: true }); cpSync(join(w.outA, "public/index.html"), join(crossed, "public/index.html"));
    await guide("G4 旧い HTML と新しい配信の交差: 案内だけを出し、新しい本体で代用しない", () => false, crossed); await guide("G4 本体を取れない: 案内だけを出す", (f) => f.startsWith("app."), w.outA); await d.ctx.close();
  },
  "G5 別ドメイン": async () => {
    const d = await device(), p = await d.open(OTHER_URL); await p.waitForSelector("#trialGuide");
    const s = await p.evaluate(() => ({ keys: localStorage.length, link: document.querySelector("#trialGuide a").href, game: !!document.querySelector("#title,#grid") }));
    ok("G5 別ドメインでは案内だけ。本体を取りに行かず、記録も作らない", s.keys === 0 && s.link === HOME_URL && !s.game && !d.site.seen.some((x) => x.endsWith(".js")), d.site.seen.join(" "));
    await p.evaluate((app) => import(app), "/" + w.cA.app); await p.waitForTimeout(500); ok("G5 別ドメインで本体を直に読み込んでも、ゲームは始まらない", (await p.evaluate(() => localStorage.length)) === 0 && !(await p.$("#titleMenu button"))); await d.ctx.close();
  },
  "G6 深度10の保存": async () => {
    const d = await device(); let p = await d.play(board());
    /** 主を討って、出た窓を進める。 */
    const kill = async (p) => { await p.evaluate(() => window.__g.step("ArrowRight")); for (let i = 0, calm = 0; i < 40 && calm < 3; i++) { await p.waitForTimeout(340); const v = await p.evaluate(() => { const { shown, head, btns } = window.__g.view(); return { shown, head, n: btns.length }; }); if (!v.shown) { calm++; continue; } calm = 0; await p.evaluate((i) => window.__g.click("#sheetButtons button", i), /決着/.test(v.head) ? 0 : v.n - 1); } };
    const saved = async (p, kind) => boardOf(decodeDive(kind, (await d.store(p))[KEYS[kind]] ?? ""));
    await kill(p); const s1 = await saved(p, "dive"), v1 = await screen(p);
    ok("G6② 主を討った直後の記録: 深度10・主は不在・扉がある", s1?.depth === 10 && !s1.boss && !!s1.door && v1.cells.includes("扉"), JSON.stringify({ ...s1, tiles: s1?.tiles.length }));
    await p.close(); p = await d.play(); const s2 = await saved(p, "dive"), v2 = await screen(p);
    ok("G6② 閉じて続きから: 記録も画面も同じ盤面", same(s1, s2) && same(v1, v2), `${v1.dep} → ${v2.dep}`);
    ok("G6② 扉をくぐって街へ", await p.evaluate(() => window.__g.doorToTown())); const s3 = await saved(p, "portal"), world = openWorld((await d.store(p))[KEYS.world]);
    ok("G6② 街での記録: 扉の盤面が残り、潜行の記録は消えている", s3 && same({ ...s3, at: 0 }, { ...s1, at: 0 }) && world.state === "ok" && world.world.town.returnPortal?.depth === 10 && !(await d.store(p))[KEYS.dive]);
    await p.close(); p = await d.play(); const walk = await p.evaluate(() => window.__g.walkToTownDoor()); ok("G6② 閉じて開き直すと、街に深度10の扉がある", /深度10/.test(walk.door ?? ""), walk.note ?? "");
    await p.evaluate(() => window.__g.press(/扉をくぐる/)); await p.waitForFunction(() => window.__hazTest.state().mode === "dive" && !document.querySelector("#overlay").classList.contains("show")); await p.waitForTimeout(400);
    const s4 = await saved(p, "dive"); ok("G6② 戻った階: 地形と扉の位置が同じで、主は復活していない", s4 && same({ ...s4, at: 0 }, { ...s1, at: 0 }) && same(s4.at, s1.door), JSON.stringify({ ...s4, tiles: s4?.tiles.length })); ok("G6② 例外なし", d.errors.length === 0, d.errors.join(" ")); await d.ctx.close();
    // 書込みを失敗させると、同じ比べ方で食い違いが出る
    const e = await device(); let q = await e.play(board()); await q.evaluate((key) => { const put = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === key) throw new DOMException("full", "QuotaExceededError"); return put.call(this, k, v); }; }, KEYS.dive);
    await kill(q); const live = await screen(q); await q.close(); q = await e.play(); const after = boardOf(decodeDive("dive", (await e.store(q))[KEYS.dive])), shown = await screen(q);
    ok("G6② 書込みの失敗を入れると、不一致として見つかる", live.cells.includes("扉") && after.boss && !after.door && !same(live, shown)); await e.ctx.close();
  },
  "エミュレータ": async () => {
    const box = join(root, "emu"), port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const n = s.address().port; s.close(() => r(n)); }); }); cpSync(w.outA, box, { recursive: true }); mkdirSync(join(root, "home"));
    const cfg = JSON.parse(readFileSync(join(box, "firebase.json"), "utf8")); writeFileSync(join(box, "firebase.json"), JSON.stringify({ ...cfg, emulators: { hosting: { host: "127.0.0.1", port }, ui: { enabled: false }, hub: { host: "127.0.0.1", port: 0 }, logging: { host: "127.0.0.1", port: 0 }, singleProjectMode: true } }));
    let log = ""; const cli = findCli(process.env), run = spawn(process.execPath, [cli.script, "emulators:start", "--only", "hosting", "--project", TARGET.projectId, "--config", "firebase.json"], { cwd: box, env: { ...childEnv(process.env), HOME: join(root, "home") }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [run.stdout, run.stderr]) s.on("data", (b) => { log += b; });
    try {
      let up = false; for (let i = 0; i < 120 && !up && run.exitCode === null; i++) { await new Promise((r) => setTimeout(r, 250)); up = /All emulators ready/.test(log); }
      const bad = up ? await checkLive(TARGET, w.cA, { fetcher: (u, o) => fetch(`http://127.0.0.1:${port}${new URL(u).pathname}`, o) }) : [`起動しない: ${log.slice(-400)}`];
      ok("G2・G4・G5 Hosting エミュレータ: 6点・ヘッダー・404（未知のパスを含む）", bad.length === 0, bad.join(" ／ "));
    } finally { if (run.exitCode === null) { run.kill("SIGINT"); await Promise.race([new Promise((r) => run.once("close", r)), new Promise((r) => setTimeout(r, 8000))]); if (run.exitCode === null) run.kill("SIGKILL"); } }
  },
};
try {
  // 場面ごとに別の端末なので、並べて走らせる
  await Promise.all(Object.entries(jobs).filter(([n]) => n.includes(only)).map(([n, f]) => f().catch((e) => ok(`${n}: 途中で止まった`, false, e.message.split("\n")[0]))));
} finally { await browser.close(); rmSync(root, { recursive: true, force: true }); }
const ng = results.filter((x) => !x).length; console.log(ng || !results.length ? `不合格 ${ng}件（全 ${results.length}件）` : `全部合格（${results.length}件）`); process.exitCode = ng || !results.length ? 1 : 0;
