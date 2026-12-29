// 実ブラウザ E2E：銘の挙動（段階2の 2b／docs/stage-2-items-design.md §11 の G11・G12）。engine の分（G10 と G11 の表）は src/item-check.ts が見る。
//   G12＝23種の銘ごとに、①その発動源で銘なしの同じ品と結果が違う ②隣の発動源（§9.3.1 の「効かない例」）では銘なしと結果が同じ。
//   G11＝荷物の品は効かない／「見切りの」で延びた好機の間に防具を外すと2手へ切り詰める／街の防衛戦では効かない／
//        外した銘が作った一時の状態（ただの1歩・貫いたあとの会心）が消える。
//   どの比較も「同じ基・同じ強化で、銘だけが違う品」の組で行う。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node tools/e2e-affix.mjs
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";

const WEB_DIR = decodeURIComponent(new URL("../web/", import.meta.url).pathname);
const PORT = 46700 + Math.floor(Math.random() * 900);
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

const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, serviceWorkers: "block" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push("pageerror: " + (e.message || e)));
page.on("console", (m) => { if (m.type() === "error") errors.push("console.error: " + m.text()); });
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.evaluate(() => { try { localStorage.clear(); localStorage.setItem("sekitsui.dbg", "1"); } catch {} });
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(400);
const T = (fn, ...a) => page.evaluate(([f, args]) => (window).__hazTest[f](...args), [fn, a]);
const wait = (ms = 380) => page.waitForTimeout(ms); // シートは開いて0.3秒以内のクリックを受けない（誤操作防止）
const shown = () => page.evaluate(() => !!document.querySelector("#overlay")?.classList.contains("show"));
const settle = async () => { for (let i = 0; i < 12 && (await shown()); i++) { await page.locator("#sheetButtons button").last().click().catch(() => {}); await wait(); } };
const logs = () => page.evaluate(() => Array.from(document.querySelectorAll("#log > *")).map((d) => d.textContent ?? ""));
for (let i = 0; i < 80; i++) { // 題字 → 新しい物語 → 街 → 潜行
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
  if (st.title) { const idx = Math.max(0, st.titleBtns.findIndex((t) => /物語|続き|はじま|触れて/.test(t))); await page.locator("#titleMenu button").nth(idx).click({ timeout: 3000 }).catch(() => {}); await wait(200); continue; }
  if (st.shown) {
    if (st.hasInput) await page.fill("#sheetInput", "検証者").catch(() => {});
    const di = /難易度/.test(st.head) ? st.btns.findIndex((t) => /ふつう|normal|標準/i.test(t)) : -1;
    await page.locator("#sheetButtons button").nth(di >= 0 ? di : 0).click().catch(() => {}); await wait(120); continue;
  }
  await wait(80);
}
for (let i = 0; i < 4; i++) { await settle(); await wait(300); } // 潜行の始まりに続けて出る手引きの窓を、出尽くすまで閉じる
ok("潜行(dive)へ到達", (await T("afxState")).mode === "dive");
await T("afxSet", { body: 12 }); // 数発の被弾に耐える体力にする（近接の威力は力で決まるので変わらない）

// ---------- 道具 ----------
const ENC = 3;                                  // 武器は +3 にそろえる（倍率の差が、四捨五入で消えない威力にする）
const SWORD = "双刃", SPEAR = "十文字槍", NAG = "大薙刀", ARMOR = "鎖帷子";
const st = () => T("afxState");
const mon = async (id) => (await T("afxMons")).find((m) => m.id === id);
/** 盤面を作り直し、装備を整える。gear＝{ w:[基, 銘], a:[基, 銘], bag:[[基, 銘], …] }。省いた枠は銘なし。 */
async function setup(gear = {}) {
  await settle();
  await T("idReset", 500, 0);
  await T("afxArena", 4);
  await T("afxDoff", "relic"); // 秘宝は、要る試験が自分で着ける（時計が残ると、被弾がときどき逸れる）
  const w = gear.w ?? [SWORD, null], a = gear.a ?? [ARMOR, null];
  const okW = await T("afxWear", w[0], w[1], ENC), okA = await T("afxWear", a[0], a[1], 0);
  for (const [b, k] of gear.bag ?? []) if (!(await T("afxStow", b, k, b === ARMOR ? 0 : ENC))) throw new Error(`荷物へ入れられない: ${b} ${k}`);
  if (!okW || !okA) throw new Error(`装備できない: ${JSON.stringify(gear)}`);
  await T("afxArena", 4); // 装備を替えたあとの状態から始める
}
/** 方向（0,0 は待機）を、本体の入力の合流点へ入れる。 */
const act = async (dx = 0, dy = 0) => { await T("afxDir", dx, dy); await wait(140); if (await shown()) await settle(); };
const cast = async (key) => { await T("cast", key); await wait(140); if (await shown()) await settle(); };
const W = (k) => ({ w: [SWORD, k] }), A = (k) => ({ a: [ARMOR, k] });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

/** 東隣の敵へ1回当てる。o.via＝"spell"（術）・"throw"（投げ物。敵は2マス東）・"mate"（相棒の攻撃。自分は待つ）。省くと自分の近接。 */
async function strike(gear, o = {}) {
  await setup(gear);
  const hp0 = o.hp ?? 200, via = o.via ?? (o.spell ? "spell" : "melee"), dx = via === "throw" ? 2 : 1;
  const id = await T("afxSpawn", dx, 0, { hp: hp0, maxHp: o.maxHp ?? 200, dmg: 1, boss: o.boss });
  const id2 = o.second ? await T("afxSpawn", o.second[0], o.second[1], { hp: 200, maxHp: 200, dmg: 1 }) : null;
  if (o.ally) await T("afxAlly", dx + 1, 0); // 敵の向こう隣に味方＝挟撃
  if (via === "mate") { await T("afxMate", 2, -1, 5); await T("afxPlan"); } // 相棒は敵の斜め隣（自分からは離す）。予告した一手で殴る
  const s0 = await st();
  if (o.selfHp) await T("afxSet", { hp: Math.floor(s0.maxHp * o.selfHp) });
  if (o.counter) await T("afxSet", { counter: 2 });
  if (via === "spell") await cast("warp_strike");
  else if (via === "throw") { await T("afxThrow", "firebomb", 2, 0); await wait(140); if (await shown()) await settle(); }
  else if (via === "mate") await act(0, 0);
  else await act(1, 0);
  const m = await mon(id), m2 = id2 ? await mon(id2) : null;
  return { loss: hp0 - m.hp, x: m.x - s0.px, weak: m.weak, intent: m.intent, loss2: m2 ? 200 - m2.hp : 0 };
}
/** 「近接が当たった」の隣の発動源（術・投げ物・相棒の攻撃）の全部で、銘つきと銘なしの結果が同じか。 */
async function sameOffMelee(gear, o) {
  const out = [];
  for (const via of ["spell", "throw", "mate"]) {
    const a = await strike(gear, { ...o, via }), b = await strike({}, { ...o, via });
    out.push(a.loss === b.loss && a.loss > 0 && a.weak === 0 && b.weak === 0 ? null : `${{ spell: "術", throw: "投げ物", mate: "相棒の攻撃" }[via]}: ${a.loss}/${b.loss} 弱体 ${a.weak}/${b.weak}`);
  }
  return out.filter(Boolean);
}
/** 東隣の体力1の敵を倒す。o.via＝"spell"（術）・"poison"（毒）・"mate"（相棒）。省くと自分の近接。 */
async function kill(gear, o = {}) {
  await setup(gear);
  const via = o.via ?? (o.spell ? "spell" : "melee");
  const id = await T("afxSpawn", 1, 0, { hp: 1, maxHp: 1, dmg: 1, poison: via === "poison" ? [2, 1] : undefined });
  const id2 = o.threat ? await T("afxSpawn", 0, 1, { hp: 200, maxHp: 200, dmg: 9 }) : null; // 南隣から殴ってくる敵
  if (via === "mate") await T("afxMate", 2, -1, 5); // 東隣の敵にだけ隣接する位置
  if (o.threat || via === "mate") await T("afxPlan");
  const s0 = await st();
  await T("afxSet", { hp: s0.maxHp - 10, exposure: 1 });
  const before = await st();
  if (via === "spell") await cast("warp_strike"); else if (via === "melee") await act(1, 0); else await act(0, 0);
  return { before, after: await st(), id2, dead: !(await mon(id))?.alive };
}
const OFF_KILL = [["spell", "術"], ["poison", "毒"], ["mate", "相棒"]]; // 「近接で倒した」の隣の発動源（何で倒すか・試験名）
/** 東隣の敵の一撃を受ける。o.guard＝受け流しの構え／o.step＝西へ動いて見切る／o.relic＝秘宝を着ける／o.seed＝行動の直前に画面側の乱数の種を決める。 */
async function defend(gear, o = {}) {
  await setup(gear);
  if (o.relic && !(await T("giveRelic", o.relic))) throw new Error(`秘宝を着けられない: ${o.relic}`);
  const id = await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 11 });
  await T("afxPlan");
  if (o.heavy) await T("forceHeavy", 1, 0); // 予告した一手を、溜めの大技にする
  if (o.guard) await T("armGuard");
  await T("afxSet", { exposure: 1, shadow: o.shadow ? 1 : 0 });
  if (o.seed !== undefined) await T("idSeed", o.seed);
  const before = await st();
  await act(o.step ? -1 : 0, 0);
  const after = await st(), m = await mon(id);
  return { hurt: before.hp - after.hp, monLoss: 200 - m.hp, counter: after.counterTurns, nimble: after.nimbleStep, expDrop: before.exposure - after.exposure, after, id };
}
/** 遠隔の敵（3マス東）の一撃を受けるまで待つ。 */
async function shot(gear) {
  await setup(gear);
  const id = await T("afxSpawn", 3, 0, { hp: 200, maxHp: 200, dmg: 11, ranged: true });
  await T("afxPlan"); await T("afxSet", { exposure: 1 });
  const before = await st();
  for (let i = 0; i < 5 && (await st()).hp >= before.hp; i++) await act(0, 0);
  const after = await st(), m = await mon(id);
  return { hurt: before.hp - after.hp, monLoss: 200 - m.hp, nimble: after.nimbleStep, expDrop: before.exposure - after.exposure, far: Math.abs(m.x - after.px) > 1 };
}
/** 毒の傷を1手ぶん受ける。東隣に、この手番は動かない敵を置く（毒の傷が、その敵へ返らないことを見る）。 */
async function poisoned(gear) {
  await setup(gear);
  const id = await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 1 });
  await T("afxSet", { exposure: 1, poison: [2, 3] });
  const before = await st();
  await act(0, 0);
  const after = await st();
  return { hurt: before.hp - after.hp, nimble: after.nimbleStep, expDrop: before.exposure - after.exposure, monLoss: 200 - (await mon(id)).hp };
}
/** 踏み込み。o.blocked＝敵が生き残り、背後が壁（貫けない）。 */
async function lunge(gear, o = {}) {
  await setup(gear);
  await T("afxSpawn", 1, 0, o.blocked ? { hp: 200, maxHp: 200, dmg: 1 } : { hp: 1, maxHp: 1, dmg: 1 });
  if (o.blocked) await T("setTile", 2, 0, 0);
  await T("afxSet", { lungeArm: 1 });
  const before = await st();
  await act(1, 0);
  const after = await st();
  return { moved: after.px - before.px, lct: after.lungeCritTurns, pills: after.pills };
}
/** 術の深蝕の代償（歪撃を1回）。 */
async function spellCost(gear) {
  await setup(gear);
  await T("afxSpawn", 2, 0, { hp: 200, maxHp: 200, dmg: 1 });
  await T("afxSet", { exposure: 0.2 });
  const before = await st();
  await cast("warp_strike");
  return (await st()).exposure - before.exposure;
}

// ---------- 素の値 ----------
const D = (await strike({}, { hp: 150 })).loss;             // 素の近接（会心・挟撃なし）
const r = (x) => Math.round(x);
ok("素の近接の威力が測れる（倍率の差が見える大きさ）", D >= 8, `D=${D}`);
const CRIT = (await strike({}, { hp: 150, counter: true })).loss;
ok("素の会心は ×1.2", CRIT === r(D * 1.2), `${CRIT}`);

// ================= 近接が当たった（隣＝術） =================
{
  const half = { hp: 100 }, over = { hp: 101 };
  ok("狩りの：体力半分以下の敵へ ×1.25", (await strike(W("hunt"), half)).loss === r(D * 1.25) && (await strike({}, half)).loss === D);
  ok("狩りの：半分より多い敵には素", (await strike(W("hunt"), over)).loss === D);
  { const bad = await sameOffMelee(W("hunt"), half); ok("狩りの［隣］術・投げ物・相棒の攻撃では素と同じ", bad.length === 0, bad.join(" / ")); }

  const low = { hp: 150, selfHp: 0.5 }, fine = { hp: 150, selfHp: 0.6 };
  ok("粘りの：自分の体力が半分以下で ×1.25", (await strike(W("grit"), low)).loss === r(D * 1.25) && (await strike({}, low)).loss === D);
  ok("粘りの：半分より多ければ素", (await strike(W("grit"), fine)).loss === D);
  { const bad = await sameOffMelee(W("grit"), low); ok("粘りの［隣］術・投げ物・相棒の攻撃では素と同じ", bad.length === 0, bad.join(" / ")); }

  const gate = { hp: 150, boss: "gate" };
  ok("鎮めの：関所の個体へ ×1.25", (await strike(W("quell"), gate)).loss === r(D * 1.25) && (await strike({}, gate)).loss === D);
  ok("鎮めの：ふつうの敵・精鋭には素", (await strike(W("quell"), { hp: 150 })).loss === D && (await strike(W("quell"), { hp: 150, boss: "elite" })).loss === D);
  { const bad = await sameOffMelee(W("quell"), gate); ok("鎮めの［隣］術・投げ物・相棒の攻撃では素と同じ", bad.length === 0, bad.join(" / ")); }

  const fresh = { hp: 200 }, cut = { hp: 199 };
  const fc = await strike(W("firstcut"), fresh), fcNone = await strike({}, fresh);
  ok("初太刀の：無傷の敵への近接が会心（×1.2・押し出し）", fc.loss === CRIT && fc.x === 2 && fcNone.loss === D && fcNone.x === 1, JSON.stringify([fc, fcNone]));
  ok("初太刀の：傷のある敵には素", (await strike(W("firstcut"), cut)).loss === D);
  { const bad = await sameOffMelee(W("firstcut"), fresh); ok("初太刀の［隣］術・投げ物・相棒の攻撃では素と同じ", bad.length === 0, bad.join(" / ")); }

  const pinched = { hp: 150, ally: true };
  const fl = (await strike(W("flank"), pinched)).loss, flNone = (await strike({}, pinched)).loss;
  ok("挟みの：挟撃が ×1.35（素は ×1.15）", fl === r(D * 1.35) && flNone === r(D * 1.15), `${fl} / ${flNone}`);
  ok("挟みの：挟撃でなければ素", (await strike(W("flank"), { hp: 150 })).loss === D);
  { const bad = await sameOffMelee(W("flank"), pinched); ok("挟みの［隣］術・投げ物・相棒の攻撃では素と同じ", bad.length === 0, bad.join(" / ")); }

  const cu = await strike(W("cursing"), { hp: 150 }), cuNone = await strike({}, { hp: 150 });
  ok("呪詛の：当てた敵が弱る", cu.weak > 0 && cuNone.weak === 0 && cu.loss === D, JSON.stringify([cu.weak, cuNone.weak]));
  { const bad = await sameOffMelee(W("cursing"), { hp: 150 }); ok("呪詛の［隣］術・投げ物・相棒の攻撃では弱らない", bad.length === 0, bad.join(" / ")); }
}

// ================= 近接が会心だった（隣＝会心でない近接） =================
{
  const crit = { hp: 150, counter: true }, plain = { hp: 150 };
  const base = await strike({}, crit), basePlain = await strike({}, plain);
  ok("素の会心：1マス押し出す・敵は次の手で動ける", base.x === 2 && base.intent !== "wait" && basePlain.x === 1, JSON.stringify([base, basePlain]));

  const pu = await strike(W("push"), crit);
  ok("押しの：会心の押し出しが2マス", pu.x === 3 && pu.loss === CRIT, JSON.stringify(pu));
  ok("押しの［隣］会心でない近接では押さない", (await strike(W("push"), plain)).x === 1);

  const br = await strike(W("break"), crit), brPlain = await strike(W("break"), plain);
  ok("崩しの：会心が当たった敵は、次の1手動けない", br.intent === "wait" && br.x === 2, JSON.stringify(br));
  ok("崩しの［隣］会心でない近接では崩れない", brPlain.intent === basePlain.intent && brPlain.intent !== "wait", JSON.stringify(brPlain));

  const two = { ...crit, second: [1, 1] }, twoPlain = { ...plain, second: [1, 1] };
  const hf = await strike(W("hellfire"), two), hfNone = await strike({}, two);
  ok("業火の：会心時、隣り合う他の敵へ与えた傷の50%", hf.loss2 === r(CRIT * 0.5) && hfNone.loss2 === 0, JSON.stringify([hf.loss2, hfNone.loss2]));
  ok("業火の［隣］会心でない近接では燃えない", (await strike(W("hellfire"), twoPlain)).loss2 === 0);
}

// ================= 近接で倒した（隣＝術で倒した） =================
{
  const hu = await kill(W("hungry")), huNone = await kill({});
  const heal = Math.max(1, r(hu.before.maxHp * 0.04));
  ok("飢えた：倒すと最大体力の4%が戻る", hu.after.hp - hu.before.hp === heal && huNone.after.hp === huNone.before.hp, `+${hu.after.hp - hu.before.hp}（期待 +${heal}）`);
  for (const [via, by] of OFF_KILL) { const k = await kill(W("hungry"), { via }); ok(`飢えた［隣］${by}で倒しても戻らない`, k.dead && k.after.hp === k.before.hp, JSON.stringify([k.dead, k.before.hp, k.after.hp])); }

  const ex = await kill(W("exorcise")), exNone = await kill({});
  const drop = (k) => k.before.exposure - k.after.exposure;
  ok("祓いの：倒すと深蝕 −0.01", near(drop(ex) - drop(exNone), 0.01), `${drop(ex)} / ${drop(exNone)}`);
  for (const [via, by] of OFF_KILL) { const a = await kill(W("exorcise"), { via }), b = await kill({}, { via }); ok(`祓いの［隣］${by}で倒しても引かない`, a.dead && near(drop(a), drop(b)), `${drop(a)} / ${drop(b)}`); }

  // 追いの：倒した手番は、敵が動く前に1歩だけ動ける
  const chNone = await kill({}, { threat: true });
  ok("素：倒した手番の終わりに、南の敵の一撃を受ける", !chNone.after.waiting && chNone.after.hp < chNone.before.hp, JSON.stringify([chNone.before.hp, chNone.after.hp]));
  const ch = await kill(W("chase"), { threat: true });
  ok("追いの：倒すと、敵が動く前に入力を待つ（体力はそのまま・「追い」の表示）", ch.after.waiting && ch.after.busy && ch.after.hp === ch.before.hp && ch.after.pills.includes("追い"), JSON.stringify(ch.after));
  await T("cast", "warp_strike"); await T("armGuard"); const opened = await T("idOpen", "gear"); await wait(140);
  const held = await st(), m2 = await mon(ch.id2);
  ok("追いの：待っている間は、術も装備の窓も受け付けない", held.waiting && near(held.exposure, ch.after.exposure) && m2.hp === 200 && opened === false && !(await shown()));
  await T("afxDir", 0, 1); await wait(140); // 南は敵のいるマス
  const refused = await st();
  ok("追いの：敵のいるマスへは動けない（待ちが続く）", refused.waiting && refused.px === ch.before.px && refused.py === ch.before.py);
  await act(-1, 0);
  const stepped = await st();
  ok("追いの：1歩動くと、そのあとで敵が動く（元のマスへの一撃は空振り）", !stepped.waiting && !stepped.busy && stepped.px === ch.before.px - 1 && stepped.hp === ch.before.hp && stepped.counterTurns === 2, JSON.stringify(stepped));
  const ch2 = await kill(W("chase"), { threat: true });
  await act(0, 0);
  const passed = await st();
  ok("追いの：待機で見送れる（動かなければ、一撃を受ける）", ch2.after.waiting && !passed.waiting && passed.px === ch2.before.px && passed.hp < ch2.before.hp);
  for (const [via, by] of OFF_KILL) { const k = await kill(W("chase"), { threat: true, via }); ok(`追いの［隣］${by}で倒しても待たない`, k.dead && !k.after.waiting && k.after.hp < k.before.hp, JSON.stringify([k.dead, k.after.waiting])); }
}

// ================= 受け流しが成功した（隣＝見切り・構えなしの被弾） =================
{
  const base = await defend({}, { guard: true }), bare = await defend({});
  ok("素の受け流し：受ける傷が半分（切り上げ）・好機2手・敵は無傷", base.hurt === Math.ceil(bare.hurt / 2) && base.counter === 2 && base.monLoss === 0, JSON.stringify([base.hurt, bare.hurt]));

  const rp = await defend(W("riposte"), { guard: true });
  ok("返しの：受け流すと、その敵へ素の近接を1回返す", rp.monLoss === D && rp.hurt === base.hurt && rp.counter === 2, JSON.stringify(rp.monLoss));
  ok("返しの［隣］構えなしの被弾では返さない", (await defend(W("riposte"))).monLoss === 0);
  ok("返しの［隣］見切りでは返さない", (await defend(W("riposte"), { step: true })).monLoss === 0);
  const heavyNone = await defend({}, { guard: true, heavy: true });
  ok("溜めの大技は受け流せない（構えていても、構えなしより重い傷）", heavyNone.hurt > bare.hurt, `${heavyNone.hurt} / ${bare.hurt}`);
  ok("返しの［隣］溜めの大技では返さない", (await defend(W("riposte"), { guard: true, heavy: true })).monLoss === 0);

  const gd = await defend(A("guard"), { guard: true });
  ok("受けの：受け流しで受ける傷が3分の1（切り上げ）", gd.hurt === Math.ceil(bare.hurt / 3) && gd.hurt < base.hurt, `${gd.hurt}（素 ${base.hurt}・構えなし ${bare.hurt}）`);
  ok("受けの［隣］構えなしの被弾では素と同じ", (await defend(A("guard"))).hurt === bare.hurt);
  ok("受けの［隣］見切りでは傷を受けない（素と同じ）", (await defend(A("guard"), { step: true })).hurt === 0);
  ok("受けの［隣］溜めの大技では素と同じ", (await defend(A("guard"), { guard: true, heavy: true })).hurt === heavyNone.hurt);
}

// ================= 見切った（隣＝受け流し・防衛戦の見切り） =================
{
  const base = await defend({}, { step: true });
  ok("素の見切り：傷を受けず、好機2手", base.hurt === 0 && base.counter === 2);
  const fs = await defend(A("foresee"), { step: true });
  ok("見切りの：見切りで作った好機が3手", fs.hurt === 0 && fs.counter === 3, `${fs.counter}`);
  ok("見切りの［隣］受け流しで作った好機は2手", (await defend(A("foresee"), { guard: true })).counter === 2);
  // G11：延びている間に防具を外すと、2手へ切り詰める
  await defend(A("foresee"), { step: true });
  await T("afxDoff", "armor");
  ok("G11 見切りの：好機3手の間に防具を外すと、残り2手", (await st()).counterTurns === 2);
  await defend(A("foresee"), { step: true });
  await T("afxWear", ARMOR, "serene", 0);
  ok("G11 見切りの：別の銘の防具へ替えても、残り2手", (await st()).counterTurns === 2);
  await defend(A("foresee"), { step: true });
  await T("afxWear", SWORD, "hunt", ENC);
  ok("G11 見切りの：武器を替えただけなら、3手のまま", (await st()).counterTurns === 3);
}

// ================= 近接の傷を受けた（隣＝遠隔） =================
{
  const bare = await defend({});
  const th = await defend(A("thorn"));
  ok("棘の：殴ってきた敵へ、受けた傷の40%を返す", th.monLoss === Math.max(1, r(th.hurt * 0.4)) && th.hurt === bare.hurt && bare.monLoss === 0, `${th.monLoss}（受けた傷 ${th.hurt}）`);
  const thShot = await shot(A("thorn")), shotNone = await shot({});
  ok("遠隔の敵の一撃を受けられる（離れたまま）", shotNone.hurt > 0 && shotNone.far && thShot.far, JSON.stringify(shotNone));
  ok("棘の［隣］遠隔の傷では返さない", thShot.hurt === shotNone.hurt && thShot.monLoss === 0);
  const poisonNone = await poisoned({}), thPoison = await poisoned(A("thorn"));
  ok("棘の［隣］毒の傷では返さない", thPoison.hurt === poisonNone.hurt && poisonNone.hurt > 0 && thPoison.monLoss === 0, JSON.stringify(thPoison));

  const dv = await defend(A("devour"));
  const bite = Math.max(1, r(bare.hurt * 0.3));
  ok("喰らう：殴ってきた敵へ受けた傷の30%を与え、同じだけ戻る", dv.monLoss === bite && dv.hurt === bare.hurt - bite, `${dv.monLoss}（差し引きの傷 ${dv.hurt}・素 ${bare.hurt}）`);
  const dvShot = await shot(A("devour"));
  ok("喰らう［隣］遠隔の傷では奪わない", dvShot.hurt === shotNone.hurt && dvShot.monLoss === 0);
  const dvPoison = await poisoned(A("devour"));
  ok("喰らう［隣］毒の傷では奪わない", dvPoison.hurt === poisonNone.hurt && dvPoison.monLoss === 0, JSON.stringify(dvPoison));
}

// ================= 傷を受けた（隣＝毒） =================
{
  const bare = await defend({}), poisonNone = await poisoned({});
  ok("毒の傷を受けられる", poisonNone.hurt > 0, JSON.stringify(poisonNone));
  const cs = await defend(A("consecr"));
  ok("聖別の：傷を受けるたび深蝕 −0.06", near(cs.expDrop - bare.expDrop, 0.06), `${cs.expDrop} / ${bare.expDrop}`);
  const csShot = await shot(A("consecr")), shotNone = await shot({});
  ok("聖別の：遠隔の傷でも引く", near(csShot.expDrop - shotNone.expDrop, 0.06), `${csShot.expDrop} / ${shotNone.expDrop}`);
  const csPoison = await poisoned(A("consecr"));
  ok("聖別の［隣］毒の傷では引かない", near(csPoison.expDrop, poisonNone.expDrop) && csPoison.hurt === poisonNone.hurt, `${csPoison.expDrop} / ${poisonNone.expDrop}`);
  const shadowNone = await defend({}, { shadow: true }), csShadow = await defend(A("consecr"), { shadow: true });
  ok("影が一撃を引き受けると、傷は0", shadowNone.hurt === 0 && csShadow.hurt === 0);
  ok("聖別の［隣］影が引き受けた一撃では引かない", near(csShadow.expDrop, shadowNone.expDrop), `${csShadow.expDrop} / ${shadowNone.expDrop}`);

  // 身軽な：傷を受けた次の手番、1歩だけただで動ける
  ok("素：傷を受けても、ただの1歩は付かない", !bare.nimble);
  const nb = await defend(A("nimble"));
  ok("身軽な：傷を受けると、次の1歩がただになる（「身軽」の表示）", nb.nimble && nb.after.pills.includes("身軽"), JSON.stringify(nb.after.pills));
  await act(-1, 0);
  const free = await st(), mAfter = await mon(nb.id);
  ok("身軽な：動いた1歩のあいだ、敵は動かない（空振りも起きない）", free.px === nb.after.px - 1 && free.hp === nb.after.hp && free.counterTurns === 0 && !free.nimbleStep && free.nimbleCd === 4 && mAfter.x === nb.after.px + 1, JSON.stringify(free));
  await defend({}); await act(-1, 0);
  ok("素：同じ1歩では、敵が動いて空振りする（好機2手）", (await st()).counterTurns === 2);
  // 一度効いたら4手は効かない：敵が寄ってきて殴るまで待つ
  await defend(A("nimble")); await act(-1, 0);
  const hp1 = (await st()).hp;
  for (let i = 0; i < 3 && (await st()).hp >= hp1; i++) await act(0, 0);
  const again = await st();
  ok("身軽な：一度効いたあとの4手は、傷を受けても付かない", again.hp < hp1 && !again.nimbleStep && again.nimbleCd > 0, JSON.stringify([again.hp, hp1, again.nimbleCd]));
  // 動かなければ消える（待機した手番は、敵がふつうに動く）
  const nb2 = await defend(A("nimble"));
  await act(0, 0);
  ok("身軽な：次の手番に動かなければ、敵はふつうに動く", (await st()).hp < nb2.after.hp);
  ok("身軽な［隣］毒の傷では付かない", !(await poisoned(A("nimble"))).nimble);
  ok("身軽な［隣］影が引き受けた一撃では付かない", !(await defend(A("nimble"), { shadow: true })).nimble);
  // G11：外すと消える
  await defend(A("nimble"));
  await T("afxDoff", "armor");
  ok("G11 身軽な：防具を外すと、ただの1歩は消える", !(await st()).nimbleStep);
}

// ================= 踏み込みで貫いた（隣＝貫けなかった踏み込み・通常の移動） =================
{
  const base = await lunge({});
  ok("素の踏み込み：貫き抜けるが、会心は付かない", base.moved === 1 && base.lct === 0, JSON.stringify(base));
  const lg = await lunge(W("lunge"));
  ok("踏みの：貫き抜けたあと2手、次の近接が会心（「踏み」の表示）", lg.moved === 1 && lg.lct === 2 && lg.pills.includes("踏み"), JSON.stringify(lg));
  const id = await T("afxSpawn", 1, 0, { hp: 150, maxHp: 200, dmg: 1 });
  await act(1, 0);
  const hit = await mon(id);
  ok("踏みの：その近接が会心になり、1回で使い切る", 150 - hit.hp === CRIT && (await st()).lungeCritTurns === 0, `${150 - hit.hp}`);
  const blocked = await lunge(W("lunge"), { blocked: true });
  ok("踏みの［隣］貫けなかった踏み込みでは付かない", blocked.moved === 0 && blocked.lct === 0, JSON.stringify(blocked));
  await setup(W("lunge")); await act(-1, 0);
  ok("踏みの［隣］通常の移動では付かない", (await st()).lungeCritTurns === 0);
  // 2手で切れる
  await lunge(W("lunge")); await act(0, 0); await act(0, 0);
  ok("踏みの：2手使わなければ消える", (await st()).lungeCritTurns === 0);
  // G11：外すと消える
  await lunge(W("lunge"));
  await T("afxWear", SWORD, null, ENC);
  ok("G11 踏みの：武器を替えると、貫いたあとの会心は消える", (await st()).lungeCritTurns === 0);
}

// ================= 常時（隣＝荷物の中。防衛戦は下） =================
{
  // 懐の（槍）：隣接の威力が 50% → 75%
  const spear = (k, bag) => ({ w: [SPEAR, k], bag });
  const far = async (gear) => { await setup(gear); const id = await T("afxSpawn", 2, 0, { hp: 150, maxHp: 200, dmg: 1 }); await act(1, 0); return 150 - (await mon(id)).hp; };
  const DS = await far(spear(null));
  const adjNone = (await strike(spear(null), { hp: 150 })).loss, adj = (await strike(spear("close"), { hp: 150 })).loss;
  ok("懐の（槍）：隣接の威力が 75%（素は 50%）", adj === Math.max(1, r(DS * 0.75)) && adjNone === Math.max(1, r(DS * 0.5)) && adj > adjNone, `${adj} / ${adjNone}（間合い2は ${DS}）`);
  ok("懐の（槍）：間合い2の威力は変わらない", (await far(spear("close"))) === DS);
  ok("懐の（槍）［隣］荷物の中では素と同じ", (await strike(spear(null, [[SPEAR, "close"]]), { hp: 150 })).loss === adjNone);

  // 懐の（薙刀）：隣接の敵1体を、威力50%で斬れる
  const nag = (k, bag) => ({ w: [NAG, k], bag });
  const DN = await far(nag(null));
  const jabNone = await strike(nag(null), { hp: 150 }), jab = await strike(nag("close"), { hp: 150, counter: true });
  ok("懐の（薙刀）：隣接の敵を威力50%で斬れる（素は斬れない）・会心も押し出しも乗らない", jab.loss === Math.max(1, r(DN * 0.5)) && jab.x === 1 && jabNone.loss === 0, `${jab.loss} / ${jabNone.loss}（薙ぎの中央は ${DN}）`);
  ok("懐の（薙刀）［隣］荷物の中では斬れない", (await strike(nag(null, [[NAG, "close"]]), { hp: 150 })).loss === 0);

  // 静謐な・澄みの：術の深蝕の代償
  const c = await spellCost({});
  ok("術の深蝕の代償が測れる", c > 0.01, `${c}`);
  ok("静謐な：深蝕の溜まりが ×0.9", near(await spellCost(A("serene")), c * 0.9));
  ok("澄みの：術の深蝕の代償が ×0.9", near(await spellCost(W("clear")), c * 0.9));
  ok("静謐な＋澄みの：両方効く（×0.81）", near(await spellCost({ w: [SWORD, "clear"], a: [ARMOR, "serene"] }), c * 0.81));
  ok("静謐な・澄みの［隣］荷物の中では素と同じ", near(await spellCost({ bag: [[ARMOR, "serene"], [SWORD, "clear"]] }), c));
}

// ================= G11 荷物の品は、どの銘も効かない =================
{
  const s0 = await (async () => { await setup({ bag: [[SWORD, "hunt"], [SWORD, "firstcut"], [ARMOR, "thorn"], [ARMOR, "foresee"]] }); return st(); })();
  ok("G11 荷物に銘つきの品があっても、効いている銘は無い", s0.mods.weapon === null && s0.mods.armor === null, JSON.stringify(s0.mods));
  const bagged = { bag: [[SWORD, "hunt"], [SWORD, "firstcut"], [SWORD, "cursing"], [ARMOR, "thorn"], [ARMOR, "foresee"], [ARMOR, "nimble"]] };
  const a = await strike(bagged, { hp: 100 });
  ok("G11 荷物の武器の銘（狩りの・初太刀の・呪詛の）は効かない", a.loss === D && a.weak === 0);
  const b = await defend(bagged), bare = await defend({});
  ok("G11 荷物の防具の銘（棘の・身軽な）は効かない", b.monLoss === 0 && !b.nimble && b.hurt === bare.hurt);
  ok("G11 荷物の防具の銘（見切りの）は効かない", (await defend(bagged, { step: true })).counter === 2);
}

// ================= 初回の実装の検収の指摘の回帰（P2-01〜04） =================
{
  const plain = await defend({}), plainGuard = await defend({}, { guard: true });

  // ---- P2-01：遠隔の攻撃だけを見切った好機は、「見切りの」でも2手（§9.3.1 の「見切った」は、敵の近接が空振りしたとき） ----
  /** 南3マスの射手（o.melee なら東隣の敵も）の予告から、西へ1歩退いて見切る。 */
  const evade = async (gear, o = {}) => {
    await setup(gear);
    await T("afxSpawn", 0, 3, { hp: 200, maxHp: 200, dmg: 11, ranged: true });
    if (o.melee) await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 11 });
    await T("afxPlan");
    const intents = (await T("afxMons")).map((m) => m.intent);
    const before = await st(); await act(-1, 0); const after = await st();
    return { aimed: intents.length === (o.melee ? 2 : 1) && intents.every((i) => i === "attack"), hurt: before.hp - after.hp, counter: after.counterTurns };
  };
  const evNone = await evade({}), evFs = await evade(A("foresee")), evMix = await evade(A("foresee"), { melee: true });
  ok("P2-01 素：遠隔の攻撃を見切ると、傷を受けず好機2手", evNone.aimed && evNone.hurt === 0 && evNone.counter === 2, JSON.stringify(evNone));
  ok("P2-01 見切りの［隣］遠隔の攻撃だけを見切った好機は2手", evFs.aimed && evFs.hurt === 0 && evFs.counter === 2, JSON.stringify(evFs));
  ok("P2-01 見切りの：遠隔と近接を同時に見切ったら3手", evMix.aimed && evMix.hurt === 0 && evMix.counter === 3, JSON.stringify(evMix));

  // ---- P2-02：受け流しが成立したあと無傷になっても（時滑・影）、返しの一太刀は1回出る。傷が条件の銘は出ない ----
  const CLOCK = "時詠みの懐中時計";
  let slip = null, hold = null; // 時滑が起きる種・起きない種（行動の直前に種を決める）
  for (let seed = 1; seed <= 60 && (slip === null || hold === null); seed++) {
    const d = await defend({}, { guard: true, relic: CLOCK, seed });
    if (d.hurt === 0) slip ??= seed; else hold ??= seed;
  }
  ok("P2-02 時滑が起きる種と起きない種がある", slip !== null && hold !== null, JSON.stringify([slip, hold]));
  const slipWith = (gear) => defend(gear, { guard: true, relic: CLOCK, seed: slip });
  const sNone = await slipWith({}), sRp = await slipWith(W("riposte"));
  ok("P2-02 素：受け流したあと時滑で逸れると、無傷・好機2手・敵も無傷", sNone.hurt === 0 && sNone.counter === 2 && sNone.monLoss === 0, JSON.stringify(sNone.monLoss));
  ok("P2-02 返しの：受け流したあと時滑で無傷になっても、返しの一太刀は1回出る", sRp.hurt === 0 && sRp.counter === 2 && sRp.monLoss === D, `${sRp.monLoss}`);
  const sTh = await slipWith({ w: [SWORD, "riposte"], a: [ARMOR, "thorn"] }), sNb = await slipWith({ w: [SWORD, "riposte"], a: [ARMOR, "nimble"] }), sCs = await slipWith({ w: [SWORD, "riposte"], a: [ARMOR, "consecr"] });
  ok("P2-02 時滑で無傷なら、傷が条件の銘（棘の・身軽な・聖別の）は出ない", sTh.monLoss === D && !sNb.nimble && near(sCs.expDrop, sNone.expDrop), JSON.stringify([sTh.monLoss, sNb.nimble, sCs.expDrop, sNone.expDrop]));
  const hRp = await defend(W("riposte"), { guard: true, relic: CLOCK, seed: hold });
  ok("P2-02 時滑が起きない種では、受け流しの傷は半分・返しは1回", hRp.hurt === plainGuard.hurt && hRp.monLoss === D, JSON.stringify([hRp.hurt, hRp.monLoss]));
  ok("P2-02 返しの［隣］構えていなければ、時滑で逸れても返さない", (await defend(W("riposte"), { relic: CLOCK, seed: slip })).monLoss === 0);
  const shNone = await defend({}, { guard: true, shadow: true }), shRp = await defend(W("riposte"), { guard: true, shadow: true }), shTh = await defend(A("thorn"), { guard: true, shadow: true });
  ok("P2-02 返しの：受け流したあと影が引き受けて無傷でも、返しの一太刀は1回出る（素は返さない）", shNone.hurt === 0 && shNone.monLoss === 0 && shRp.hurt === 0 && shRp.monLoss === D, JSON.stringify([shNone.monLoss, shRp.monLoss]));
  ok("P2-02 影が引き受けて無傷なら、棘の は返さない", shTh.hurt === 0 && shTh.monLoss === 0);

  // ---- P2-03：受け流しの銘（返しの・受けの）が効くのは、隣接の通常の近接だけ。突進には効かない（素の受け流しは効く） ----
  /** 東3マスの突貫獣の突進を受ける（o.guard＝構える）。o.next＝隣に残った敵の、次の通常の近接も構えて受ける。 */
  const charged = async (gear, o = {}) => {
    await setup(gear);
    const id = await T("afxSpawn", 3, 0, { key: "charger", hp: 200, maxHp: 200, dmg: 11 });
    await T("afxPlan");
    if (o.guard) await T("armGuard");
    const b = await st(); await act(0, 0); const a = await st(), m = await mon(id);
    const first = { hurt: b.hp - a.hp, monLoss: 200 - m.hp, counter: a.counterTurns, dx: m.x - a.px };
    if (!o.next) return first;
    await T("afxPlan"); await T("armGuard");
    const b2 = await st(); await act(0, 0); const a2 = await st(), m2 = await mon(id);
    return { ...first, next: { hurt: b2.hp - a2.hp, monLoss: m.hp - m2.hp, dx: m2.x - a2.px } };
  };
  const cBare = await charged({}), cGuard = await charged({}, { guard: true });
  ok("P2-03 素：3マス先からの突進が当たり、構えていれば受け流せる（半分・好機2手・敵は無傷）", cBare.hurt > 0 && cBare.dx === 1 && cGuard.hurt === Math.ceil(cBare.hurt / 2) && cGuard.counter === 2 && cGuard.monLoss === 0, JSON.stringify([cBare, cGuard]));
  const cRp = await charged(W("riposte"), { guard: true, next: true });
  ok("P2-03 返しの［隣］突進を受け流しても返さない", cRp.hurt === cGuard.hurt && cRp.monLoss === 0 && cRp.counter === 2, JSON.stringify(cRp));
  ok("P2-03 返しの：突進のあとの通常の近接を受け流すと、返す", cRp.next.hurt === plainGuard.hurt && cRp.next.monLoss === D, JSON.stringify(cRp.next));
  const cGd = await charged(A("guard"), { guard: true, next: true });
  ok("P2-03 受けの［隣］突進を受け流した傷は、素と同じ半分", cGd.hurt === cGuard.hurt, `${cGd.hurt} / ${cGuard.hurt}`);
  ok("P2-03 受けの：突進のあとの通常の近接を受け流すと、3分の1", cGd.next.hurt === Math.ceil(plain.hurt / 3) && cGd.next.hurt < plainGuard.hurt, JSON.stringify(cGd.next));
  const cTh = await charged(A("thorn"));
  ok("棘の：突進の傷でも返す（隣接の敵からの近接の傷）", cTh.hurt === cBare.hurt && cTh.monLoss === Math.max(1, r(cTh.hurt * 0.4)), JSON.stringify(cTh));

  // ---- P2-04：同じ銘の別の品へ直接替えても、前の品が作った一時の状態は消える。ほかの枠・装備できなかったときは残る ----
  await defend(A("foresee"), { step: true });
  const refused = await T("idTryEquip", ARMOR, "foresee", 0); // 未鑑定の品は装備できない
  const kept = await st();
  ok("P2-04 装備できなかったときは、延びた好機はそのまま", refused === false && kept.counterTurns === 3 && !/\+1/.test(kept.armor), JSON.stringify([refused, kept.counterTurns, kept.armor]));
  await T("giveRelic", CLOCK);
  ok("P2-04 秘宝を着けただけなら、延びた好機はそのまま", (await st()).counterTurns === 3);
  await T("afxWear", ARMOR, "foresee", 1);
  const direct = await st();
  ok("P2-04 見切りの：同じ銘の別の防具へ直接替えると、残り2手", direct.counterTurns === 2 && direct.mods.armor === "foresee" && /\+1/.test(direct.armor), JSON.stringify([direct.counterTurns, direct.armor]));
  await defend(A("foresee"), { step: true }); await T("afxDoff", "armor"); await T("afxWear", ARMOR, "foresee", 1);
  ok("P2-04 見切りの：外してから同じ銘を着けても、直接替えたときと同じ（残り2手）", (await st()).counterTurns === direct.counterTurns);
  await defend(A("nimble")); await T("afxWear", ARMOR, "nimble", 1);
  const nb = await st();
  ok("P2-04 身軽な：同じ銘の別の防具へ直接替えると、ただの1歩は消える", !nb.nimbleStep && nb.mods.armor === "nimble" && /\+1/.test(nb.armor), JSON.stringify([nb.nimbleStep, nb.armor]));
  await defend(A("nimble")); await T("afxWear", SWORD, "hunt", ENC);
  ok("P2-04 身軽な：武器を替えただけなら、ただの1歩は残る", (await st()).nimbleStep);
  await lunge(W("lunge")); await T("afxWear", SWORD, "lunge", 1);
  const lg = await st();
  ok("P2-04 踏みの：同じ銘の別の武器へ直接替えると、貫いたあとの会心は消える", lg.lungeCritTurns === 0 && lg.mods.weapon === "lunge" && /\+1/.test(lg.weapon), JSON.stringify([lg.lungeCritTurns, lg.weapon]));
  await lunge(W("lunge")); await T("afxWear", ARMOR, "thorn", 0);
  ok("P2-04 踏みの：防具を替えただけなら、貫いたあとの会心は残る", (await st()).lungeCritTurns === 2);
  await T("afxDoff", "relic");
}

// ================= 蝕の銘の深蝕：下り階段を降りるときにまとめて課す（P2-05・P2-06。設計書 §9.3 の表の下） =================
//   基準の量＝降りると決めた時点の、武器・防具・遺物の3枠の数字の合計 ×10 ×心の係数。実際に増える量＝それに難易度（この世界は normal＝×1.2）ほかの補正。
//   測るのは、保存される深蝕の差（記録の行に出るのは基準の量）。階段は本物（東隣の階段のマスへ歩いて、本体の確認の窓で選ぶ）。
{
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  const sheetBtns = () => page.evaluate(() => [...document.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()));
  /** 深度1へ戻り、装備を整え、東隣の下り階段へ歩いて、確認の窓で選ぶ。o.stay＝とどまる／o.heart＝心／o.relic＝遺物／o.prep＝歩く直前にすること。 */
  async function descend(gear, o = {}) {
    await settle();
    await T("gotoDepth", 1); await wait(160); // 毎回 深度1 から降りる（深い階の主・関所の窓と、階の広がりを避ける）
    await setup(gear);
    if (o.relic && !(await T("giveRelic", o.relic))) throw new Error(`遺物を着けられない: ${o.relic}`);
    await T("afxSet", { heart: o.heart ?? 2, exposure: 1 });
    if (o.prep) await o.prep();
    await T("setStairs", -3, 0, 1, 0);
    const before = await st(), d0 = (await T("state")).depth;
    await T("afxDir", 1, 0); await wait();
    const btns = await sheetBtns(), i = btns.indexOf(o.stay ? "とどまる" : "降りる");
    if (i < 0) throw new Error(`階段の確認の窓が開かない: ${JSON.stringify(btns)}`);
    const mid = await st();
    await page.locator("#sheetButtons button").nth(i).click(); await wait(220);
    const after = await st(), d1 = (await T("state")).depth;
    const said = (await logs()).filter((t) => /深みを一段呼び込む/.test(t)).pop() ?? "";
    await settle();
    return { walk: r4(mid.exposure - before.exposure), gain: r4(after.exposure - mid.exposure), down: d1 - d0, said: (said.match(/深蝕 ＋([\d.]+)/) ?? [])[1] ?? null, mods: before.mods };
  }
  const HW = { w: [SWORD, "hungry"] }, DV = { a: [ARMOR, "devour"] };

  // 手番では増えない：待つ・歩く・殴る・殴られる
  for (const k of ["hungry", "cursing", "hellfire"]) {
    await setup({ w: [SWORD, k], a: [ARMOR, "devour"] });
    const id = await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 3 });
    await T("afxPlan"); await T("afxSet", { exposure: 1 });
    const s0 = await st();
    for (let i = 0; i < 3; i++) await act(0, 0);          // 待つ（殴られる＝「喰らう」が効く）
    for (let i = 0; i < 3; i++) await act(1, 0);          // 殴る
    await act(-1, 0); await act(-1, 0);                   // 歩く
    const s1 = await st(), m = await mon(id);
    ok(`蝕の深蝕：手番では増えない（${k}＋喰らう。待つ・殴る・殴られる・歩くの8手）`, s0.mods.weapon === k && s0.mods.armor === "devour" && m.hp < 200 && s1.px !== s0.px && s1.exposure === 1, JSON.stringify([s0.mods, 200 - m.hp, s1.px - s0.px, s1.exposure]));
  }

  // 降りると、基準の量 × 難易度の補正だけ増える
  const none = await descend({});
  ok("蝕の深蝕：蝕の品が無ければ、降りても増えない（対照）", none.down === 1 && none.walk === 0 && none.gain === 0, JSON.stringify(none));
  const AMOUNT = [["hungry", "飢えた", 0.24, "0.20"], ["cursing", "呪詛の", 0.3, "0.25"], ["hellfire", "業火の", 0.36, "0.30"]];
  for (const [k, name, gain, said] of AMOUNT) {
    const d = await descend({ w: [SWORD, k] });
    ok(`蝕の深蝕：「${name}」で降りると ${gain} 増える（基準 ${said} × normal 1.2。階段へ歩く1手では増えない）`, d.mods.weapon === k && d.down === 1 && d.walk === 0 && d.gain === gain && d.said === said, JSON.stringify(d));
  }
  const dv = await descend(DV);
  ok("蝕の深蝕：「喰らう」（防具）で降りると 0.36 増える", dv.mods.armor === "devour" && dv.down === 1 && dv.gain === 0.36, JSON.stringify(dv));
  const both = await descend({ ...HW, ...DV });
  ok("蝕の深蝕：武器と防具の両方が蝕なら、合計で課す（飢えた＋喰らう＝0.60。記録は基準の 0.50）", both.down === 1 && both.gain === 0.6 && both.said === "0.50", JSON.stringify(both));
  const relic = await descend(HW, { relic: "昏き護符" });
  ok("蝕の深蝕：遺物の枠の深蝕も合計に入る（飢えた＋昏き護符＝0.60）", relic.down === 1 && relic.gain === 0.6, JSON.stringify(relic));
  const serene = await descend({ ...HW, a: [ARMOR, "serene"] });
  ok("蝕の深蝕：深蝕を足すときの共通の補正が掛かる（飢えた＋静謐な＝0.216。記録は基準の 0.20）", serene.mods.armor === "serene" && serene.gain === 0.216 && serene.said === "0.20", JSON.stringify(serene));
  const heart = await descend(HW, { heart: 4 });
  ok("蝕の深蝕：心の係数が掛かる（心4の飢えた＝0.1824。記録は基準の 0.15）", heart.down === 1 && heart.gain === 0.1824 && heart.said === "0.15", JSON.stringify(heart));
  const pure = await descend({ w: ["布都の神槍", null] });
  ok("蝕の深蝕：合計が0以下なら、降りても足さない・引かない（布都の神槍 −0.015）", pure.down === 1 && pure.gain === 0, JSON.stringify(pure));
  const mixed = await descend({ w: ["布都の神槍", null], ...DV });
  ok("蝕の深蝕：正と負は合計してから課す（布都の神槍 −0.015＋喰らう 0.03＝0.18）", mixed.down === 1 && mixed.gain === 0.18, JSON.stringify(mixed));

  // 見るのは、降りると決めた時点の装備だけ
  const stay = await descend({ ...HW, ...DV }, { stay: true });
  ok("蝕の深蝕：階段で「とどまる」を選べば、増えない（階も変わらない）", stay.down === 0 && stay.walk === 0 && stay.gain === 0, JSON.stringify(stay));
  const off = await descend({ ...HW, ...DV }, { prep: async () => { await T("afxDoff", "weapon"); await T("afxDoff", "armor"); } });
  ok("蝕の深蝕：階段の直前に外して降りると、増えない", off.mods.weapon === null && off.mods.armor === null && off.down === 1 && off.gain === 0, JSON.stringify(off));
  const on = await descend({}, { prep: async () => { await T("afxWear", SWORD, "hungry", ENC); } });
  ok("蝕の深蝕：階段の直前に着けて降りると、1階ぶん増える（0.24）", on.mods.weapon === "hungry" && on.down === 1 && on.gain === 0.24, JSON.stringify(on));
  const bag = await descend({ bag: [[SWORD, "hungry"], [ARMOR, "devour"]] });
  ok("蝕の深蝕：荷物に入れただけの品は、降りても数えない", bag.mods.weapon === null && bag.down === 1 && bag.gain === 0, JSON.stringify(bag));
  await T("gotoDepth", 1); await wait(160); await settle();
}

// ================= 375×812：銘の説明が足された品の行が、装備・荷物の画面に収まる =================
{
  await setup({ w: [SWORD, "firstcut"], a: [ARMOR, "nimble"], bag: [[NAG, "close"], [ARMOR, "consecr"], [SPEAR, "cursing"]] });
  await page.setViewportSize({ width: 375, height: 812 });
  await T("idOpen", "gear"); await wait(500);
  const g = await page.evaluate(() => ({
    noSideScroll: document.documentElement.scrollWidth <= innerWidth && document.querySelector("#sheet").scrollWidth <= document.querySelector("#sheet").clientWidth,
    cells: [...document.querySelectorAll("#sheetButtons button")].map((b) => { const r = b.getBoundingClientRect(); return { text: (b.textContent || "").trim(), fit: r.left >= 0 && r.right <= innerWidth + 0.5 && b.scrollWidth <= b.clientWidth + 1 }; }),
  }));
  const rows = g.cells.filter((c) => /^(武器|防具|武具\()/.test(c.text));
  ok("375×812: 装備・荷物の画面で、銘つきの品5つの行に銘の説明が出て、横にはみ出さない", g.noSideScroll && rows.length === 5 && rows.every((c) => c.fit) && g.cells.every((c) => c.fit)
    && ["無傷の敵への近接が会心になる", "傷を受けた次の手番、1歩だけ先に動ける", "傷を受けるたび深蝕が引く", "当てた敵の攻撃を弱める"].every((d) => rows.some((c) => c.text.includes(d))), JSON.stringify(rows.map((c) => [c.text.slice(0, 24), c.fit])));
  await settle(); await page.setViewportSize({ width: 480, height: 900 });
}

// ================= G11 街の防衛戦では効かない =================
{
  await setup({ w: [SWORD, "hunt"], a: [ARMOR, "foresee"] });
  ok("潜行中は、装備している銘が効いている", JSON.stringify((await st()).mods) === JSON.stringify({ weapon: "hunt", armor: "foresee" }));
  await defend({ w: [SWORD, "hunt"], a: [ARMOR, "foresee"] }, { step: true }); // 好機3手を持ったまま
  await T("afxRaid"); await wait(400); await settle();
  const r0 = await st();
  ok("街の防衛戦へ入る", r0.mode === "raid", r0.mode);
  ok("G11 防衛戦では、装備していても効いている銘は無い", r0.mods.weapon === null && r0.mods.armor === null, JSON.stringify(r0.mods));
  ok("G11 潜行から持ち越した好機は、2手へ切り詰める", r0.counterTurns <= 2, `${r0.counterTurns}`);
  // 見切り：防衛戦では2手
  await T("afxArena", 3);
  const id = await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 11 });
  await T("afxPlan");
  const before = await st();
  await act(-1, 0);
  const after = await st();
  ok("G11 防衛戦の見切りは、「見切りの」を着ていても2手", after.px === before.px - 1 && after.hp === before.hp && after.counterTurns === 2, JSON.stringify([after.px - before.px, before.hp - after.hp, after.counterTurns]));
  // 近接：防衛戦では「狩りの」が効かない
  await T("afxArena", 3);
  const id2 = await T("afxSpawn", 1, 0, { hp: 100, maxHp: 200, dmg: 1 });
  await act(1, 0);
  ok("G11 防衛戦の近接は、「狩りの」を持っていても素", 100 - (await mon(id2)).hp === D, `${100 - (await mon(id2)).hp}`);
  void id;
  // 受け流し：防衛戦では「受けの」「返しの」が効かない
  const raidParry = async (w, a) => {
    await T("afxArena", 3); await T("afxWear", SWORD, w, ENC); await T("afxWear", ARMOR, a, 0); await T("afxArena", 3);
    const mid = await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 11 });
    await T("afxPlan"); await T("armGuard");
    const b = await st(); await act(0, 0); const c = await st();
    return { hurt: b.hp - c.hp, monLoss: 200 - (await mon(mid)).hp, counter: c.counterTurns };
  };
  const rpNone = await raidParry(null, null), rpAff = await raidParry("riposte", "guard");
  ok("G11 防衛戦の受け流しは、「受けの」「返しの」を着ていても素（半分・返さない・好機2手）", rpNone.hurt > 0 && rpAff.hurt === rpNone.hurt && rpAff.monLoss === 0 && rpAff.counter === 2 && rpNone.counter === 2, JSON.stringify([rpNone, rpAff]));
  // 常時の銘：防衛戦では「懐の」「静謐な」「澄みの」が効かない
  const raidSpear = async (k) => { await T("afxArena", 3); await T("afxWear", SPEAR, k, ENC); await T("afxArena", 3); const mid = await T("afxSpawn", 1, 0, { hp: 150, maxHp: 200, dmg: 1 }); await act(1, 0); return 150 - (await mon(mid)).hp; };
  const rsNone = await raidSpear(null), rsClose = await raidSpear("close");
  ok("G11 防衛戦では「懐の」（槍）が効かない", rsNone > 0 && rsClose === rsNone, `${rsClose} / ${rsNone}`);
  const raidCost = async (w, a) => {
    await T("afxArena", 3); await T("afxWear", SWORD, w, ENC); await T("afxWear", ARMOR, a, 0); await T("afxArena", 3);
    await T("afxSpawn", 2, 0, { hp: 200, maxHp: 200, dmg: 1 }); await T("afxSet", { exposure: 0.2 });
    const b = await st(); await cast("warp_strike"); return (await st()).exposure - b.exposure;
  };
  const rcNone = await raidCost(null, null), rcAff = await raidCost("clear", "serene");
  ok("G11 防衛戦では「静謐な」「澄みの」が効かない", rcNone > 0.01 && near(rcAff, rcNone), `${rcAff} / ${rcNone}`);
  // 蝕の銘の深蝕：防衛戦では、手番を進めても増えない（下り階段が無い）
  await T("afxArena", 3); await T("afxWear", SWORD, "hungry", ENC); await T("afxWear", ARMOR, "devour", 0); await T("afxArena", 3);
  const rx = await T("afxSpawn", 1, 0, { hp: 200, maxHp: 200, dmg: 3 });
  await T("afxPlan"); await T("afxSet", { exposure: 1 });
  for (let i = 0; i < 3; i++) await act(0, 0);
  for (let i = 0; i < 3; i++) await act(1, 0);
  const rxs = await st();
  ok("蝕の深蝕：街の防衛戦では、蝕の品を着けて6手進めても増えない", rxs.mode === "raid" && rxs.weapon?.includes("飢えた") && rxs.armor?.includes("喰らう") && (await mon(rx)).hp < 200 && rxs.exposure === 1, JSON.stringify([rxs.mode, rxs.weapon, rxs.armor, rxs.exposure]));
}

ok("ページ例外・console.error なし", errors.length === 0, errors.slice(0, 3).join(" | "));
void logs;
await browser.close(); server.close();
const failed = results.filter((x) => !x.pass);
console.log(`\n=== e2e-affix: ${results.length - failed.length}/${results.length} pass ===`);
process.exit(failed.length ? 1 : 0);
