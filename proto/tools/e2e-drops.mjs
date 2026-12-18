// 実ブラウザ E2E：武具の落ち方（段階1・1c／設計書 §10）。抽選の数そのものは tools/drop-budget.ts が見る。ここは画面側の受け渡しだけを見る。
//   宝箱＝乱数の出だしを決めて本物の場面を開き、6通りの中身がそれぞれ正しく提示されること。
//   討伐＝階の生成時に置かれた敵は落とし、後から湧いた敵は落とさないこと。関所は確定で1個。
//   空振りの救済（1d／docs/stage-1d-dry-floors-design.md の D1・D2・D5・D6・D9）＝続いた階数が、実際の経路・保存・再開・扉で正しく動くこと。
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
  const before = await logs(), opened = await T("openChestWith", vals, noStory);
  await page.waitForTimeout(380); // シートは開いて0.3秒以内のクリックを受けない（誤操作防止）
  const ask = await sheet();
  await page.locator("#sheetButtons button").first().click(); // 開ける
  await page.waitForTimeout(260);
  const left = new Map(); for (const l of before) left.set(l, (left.get(l) ?? 0) + 1);
  const after = await sheet(), tail = (await logs()).filter((l) => { const n = left.get(l) ?? 0; if (n) left.set(l, n - 1); return !n; }).join(" / "); // この箱で増えた行だけ（同じ文が前にあっても、増えた分は数える）
  await settle();
  return { opened: opened && /宝箱/.test(ask.meta), after, tail, idle: !(await sheet()).shown };
};
// ---------- 空振りの救済（1d） ----------
const dry = () => T("dryCount");
const go = async (d) => { await T("gotoDepth", d); await page.waitForTimeout(260); await settle(); return dry(); };
/** 本当に閉じて開き直す（タイトルの「続きから」）。保存した記録だけから戻る。 */
const reopen = async () => {
  await page.goto(url, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(500);
  for (let i = 0; i < 40; i++) {
    const st = await page.evaluate(() => ({ mode: (window).__hazTest?.state?.().mode, depth: (window).__hazTest?.state?.().depth, title: !!document.querySelector("#title")?.classList.contains("show"), btns: [...document.querySelectorAll("#titleMenu button")].map((b) => (b.textContent || "").trim()) }));
    if (!st.title && st.mode === "dive" && st.depth > 0 && !(await sheet()).shown) return true;
    const at = st.btns.findIndex((t) => /続きから/.test(t)), tap = at >= 0 ? at : st.btns.findIndex((t) => /触れて/.test(t)); // 音の解禁の一手が先に出ることがある
    if (st.title && tap >= 0) await page.locator("#titleMenu button").nth(tap).click({ timeout: 2000 }).catch(() => {});
    else if (!st.title && st.mode !== "dive") { console.log("  再開できず:", JSON.stringify(st)); return false; }
    await page.waitForTimeout(150);
  }
  return false;
};
const seq = [await dry(), await go(2), await go(3), await go(2), await go(3)];
ok("R1 初めて入った階でだけ増える（深度1→2→3→2→3 で 1・2・3・3・3）", seq.join("・") === "1・2・3・3・3", seq.join("・"));
await T("gotoAbyss"); await page.waitForTimeout(260); await settle();
ok("R2 奉献の階へ入っても増えない", (await dry()) === 3 && (await go(3)) === 3, `${await dry()}`);
const rate = await T("killGearCount", 3000, true);
ok("R3 率を測る口は、本体の数に触れない", rate.got > 0 && (await dry()) === 3, `武具 ${rate.got} 個・数 ${await dry()}`);
await T("parkPortalNow"); const parked = await dry(), ahead = await go(4);
const backDepth = await T("restorePortalNow"); await page.waitForTimeout(260); await settle();
ok("R4 扉で戻ると、扉の記録の数に戻る", parked === 3 && ahead === 4 && backDepth === 3 && (await dry()) === 3, `置いたとき ${parked}・先へ進んで ${ahead}・戻って ${await dry()}`);
await T("saveDiveNow");
// 項目の無い記録（1c までに書かれた記録と同じ形）から再開すると、例外なく 0。そのあと、いまの記録から戻すと 3
const bare = await page.evaluate(() => { const h = (window).__hazTest, s = h.loadDiveSnap(); if (!s || s.dryFloors !== 3) return null; delete s.dryFloors; const mode = h.resumeSnap(s), n = h.dryCount(); h.resumeSnap(h.loadDiveSnap()); return { mode, n, back: h.dryCount() }; });
ok("R16 続いた階数の無い記録から再開すると 0（例外なし）。いまの記録から戻すと 3", bare && bare.mode === "dive" && bare.n === 0 && bare.back === 3, JSON.stringify(bare));
ok("R5 閉じて開き直しても、数は同じ（3）", (await reopen()) && (await dry()) === 3, `${await dry()}`);
const pity = await openChest([0.05]); // 通常なら罠になる乱数。救済が効いて武具になる。確認の窓は settle が「見送る」で閉じる
ok("R6 2階続けて武具が無いと、次の箱から必ず武具が出る", /何かを手にした/.test(pity.tail) && /拾い物/.test(pity.after.meta) && !/罠だ/.test(pity.tail), pity.tail.slice(0, 40));
ok("R7 品を見送っても、本体の数は 0 に戻る", (await dry()) === 0, `${await dry()}`);
const away = await go(2), home = await go(3);
ok("R8 再開した階を出て戻っても、数は巻き戻らず、増えない", away === 0 && home === 0, `${away}・${home}`);
await T("saveDiveNow");
ok("R9 閉じて開き直しても 0 のまま", (await reopen()) && (await dry()) === 0, `${await dry()}`);
const plain = await openChest([0.05]);
ok("R10 次の箱は、同じ乱数で罠になる（保証が続かない）", /罠だ/.test(plain.tail) && !plain.after.shown && (await dry()) === 0, plain.tail.slice(0, 40));
// 討伐：数が 3 のとき、階に元からいた敵が武具を落とすと 0。落とさなければ 3 のまま
const up = [await go(4), await go(6), await go(7)];
const miss = await T("killNativeWith", [0.99, 0.99, 0.99]), afterMiss = await dry();
const hit = await T("killNativeWith", [0.99, 0.0]), afterHit = await dry(); await settle();
ok("R11 討伐: 武具が出なければ数はそのまま、出れば本体の数が 0", up.join("・") === "1・2・3" && miss && afterMiss === 3 && hit && afterHit === 0, `${up.join("・")} → ${afterMiss} → ${afterHit}`);
// 扉の記録だけが無い（世界の印だけが残った）とき：階を作り直すので 1
await go(8); await go(9); await T("parkPortalNow"); const before = await dry();
await page.evaluate(() => localStorage.removeItem("sekitsui.portal.v1"));
const rebuilt = await T("restorePortalNow"); await page.waitForTimeout(260); await settle();
ok("R12 扉の盤面が無く、階を作り直したときは 1 から", before === 2 && rebuilt === 9 && (await dry()) === 1, `置いたとき ${before}・作り直して ${await dry()}`);
// 主：討つと本体の数が 0
const lordAt = [await go(10), await go(11), await go(10)];
await T("killAreaBoss"); await page.waitForTimeout(200); await T("step"); await page.waitForTimeout(320);
for (let i = 0; i < 6; i++) { const b = page.locator("#sheetButtons button", { hasText: /^討つ/ }); if (await b.count()) { await b.first().click().catch(() => {}); await page.waitForTimeout(380); break; } await page.waitForTimeout(150); }
const afterLord = await dry(); await settle();
ok("R13 主: 討つと本体の数が 0", lordAt.join("・") === "2・3・3" && afterLord === 0, `${lordAt.join("・")} → ${afterLord}`);
// 新しい潜行は 0 から（深度1へ入って 1）
await go(12); await go(13); await go(14); const deep = await dry();
await T("forceDive"); await page.waitForTimeout(400); await settle();
ok("R15 新しい潜行は 0 から数え直す（深度1へ入って 1）", deep === 3 && (await dry()) === 1, `前の潜行 ${deep} → ${await dry()}`);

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
const atGate = await dry(), gate = await T("killAreaBoss", "gate"); const waiting = await T("pendingGear");
ok("K3 関所を倒すと武具が1個（手番の終わりに提示する列へ入る）", gate === true && waiting === 1, `${waiting} 個`);
ok("R14 関所: 倒すと本体の数が 0", atGate > 0 && (await dry()) === 0, `${atGate} → ${await dry()}`);

ok("例外・console.error ゼロ", errors.length === 0, errors.slice(0, 3).join(" / "));
await browser.close();
server.close();
const pass = results.filter((r) => r.pass).length;
console.log(`\n=== E2E 武具の落ち方：${pass}/${results.length} pass ===`);
process.exit(pass === results.length ? 0 : 1);
