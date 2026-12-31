// 実ブラウザ E2E の共通の道具（段階2c）：engine で作った世界と潜行の記録を localStorage へ入れて、「続きから」で始める（tools/playtest-deep.ts と同じやり方）。
//   場面ごとに別の BrowserContext を使う＝互いに影響しない。まとめて並べて走らせられる。使うのは tools/e2e-masterwork.ts と tools/e2e-quest-items.ts。
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEYS } from "../src/save-format.ts";

const { chromium } = await import("playwright");
const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const EXEC = process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

export type Records = { world: string | null; dive: string | null; portal?: string | null };
export type Row = { name: string; base: string; affix: string | null; enchant: number; hidden: boolean; unique: string | null; history: { kind: string; host?: string; bearer: string; gen: number; section: number }[] | null };
export type State = { gold: number; gifts: string[]; gen: number; pending: number; busy: boolean; used: number; cap: number; equipped: Row[]; bag: Row[]; stash: Row[] };
export type Sheet = { shown: boolean; head: string; text: string; list: string; buttons: string[] };

export const results: boolean[] = [];
export const ok = (name: string, cond: unknown, extra = "") => { results.push(!!cond); console.log(`${cond ? "✅" : "❌"} ${name}${extra ? "  " + extra : ""}`); };
export const errors: string[] = [];

export async function start() {
  const server = createServer(async (req, res) => {
    const u = (req.url || "/").split("?")[0], file = u === "/" ? "index.html" : u;
    try { const body = await readFile(join(WEB_DIR, file)); res.writeHead(200, { "Content-Type": MIME[extname(file)] || "text/html" }); res.end(body); }
    catch { res.writeHead(404); res.end("nf"); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r())); // ループバック限定
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });

  /** 1つの場面。put で記録を入れ、boot で起動して「続きから」まで進める。 */
  async function scene(viewport = { width: 480, height: 900 }) {
    const ctx = await browser.newContext({ viewport, serviceWorkers: "block" });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e: Error) => errors.push("pageerror: " + (e.message || e)));
    page.on("console", (m: any) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push("console.error: " + m.text()); });
    const T = (fn: string, ...a: unknown[]): Promise<any> => page.evaluate(([f, args]: any) => (window as any).__hazTest[f](...args), [fn, a]);
    const st = (): Promise<State> => T("idState");
    const wait = (ms = 340) => page.waitForTimeout(ms); // シートは開いて0.3秒以内のクリックを受けない（誤操作防止）
    const sheet = (): Promise<Sheet> => page.evaluate(() => ({
      shown: !!document.querySelector("#overlay")?.classList.contains("show"),
      head: ["#sheetHeadTitle", "#sheetHeadSub"].map((q) => document.querySelector(q)?.textContent ?? "").join("／"),
      text: document.querySelector("#sheetText")?.textContent ?? "", list: document.querySelector("#sheetList")?.textContent ?? "",
      buttons: [...document.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
    }));
    const press = async (i: number) => { await page.locator("#sheetButtons button").nth(i).click(); await wait(); };
    /** 文面が re に合う選択肢を押す。無ければ偽。 */
    const tap = async (re: RegExp) => { await wait(); const s = await sheet(), i = s.buttons.findIndex((b) => re.test(b)); if (!s.shown || i < 0) return false; await press(i); return true; };
    /** 窓が出なくなるまで進める。rule が選択肢の番号を返せばそれを、返さなければ最後の選択肢（やめる・見送る・閉じる）を押す。見た窓を返す。 */
    const drive = async (rule: (s: Sheet) => number | null = () => null, stop?: (s: Sheet) => boolean): Promise<Sheet[]> => {
      const saw: Sheet[] = [];
      for (let i = 0, calm = 0; i < 60 && calm < 2; i++) {
        await wait();
        const s = await sheet();
        if (!s.shown) { calm++; continue; }
        calm = 0; saw.push(s);
        if (stop?.(s)) return saw;
        if (await page.evaluate(() => !!document.querySelector("#sheetInputRow")?.classList.contains("show"))) await page.fill("#sheetInput", "継ぐ者").catch(() => {});
        await press(rule(s) ?? s.buttons.length - 1);
      }
      return saw;
    };
    const records = (): Promise<Records> => page.evaluate((k: typeof KEYS) => ({ world: localStorage.getItem(k.world), dive: localStorage.getItem(k.dive), portal: localStorage.getItem(k.portal) }), KEYS);
    /** 記録を入れ替えて起動し直す（省けば、いまの記録のまま＝アプリの再起動）。 */
    const boot = async (r?: Records) => {
      if (r) {
        await page.goto(url + "blank", { waitUntil: "domcontentloaded" }); // 本体の動いていない頁で書く＝起動中の保存と混ざらない
        await page.evaluate(([k, v]: any) => {
          localStorage.clear(); localStorage.setItem("sekitsui.dbg", "1");
          for (const n of ["world", "dive", "portal"]) if (v[n]) localStorage.setItem(k[n], v[n]);
        }, [KEYS, r]);
      }
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelector("#title")?.classList.contains("show"));
      await wait();
      const cont = page.locator("#titleMenu button", { hasText: "続き" }).first();
      if (!(await cont.count())) { await page.locator("#titleMenu button").first().click(); await cont.waitFor(); await wait(); } // 音声を解禁するための「最初の一手」の画面を越える
      await cont.click();
      await drive();
    };
    /** 保存を失敗させる。which＝world なら世界の記録だけ、all なら全部、null なら元へ戻す。 */
    const failSave = (which: "world" | "all" | null) => page.evaluate(([w, key]: any) => {
      const p = Storage.prototype as any; p.__set ??= p.setItem;
      p.setItem = w === null ? p.__set : function (this: Storage, k: string, v: string) { if (w === "all" || k === key) throw new DOMException("試験の失敗", "QuotaExceededError"); return p.__set.call(this, k, v); };
    }, [which, KEYS.world]);
    const logs = (): Promise<string[]> => page.evaluate(() => Array.from(document.querySelectorAll("#log > *")).map((d) => d.textContent ?? ""));
    return { ctx, page, T, st, wait, sheet, press, tap, drive, records, boot, failSave, logs };
  }
  const finish = async (label: string) => {
    ok("画面の例外が 0", errors.length === 0, [...new Set(errors)].slice(0, 4).join(" / "));
    await browser.close(); server.close();
    const bad = results.filter((r) => !r).length;
    console.log(`\n=== ${label}: ${results.length - bad}/${results.length} ===`);
    process.exit(bad ? 1 : 0);
  };
  return { scene, finish };
}
export type Scene = Awaited<ReturnType<Awaited<ReturnType<typeof start>>["scene"]>>;
/** 場面を（待ち時間がほとんどなので）同時に n 個までで並べて走らせる。1つが例外で止まっても、ほかは続ける（止まった場面は不合格として数える）。 */
export async function pool(jobs: [string, () => Promise<void>][], n = 8) {
  const rest = [...jobs];
  await Promise.all(Array.from({ length: n }, async () => { for (let j = rest.shift(); j; j = rest.shift()) try { await j[1](); } catch (e: any) { ok(`${j[0]}: 途中で止まった`, false, String(e?.message ?? e).split("\n")[0]); } }));
}
