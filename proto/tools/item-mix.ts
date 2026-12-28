// 落ちる品の中身を深度ごとに測る（手動・CI 外。docs/stage-2-items-design.md §9.1）。
//   抽選 rollItem を深度ごとに2万回まわし、銘つき・強化つき・無銘無強化・数字の上乗せ・未鑑定の割合を出す。
//   設計書 §0.3 の表（段階1の実測）と同じ列で並べるので、段階2の案 F の効き（銘つき 50%・銘なしは必ず強化）を見比べられる。
//   密売の依頼の供給＝「落ちる武具のうち、未鑑定で名品でない品」の割合（§9.1。依頼は未鑑定の品を1〜2点求める）。
// 実行: node --experimental-strip-types tools/item-mix.ts
import { baseList, forgeItem, rollItem } from "../src/items.ts";
import { makeRng } from "../src/rng.ts";

const N = 20000;
const DEPTHS = [1, 3, 5, 8, 10, 20, 30, 40, 50];
const issue = new Set(["短刀", "革鎧"]); // 支給品と同じ基
const exclusive = new Set(baseList().filter((b) => b.exclusive).map((b) => b.name));
const pct = (x: number, of: number) => (of ? ((x / of) * 100).toFixed(1) + "%" : "—");

function measure(depth: number, boss: boolean) {
  const rng = makeRng(0x17e30000 + depth * 2 + (boss ? 1 : 0));
  let gear = 0, affixed = 0, enchanted = 0, bare = 0, unid = 0, unidPlain = 0, same = 0, weapons = 0, armors = 0, wAdd = 0, aAdd = 0;
  for (let i = 0; i < N; i++) {
    const it = rollItem(depth, rng, boss ? { boss: true } : {});
    if (it.unidentified) { unid++; if (!it.unique && !exclusive.has(it.baseName)) unidPlain++; }
    if (issue.has(it.baseName) && !it.affix && !it.enchant) same++;
    if (it.slot !== "weapon" && it.slot !== "armor") continue;
    gear++;
    if (it.affix) affixed++;
    if (it.enchant) enchanted++;
    if (!it.affix && !it.enchant) bare++;
    const plain = forgeItem(it.baseName, null, 0)!;
    if (it.slot === "weapon") { weapons++; wAdd += (it.dmg ?? 0) - (plain.dmg ?? 0); }
    else { armors++; aAdd += (it.reduce ?? 0) - (plain.reduce ?? 0); }
  }
  return { gear, affixed, enchanted, bare, unid, unidPlain, same, wAdd: wAdd / (weapons || 1), aAdd: aAdd / (armors || 1), weaponShare: weapons / N };
}

for (const boss of [false, true]) {
  console.log(`\n== ${boss ? "主・関所・中ボス・街の防衛戦（boss）" : "通常の抽選（討伐・宝箱）"}・各深度 ${N} 回 ==`);
  console.log("深度 | 武器・防具のうち銘つき | 強化つき | 無銘・無強化 | 数字の上乗せの平均（武器／防具） | 未鑑定（全体） | 未鑑定で名品でない（全体） | 支給品と同じ品（全体） | 武器の割合");
  for (const depth of DEPTHS) {
    const m = measure(depth, boss);
    console.log([
      String(depth).padStart(4), pct(m.affixed, m.gear), pct(m.enchanted, m.gear), pct(m.bare, m.gear),
      `${m.wAdd.toFixed(3)}／${m.aAdd.toFixed(3)}`, pct(m.unid, N), pct(m.unidPlain, N), pct(m.same, N), pct(m.weaponShare * N, N),
    ].join(" | "));
  }
}
