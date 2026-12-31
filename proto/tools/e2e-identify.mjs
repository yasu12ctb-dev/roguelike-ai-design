// 実ブラウザ E2E：鑑定（段階2の 2a／docs/stage-2-items-design.md §11 の G5・G6）。engine の分は src/item-check.ts が見る。ここは画面側だけを見る。
//   G5＝未鑑定の品の窓に「装備する」が無い・荷物から装備できない・試験用の入口でも装備できない・装備中の品に未鑑定が無い。鑑定すれば装備できる。
//   G6＝隠れた部分（銘）だけが違う品の組で、拾い物の窓・しまう／見送るのログ・満杯の入れ替えの選択肢・荷物の画面・売る前の確認と売却のログ・
//       保管庫の画面・奇物堂の鑑定の一覧が、文字ごと一致する。
//   375×812 でも、最長の名前の未鑑定の品の窓が画面に収まる。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node tools/e2e-identify.mjs
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";

const WEB_DIR = decodeURIComponent(new URL("../web/", import.meta.url).pathname);
const PORT = 45700 + Math.floor(Math.random() * 900);
const EXEC = process.env.PW_CHROMIUM || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

const server = createServer(async (req, res) => {
  try {
    const url = (req.url || "/").split("?")[0];
    const body = await readFile(join(WEB_DIR, url === "/" ? "index.html" : url));
    res.writeHead(200, { "Content-Type": MIME[extname(url === "/" ? "index.html" : url)] || "text/html" });
    res.end(body);
  } catch { res.writeHead(404); res.end("nf"); }
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r)); // ループバック限定

const results = [];
const ok = (name, cond, extra = "") => { results.push({ name, pass: !!cond }); console.log(`${cond ? "✅" : "❌"} ${name}${extra ? "  " + extra : ""}`); };
const browser = await chromium.launch({ headless: true, executablePath: EXEC, args: ["--no-sandbox"] });
const errors = [];
const url = `http://127.0.0.1:${PORT}/`;

/** 1つの画面の大きさで、潜行まで進めた頁と、その頁を操作する道具を返す。 */
async function open(viewport) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + (e.message || e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console.error: " + m.text()); });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => { try { localStorage.clear(); localStorage.setItem("sekitsui.dbg", "1"); } catch {} });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const T = (fn, ...a) => page.evaluate(([f, args]) => (window).__hazTest[f](...args), [fn, a]);
  const sheet = () => page.evaluate(() => ({
    shown: !!document.querySelector("#overlay")?.classList.contains("show"),
    head: ["#sheetHeadTitle", "#sheetHeadSub"].map((q) => document.querySelector(q)?.textContent ?? "").join("／"),
    text: document.querySelector("#sheetText")?.textContent ?? "",
    list: document.querySelector("#sheetList")?.textContent ?? "",
    buttons: [...document.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
  }));
  const wait = (ms = 380) => page.waitForTimeout(ms); // シートは開いて0.3秒以内のクリックを受けない（誤操作防止）
  /** 文面が re に合う選択肢を押す。無ければ偽。 */
  const tap = async (re) => {
    const s = await sheet(), i = s.buttons.findIndex((b) => re.test(b));
    if (!s.shown || i < 0) return false;
    await page.locator("#sheetButtons button").nth(i).click();
    await wait();
    return true;
  };
  const settle = async () => { for (let i = 0; i < 12 && (await sheet()).shown; i++) { await page.locator("#sheetButtons button").last().click().catch(() => {}); await wait(); } };
  const logs = () => page.evaluate(() => Array.from(document.querySelectorAll("#log > *")).map((d) => d.textContent ?? ""));
  /** before のあとに増えたログの行（同じ文が前にもあるので、個数で差を取る）。 */
  const grown = async (before) => { const left = new Map(); for (const l of before) left.set(l, (left.get(l) ?? 0) + 1); return (await logs()).filter((l) => { const n = left.get(l) ?? 0; if (n) left.set(l, n - 1); return !n; }); };
  for (let i = 0; i < 80; i++) {
    const st = await page.evaluate(() => ({
      title: !!document.querySelector("#title")?.classList.contains("show"),
      titleBtns: [...document.querySelectorAll("#titleMenu button")].map((b) => (b.textContent || "").trim()),
      shown: !!document.querySelector("#overlay")?.classList.contains("show"),
      hasInput: !!document.querySelector("#sheetInputRow")?.classList.contains("show"),
      head: ["#sheetHeadTitle", "#sheetHeadSub"].map((q) => document.querySelector(q)?.textContent ?? "").join(" "),
      btns: [...document.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
      mode: (window).__hazTest?.state?.().mode ?? null,
    }));
    if (st.mode === "dive" && !st.shown) break;
    if (!st.shown && !st.title && (st.mode === "town" || st.mode === "interior")) { await page.evaluate(() => (window).__hazTest?.forceDive?.()); await wait(300); continue; }
    if (st.title) { const idx = Math.max(0, st.titleBtns.findIndex((t) => /物語|続き|はじま|触れて/.test(t))); await page.locator("#titleMenu button").nth(idx).click({ timeout: 3000 }).catch(() => {}); await wait(120); continue; }
    if (st.shown) {
      if (st.hasInput) await page.fill("#sheetInput", "検証者").catch(() => {});
      const di = /難易度/.test(st.head) ? st.btns.findIndex((t) => /ふつう|normal|標準/i.test(t)) : -1;
      await page.locator("#sheetButtons button").nth(di >= 0 ? di : 0).click().catch(() => {}); await wait(120); continue;
    }
    await wait(80);
  }
  for (let i = 0; i < 4; i++) { await settle(); await wait(300); } // 潜行の始まりに続けて出る手引きの窓を、出尽くすまで閉じる
  const mode = await page.evaluate(() => (window).__hazTest?.state?.().mode ?? null);
  await T("clearMons"); // 敵に手番を取られないようにする（窓の試験は盤面を使わない）
  return { ctx, page, T, sheet, wait, tap, settle, logs, grown, mode };
}

// ================= 480×900：G5・G6 =================
const A = await open({ width: 480, height: 900 });
ok("潜行(dive)へ到達", A.mode === "dive");
const { T, sheet, wait, tap, settle, logs, grown } = A;
const HIDDEN = /装備する/; // 未鑑定の品の窓・荷物の窓に、出てはいけない選択肢

/** 1つの（基・銘・強化）の未鑑定の品で、決まった手順を歩き、見えた文字を全部並べて返す（G6 の比較の材料）。 */
async function walk(base, affix, enc) {
  const out = [], flags = { made: true, noEquipAtPickup: true, noEquipInBag: true };
  const snap = async (label) => { const s = await sheet(); out.push(`【${label}】${s.shown ? "" : "（窓なし）"}${s.head}｜${s.text}｜${s.list}｜${s.buttons.join("¦")}`); return s; };
  const note = async (label, before) => { out.push(`【${label}のログ】${(await grown(before)).join(" / ")}`); };
  await settle(); await T("idReset", 500, 1);
  // ① 拾い物の窓 → 荷物にしまう
  let before = await logs();
  flags.made = !!(await T("idPickup", base, affix, enc)); await wait();
  let s = await snap("拾い物の窓");
  if (s.buttons.some((b) => HIDDEN.test(b)) || !s.buttons.some((b) => /荷物にしまう/.test(b)) || !s.buttons.some((b) => /見送る/.test(b))) flags.noEquipAtPickup = false;
  await tap(/荷物にしまう/); await note("しまう", before); await settle();
  // ② 拾い物の窓 → 見送る
  before = await logs();
  await T("idPickup", base, affix, enc); await wait(); await snap("拾い物の窓（2個目）");
  await tap(/見送る/); await note("見送る", before); await settle();
  // ③ 満杯の入れ替え（荷物をこの品で埋めてから、鑑定済みの短刀を拾ってしまう）
  await T("idFill", base, affix, enc);
  before = await logs();
  await T("idPickup", "短刀", null, 0); await wait(); await tap(/荷物にしまう/);
  await snap("満杯の入れ替え");
  await tap(/置いて入れ替える/); await note("入れ替え", before); await settle();
  // ④ 荷物の画面 → 未鑑定の品の窓
  await T("idReset", 500, 1); await T("idStow", base, affix, enc, 1);
  await T("idOpen", "gear"); await wait(); await snap("荷物の画面");
  await tap(/^武具\(/); s = await snap("荷物の中の未鑑定の品");
  if (s.buttons.some((b) => HIDDEN.test(b)) || !s.buttons.some((b) => /巻物で鑑定する/.test(b)) || !s.buttons.some((b) => /置いていく/.test(b))) flags.noEquipInBag = false;
  await tap(/^戻る$/); await tap(/^閉じる$/); await settle();
  // ⑤ 武具屋で売る（一覧 → 確認 → 売却のログ）
  before = await logs();
  await T("idOpen", "smithSell"); await wait(); await snap("武具屋で売る");
  await page_tapFirst(); await snap("売る前の確認");
  await tap(/^売る$/); await note("売却", before); await settle();
  // ⑥ 保管庫（預ける一覧 → 預けたログ → 保管庫の画面）
  await T("idStow", base, affix, enc, 1);
  before = await logs();
  await T("idOpen", "homeDeposit"); await wait(); await snap("保管庫へ預ける");
  await tap(/^荷物の武具：/); await note("預ける", before); await tap(/^やめる$/); await settle();
  await T("idOpen", "homeView"); await wait(); await snap("保管庫の画面"); await settle();
  // ⑦ 奇物堂の鑑定の一覧
  await T("idStow", base, affix, enc, 1);
  await T("idOpen", "appraise"); await wait(); await snap("奇物堂の鑑定の一覧");
  await tap(/^やめる$/); await settle();
  return { out, flags };
}
async function page_tapFirst() { await A.page.locator("#sheetButtons button").first().click(); await wait(); }

const PAIRS = [
  ["長剣", ["push", "hungry", "riposte"], 1],  // 恵・蝕（隠れた深蝕つき）・剣だけの銘
  ["革鎧", ["thorn", "devour", "serene"], 0],  // 防具。恵・蝕・浄
  ["薙鎌", ["close", "cursing"], 1],            // 薙刀（発動の説明つきの基）
];
const NAMES = { push: "押しの", hungry: "飢えた", riposte: "返しの", thorn: "棘の", devour: "喰らう", serene: "静謐な", close: "懐の", cursing: "呪詛の" };
for (const [base, keys, enc] of PAIRS) {
  const walks = [];
  for (const k of keys) walks.push(await walk(base, k, enc));
  const first = walks[0];
  ok(`G5 ${base}: 未鑑定の品の拾い物の窓に「装備する」が無い（しまう・見送るだけ）`, walks.every((w) => w.flags.made && w.flags.noEquipAtPickup), first.out[0].slice(0, 120));
  ok(`G5 ${base}: 荷物の中の未鑑定の品の窓に「装備する」が無い（巻物で鑑定する・置いていく）`, walks.every((w) => w.flags.noEquipInBag), first.out.find((l) => l.startsWith("【荷物の中の未鑑定の品】"))?.slice(0, 140));
  for (let i = 1; i < walks.length; i++) {
    const diff = first.out.map((l, j) => (l === walks[i].out[j] ? null : `${l}\n      ≠ ${walks[i].out[j]}`)).filter(Boolean);
    ok(`G6 ${base}+${enc}: 銘「${NAMES[keys[0]]}」と「${NAMES[keys[i]]}」で、見える文字が全部同じ（${first.out.length} 場面）`, first.out.length === walks[i].out.length && !diff.length, diff[0] ?? "");
  }
  const all = walks.flatMap((w) => w.out).join("\n");
  ok(`G6 ${base}: どの場面にも、銘の名前と深蝕の説明が出ない`, !keys.some((k) => all.includes(NAMES[k])) && !all.includes("深蝕＋") && !all.includes("深蝕−"), keys.filter((k) => all.includes(NAMES[k])).map((k) => NAMES[k]).join("、"));
  ok(`${base}: 場面がどれも開いた（窓なしが無い）・名前は「何かを帯びた${base}${enc ? `+${enc}` : ""}」`, !all.includes("（窓なし）") && first.out[0].includes(`何かを帯びた${base}${enc ? `+${enc}` : ""}`), first.out.filter((l) => l.includes("（窓なし）")).join(" ").slice(0, 160));
}

// ---------- G5：試験用の入口でも、未鑑定の品は装備できない ----------
await settle(); await T("idReset", 500, 2);
const eq0 = JSON.stringify((await T("idState")).equipped);
ok("G5 試験用の入口（equipItem 経由）に未鑑定の品を渡すと断られ、装備が変わらない", (await T("idTryEquip", "長剣", "push", 1)) === false && JSON.stringify((await T("idState")).equipped) === eq0, eq0);
ok("鑑定済みの品は、同じ入口で装備できる", (await T("idTryEquip", "長剣", null, 1)) === true && (await T("idState")).equipped.some((e) => e.name === "長剣+1"));

// ---------- 鑑定の巻物：荷物の窓から1品を鑑定 → 装備できるようになる ----------
await T("idStow", "長剣", "push", 1, 1);
let before = await logs();
await T("idOpen", "gear"); await wait(); await tap(/^武具\(/); await tap(/巻物で鑑定する/);
let st = await T("idState");
ok("巻物で鑑定すると、鑑定済みになり、名前が本当の名前へ戻り、巻物が1本減る", st.bag.length === 1 && !st.bag[0].hidden && st.bag[0].name === "押しの長剣+1" && st.tomes === 1, JSON.stringify(st.bag) + ` 巻物 ${st.tomes}`);
ok("鑑定のログに、本当の名前が出る", (await grown(before)).some((l) => l.includes("押しの長剣+1")), (await grown(before)).join(" / ").slice(0, 120));
await settle();
await T("idOpen", "gear"); await wait(); await tap(/^武具\(/);
let s = await sheet();
ok("鑑定した品の窓には「装備する」が出る", s.buttons.some((b) => /^装備する$/.test(b)), s.buttons.join("¦"));
await tap(/^装備する$/); await settle();
st = await T("idState");
ok("鑑定した品を装備できる", st.equipped.some((e) => e.name === "押しの長剣+1"), JSON.stringify(st.equipped));

// ---------- 奇物堂の鑑定：定額の鑑定料・金が足りないときは鑑定しない ----------
await T("idReset", 5, 0); await T("idStow", "革鎧", "devour", 0, 1);
await T("idOpen", "appraise"); await wait();
s = await sheet();
ok("奇物堂の一覧は、伏せた名前と定額の鑑定料（12金）", s.buttons[0] === "何かを帯びた革鎧（被ダメ−1） → 鑑定料 12金" || /^何かを帯びた革鎧.*鑑定料 12金$/.test(s.buttons[0] ?? ""), s.buttons[0]);
await A.page.locator("#sheetButtons button").first().click(); await wait();
s = await sheet(); st = await T("idState");
ok("金が足りないと鑑定されない（品は未鑑定のまま・金は減らない）", /金が足りない/.test(s.text) && st.bag[0].hidden && st.gold === 5, `${s.text} ${JSON.stringify(st.bag)}`);
await settle();
await T("idReset", 100, 0); await T("idStow", "革鎧", "devour", 0, 1);
before = await logs();
await T("idOpen", "appraise"); await wait(); await A.page.locator("#sheetButtons button").first().click(); await wait();
st = await T("idState");
const told = (await grown(before)).join(" / ");
ok("奇物堂で鑑定すると、12金を払い、本当の名前と深蝕が見える", st.gold === 88 && st.bag.length === 1 && !st.bag[0].hidden && st.bag[0].name === "喰らう革鎧" && told.includes("喰らう革鎧") && told.includes("深蝕＋"), `金 ${st.gold} ${told.slice(0, 120)}`);
await settle();

// ---------- 転売：奇物堂で買ってすぐ武具屋で売っても、金貨は増えない（初回の実装検収の P1-01 の回帰） ----------
// 値段は一律（Lv1〜3 は 26金）。見えている部分の評価がいちばん高い品（戦斧+2）が棚に出るまで開き直して、買って、売る。
await settle(); await T("idReset", 26, 0); await T("idSeed", 781);
let bought = null, reopened = 0;
for (; reopened < 80 && !bought; reopened++) {
  await T("idOpen", "oddmentsBuy"); await wait();
  s = await sheet();
  const i = s.buttons.findIndex((b) => /戦斧\+2/.test(b));
  if (i < 0) { await tap(/^やめる$/); continue; }
  bought = s.buttons[i];
  await A.page.locator("#sheetButtons button").nth(i).click(); await wait();
}
await settle();
st = await T("idState");
ok("奇物堂の棚に、評価がいちばん高い品（戦斧+2）が 26金で出て、未鑑定のまま買える", !!bought && /／26金$/.test(bought) && st.gold === 0 && st.bag.length === 1 && st.bag[0].hidden, `${reopened} 回目: ${bought} 所持 ${st.gold}金 ${JSON.stringify(st.bag)}`);
await T("idOpen", "smithSell"); await wait();
const offer = (await sheet()).buttons[0];
await A.page.locator("#sheetButtons button").first().click(); await wait(); await tap(/^売る$/); await settle();
st = await T("idState");
ok("買った品をすぐ武具屋で売っても、金貨は増えない（26金で買って、売ったあとは 26金より少ない）", st.bag.length === 0 && st.gold > 0 && st.gold < 26, `${offer} → 所持 ${st.gold}金`);

// ---------- 装備中の品に、未鑑定の品が無い ----------
st = await T("idState");
ok("G5 ここまでの操作のあと、装備中の品に未鑑定が無い", st.equipped.length > 0 && st.equipped.every((e) => !e.hidden), JSON.stringify(st.equipped));
await A.ctx.close();

// ================= 375×812：最長の名前の未鑑定の品の窓が収まる =================
const B = await open({ width: 375, height: 812 });
ok("375×812: 潜行(dive)へ到達", B.mode === "dive");
await B.settle(); await B.T("idReset", 500, 1);
for (const [base, affix, enc] of [["怯ませの鎧", "foresee", 2], ["深淵の刃", "firstcut", 2], ["十文字槍", "firstcut", 2]]) {
  const made = await B.T("idPickup", base, affix, enc); await B.wait();
  const fit = await B.page.evaluate(() => {
    const sh = document.querySelector("#sheet").getBoundingClientRect(), btns = [...document.querySelectorAll("#sheetButtons button")];
    return {
      shown: !!document.querySelector("#overlay")?.classList.contains("show"),
      inside: sh.left >= 0 && sh.right <= innerWidth + 0.5 && sh.top >= 0 && sh.bottom <= innerHeight + 0.5,
      noSideScroll: document.documentElement.scrollWidth <= innerWidth && document.querySelector("#sheet").scrollWidth <= document.querySelector("#sheet").clientWidth,
      buttonsVisible: btns.length === 2 && btns.every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 0.5 && r.left >= 0 && r.right <= innerWidth + 0.5 && b.scrollWidth <= b.clientWidth + 1; }),
      text: document.querySelector("#sheetText")?.textContent ?? "",
    };
  });
  ok(`375×812: 「何かを帯びた${base}+${enc}」の拾い物の窓が画面に収まる（横スクロールなし・2つの選択肢が見える）`, made && fit.shown && fit.inside && fit.noSideScroll && fit.buttonsVisible && fit.text.includes(`何かを帯びた${base}+${enc}`), JSON.stringify(fit).slice(0, 200));
  await B.tap(/荷物にしまう/); await B.settle();
}
await B.T("idOpen", "gear"); await B.wait();
const grid = await B.page.evaluate(() => ({
  noSideScroll: document.documentElement.scrollWidth <= innerWidth && document.querySelector("#sheet").scrollWidth <= document.querySelector("#sheet").clientWidth,
  cells: [...document.querySelectorAll("#sheetButtons .selgrid button")].filter((b) => /^武具\(/.test((b.textContent || "").trim())).map((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; }),
}));
ok("375×812: 荷物の画面で、未鑑定の品の行が横にはみ出さない", grid.noSideScroll && grid.cells.length === 3 && grid.cells.every(Boolean), JSON.stringify(grid));
await B.settle(); await B.ctx.close();

ok("ページ例外・console.error なし", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close(); server.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n=== e2e-identify: ${results.length - failed.length}/${results.length} pass ===`);
process.exit(failed.length ? 1 : 0);
