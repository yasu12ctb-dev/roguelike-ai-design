// 実ブラウザ E2E：納品・密売の依頼と名品（段階2の 2c／docs/stage-2-items-design.md §11 の G14）。数え方・選び方そのものは src/item-check.ts。
//   ①名品だけ（0/1・受け取れない）②名品1と合う品1で必要数2（1/2・受け取れない）③合う品が足りている（受け取れて、渡すのは合う品だけ。名品は残る）。
//   「進行中の事ども」と依頼板の両方で、数と断り書き（名品は納められない）を見る。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node --experimental-strip-types tools/e2e-quest-items.ts   （--only=文字列 で場面を絞る）
import { makeRng } from "../src/rng.ts";
import { forgeItem, forgeUnidentifiedUnique, rollItem } from "../src/items.ts";
import { encodeWorld } from "../src/save-format.ts";
import type { Item, Quest } from "../src/types.ts";
import { createCharacter, newWorld } from "../src/world.ts";
import { ok, pool, start, type Records, type Scene } from "./e2e-inject.ts";

type Kind = "fetch" | "contraband";
/** 街にいる人物の記録。荷物と、受けている依頼1つだけを決める。 */
function town(kind: Kind, targetKind: string, need: number, bag: Item[]): Records {
  const w = newWorld(20261230);
  w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen");
  const ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" });
  ch.level = 12; ch.gold = 100; ch.gearBag = bag;
  w.quests = [{ id: "q_test", kind, targetKind, need, title: "試しの依頼", desc: "試し", rewardGold: 77, status: "active", issuedGeneration: 1, source: kind === "contraband" ? "tavern" : "guild" } as Quest];
  return { world: encodeWorld(w), dive: null };
}
const NOTE = "（名品は納められない）";
/** 画面を開いて、依頼の条件の一行を返す（依頼板は、受け取れるかも）。 */
async function look(p: Scene, which: string): Promise<{ line: string; claim: number }> {
  await p.T("idOpen", which); await p.wait();
  const s = await p.sheet(), all = which === "events" ? s.text + s.list : s.buttons.filter((b) => /試しの依頼/.test(b)).join("\n"); // 依頼板には、ほかの掲示も並ぶ
  return { line: all.match(/〔\d+\/\d+〕[^\n／]*/)?.[0] ?? "", claim: s.buttons.findIndex((b) => /試しの依頼/.test(b) && /報酬を受け取る/.test(b)) };
}

const { scene, finish } = await start();
const rng = makeRng(0x2c200000);
const hidden = (): Item => { for (;;) { const it = rollItem(10, rng, { affixed: true }); if (it.unidentified) return it; } };
const plain = (base: string) => () => forgeItem(base, null, 0)!;
// [名前, 種類, 枠, 名品, 合う品]
const cases: [string, Kind, string, () => Item, () => Item][] = [
  ["武器の納品×崩し鶴嘴", "fetch", "weapon", () => forgeUnidentifiedUnique("mw_pick")!, plain("短刀")],
  ["防具の納品×秘宝", "fetch", "armor", () => forgeUnidentifiedUnique("mw_void", 1)!, plain("革鎧")],
  ["遺物の納品×鑑定済みの秘宝", "fetch", "relic", plain("探査の水晶"), plain("静心の護符")],
  ["密売×崩し鶴嘴", "contraband", "unidentified", () => forgeUnidentifiedUnique("mw_pick")!, hidden],
];
const jobs = cases.map(([nm, kind, slot, uniq, fit]): [string, () => Promise<void>] => [nm, async () => {
  const p = await scene(), desk = kind === "contraband" ? "tavern" : "guild";
  const both = async (tag: string, count: string, note: boolean) => {
    const ev = await look(p, "events"); await p.drive();
    ok(`${nm} ${tag} 「進行中の事ども」に ${count}${note ? "と断り書き" : "だけ"}が出る`, ev.line.startsWith(count) && ev.line.includes(NOTE) === note, ev.line);
    return look(p, desk);
  };
  for (const [tag, need, fits, count] of [["①", 1, 0, "〔0/1〕"], ["②", 2, 1, "〔1/2〕"]] as [string, number, number, string][]) {
    await p.boot(town(kind, slot, need, [uniq(), ...Array.from({ length: fits }, fit)]));
    const b = await both(tag, count, true);
    ok(`${nm} ${tag} 依頼板でも同じ数・断り書きがあり、受け取れない`, b.line.startsWith(count) && b.line.includes(NOTE) && b.claim < 0, b.line);
    await p.drive();
    const s = await p.st();
    ok(`${nm} ${tag} 荷物も金貨も変わらない`, s.bag.length === 1 + fits && s.bag.filter((x) => x.unique).length === 1 && s.gold === 100);
  }
  await p.boot(town(kind, slot, 2, [fit(), uniq(), fit()]));
  const b = await both("③", "〔2/2〕", true);
  ok(`${nm} ③ 依頼板で受け取れる`, b.claim >= 0);
  if (b.claim >= 0) await p.press(b.claim);
  await p.drive();
  const s = await p.st();
  ok(`${nm} ③ 渡すのは合う品2つだけで、名品は荷物に残る。報酬も入る`, s.bag.length === 1 && !!s.bag[0].unique && s.gold === 177, `${s.bag.map((x) => x.base).join()}・${s.gold}金`);
  await p.boot(town(kind, slot, 2, [fit()]));
  const n = await both("名品が無いとき", "〔1/2〕", false);
  ok(`${nm} 名品が無ければ、依頼板にも断り書きは出ない`, n.line.startsWith("〔1/2〕") && !n.line.includes(NOTE), n.line);
  await p.ctx.close();
}]);
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
await pool(only ? jobs.filter(([n]) => n.includes(only)) : jobs);
await finish("e2e-quest-items");
