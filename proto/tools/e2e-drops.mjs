// 実ブラウザ E2E：武具の落ち方（段階1・1c／設計書 §10）。抽選の数そのものは tools/drop-budget.ts が見る。ここは画面側の受け渡しだけを見る。
//   宝箱＝乱数の出だしを決めて本物の場面を開き、6通りの中身がそれぞれ正しく提示されること。
//   討伐＝階の生成時に置かれた敵は落とし、後から湧いた敵は落とさないこと。関所は確定で1個。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node tools/e2e-drops.mjs
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";

const WEB_DIR = decodeURIComponent(new URL("../web/", import.meta.url).pathname);
const PORT = 44700 + Math.floor(Math.random() * 900);
const EXEC = process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

const server = createServer(async (req, res) => {
  try {
    const url = (req.url || "/").split("?")[0];
    const file = url === "/" ? "index.html" : url;
    const body = await readFile(join(WEB_DIR, file));
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "text/html" });
    res.end(body);
  } catch { res.writeHead(404); res.end("nf"); }
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r)); // ループバック限定

const results = [];
const ok = (name, cond, extra = "") => { results.push({ name, pass: !!cond }); console.log(`${cond ? "✅" : "❌"} ${name}${extra ? "  " + extra : ""}`); };

const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, serviceWorkers: "block" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + (e.message || e)));
page.on("console", (m) => { if (m.type() === "error") errors.push("console.error: " + m.text()); });

const url = `http://127.0.0.1:${PORT}/`;
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.evaluate(() => { try { localStorage.clear(); localStorage.setItem("sekitsui.dbg", "1"); } catch {} });
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(400);

async function reachDive() {
  for (let i = 0; i < 80; i++) {
    const st = await page.evaluate(() => ({
      title: !!document.querySelector("#title")?.classList.contains("show"),
      titleBtns: [...document.querySelectorAll("#titleMenu button")].map((b) => (b.textContent || "").trim()),
      shown: !!document.querySelector("#overlay")?.classList.contains("show"),
      hasInput: !!document.querySelector("#sheetInputRow")?.classList.contains("show"),
      meta: document.querySelector("#sheetMeta")?.textContent || "",
      btns: [...document.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
      mode: (window).__hazTest?.state?.().mode ?? null,
    }));
    if (st.mode === "dive") return true;
    if (!st.shown && !st.title && (st.mode === "town" || st.mode === "interior")) {
      const ok2 = await page.evaluate(() => (window).__hazTest?.forceDive?.());
      if (ok2) { await page.waitForTimeout(300); const m = await page.evaluate(() => (window).__hazTest?.state?.().mode); if (m === "dive") return true; }
    }
    if (st.title) { const idx = Math.max(0, st.titleBtns.findIndex((t) => /物語|続き|はじま|触れて/.test(t))); await page.locator("#titleMenu button").nth(idx).click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(120); continue; }
    if (st.shown) {
      if (st.hasInput) await page.fill("#sheetInput", "検証者").catch(() => {});
      if (/難易度/.test(st.meta)) { const di = st.btns.findIndex((t) => /ふつう|normal|標準/i.test(t)); await page.locator("#sheetButtons button").nth(di >= 0 ? di : 0).click().catch(() => {}); await page.waitForTimeout(120); continue; }
      await page.locator("#sheetButtons button").nth(0).click().catch(() => {}); await page.waitForTimeout(120); continue;
    }
    await page.waitForTimeout(80);
  }
  return false;
}
ok("潜行(dive)へ到達", await reachDive());


const T = (fn, ...a) => page.evaluate(([f, args]) => (window).__hazTest[f](...args), [fn, a]);
const sheet = () => page.evaluate(() => ({ shown: !!document.querySelector("#overlay")?.classList.contains("show"), meta: ["#sheetHeadTitle", "#sheetHeadSub"].map((q) => document.querySelector(q)?.textContent || "").join(" ── "), text: document.querySelector("#sheetText")?.textContent || "" }));
const settle = async () => { for (let i = 0; i < 12 && (await sheet()).shown; i++) { await page.locator("#sheetButtons button").last().click().catch(() => {}); await page.waitForTimeout(380); } };
const logs = () => page.evaluate(() => Array.from(document.querySelectorAll("#log > *")).map((d) => d.textContent ?? ""));
const openChest = async (vals, noStory = false) => {
  await settle();
  const before = new Set(await logs()), opened = await T("openChestWith", vals, noStory);
  await page.waitForTimeout(380); // シートは開いて0.3秒以内のクリックを受けない（誤操作防止）
  const ask = await sheet();
  await page.locator("#sheetButtons button").first().click(); // 開ける
  await page.waitForTimeout(260);
  const after = await sheet(), tail = (await logs()).filter((l) => !before.has(l)).join(" / "); // この箱で増えた行だけ
  await settle();
  return { opened: opened && /宝箱/.test(ask.meta), after, tail, idle: !(await sheet()).shown };
};
await T("gotoDepth", 44); await page.waitForTimeout(260); await settle();

const art = await openChest([0.001, 0.5]);
ok("C1 秘宝: 告げて、装備の確認を出す", /秘宝が眠っていた/.test(art.tail) && /拾い物/.test(art.after.meta), art.after.text.slice(0, 40));
const trap = await openChest([0.9, 0.05]);
ok("C2 罠: 告げて、武具の確認は出ない", /罠だ/.test(trap.tail) && !trap.after.shown, trap.tail.slice(0, 50));
const keep = await openChest([0.9, 0.2]);
ok("C3 拾得品: 物語が開く", /拾得品/.test(keep.after.meta), keep.after.meta);
const gear = await openChest([0.9, 0.28]);
ok("C4 武具: 装備の確認を出す", /何かを手にした/.test(gear.tail) && /拾い物/.test(gear.after.meta) && !/秘宝/.test(gear.tail), gear.after.text.slice(0, 40));
const story = await openChest([0.9, 0.9]);
ok("C5 所見: 一文が出て、武具の確認は出ない", story.tail.length > 0 && !/拾い物/.test(story.after.meta) && !/何かを手にした|金貨が残っていた|罠だ|秘宝/.test(story.tail), story.tail.slice(0, 60));
const gold = await openChest([0.9, 0.9], true);
ok("C6 所見が引けないとき: 金貨になり、武具は出ない", /金貨が残っていた/.test(gold.tail) && !gold.after.shown, gold.tail);
ok("C7 どの箱のあとも操作へ戻る", [art, trap, keep, gear, story, gold].every((r) => r.opened && r.idle));

await T("gotoDepth", 7); await page.waitForTimeout(260); await settle();
const mine = await T("killGearCount", 6000, true), late = await T("killGearCount", 6000, false), want = 6000 * 0.5 / mine.spawned;
ok("K1 階に元からいた敵: 1階あたり0.5個の割合で落とす", Math.abs(mine.got - want) < want * 0.35, `${mine.got} 個（見込み ${want.toFixed(0)}）`);
ok("K2 後から湧いた敵: 落とさない", late.got === 0, `${late.got} 個`);
await T("gotoDepth", 5); await page.waitForTimeout(260); await settle();
const gate = await T("killAreaBoss", "gate"); const waiting = await T("pendingGear");
ok("K3 関所を倒すと武具が1個（手番の終わりに提示する列へ入る）", gate === true && waiting === 1, `${waiting} 個`);

ok("例外・console.error ゼロ", errors.length === 0, errors.slice(0, 3).join(" / "));
await browser.close();
server.close();
const pass = results.filter((r) => r.pass).length;
console.log(`\n=== E2E 武具の落ち方：${pass}/${results.length} pass ===`);
process.exit(pass === results.length ? 0 : 1);
