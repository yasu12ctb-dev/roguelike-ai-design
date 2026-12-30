// 実ブラウザ E2E：武具図鑑（段階2の 2d／docs/stage-2-items-design.md §9.6・§11 の G20・G21）。engine の分は src/item-check.ts。
//   ①鑑定 → 売る → 保存 → 再起動で残る。②鑑定 → 保存に失敗 → 売る → 復旧 → 再起動で残る。③鑑定 → 保存の前に再起動で、図鑑にも品にも残らない。
//   ④保存の直前にも記録する（図鑑の無かった記録の装備）。⑤代替わりで残る。⑥書記の館の画面。375×812 の収まり（--shots=フォルダ で画面を撮る）。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node --experimental-strip-types tools/e2e-armory.ts   （--only=文字列 で場面を絞る）
import { equipItem, stowGear } from "../src/armory.ts";
import { AFFIXES, baseList, forgeItem } from "../src/items.ts";
import { encodeWorld } from "../src/save-format.ts";
import { createCharacter, newWorld } from "../src/world.ts";
import { ok, pool, start, type Records, type Scene, type Sheet } from "./e2e-inject.ts";

type Book = { bases: string[]; affixes: string[]; uniques: string[] };
/** 街にいる記録。full＝全部の基・銘・名品を見つけた図鑑。bare＝図鑑の無い記録。 */
function town(o: { full?: boolean; bare?: boolean } = {}): Records {
  const w = newWorld(20261230); w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen"); w.aurelChapter = 1;
  const ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" }); ch.level = 20; ch.gold = 500;
  equipItem(w, forgeItem("長剣", "hunt", 1)!); stowGear(w, forgeItem("革鎧", null, 2)!);
  if (o.full) w.armory = { bases: baseList().filter((b) => !b.unique).map((b) => b.name), affixes: AFFIXES.map((a) => a.key), uniques: baseList().flatMap((b) => (b.unique ? [b.unique] : [])) };
  if (o.bare) delete w.armory;
  return { world: encodeWorld(w), dive: null };
}
const at = (s: Sheet, re: RegExp) => { const i = s.buttons.findIndex((b) => re.test(b)); return i < 0 ? null : i; };
const book = async (p: Scene): Promise<Book> => (await p.T("idState")).book;
const has = (b: Book, base: string, affix: string) => b.bases.includes(base) && b.affixes.includes(affix);
/** 未鑑定の大薙刀を荷物に入れ、保存しておく。本当の銘を返す。 */
async function find(p: Scene): Promise<string> {
  await p.T("idReset", 500, 0); await p.T("idStow", "大薙刀", "push", 0); await p.T("idOpen", "surface"); await p.drive();
  await p.boot();
  const s = await p.st(), it = s.bag.find((x) => x.base === "大薙刀")!, b = await book(p);
  ok("未鑑定の間は、図鑑に入らない", it.hidden && !b.bases.includes("大薙刀"), JSON.stringify(b)); return it.affix!;
}
const appraise = async (p: Scene) => { await p.T("idOpen", "appraise"); await p.tap(/大薙刀/); await p.drive(); };
const sell = async (p: Scene) => { await p.T("idOpen", "smithSell"); await p.tap(/大薙刀/); await p.tap(/^売る$/); await p.drive(); ok("売って、もう持っていない", !(await p.st()).bag.some((x) => x.base === "大薙刀")); };

const { scene, finish } = await start();
const shots = process.argv.find((a) => a.startsWith("--shots="))?.slice(8);
const jobs: [string, () => Promise<void>][] = [];
const job = (name: string, r: Records, f: (p: Scene) => Promise<void>, viewport?: { width: number; height: number }) => jobs.push([name, async () => { const p = await scene(viewport); await p.boot(r); await f(p); await p.ctx.close(); }]);

job("鑑定して売る", town(), async (p) => {
  const a = await find(p); await appraise(p);
  ok("鑑定した時点で、図鑑に入る", has(await book(p), "大薙刀", a)); await sell(p); await p.boot();
  ok("鑑定 → 売る → 保存 → 再起動: 図鑑にある", has(await book(p), "大薙刀", a), JSON.stringify(await book(p)));
});
job("保存に失敗して売る", town(), async (p) => {
  const a = await find(p); await p.failSave("all"); await appraise(p); await sell(p); await p.failSave(null);
  await p.T("idOpen", "surface"); await p.drive(); await p.boot();
  ok("鑑定 → 保存に失敗 → 売る → 復旧 → 再起動: 図鑑にある", has(await book(p), "大薙刀", a), JSON.stringify(await book(p)));
});
job("保存の前に再起動", town(), async (p) => {
  await find(p); await p.failSave("all"); await appraise(p);
  ok("保存の前: メモリの図鑑には入っている", (await book(p)).bases.includes("大薙刀")); await p.boot();
  const s = await p.st(); ok("鑑定 → 保存の前に再起動: 図鑑に無く、品も未鑑定に戻る", !(await book(p)).bases.includes("大薙刀") && !!s.bag.find((x) => x.base === "大薙刀")?.hidden);
});
job("見送った品", town(), async (p) => {
  await p.T("idPickup", "大剣", null, 0); await p.tap(/^見送る/); await p.drive();
  ok("窓で見送った品は、図鑑に入らない", !(await book(p)).bases.includes("大剣"));
});
job("図鑑の無い記録", town({ bare: true }), async (p) => {
  await p.T("idOpen", "surface"); await p.drive(); await p.boot(); const b = await book(p);
  ok("図鑑の無い記録も開けて、持っている品が、保存のときに入る", has(b, "長剣", "hunt") && b.bases.includes("革鎧"), JSON.stringify(b));
});
job("代替わり", town(), async (p) => {
  const was = JSON.stringify(await book(p));
  await p.T("idOpen", "retire"); await p.drive((s) => (/退隠/.test(s.head) ? 0 : at(s, /誰とも関わりなく/))); const s = await p.st(), b = await book(p);
  ok("代が替わっても、図鑑が残る", s.gen === 2 && (JSON.parse(was) as Book).bases.every((x) => b.bases.includes(x)) && b.affixes.includes("hunt"), `第${s.gen}世代 ${JSON.stringify(b)}`);
});
/** 書記の館で図鑑を開く。 */
const openBook = async (p: Scene) => { await p.T("idOpen", "archive"); await p.drive((s) => at(s, /武具図鑑を開く/), (s) => /武具図鑑/.test(s.head)); };
for (const full of [false, true]) job(`画面 ${full ? "全部" : "はじめ"}`, town({ full }), async (p) => {
  const tag = full ? "全部見つけた図鑑" : "はじめの図鑑", nU = baseList().filter((b) => b.unique).length;
  const fit = () => p.page.evaluate(() => { const o = document.querySelector("#sheetButtons")!, sh = o.parentElement!; const last = [...o.querySelectorAll("button")].at(-1)!; last.scrollIntoView({ block: "end" }); const r = last.getBoundingClientRect(); return sh.scrollWidth <= sh.clientWidth + 1 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; });
  const shot = async (n: string) => { if (shots) { await p.page.evaluate(() => { document.querySelector("#sheetButtons")!.parentElement!.scrollTop = 0; }); await p.page.screenshot({ path: `${shots}/armory-${full ? "full" : "first"}-${n}.png` }); } };
  await openBook(p); const top = await p.sheet();
  ok(`${tag}: 書記の館から開き、名品2つ・銘・基の4頁`, /武具図鑑/.test(top.head) && top.buttons.length === 5 && /深度1〜10/.test(top.buttons[0]) && /深度21より先/.test(top.buttons[1]), top.buttons.join("¦"));
  ok(`${tag}: 見つけた数／全数`, full ? top.buttons[0].includes(`${nU - 18}／${nU - 18}`) && top.buttons[1].includes("18／18") && top.buttons[2].includes(`${AFFIXES.length}／${AFFIXES.length}`) : top.buttons[0].includes("0／") && top.buttons[1].includes("0／18") && top.buttons[2].includes(`1／${AFFIXES.length}`), top.buttons.join("¦"));
  ok(`${tag}: 横にはみ出さず、「閉じる」まで届く`, await fit()); await shot("top");
  for (let i = 0; i < 4; i++) {
    await p.press(i); const s = await p.sheet();
    ok(`${tag}: ${i + 1}頁目が収まる`, s.shown && (await fit()), s.head); await shot(`p${i + 1}`);
    if (i < 2) ok(`${tag}: ${i + 1}頁目の、まだの品は「？？？」`, full ? !s.list.includes("？？？") : (s.list.match(/？？？/g) ?? []).length === [nU - 18, 18][i], `${s.list.length}字`);
    if (i === 2) ok(`${tag}: 銘は、見つけた分だけ`, s.list.includes("狩") === true || full);
    await p.press(s.buttons.length - 1);
  }
  await p.drive(); ok(`${tag}: 閉じると、館に戻って動ける`, !(await p.st()).busy);
}, { width: 375, height: 812 });

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
await pool(only ? jobs.filter(([n]) => n.includes(only)) : jobs);
await finish("e2e-armory");
