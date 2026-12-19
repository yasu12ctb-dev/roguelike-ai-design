// 容量確認のページそのものを、手元の Chromium で通す（設計書 §11.2 の道具の確認。合否を決めるのは実機）。
//   1回目: Chromium の上限のまま（約524万文字）＝全部の経路が期待どおりになること・詰め物で 3 が不合格を出すこと。
//   2回目: iOS の Safari の数え方（日本語まじりの文字列は1文字2バイト・合計 5MiB）をまねた上限＝実機で起こるはずの結果の見込み。
// 実行: PW_CHROMIUM=<chromium> node tools/capacity/e2e-capacity.mjs
import { chromium } from "playwright";
import { start } from "./serve.mjs";

const EXEC = process.env.PW_CHROMIUM || process.env.EXEC || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let pass = 0; const fails = [];
const ok = (name, cond, extra = "") => { if (cond) pass++; else fails.push(name); console.log(`${cond ? "✅" : "❌"} ${name}${!cond && extra ? "  " + extra : ""}`); };
const srv = await start({ port: 0 });
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });

/** Safari の数え方をまねる。キーと値のバイト数の合計が 5MiB を超える書き込みを断る。 */
const safariQuota = () => {
  const bytes = (s) => (/[^\u0000-\u00ff]/.test(s) ? 2 : 1) * s.length, set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (this !== window.localStorage) return set.call(this, k, v);
    let total = bytes(k) + bytes(String(v));
    for (let i = 0; i < this.length; i++) { const key = this.key(i); if (key !== k) total += bytes(key) + bytes(this.getItem(key)); }
    if (total > 5 * 1024 * 1024) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return set.call(this, k, v);
  };
};

async function run(tag, init) {
  const ctx = await browser.newContext({ viewport: { width: 480, height: 1500 }, serviceWorkers: "block" });
  if (init) await ctx.addInitScript(init);
  const errors = []; let p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(srv.urls[0]); await p.click("#go");
  await p.waitForFunction(() => window.__capacity && window.__capacity.stage !== undefined, null, { timeout: 600000 });
  const mid = await p.evaluate(() => window.__capacity);
  ok(`${tag}: 「小」のイのあとで止まり、閉じて開き直すのを待つ`, mid.stage === "await-reopen", JSON.stringify(mid).slice(0, 300));
  await p.close(); p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(srv.urls[0]); // 閉じて開き直す
  await p.waitForFunction(() => window.__capacity && (window.__capacity.stage === "done" || window.__capacity.stage === "error"), null, { timeout: 600000 });
  const end = await p.evaluate(() => ({ ...window.__capacity, line: document.querySelector("#result").textContent, notes: document.querySelector("#log").textContent.split("\n").filter((l) => l && !/^[✅❌]|^──|^→|^この端末/.test(l)) }));
  await ctx.close();
  return { ...end, errors };
}
const bad = (r) => (r.results ?? []).filter((x) => !x.ok).map((x) => `${x.name}${x.detail ? "（" + x.detail + "）" : ""}`);
const of = (r, re) => (r.results ?? []).filter((x) => re.test(x.name));

try {
  const a = await run("Chromium の上限");
  console.log(a.line);
  ok("Chromium の上限: 最後まで進む", a.stage === "done", a.error);
  ok("Chromium の上限: 上限は約524万文字", a.limit > 5_000_000 && a.limit < 5_400_000, String(a.limit));
  ok("Chromium の上限: 検査の確認が2つとも通る（詰め物で 3 が不合格を出す）", of(a, /^検査の確認/).length === 2 && of(a, /^検査の確認/).every((x) => x.ok), bad(a).join("\n   "));
  ok("Chromium の上限: 大・中・小のア・イ・ウが全部期待どおり（各経路 1・3・4・5 と、小のイ 6）", of(a, /^旧キー/).length === 37 && bad(a).length === 0, `${of(a, /^旧キー/).length} 件\n   ${bad(a).join("\n   ")}`);

  const b = await run("Safari の数え方", safariQuota);
  console.log(b.line);
  ok("Safari の数え方: 最後まで進む", b.stage === "done", b.error);
  ok("Safari の数え方: 上限は約262万文字", b.limit > 2_600_000 && b.limit < 2_630_000, String(b.limit));
  ok("Safari の数え方: 検査の確認が2つとも通る", of(b, /^検査の確認/).every((x) => x.ok) && of(b, /^検査の確認/).length === 2, bad(b).join("\n   "));
  ok("Safari の数え方: 旧キー小はア・イ・ウが全部期待どおり", of(b, /^旧キー小/).length === 13 && of(b, /^旧キー小/).every((x) => x.ok), bad(b).join("\n   "));
  console.log("Safari の数え方で不合格になった項目（見込み）:\n   " + (bad(b).join("\n   ") || "なし"));
  for (const r of [a, b]) { for (const e of r.errors.slice(0, 5)) console.log("  ページの例外: " + e); for (const n of r.notes ?? []) console.log("  操作の記録: " + n); }
} catch (e) { ok(`途中で止まった: ${e.message}`, false); }
await browser.close(); srv.close();
console.log(`\n=== e2e-capacity：${pass}/${pass + fails.length} pass ===`);
process.exit(fails.length ? 1 : 0);
