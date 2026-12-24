// 街の扉まで歩く操作の繰り返し（設計書 §11.7 の 9）。walk.html を手元の Chromium で開いて、結果を出す。
//   node tools/capacity/walk-loop.mjs [--n 100] [--size 無し] [--load 2] [--pin 76 [--pin-from 2]] [--at 28,29]
//   --at x,y  固定試験用。街での自分の升を x,y にした記録を作り、毎回その同じ記録から開き直す（walk.ts の at）
//   --load k  同じ繰り返しを、別の画面で k 本同時に走らせる（ほかの処理が動いているときの様子を見る）
//   --pin v   ゲームの乱数の種に混ざる時計の下16ビットを v に固定する（住人の置かれ方を固定する。試験の側の細工）
//   --pin-from k  統合版の k 回目の読み込みから固定する（1回目は支度、2回目が繰り返しの1回目）
import { chromium } from "playwright";
import { start } from "./serve.mjs";
import { pinClock } from "./e2e-lib.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const N = Number(arg("--n", 100)), SIZE = arg("--size", "無し"), LOAD = Number(arg("--load", 0)), PIN = arg("--pin", null), PIN_FROM = Number(arg("--pin-from", 1)), AT = arg("--at", null);
const EXEC = process.env.PW_CHROMIUM || process.env.EXEC || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });

async function one(tag) {
  const srv = await start({ walk: true }); // 1本ごとに別の、使い捨ての配信元（記憶域が空で始まる。確認のページは載らない）
  const ctx = await browser.newContext({ viewport: { width: 480, height: 1500 }, serviceWorkers: "block" });
  if (PIN !== null) await ctx.addInitScript(pinClock, { v: Number(PIN), from: PIN_FROM });
  const p = await ctx.newPage(); const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(`${srv.url}walk.html?n=${N}&size=${encodeURIComponent(SIZE)}${AT ? `&at=${AT}` : ""}`);
  await p.waitForFunction(() => ["done", "blocked", "error"].includes(window.__walk?.stage), null, { timeout: 0 });
  const r = await p.evaluate(() => window.__walk), notes = await p.evaluate(() => document.querySelector("#log").textContent.split("\n").filter(Boolean));
  await ctx.close(); srv.close();
  console.log(`${tag}: ${r.stage}  ${r.ok ?? 0}/${r.n ?? N} 回着いた（旧キー ${r.size}・始まりの升 ${(r.starts ?? []).join(" ") || "—"}・始まりの記録 ${(r.prints ?? []).length} 通り・扉の字が見えずに始まった回 ${r.hidden ?? 0}、うち自分が扉の隣に居た回 ${r.stuck ?? 0}・1回の平均 ${r.mean}ms・最長 ${r.slowest}ms）${r.why ? "  " + r.why : ""}`);
  for (const f of r.fails ?? []) console.log(`  ${f.i}回目: ${f.note}`);
  const waits = notes.filter((l) => /離れて待つ|秒まで待つ|扉の字が出た|待っても/.test(l)); if (waits.length) console.log(`  離れて待った記録 ${waits.length} 行（例: ${waits.slice(0, 2).join(" ／ ")}）`);
  for (const e of errors.slice(0, 3)) console.log("  ページの例外: " + e);
  return r.stage === "done" && r.ok === r.n;
}
const results = await Promise.all(Array.from({ length: 1 + LOAD }, (_, i) => one(i === 0 ? "本体" : `同時${i}`)));
await browser.close();
console.log(`\n=== walk-loop：${results.every(Boolean) ? "失敗なし" : "失敗あり"}（${N}回×${1 + LOAD}本・旧キー ${SIZE}${PIN !== null ? `・時計 ${PIN}` : ""}）===`);
process.exit(results.every(Boolean) ? 0 : 1);
