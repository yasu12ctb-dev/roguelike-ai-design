// 容量確認のページそのものを、手元の Chromium で通す（設計書 §11.2 の道具の確認。合否を決めるのは実機）。
//   A Chromium の上限のまま（約524万文字）＝全部の経路が期待どおりになること・詰め物で操作は届くのに 3 が不合格を出すこと。
//   B iOS の Safari の数え方（日本語まじりの文字列は1文字2バイト・合計 5MiB）をまねた上限＝実機で起こるはずの結果の見込み。
//   C ページが壊れ方に気づくこと＝確認用でない記録を消さない／開き直しの間に旧キーが変わると 5 が不合格／
//     操作が届かなければ検査の確認が不合格／書き込みが全部拒まれても結果を出して終わる。
// 実行: PW_CHROMIUM=<chromium> node tools/capacity/e2e-capacity.mjs
import { chromium } from "playwright";
import { start } from "./serve.mjs";

const EXEC = process.env.PW_CHROMIUM || process.env.EXEC || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let pass = 0; const fails = [];
const ok = (name, cond, extra = "") => { if (cond) pass++; else fails.push(name); console.log(`${cond ? "✅" : "❌"} ${name}${!cond && extra ? "  " + extra : ""}`); };
const srv = await start({ port: 0 });
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });
const URL0 = srv.urls[0];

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
/** 統合版の枠が6回目に読み込まれるとき（＝?sizes=小 で、小のアの開き直し）に、旧い世界を消す。 */
const dropLegacyOnReopen = () => { if (location.pathname.startsWith("/new/")) { top.__n = (top.__n || 0) + 1; if (top.__n === 6) localStorage.removeItem("sekitsui.world.v0"); } };
/** 統合版の釦を押しても何も起きないようにする（操作が届かない状態）。 */
const deadButtons = () => { if (location.pathname.startsWith("/new/")) HTMLElement.prototype.click = function () {}; };
/** 書き込みを全部断る。 */
const noWrites = () => { Storage.prototype.setItem = function () { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); }; };

const snapshot = (p) => p.evaluate(() => ({ ...window.__capacity, line: document.querySelector("#result").textContent, keys: Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => [localStorage.key(i), localStorage.getItem(localStorage.key(i)).slice(0, 40)])),
  notes: document.querySelector("#log").textContent.split("\n").filter((l) => l && !/^[✅❌]|^──|^→|^この端末/.test(l)) }));
async function device(init, pre = {}) {
  const ctx = await browser.newContext({ viewport: { width: 480, height: 1500 }, serviceWorkers: "block" });
  if (init) await ctx.addInitScript(init);
  const errors = [];
  const open = async (query = "") => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(URL0 + query); return p; };
  if (Object.keys(pre).length) { const p = await open(); await p.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, pre); await p.close(); }
  return { ctx, errors, open };
}
const settled = (p, stages) => p.waitForFunction((ss) => window.__capacity && ss.includes(window.__capacity.stage), stages, { timeout: 600000 });
/** 釦を押して最後まで。閉じて開き直すところで止まれば、ページを閉じて開き直す。 */
async function run(tag, { init, query = "", reopen = true } = {}) {
  const d = await device(init); let p = await d.open(query);
  await p.click("#go"); await settled(p, ["await-reopen", "done", "error", "blocked"]);
  const mid = await snapshot(p);
  if (reopen) ok(`${tag}: 最後の状態のイのあとで止まり、閉じて開き直すのを待つ`, mid.stage === "await-reopen", mid.line);
  if (mid.stage === "await-reopen") { await p.close(); p = await d.open(query); await settled(p, ["done", "error"]); }
  const end = await snapshot(p); await d.ctx.close();
  return { ...end, errors: d.errors };
}
const bad = (r) => (r.results ?? []).filter((x) => !x.ok).map((x) => `${x.name}${x.detail ? "（" + x.detail + "）" : ""}`);
const of = (r, re) => (r.results ?? []).filter((x) => re.test(x.name));
const badNames = (r) => (r.results ?? []).filter((x) => !x.ok).map((x) => x.name.replace(/（.*$/, ""));
const report = (r) => { for (const x of of(r, /^検査の確認/)) console.log(`  ${x.name.slice(0, 8)}: ${x.detail}`); for (const e of r.errors.slice(0, 5)) console.log("  ページの例外: " + e); for (const n of r.notes ?? []) console.log("  操作の記録: " + n); };

try {
  // ---------- A ----------
  const a = await run("A Chromium の上限"); console.log(a.line);
  ok("A 最後まで進む", a.stage === "done", a.error);
  ok("A 上限は約524万文字", a.limit > 5_000_000 && a.limit < 5_400_000, String(a.limit));
  ok("A 検査の確認が2つとも通る（詰め物で埋めると、操作は届くのに 3 が不合格を出す）", of(a, /^検査の確認/).length === 2 && of(a, /^検査の確認/).every((x) => x.ok), bad(a).join("\n   "));
  ok("A 大・中・小のア・イ・ウが全部期待どおり（各経路 1〜5 と、小のイ 6＝46項目）", of(a, /^旧キー/).length === 46 && bad(a).length === 0, `${of(a, /^旧キー/).length} 件\n   ${bad(a).join("\n   ")}`);
  report(a);

  // ---------- B ----------
  const b = await run("B Safari の数え方", { init: safariQuota }); console.log(b.line);
  ok("B 最後まで進む", b.stage === "done", b.error);
  ok("B 上限は約262万文字", b.limit > 2_600_000 && b.limit < 2_630_000, String(b.limit));
  ok("B 検査の確認が2つとも通る", of(b, /^検査の確認/).every((x) => x.ok) && of(b, /^検査の確認/).length === 2, bad(b).join("\n   "));
  ok("B 旧キー小は16項目とも期待どおり", of(b, /^旧キー小/).length === 16 && of(b, /^旧キー小/).every((x) => x.ok), bad(b).join("\n   "));
  ok("B 旧キー大は出発点が入らない（3項目）", of(b, /^旧キー大/).length === 3 && of(b, /^旧キー大/).every((x) => !x.ok && /出発点の記録が入らない/.test(x.detail)));
  ok("B 旧キー中は、アは期待どおり、イで扉が書かれず、ウで戻れない", same(badNames(b).filter((x) => /^旧キー中/.test(x)), ["旧キー中・イ 3 記憶域が期待どおり", "旧キー中・イ 4 開き直した画面が期待どおり", "旧キー中・ウ 2 操作が届いた", "旧キー中・ウ 3 記憶域が期待どおり", "旧キー中・ウ 4 開き直した画面が期待どおり"]), badNames(b).join("\n   "));
  console.log("B で不合格になった項目（実機の見込み）:\n   " + (bad(b).join("\n   ") || "なし"));
  report(b);

  // ---------- C ----------
  { // 確認用でない記録がある配信元では、始めず、やり直さず、何も消さない
    const pre = { unrelated: "ほかの用途の値" }; const d = await device(null, pre); const p = await d.open();
    await p.click("#go"); await settled(p, ["blocked", "await-reopen", "done", "error"]); const s1 = await snapshot(p);
    ok("C1 確認用でない記録があると始めない。その値は残り、何も足さない", s1.stage === "blocked" && same(s1.keys, pre), JSON.stringify(s1.keys));
    await p.click("#reset"); await p.waitForTimeout(600); const s2 = await snapshot(p);
    ok("C2 「やり直す」も、確認用でない記録があると何も消さない", s2.stage === "blocked" && same(s2.keys, pre), JSON.stringify(s2.keys));
    await d.ctx.close();
  }
  { // 目印の無い sekitsui. の記録（本物のセーブかもしれない）がある配信元でも同じ
    const pre = { "sekitsui.world.v1": "本物かもしれない世界", "sekitsui.dive.v0": "本物かもしれない潜行" }; const d = await device(null, pre); const p = await d.open();
    await p.click("#go"); await settled(p, ["blocked", "await-reopen", "done", "error"]); const s1 = await snapshot(p);
    await p.click("#reset"); await p.waitForTimeout(600); const s2 = await snapshot(p);
    ok("C3 目印の無いセーブがあると、始めず、やり直さず、何も変えない", s1.stage === "blocked" && s2.stage === "blocked" && same(s1.keys, pre) && same(s2.keys, pre), JSON.stringify([s1.stage, s2.keys]));
    await d.ctx.close();
  }
  { // 目印がある配信元の「やり直す」は、道具が置いた記録だけを消す
    const pre = { "capacity.owner": "1", "sekitsui.world.v1": "確認用の世界", "capacity.pad": "詰め物" }; const d = await device(null, pre); const p = await d.open();
    await Promise.all([p.waitForEvent("load"), p.click("#reset")]); const s = await snapshot(p);
    ok("C4 目印があれば「やり直す」で確認用の記録が全部消える", Object.keys(s.keys).length === 0, JSON.stringify(s.keys));
    await d.ctx.close();
  }
  {
    const c = await run("C5 開き直しの間に旧キーが変わる", { init: dropLegacyOnReopen, query: "?sizes=%E5%B0%8F" });
    ok("C5 開き直しの間に旧い世界が消えると、そのアの 5 だけが不合格になる", c.stage === "done" && same(badNames(c), ["旧キー小・ア 5 旧キーが変わらない"]) && /開き直したあと: sekitsui\.world\.v0/.test(bad(c)[0]), bad(c).join("\n   ") || c.line);
    report(c);
  }
  {
    const c = await run("C6 操作が届かない", { init: deadButtons, query: "?sizes=%E7%84%A1%E3%81%97", reopen: false });
    const rows = of(c, /^検査の確認/);
    ok("C6 操作が届かなければ、検査の確認は2つとも不合格（保存の失敗と取り違えない）", c.stage === "done" && rows.length === 2 && rows.every((x) => !x.ok && /操作が届かなかった/.test(x.detail)), bad(c).join("\n   ") || c.line);
  }
  {
    const c = await run("C7 書き込みが全部拒まれる", { init: noWrites, reopen: false });
    ok("C7 書き込みが全部拒まれても、止まらずに不合格を表示して終わる", c.stage === "done" && /容量確認: 不合格/.test(c.line) && c.limit === 0 && (c.results ?? []).length === 11 && bad(c).length === 11, c.line + "\n   " + bad(c).join("\n   "));
  }
} catch (e) { ok(`途中で止まった: ${e.message}`, false, e.stack?.split("\n")[1]); }
await browser.close(); srv.close();
console.log(`\n=== e2e-capacity：${pass}/${pass + fails.length} pass ===`);
process.exit(fails.length ? 1 : 0);
/** 同じ中身か。記憶域のキーは並びが決まらないので、キーの順は見ない（配列の順は見る）。 */
function same(a, b) { const norm = (x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x); return JSON.stringify(norm(a)) === JSON.stringify(norm(b)); }
