// 街の住人が、帰還の扉の升に立って始まる「時計の下16ビット」を探す（設計書 §11.7 の 9 の固定試験の材料）。
//   ゲームの乱数の種には読み込んだ時刻の下16ビットが混ざるので、同じ記録でも住人の置かれ方は開くたびに変わる。
//   試験の側で時計を固定して、扉の字が住人に隠れて始まる値を見つける。見つけた値は e2e-capacity.mjs の PIN に書く。
//   node tools/capacity/find-pin.mjs [--from 0] [--to 400] [--want 3] [--at 28,29]
//   --at x,y  街での自分の升を x,y にした記録で探す（扉の隣の升を指定する。隣に自分が居る間、扉の升の住人は動かない）
import { chromium } from "playwright";
import { start } from "./serve.mjs";
import { pinClock } from "./e2e-lib.mjs";

const raw = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; }, arg = (n, d) => Number(raw(n, d));
const FROM = arg("--from", 0), TO = arg("--to", 400), WANT = arg("--want", 3), AT = raw("--at", null);
const EXEC = process.env.PW_CHROMIUM || process.env.EXEC || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });
const srv = await start({ walk: true });
const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, serviceWorkers: "block" });
// 扉で街へ戻った状態を作る（--at があれば、街での自分の升をそこにした記録）
{ const p = await ctx.newPage(); await p.goto(`${srv.url}walk.html?n=0&size=無し${AT ? `&at=${AT}` : ""}`); await p.waitForFunction(() => ["done", "blocked", "error"].includes(window.__walk?.stage), null, { timeout: 120000 }); const r = await p.evaluate(() => window.__walk); if (r.stage !== "done") { console.log("支度に失敗: " + JSON.stringify(r)); process.exit(1); } await p.close(); }
/** 時計を v に固定して統合版を開き、街に着いたときの「扉」の字の有無を返す。 */
async function hiddenAt(v) {
  const p = await ctx.newPage(); await p.addInitScript(pinClock, { v }); await p.goto(`${srv.origin}/new/index.html`);
  const seen = await p.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 100; i++) {
      const title = document.querySelector("#title")?.classList.contains("show"), shown = document.querySelector("#overlay")?.classList.contains("show"), st = window.__hazTest?.state?.();
      if (!title && !shown && st?.mode === "town") { const g = [...document.querySelectorAll("#grid .cell span")].map((s) => s.textContent); return { door: g.includes("扉"), at: window.__dbg().townPlayer }; }
      if (title) [...document.querySelectorAll("#titleMenu button")].find((b) => /続き/.test(b.textContent))?.click();
      else if (shown) { await sleep(340); document.querySelector("#sheetButtons button")?.click(); }
      await sleep(120);
    }
    return null;
  });
  await p.close();
  return seen;
}
const found = [];
for (let v = FROM; v < TO && found.length < WANT; v++) {
  const s = await hiddenAt(v);
  if (!s) { console.log(`${v}: 街に着かない`); continue; }
  if (!s.door) { const again = [await hiddenAt(v), await hiddenAt(v)]; const stable = again.every((x) => x && !x.door); console.log(`${v}: 扉の字が見えない（自分 ${s.at.x},${s.at.y}）。もう2回開いても${stable ? "同じ" : "同じにならない"}`); if (stable) found.push(v); }
}
await browser.close(); srv.close();
console.log(`\n見つけた値: ${found.join(", ") || "なし"}（${FROM}〜${TO - 1} を調べた）`);
