// 品の形・抽選・鑑定の決定論テスト（四本柱の大幅改修・段階2の 2a。docs/stage-2-items-design.md §11 の G1〜G9 の engine の分）。
//   G1 銘は数字を足さない／G2 遺物・鞄・秘宝に銘も強化も付かない／G3 落ちる武器と防具は必ず銘か強化を持つ／
//   G4 未鑑定は銘つきだけ／G5 未鑑定は装備できない／G6 未鑑定の品から分かるのは見えている部分だけ／
//   G7 （基・銘・強化）から作り直すと一致・打ち直しが印を保つ／G8 知らない銘・基で例外を出さない。G9 は golden と determinism。
//   段階2の 2b：G10 銘の効き目は engine の1つの表から出る／G11 銘は潜行中に装備している間だけ効く（荷物・防衛戦では素。外すと一時の状態が消える）／
//   G12 の engine の分（発動源を取り違えると量が出ない）。画面側の分は tools/e2e-affix.mjs。
//   段階2の 2c：名品の組の G2・G4・G6・G7・G10・G11／G13 名品の数字は出る深さの普通の基の最大以下／G14 主の名品は世界ごとに1回・依頼は名品を数えない選ばない。
//   画面側の分は tools/e2e-masterwork.mjs・tools/e2e-quest-items.mjs。
// 実行：node --experimental-strip-types src/item-check.ts
import { HISTORY_MAX, armoryPages, equipItem, guardView, heirloomOpen, identifyOwned, lordGift, lordGiftOpen, markLordSlain, recordArmory, stowGear, takeHeirAll, takeHeirloom, unequipItem } from "./armory.ts";
import {
  AFFIXES, AFFIX_CHANCE, AFFIX_CHANCE_BOSS, AFFIX_ENCHANT_CHANCE, APPRAISE_FEE_AFFIX, APPRAISE_FEE_UNIQUE, affixKeysFor, artifactBaseNames, dropTableNames, forgeUnidentifiedUnique, isLordUnique, lordUniqueId, appraisalFee, baseList, canEquip,
  enchantUp, forgeItem, historyLines, identify, itemByName, itemPower, itemWeaponClass, rollItem, rollItemOfSlot, visibleLabel, visiblePower,
  visibleShort, visibleValue, weaponClassEntryDepth, oddmentsPrice, oddmentsTier, sellPrice,
  MERCHANT_SELL_MUL, SMITH_SELL_MUL, UNIDENTIFIED_VALUE_MUL,
} from "./items.ts";
import {
  AFFIX_AMOUNT_NAMES, GEAR_TRIGGERS, COUNTER_WINDOW, affixDesc, affixEffect, affixEffectRows, counterWindow, effectAffixKeys, effectUniqueIds, freeHiddenSlots, uniqueDesc, uniqueEffectRows, gearMods, lungeCritGrant, meleeAffix,
  nimbleCooldown, nimbleGrant, onGearChanged, parryAffix, parryDivisor, type AffixAmounts, type GearMods, type GearTrigger,
} from "./gear-effects.ts";
import { MONSTER_KINDS, besideWall, lordSection, resolveMonsters, type Floor, type Monster } from "./dungeon.ts";
import { rollArtifact, rollBossGear, rollChest, rollKillGear } from "./loot.ts";
import { questHave, questItemMatch, questPick } from "./quests.ts";
import { createCharacter, fossilizeCompanion, fossilizeCurrent, newWorld, retireCurrent } from "./world.ts";
import { makeRng } from "./rng.ts";
import { BASE_STATS, RELIC_VIGOR_HP, meleeDmg, maxHp, armorReduce, effectiveReason, equipExposure, xpMul, consumableSlots, packCapacity, packFits, packFitsAfterDrop, packUsed } from "./progression.ts";
import type { Character, Item, Quest, World } from "./types.ts";

let pass = 0, fail = 0;
const seen = new Set<string>();
function ok(cond: boolean, label: string, detail = "") {
  if (cond) { pass++; return; }
  fail++;
  if (seen.has(label)) return; // 同じ不変条件の失敗は1行だけ出す（200万回の抽選で埋もれさせない）
  seen.add(label);
  console.log(`  ❌ ${label}${detail ? " :: " + detail : ""}`);
}
/** 品の数字と挙動の旗（id・鑑定の状態・伏せた名前・来歴・刻銘の印を除く。G7）。 */
const sig = (it: Item) =>
  JSON.stringify({ s: it.slot, b: it.baseName, a: it.affix ?? null, e: it.enchant ?? 0, d: it.dmg ?? 0, r: it.reduce ?? 0, x: it.exposurePerTurn ?? 0,
    c: it.capacity ?? 0, rel: it.relic ?? null, p: it.proc ?? null, reach: it.reach ?? 0, sw: it.sweep ?? false, u: it.unique ?? null });
const bases = baseList();
const SLOT_NAME = { weapon: "武器", armor: "防具", relic: "遺物", bag: "鞄" } as const;
const gear = bases.filter((b) => (b.slot === "weapon" || b.slot === "armor") && !b.exclusive && !b.granted);
const noAffix = bases.filter((b) => b.slot === "relic" || b.slot === "bag" || b.exclusive || b.granted);

console.log("== 銘の表（23種・重み・出はじめ） ==");
ok(AFFIXES.length === 23, "銘は23種（「不動の」は段階2で作らない）", `${AFFIXES.length}`);
ok(new Set(AFFIXES.map((a) => a.key)).size === AFFIXES.length && new Set(AFFIXES.map((a) => a.name)).size === AFFIXES.length, "銘のキーと名前に重複が無い");
for (const a of AFFIXES) {
  ok(a.weight === ({ boon: 6, warding: 3, corrupt: 2 } as const)[a.klass], `重みは 恵6・浄3・蝕2: ${a.name}`, `${a.weight}`);
  ok(a.minDepth >= 1 && a.minDepth <= 10, `深度10までに出はじめる: ${a.name}`, `${a.minDepth}`);
  ok((a.klass === "corrupt") === ((a.exposureAdd ?? 0) > 0), `深蝕を持つのは蝕の銘だけ（正の値）: ${a.name}`, `${a.exposureAdd ?? 0}`);
  ok(a.slots.length === 1 && (a.slots[0] === "weapon" || a.slots[0] === "armor"), `銘の対象は武器か防具: ${a.name}`);
  ok(!AFFIXES.some((b) => b !== a && b.name.startsWith(a.name)), `銘の名前が、別の銘の前方部分でない: ${a.name}`);
}

console.log("== G1 銘は数字を足さない（全部の基×付けられる銘×強化0〜3） ==");
let g1 = 0;
for (const base of gear) {
  const keys = affixKeysFor(base.name);
  ok(keys.length > 0, `武器・防具には、付けられる銘が1つ以上ある: ${base.name}`);
  for (let enc = 0; enc <= 3; enc++) {
    const plain = forgeItem(base.name, null, enc)!;
    for (const k of keys) {
      const it = forgeItem(base.name, k, enc);
      ok(!!it, `付けられる銘で作れる: ${base.name}/${k}`);
      if (!it) continue;
      ok((it.dmg ?? 0) === (plain.dmg ?? 0) && (it.reduce ?? 0) === (plain.reduce ?? 0) && (it.capacity ?? 0) === (plain.capacity ?? 0),
        "G1 銘の有無と種類によらず、攻撃・軽減・持てる量が同じ", `${it.name}: ${it.dmg ?? 0}/${it.reduce ?? 0} vs ${plain.dmg ?? 0}/${plain.reduce ?? 0}`);
      ok(it.affix === k && it.name.startsWith(AFFIXES.find((a) => a.key === k)!.name), `銘のキーと名前が付く: ${it.name}`);
      g1++;
    }
  }
}
console.log(`  （${g1} 通り）`);

console.log("== G2 遺物・鞄・秘宝・渡すだけの基に、銘も強化も付かない ==");
for (const base of noAffix) {
  ok(affixKeysFor(base.name).length === 0, `G2 付けられる銘が無い: ${base.name}`);
  for (const a of AFFIXES) ok(forgeItem(base.name, a.key, 0) === null, "G2 遺物・鞄・秘宝に銘を付けて作れない", `${base.name}/${a.key}`);
  if (base.slot === "relic" || base.slot === "bag") {
    const it = forgeItem(base.name, null, 3)!;
    ok(!it.enchant && it.name === base.name, "G2 遺物と鞄は強化を持たない（名前にも出ない）", it.name);
  }
}
// 武器の種類の限定：剣の動作の銘は槍・薙刀に付かず、懐の銘は剣に付かない。
ok(forgeItem("長槍", "riposte", 0) === null && forgeItem("薙刀", "lunge", 0) === null && forgeItem("長剣", "close", 0) === null, "武器の種類に合わない銘では作れない");
ok(!!forgeItem("長剣", "riposte", 0) && !!forgeItem("木槍", "close", 0) && !!forgeItem("薙鎌", "close", 0), "武器の種類に合う銘では作れる");
ok(forgeItem("長剣", "no_such_affix", 0) === null && forgeItem("存在しない刀", null, 0) === null, "知らない銘のキー・知らない基からは作らない（null）");

console.log("== 往復一致（合成名 → itemByName → 同一） ==");
let combos = 0;
for (const base of bases) {
  for (const ak of [null, ...affixKeysFor(base.name)]) {
    for (let enc = 0; enc <= 6; enc++) {
      const made = forgeItem(base.name, ak, enc);
      ok(!!made, `forge失敗 ${base.name}/${ak}/+${enc}`);
      if (!made) continue;
      const back = itemByName(made.name);
      ok(!!back && sig(made) === sig(back), "名前から作り直すと一致", `「${made.name}」 ${sig(made)} vs ${back ? sig(back) : "null"}`);
      combos++;
    }
  }
}
console.log(`  （${combos} 通りの 基×銘×+N）`);
ok(itemByName("存在しない刀") === null, "未知名は null（形質化）");

console.log("== G3・G4・G2・G7 抽選（深度1〜50 × 通常/主 × 2万回、loot.ts の3関数も） ==");
{
  const N = 20000;
  let rolls = 0;
  const check = (it: Item, where: string) => {
    rolls++;
    if (it.slot === "weapon" || it.slot === "armor") {
      if (!bases.find((b) => b.name === it.baseName)?.exclusive) ok(!!it.affix || (it.enchant ?? 0) > 0, "G3 落ちる武器と防具は、必ず銘か強化を持つ", `${where}: ${it.name}`);
    } else ok(!it.affix && !it.enchant, "G2 落ちる遺物と鞄は、銘も強化も持たない", `${where}: ${it.name}`);
    ok(!it.unidentified || !!it.affix || !!it.unique, "G4 未鑑定の品は、銘つきか名品だけ", `${where}: ${it.name}`);
    ok(!it.affix || !!it.unidentified, "G4 抽選から出る銘つきの品は未鑑定", `${where}: ${it.name}`);
    // 銘の名前が基の名前に含まれる組が出ても崩れないように、名前は形そのものと照合する（基「受けの鎧」は 2b で「堅守の鎧」へ改名した＝§10 の案 E）。
    if (it.unidentified) ok(it.name === `何かを帯びた${it.baseName}${it.enchant ? `+${it.enchant}` : ""}`, "G6 未鑑定の品の name は、基と強化だけ", `${where}: ${it.name}`);
    const again = forgeItem(it.baseName, it.affix ?? null, it.enchant ?? 0);
    ok(!!again && sig(again) === sig(it), "G7 （基・銘・強化）から作り直すと一致", `${where}: ${it.name}`);
  };
  const share = new Map<string, { gear: number; affixed: number; both: number }>();
  for (let depth = 1; depth <= 50; depth++) {
    for (const boss of [false, true]) {
      const rng = makeRng(0x2a000000 + depth * 2 + (boss ? 1 : 0));
      const s = { gear: 0, affixed: 0, both: 0 };
      for (let i = 0; i < N; i++) {
        const it = rollItem(depth, rng, boss ? { boss: true } : {});
        check(it, `D${depth}${boss ? "(主)" : ""}`);
        if (it.slot === "weapon" || it.slot === "armor") { s.gear++; if (it.affix) { s.affixed++; if (it.enchant) s.both++; } }
      }
      share.set(`${depth}/${boss}`, s);
    }
  }
  // §10 の案 F の率（銘つき 50%・主は 70%・銘つきの 25% に強化）。2万回の標本なので ±2.5 ポイントで見る。
  const near = (x: number, want: number) => Math.abs(x - want) < 0.025;
  for (const depth of [1, 5, 10, 30]) {
    const n = share.get(`${depth}/false`)!, b = share.get(`${depth}/true`)!;
    ok(near(n.affixed / n.gear, AFFIX_CHANCE), `深度${depth}: 落ちる武器と防具の銘つきは ${AFFIX_CHANCE * 100}%`, (n.affixed / n.gear).toFixed(3));
    ok(near(b.affixed / b.gear, AFFIX_CHANCE_BOSS), `深度${depth}: 主・関所・中ボスの銘つきは ${AFFIX_CHANCE_BOSS * 100}%`, (b.affixed / b.gear).toFixed(3));
    ok(near(n.both / n.affixed, AFFIX_ENCHANT_CHANCE), `深度${depth}: 銘つきに強化も付くのは ${AFFIX_ENCHANT_CHANCE * 100}%`, (n.both / n.affixed).toFixed(3));
  }
  // loot.ts の3関数を通した品（量の式は段階1のまま。中身だけが新しい抽選になる）
  for (let depth = 1; depth <= 50; depth++) {
    const rng = makeRng(0x2a100000 + depth);
    const trail = { floors: 0 };
    for (let i = 0; i < 400; i++) {
      const k = rollKillGear({ depth, spawned: 4 }, { native: true }, rng, trail);
      if (k) check(k, `討伐 D${depth}`);
      for (const boss of ["area", "gate", "elite"] as const) {
        const g = rollBossGear(depth, boss, rng, trail);
        if (g.gear) check(g.gear, `${boss} D${depth}`);
        if (g.artifact) { ok(!g.artifact.affix && !!g.artifact.unique && !!g.artifact.unidentified && g.artifact.name === `ただならぬ気配の${SLOT_NAME[g.artifact.slot]}`, "G4 主の秘宝は、名品として未鑑定で出る（銘は無い）", g.artifact.name); rolls++; }
      }
      trail.floors = i % 5 === 4 ? 3 : 0;
      const c = rollChest<string, string>(depth, rng, trail, { keepsake: () => null, story: () => null });
      if (c.kind === "gear") check(c.item, `宝箱 D${depth}`);
      if (c.kind === "artifact") ok(!c.item.affix && !!c.item.unique && !!c.item.unidentified, "G4 宝箱の秘宝は、名品として未鑑定で出る（銘は無い）", c.item.name);
    }
  }
  console.log(`  （${rolls} 個の品を検査）`);
  // 深度10 の通常の抽選に、23種の銘が全部出る（第1区切りの中で図鑑がそろう。§9.3）
  const got = new Set<string>(), rng = makeRng(0x2a200000);
  for (let i = 0; i < 40000; i++) { const it = rollItem(10, rng); if (it.affix) got.add(it.affix); }
  ok(got.size === AFFIXES.length, "深度10 の抽選に、銘が23種とも出る", `出なかった: ${AFFIXES.filter((a) => !got.has(a.key)).map((a) => a.name).join("、")}`);
}

console.log("== 店の品揃え（§10 の案 H） ==");
{
  const rng = makeRng(0x2a300000);
  for (let depth = 1; depth <= 50; depth += 7) {
    for (const slot of ["weapon", "armor"] as const) for (let i = 0; i < 300; i++) {
      const it = rollItemOfSlot(depth, rng, slot);
      ok(it.slot === slot && !it.affix && !it.enchant && !it.unidentified && it.name === it.baseName, "武具屋の棚は、無銘・無強化の基だけ（鑑定済み）", it.name);
    }
    for (let i = 0; i < 300; i++) {
      const it = rollItem(depth, rng, { boss: true, affixed: true });
      ok((it.slot === "weapon" || it.slot === "armor") && !!it.affix && !!it.unidentified, "奇物堂の棚は、銘つきだけを未鑑定で", `D${depth}: ${it.name}`);
    }
  }
}

console.log("== 転売で得をしない（奇物堂で買う → 武具屋・行商人で売る。鑑定してから売っても） ==");
{
  // 人物の Lv ごとに、本物の棚の抽選（Lv1〜3 は2万回・Lv4 以降は4千回）。値段は一律なので、見えている部分の評価がいちばん高い品でも、
  // 売った額（鑑定するなら鑑定料も足した元手に対して）が払った額を超えてはならない。超えると、棚を開き直して金貨を増やせる。
  let worstNow = -Infinity, worstKnown = -Infinity, seen = 0;
  for (let level = 1; level <= 60; level++) {
    const tier = oddmentsTier(level), price = oddmentsPrice(tier), rng = makeRng(0x2a400000 + level);
    let now = -Infinity, known = -Infinity, at = "";
    for (let i = 0; i < (level < 4 ? 20000 : 4000); i++) {
      const it = rollItem(tier, rng, { boss: true, affixed: true }); seen++;
      const first = it.name, a = Math.max(sellPrice(it, SMITH_SELL_MUL), sellPrice(it, MERCHANT_SELL_MUL)) - price;
      const fee = appraisalFee(it); identify(it);
      const b = Math.max(sellPrice(it, SMITH_SELL_MUL), sellPrice(it, MERCHANT_SELL_MUL)) - price - fee;
      if (a > now) { now = a; at = first; }
      if (b > known) known = b;
    }
    ok(now <= 0, "奇物堂で買った品を、そのまま売っても得をしない", `Lv${level}（段階${tier}・${price}金）: ${at} で ${now > 0 ? "+" : ""}${now}金`);
    ok(known <= 0, "奇物堂で買った品を、奇物堂で鑑定してから売っても得をしない", `Lv${level}（段階${tier}・${price}金）: ${known > 0 ? "+" : ""}${known}金`);
    worstNow = Math.max(worstNow, now); worstKnown = Math.max(worstKnown, known);
  }
  ok(oddmentsTier(1) === 4 && oddmentsTier(3) === 4 && oddmentsTier(4) === 5 && oddmentsPrice(4) === 26, "奇物堂の棚の段階と値段（Lv1〜3 は段階4・26金）");
  console.log(`   棚の品 ${seen} 個。いちばん損が小さい品でも、そのまま売ると ${worstNow}金、鑑定してから売ると ${worstKnown}金`);
}

console.log("== G5 未鑑定の品は装備できない ==");
{
  const world = { current: { equipment: { weapon: null, armor: null, relic: null, bag: null }, gearBag: [] as Item[] } } as unknown as World;
  const ch = world.current!;
  const dagger = forgeItem("短刀", null, 0)!;
  ok(canEquip(dagger) && equipItem(world, dagger).ok && ch.equipment.weapon === dagger, "鑑定済みの品は装備できる");
  let hidden: Item | null = null;
  for (let i = 0, rng = makeRng(0x2a400000); !hidden && i < 5000; i++) { const it = rollItem(8, rng); if (it.unidentified && it.slot === "weapon") hidden = it; }
  ok(!!hidden, "G5 抽選から、未鑑定の武器が出る（5000回のうち）");
  if (!hidden) throw new Error("未鑑定の武器が抽選から出ない＝以降の G5 を確かめられない");
  ok(!canEquip(hidden), "G5 canEquip が未鑑定で偽");
  const before = JSON.stringify(ch.equipment);
  const r = equipItem(world, hidden);
  ok(!r.ok && r.prev === null && JSON.stringify(ch.equipment) === before && ch.equipment.weapon === dagger, "G5 equipItem に未鑑定の品を渡すと断られ、装備が変わらない");
  ok(!identifyOwned(world, hidden) && !!hidden.unidentified, "持っていない品は identifyOwned で鑑定できない");
  ch.gearBag!.push(hidden);
  const hiddenLabel = hidden.name;
  ok(identifyOwned(world, hidden) && !hidden.unidentified && hidden.name !== hiddenLabel && hidden.name === forgeItem(hidden.baseName, hidden.affix!, hidden.enchant ?? 0)!.name,
    "荷物の品を鑑定すると、鑑定済みになり、name が本当の名前へ戻る", `${hiddenLabel} → ${hidden.name}`);
  ok(!identifyOwned(world, hidden) && !identify(hidden), "鑑定済みの品を、もう一度は鑑定しない");
  const sw = equipItem(world, hidden);
  ok(sw.ok && sw.prev === dagger && ch.equipment.weapon === hidden, "鑑定すれば装備でき、外れた品が返る");
  ok(unequipItem(world, "weapon") === hidden && ch.equipment.weapon === null && unequipItem(world, "weapon") === null, "unequipItem が枠を空にして品を返す");
  ok(!equipItem({ current: null } as unknown as World, dagger).ok, "人物がいなければ装備しない");
}

console.log("== G6 隠れた部分だけが違う品は、名前・説明・売値・鑑定料が同じ ==");
{
  const hide = (base: string, key: string, enc: number): Item => { // 抽選と同じ伏せ方（銘つき＝未鑑定）にするため、本物の抽選から同じ組が出るまで引く
    for (let n = 0, rng = makeRng(0x2a500000 + enc); n < 40000; n++) {
      for (let depth = 1; depth <= 50; depth++) { const it = rollItem(depth, rng); if (it.baseName === base && it.affix === key && (it.enchant ?? 0) === enc && it.unidentified) return it; }
    }
    throw new Error(`未鑑定の ${key}/${base}+${enc} が抽選から出ない＝G6 を確かめられない`);
  };
  let pairs = 0;
  for (const [base, enc] of [["短刀", 0], ["短刀", 1], ["木槍", 0], ["薙鎌", 1], ["革鎧", 0], ["鎖帷子", 1], ["深淵の刃", 0]] as const) {
    const keys = affixKeysFor(base);
    const first = hide(base, keys[0], enc), shown = [first.name, visibleLabel(first), visiblePower(first), visibleShort(first), visibleValue(first), appraisalFee(first)].join(" | ");
    for (const k of keys.slice(1)) {
      const it = hide(base, k, enc);
      ok([it.name, visibleLabel(it), visiblePower(it), visibleShort(it), visibleValue(it), appraisalFee(it)].join(" | ") === shown,
        "G6 銘だけが違う未鑑定の品は、名前・説明・売値・鑑定料が同じ", `${base}+${enc}/${k}: ${visibleLabel(it)} ${visibleValue(it)} vs ${shown}`);
      pairs++;
    }
    const plain = forgeItem(base, null, enc)!;
    ok(visibleValue(first) === Math.round(visibleValue(plain) * UNIDENTIFIED_VALUE_MUL) && appraisalFee(first) === APPRAISE_FEE_AFFIX && appraisalFee(plain) === 0,
      "G6 未鑑定の銘つきの売値は、同じ基・同じ強化の銘なしの値を買い叩いた額（見えている部分だけで決まる）。鑑定料は定額", `${base}: ${visibleValue(first)} vs ${visibleValue(plain)}`);
    for (const f of [visibleLabel, visiblePower, visibleShort]) ok(!AFFIXES.some((a) => f(first).includes(a.name)), "G6 未鑑定の品の表示に、銘の名前が出ない", f(first));
  }
  // 蝕の銘＝隠れた深蝕が、説明にも売値にも出ない。鑑定すると出る。
  const cursed = hide("長剣", "hungry", 0), clean = hide("長剣", "push", 0);
  ok((cursed.exposurePerTurn ?? 0) > 0 && !visibleLabel(cursed).includes("深蝕") && visibleValue(cursed) === visibleValue(clean), "G6 蝕の銘の深蝕は、未鑑定の間は説明にも売値にも出ない", visibleLabel(cursed));
  const worth = visibleValue(cursed);
  identify(cursed);
  ok(visibleLabel(cursed).includes("飢えた") && visibleLabel(cursed).includes("深蝕＋") && visibleValue(cursed) > worth, "鑑定すると、銘の名前と深蝕が見え、売値が上がる", `${visibleLabel(cursed)} ${visibleValue(cursed)}`);
  console.log(`  （${pairs} 組）`);
}

console.log("== G7 打ち直し（enchantUp）が、銘・名品・来歴・刻銘の印を保つ ==");
{
  const w = forgeItem("長剣", "push", 1)!;
  const w2 = enchantUp(w)!;
  ok(w2.enchant === 2 && (w2.dmg ?? 0) === (w.dmg ?? 0) + 1 && w2.affix === "push" && w2.baseName === "長剣" && w2.name === "押しの長剣+2", "enchantUp が強化を1つ上げ、銘と基を保つ", w2.name);
  const marked: Item = { ...forgeItem("長剣", "push", 0)!, unique: "mw_test", engraved: true, history: [{ kind: "slew", gen: 3, dive: 7, section: 1, bearer: "ミラ", host: "ガレス" }] };
  const up = enchantUp(marked)!;
  ok(up.unique === "mw_test" && up.engraved === true && JSON.stringify(up.history) === JSON.stringify(marked.history) && up.history !== marked.history,
    "G7 打ち直しの前後で、名品・来歴・刻銘の印が残る", JSON.stringify({ u: up.unique, e: up.engraved, h: up.history }));
  ok(enchantUp(forgeItem("静心の護符", null, 0)!) === null && enchantUp(forgeItem("革袋", null, 0)!) === null, "遺物と鞄は打ち直せない");
}

console.log("== 段階2b：基の整理（§10 の案 E） ==");
{
  const names = new Set(baseList().map((b) => b.name));
  for (const gone of ["萎えの槍", "棘鎧", "清めの鎧", "受けの鎧"]) ok(!names.has(gone), `銘と重なる基は表に無い: ${gone}`);
  ok(names.has("堅守の鎧") && forgeItem("堅守の鎧", null, 0)?.proc === "block", "「受けの鎧」は「堅守の鎧」に改名した（働きは同じ）");
  // 銘が付く基（武器・防具）の名前が銘の名前から始まると、「受けの受けの鎧」のような品名になる。銘の付かない遺物（棘の護符）は対象外。
  for (const b of baseList()) if (affixKeysFor(b.name).length) ok(!AFFIXES.some((a) => b.name.startsWith(a.name)), `銘が付く基の名前が、銘の名前から始まらない: ${b.name}`);
}

console.log("== G10 銘の効き目は engine の1つの表から出る（23種 × 発動源9つ） ==");
// 期待値は §9.3 の表と §9.3.1 の発動源の表を、ここへ書き写したもの（engine の表と別に持つ＝表を書き換えると落ちる）。
const EXPECT: Record<string, { slot: "weapon" | "armor"; on: GearTrigger; amounts: AffixAmounts }> = {
  push:     { slot: "weapon", on: "melee_crit",    amounts: { pushCells: 2 } },
  hunt:     { slot: "weapon", on: "melee_hit",     amounts: { huntMul: 1.25, huntBelow: 0.5 } },
  grit:     { slot: "weapon", on: "melee_hit",     amounts: { gritMul: 1.25, gritBelow: 0.5 } },
  flank:    { slot: "weapon", on: "melee_hit",     amounts: { flankMul: 1.35 } },
  firstcut: { slot: "weapon", on: "melee_hit",     amounts: { freshCrit: true } },
  chase:    { slot: "weapon", on: "melee_kill",    amounts: { chaseStep: true } },
  riposte:  { slot: "weapon", on: "parry",         amounts: { riposteMul: 1 } },
  close:    { slot: "weapon", on: "passive",       amounts: { closeSpearMul: 0.75, closeSweepMul: 0.5 } },
  quell:    { slot: "weapon", on: "melee_hit",     amounts: { lordMul: 1.25 } },
  break:    { slot: "weapon", on: "melee_crit",    amounts: { staggerTurns: 1 } },
  lunge:    { slot: "weapon", on: "lunge_through", amounts: { lungeCritFor: 2 } },
  exorcise: { slot: "weapon", on: "melee_kill",    amounts: { killCleanse: 0.01 } },
  hungry:   { slot: "weapon", on: "melee_kill",    amounts: { killHealFrac: 0.04 } },
  clear:    { slot: "weapon", on: "passive",       amounts: { spellCostMul: 0.9 } },
  cursing:  { slot: "weapon", on: "melee_hit",     amounts: { weakTurns: 3 } },
  hellfire: { slot: "weapon", on: "melee_crit",    amounts: { splashFrac: 0.5 } },
  thorn:    { slot: "armor",  on: "melee_hurt",    amounts: { thornFrac: 0.4 } },
  guard:    { slot: "armor",  on: "parry",         amounts: { parryDiv: 3 } },
  nimble:   { slot: "armor",  on: "hurt",          amounts: { nimbleFree: true, nimbleRest: 4 } },
  foresee:  { slot: "armor",  on: "dodge",         amounts: { dodgeWindow: 3 } },
  serene:   { slot: "armor",  on: "passive",       amounts: { exposureMul: 0.9 } },
  consecr:  { slot: "armor",  on: "hurt",          amounts: { hurtCleanse: 0.06 } },
  devour:   { slot: "armor",  on: "melee_hurt",    amounts: { leechFrac: 0.3 } },
};
const same = (a: unknown, b: unknown) => JSON.stringify(Object.entries(a as object).sort()) === JSON.stringify(Object.entries(b as object).sort());
/** その銘の付いた品（鑑定済み）。付けられる最初の基で作る。 */
const affixed = (key: string): Item => {
  const b = baseList().find((x) => !x.exclusive && !x.granted && affixKeysFor(x.name).includes(key));
  return forgeItem(b!.name, key, 0)!;
};
const wearing = (it: Item | null, other: Item | null = null) => ({ weapon: it?.slot === "weapon" ? it : other?.slot === "weapon" ? other : null, armor: it?.slot === "armor" ? it : other?.slot === "armor" ? other : null });
const NO_GEAR: GearMods = gearMods({ weapon: null, armor: null }, "dive");
{
  ok(same(new Set(effectAffixKeys()), new Set(AFFIXES.map((a) => a.key))) && effectAffixKeys().length === AFFIXES.length && effectAffixKeys().every((k) => AFFIXES.some((a) => a.key === k)),
    "挙動の表のキーと、銘の表のキーが1対1", effectAffixKeys().filter((k) => !AFFIXES.some((a) => a.key === k)).join(","));
  ok(Object.keys(EXPECT).length === 23 && AFFIXES.every((a) => !!EXPECT[a.key]), "期待値の表が23種を覆う");
  ok(affixEffectRows().length === Object.values(EXPECT).reduce((n, e) => n + Object.keys(e.amounts).length, 0), "挙動の表に、期待値に無い量が1つも無い", `${affixEffectRows().length}`);
  const usedNames = new Set([...Object.values(EXPECT).flatMap((e) => Object.keys(e.amounts)), "wallMul"]); // wallMul＝名品「崩し鶴嘴」
  ok(same(usedNames, new Set(AFFIX_AMOUNT_NAMES)) && usedNames.size === AFFIX_AMOUNT_NAMES.length && AFFIX_AMOUNT_NAMES.every((n) => usedNames.has(n)), "量の名前の一覧と、表で使う名前が一致する", AFFIX_AMOUNT_NAMES.filter((n) => !usedNames.has(n)).join(","));
  for (const a of AFFIXES) {
    const e = EXPECT[a.key], it = affixed(a.key);
    ok(a.slots[0] === e.slot && it.slot === e.slot, `銘の枠が期待どおり: ${a.name}`);
    const mods = gearMods(wearing(it), "dive");
    ok((e.slot === "weapon" ? mods.weapon : mods.armor) === a.key, `装備していれば効く: ${a.name}`);
    for (const t of GEAR_TRIGGERS) {
      const got = affixEffect(mods, t);
      if (t === e.on) ok(same(got, e.amounts), `G10 ${a.name} は「${t}」で、表の量を返す`, JSON.stringify(got));
      else ok(Object.keys(got).length === 0, `G12 ${a.name} は「${t}」では何も返さない（隣の発動源）`, JSON.stringify(got));
    }
    // 反撃の好機と受け流し：見切り×「見切りの」だけ3手、受け流し×「受けの」だけ3分の1
    ok(counterWindow(mods, "dodge") === (a.key === "foresee" ? 3 : 2), `G10 見切りの好機は「見切りの」だけ3手: ${a.name}`, `${counterWindow(mods, "dodge")}`);
    ok(counterWindow(mods, "parry") === 2, `G12 受け流しの好機は、どの銘でも2手: ${a.name}`, `${counterWindow(mods, "parry")}`);
    ok(counterWindow(mods, "ranged_dodge") === 2, `G12 遠隔の攻撃だけを見切った好機は、どの銘でも2手: ${a.name}`, `${counterWindow(mods, "ranged_dodge")}`);
    ok(parryDivisor(mods, "plain") === (a.key === "guard" ? 3 : 2), `G10 受け流しの傷は「受けの」だけ3分の1: ${a.name}`, `${parryDivisor(mods, "plain")}`);
    ok(parryDivisor(mods, "charge") === 2 && Object.keys(parryAffix(mods, "charge")).length === 0, `G12 突進を受け流したときは、どの銘でも半分・返しなし: ${a.name}`, JSON.stringify(parryAffix(mods, "charge")));
    ok(same(parryAffix(mods, "plain"), affixEffect(mods, "parry")), `G10 通常の近接を受け流したときの量は、表の「受け流しが成功した」と同じ: ${a.name}`);
    ok(lungeCritGrant(mods) === (a.key === "lunge" ? 3 : 0), `G10 貫いたあとの会心は「踏みの」だけ（2手＋その手番の減算ぶん1）: ${a.name}`, `${lungeCritGrant(mods)}`);
    ok(nimbleGrant(mods, 0) === (a.key === "nimble") && !nimbleGrant(mods, 1), `G10 ただの1歩は「身軽な」だけ・効かない間は付かない: ${a.name}`);
    ok(nimbleCooldown(mods) === (a.key === "nimble" ? 4 : 0), `G10 身軽なの効かない間は4手: ${a.name}`);
    ok(affixDesc(a.key).length > 0 && itemPower(it).includes(affixDesc(a.key)), `銘の挙動の一行が、鑑定済みの品の説明に出る: ${a.name}`, itemPower(it));
  }
  ok(COUNTER_WINDOW === 2 && counterWindow(NO_GEAR, "dodge") === 2 && counterWindow(NO_GEAR, "ranged_dodge") === 2 && counterWindow(NO_GEAR, "parry") === 2 && parryDivisor(NO_GEAR, "plain") === 2 && parryDivisor(NO_GEAR, "charge") === 2, "銘なしは、好機2手・受け流し半分");
  for (const t of GEAR_TRIGGERS) ok(Object.keys(affixEffect(NO_GEAR, t)).length === 0, `銘なしは「${t}」で何も返さない`);

  // 近接が当たった：条件の判定は engine（半分以下・無傷・主か関所）
  const M = (key: string | null, ctx: Partial<Parameters<typeof meleeAffix>[1]> = {}) =>
    meleeAffix(key ? gearMods(wearing(affixed(key)), "dive") : NO_GEAR, { targetHp: 30, targetMaxHp: 40, selfHp: 30, selfMaxHp: 40, byWall: false, boss: undefined, ...ctx });
  ok(same(M(null), { mul: 1, flankMul: null, crit: false, weakTurns: 0 }), "銘なしの近接は素（倍率1・挟撃そのまま・会心なし・弱体なし）");
  ok(M("hunt", { targetHp: 20 }).mul === 1.25 && M("hunt", { targetHp: 21 }).mul === 1 && M("hunt", { selfHp: 1 }).mul === 1, "狩りの：敵の体力が半分以下のときだけ ×1.25");
  ok(M("grit", { selfHp: 20 }).mul === 1.25 && M("grit", { selfHp: 21 }).mul === 1 && M("grit", { targetHp: 1 }).mul === 1, "粘りの：自分の体力が半分以下のときだけ ×1.25");
  ok(M("quell", { boss: "area" }).mul === 1.25 && M("quell", { boss: "gate" }).mul === 1.25 && M("quell", { boss: "elite" }).mul === 1 && M("quell").mul === 1, "鎮めの：主と関所の個体にだけ ×1.25");
  ok(M("firstcut", { targetHp: 40 }).crit && !M("firstcut", { targetHp: 39 }).crit, "初太刀の：無傷の敵にだけ会心");
  ok(M("flank").flankMul === 1.35 && M("hunt").flankMul === null, "挟みの：挟撃の倍率が 1.35");
  ok(M("cursing").weakTurns === 3 && M("hunt").weakTurns === 0, "呪詛の：弱体3手");
  for (const a of AFFIXES) if (!["hunt", "grit", "quell", "firstcut", "flank", "cursing"].includes(a.key))
    ok(same(M(a.key, { targetHp: 40, selfHp: 1, byWall: true, boss: "area" }), { mul: 1, flankMul: null, crit: false, weakTurns: 0 }), `G12 ${a.name} は「近接が当たった」で何もしない`);
  // 武器の銘と防具の銘は、同じ発動源でも両方効く
  const both = gearMods(wearing(affixed("riposte"), affixed("guard")), "dive");
  ok(same(affixEffect(both, "parry"), { riposteMul: 1, parryDiv: 3 }), "武器と防具の銘は、同じ発動源で両方効く（返しの＋受けの）");
}

console.log("== G11 銘は、潜行中に装備している間だけ効く ==");
{
  for (const a of AFFIXES) {
    const it = affixed(a.key);
    for (const scene of ["raid", "town"] as const) {
      const mods = gearMods(wearing(it), scene);
      ok(mods.weapon === null && mods.armor === null && GEAR_TRIGGERS.every((t) => Object.keys(affixEffect(mods, t)).length === 0), `G11 ${scene} では効かない: ${a.name}`);
      ok(counterWindow(mods, "dodge") === 2 && parryDivisor(mods, "plain") === 2 && lungeCritGrant(mods) === 0 && !nimbleGrant(mods, 0), `G11 ${scene} では好機2手・受け流し半分: ${a.name}`);
    }
    // 荷物の品は読まない：gearMods が受け取るのは装備の枠だけ。荷物に入れただけの人物では、素。
    const ch = { equipment: { weapon: null, armor: null, relic: null, bag: null }, gearBag: [it] } as unknown as Character;
    ok(same(gearMods(ch.equipment, "dive"), { weapon: null, armor: null }), `G11 荷物の品は効かない: ${a.name}`);
    // 蝕の銘の深蝕（§9.3.1 の「常時」）：装備している品のぶんだけ数える。荷物に入れただけでは 0（課すのは潜行の下り階段だけ＝tools/drop-budget.ts が呼び出し箇所を照合する）。
    ok(equipExposure({ equipment: wearing(it) } as unknown as Character) === (it.exposurePerTurn ?? 0) && (a.klass !== "corrupt" || (it.exposurePerTurn ?? 0) > 0), `G11 蝕の銘の深蝕は、装備している品のぶん: ${a.name}`);
    ok(equipExposure(ch) === 0, `G11 荷物の品の深蝕は数えない: ${a.name}`);
    // 枠の合わない銘・未鑑定の品は効かない
    const wrong = { weapon: e2(it, "weapon"), armor: e2(it, "armor") }; // 武器の銘の品を防具の枠へ、防具の銘の品を武器の枠へ
    ok(same(gearMods(wrong, "dive"), { weapon: null, armor: null }), `G11 枠の合わない品は効かない: ${a.name}`);
    ok(same(gearMods(wearing({ ...it, unidentified: true }), "dive"), { weapon: null, armor: null }), `G11 未鑑定の品は効かない: ${a.name}`);
  }
  function e2(it: Item, slot: "weapon" | "armor"): Item | null { return it.slot === slot ? null : it; } // その枠の品でなければ、そのまま入れる
  // 装備を替えたあと：外した銘が作った一時の状態が消える・切り詰められる。第3引数＝中の品が入れ替わった枠（替わっていなければ null）
  const temp = { counterTurns: 3, nimbleStep: true, lungeCritTurns: 2 };
  const dropped = { counterTurns: 2, nimbleStep: false, lungeCritTurns: 0 };
  const on = (key: string) => gearMods(wearing(affixed(key)), "dive");
  ok(same(onGearChanged(temp, NO_GEAR, null), dropped), "G11 全部外すと、好機は2手へ・ただの1歩と貫いたあとの会心は消える");
  ok(same(onGearChanged(temp, on("foresee"), null), { ...dropped, counterTurns: 3 }), "G11 見切りの を着たままなら、延びた好機は残る");
  ok(same(onGearChanged(temp, on("nimble"), null), { ...dropped, nimbleStep: true }), "G11 身軽な を着たままなら、ただの1歩は残る");
  ok(same(onGearChanged(temp, on("lunge"), null), { ...dropped, lungeCritTurns: 2 }), "G11 踏みの を持ったままなら、貫いたあとの会心は残る");
  ok(same(onGearChanged(temp, gearMods(wearing(affixed("foresee")), "raid"), null), dropped), "G11 防衛戦では、着ていても落とす");
  ok(onGearChanged({ counterTurns: 1, nimbleStep: false, lungeCritTurns: 0 }, NO_GEAR, null).counterTurns === 1 && onGearChanged({ counterTurns: 0, nimbleStep: false, lungeCritTurns: 0 }, NO_GEAR, null).counterTurns === 0, "G11 素の長さ以下の好機は、そのまま（増やさない）");
  for (const a of AFFIXES) if (!["foresee", "nimble", "lunge"].includes(a.key))
    ok(same(onGearChanged(temp, on(a.key), null), dropped), `G11 ほかの銘は、一時の状態を残さない: ${a.name}`);
  // 同じ銘の別の品へ直接替えた：一時の状態は、それを作った品のもの＝入れ替わった枠の銘が作った状態は、新しい品が同じ銘でも消える
  ok(same(onGearChanged(temp, on("foresee"), "armor"), dropped), "G11 見切りの の防具を同じ銘の別の品へ替えると、延びた好機は2手へ");
  ok(same(onGearChanged(temp, on("nimble"), "armor"), dropped), "G11 身軽な の防具を同じ銘の別の品へ替えると、ただの1歩は消える");
  ok(same(onGearChanged(temp, on("lunge"), "weapon"), dropped), "G11 踏みの の武器を同じ銘の別の品へ替えると、貫いたあとの会心は消える");
  // ほかの枠を替えただけなら、残る
  ok(same(onGearChanged(temp, on("foresee"), "weapon"), { ...dropped, counterTurns: 3 }), "G11 武器を替えただけなら、見切りの の延びた好機は残る");
  ok(same(onGearChanged(temp, on("nimble"), "weapon"), { ...dropped, nimbleStep: true }), "G11 武器を替えただけなら、身軽な のただの1歩は残る");
  ok(same(onGearChanged(temp, on("lunge"), "armor"), { ...dropped, lungeCritTurns: 2 }), "G11 防具を替えただけなら、踏みの の貫いたあとの会心は残る");
  for (const sl of ["relic", "bag"] as const) for (const k of ["foresee", "nimble", "lunge"])
    ok(same(onGearChanged(temp, on(k), sl), onGearChanged(temp, on(k), null)), `G11 秘宝・袋の枠を替えても、銘が作った一時の状態は変わらない: ${k}/${sl}`);
  const both = gearMods({ weapon: affixed("lunge"), armor: affixed("foresee") }, "dive");
  ok(same(onGearChanged(temp, both, "armor"), { ...dropped, lungeCritTurns: 2 }) && same(onGearChanged(temp, both, "weapon"), { ...dropped, counterTurns: 3 }), "G11 武器と防具の両方に銘があるとき、入れ替わった枠のぶんだけ消える");
  // 見切った攻撃の種類（engine）：遠隔の狙撃だけを見切ったときは「近接を見切った」に数えない。射手が隣で噛む一撃（遠隔の印なし）は近接
  {
    const foe = (ranged: boolean): Monster => ({ id: ranged ? "r" : "m", kind: MONSTER_KINDS[0], hp: 5, x: 0, y: 0, awake: true,
      intent: ranged ? { type: "attack", x: 9, y: 9, ranged: true } : { type: "attack", x: 9, y: 9 } }) as Monster;
    const run = (...ms: Monster[]) => resolveMonsters({ monsters: ms } as unknown as Floor, { x: 1, y: 1 });
    const far = run(foe(true)), close = run(foe(false)), mixed = run(foe(true), foe(false)), none = run();
    ok(far.dodges.length === 1 && far.dodgedMelee === false, "G12 遠隔の攻撃だけを見切った: 近接の見切りに数えない");
    ok(close.dodges.length === 1 && close.dodgedMelee === true, "G12 近接を見切った: 近接の見切りに数える");
    ok(mixed.dodges.length === 2 && mixed.dodgedMelee === true, "G12 遠隔と近接を同時に見切った: 近接の見切りに数える");
    ok(none.dodges.length === 0 && none.dodgedMelee === false, "G12 何も見切っていない: 近接の見切りに数えない");
    const bite = { ...foe(false), kind: MONSTER_KINDS.find((k) => k.ability === "ranged")! } as Monster; // 射手が隣で噛む一撃
    ok(run(bite).dodgedMelee === true, "G12 射手の通常の近接を見切った: 近接の見切りに数える");
  }
}

console.log("== G8 知らない銘のキー・知らない基でも例外を出さない ==");
{
  const odd: Item[] = [
    { id: "o1", slot: "weapon", name: "切れ味の良い長剣", baseName: "長剣", affix: "sharp", dmg: 3 },                                // 段階1の数字の銘
    { id: "o2", slot: "weapon", name: "何かを帯びた長剣", baseName: "長剣", affix: "sharp", dmg: 3, unidentified: true },
    { id: "o3", slot: "armor", name: "幻の鎧", baseName: "幻の鎧", reduce: 5, affix: "push", exposurePerTurn: 0.02, unidentified: true }, // 知らない基
    { id: "o4", slot: "relic", name: "謎の石", baseName: "謎の石", relic: "nope" as never, proc: "nope" as never },
    { id: "o5", slot: "bag", name: "名無しの袋" } as unknown as Item,                                                                // baseName も無い超旧形
  ];
  for (const it of odd) {
    let threw = "";
    try {
      visibleLabel(it); visiblePower(it); visibleShort(it); itemPower(it); appraisalFee(it); canEquip(it); enchantUp(it);
      // 2b：知らない銘・枠の合わない銘の品を装備していても、銘は効かず、例外も出ない
      for (const scene of ["dive", "raid", "town"] as const) {
        const mods = gearMods({ weapon: it, armor: it }, scene);
        ok(mods.weapon === null && mods.armor === null, `G8 知らない銘・枠の合わない銘は効かない: ${it.id}`);
        for (const t of GEAR_TRIGGERS) affixEffect(mods, t);
        counterWindow(mods, "dodge"); counterWindow(mods, "ranged_dodge"); parryDivisor(mods, "plain"); parryAffix(mods, "charge"); onGearChanged({ counterTurns: 3, nimbleStep: true, lungeCritTurns: 2 }, mods, "armor");
        meleeAffix(mods, { targetHp: 1, targetMaxHp: 1, selfHp: 1, selfMaxHp: 1, byWall: true, boss: undefined });
      }
      ok(affixDesc("sharp") === "" && affixDesc(null) === "" && affixDesc(undefined) === "", "G8 知らない銘の説明は空");
      ok(Number.isFinite(visibleValue(it)), `G8 売値が数になる: ${it.id}`);
      const dmg = it.dmg, reduce = it.reduce;
      identify(it);
      ok(it.dmg === dmg && it.reduce === reduce, `G8 数字は保存された値のまま: ${it.id}`);
    } catch (e) { threw = String(e); }
    ok(!threw, `G8 例外を出さない: ${it.id}`, threw);
  }
  ok(enchantUp(odd[0]) === null, "知らない銘の品は打ち直さない（数字を勝手に作り直さない）");
}

console.log("== 段階2c：名品の表（G2・G6・G7・G13） ==");
const uniques = bases.filter((b) => !!b.unique);
{
  ok(uniques.length === 20 && new Set(uniques.map((b) => b.unique)).size === 20, "名品は20点（段階2で作る2点と、枠に載せた秘宝18点）で、id が重ならない", `${uniques.length}`);
  ok(uniques.every((b) => /^mw_/.test(b.unique!)) && !AFFIXES.some((a) => /^mw_/.test(a.key)), "名品の id は mw_ で始まり、銘のキーと重ならない");
  ok(uniques.filter((b) => b.exclusive).length === 18 && bases.every((b) => !b.exclusive || !!b.unique), "秘宝18点の全部が、名品の枠に載っている");
  // 崩し鶴嘴と行商の天秤は、どの抽選にも、秘宝の抽選にも出ない
  const made = uniques.filter((b) => !b.exclusive).map((b) => b.name);
  ok(made.join() === "崩し鶴嘴,行商の天秤", "段階2で作る名品は、崩し鶴嘴と行商の天秤だけ", made.join());
  for (const nm of made) {
    ok(!artifactBaseNames().includes(nm), `秘宝の抽選に出ない: ${nm}`);
    for (let d = 1; d <= 50; d++) ok(!dropTableNames(d).includes(nm) && !dropTableNames(d, { boss: true }).includes(nm), `ドロップ表に無い: ${nm}`);
  }
  for (const sl of ["weapon", "bag"] as const) for (let i = 0, rng = makeRng(0x2c000000); i < 3000; i++) ok(!rollItemOfSlot(1 + rng.int(50), rng, sl).unique, "店の棚に名品は並ばない");
  // 大命の褒賞だけは鑑定済み（人が渡す品）。乱数の消費は同じ＝同じ品が出る
  for (let s = 1; s <= 200; s++) {
    const deep = 20 + makeRng(s).int(31), a = rollArtifact(deep, makeRng(s))!, b = rollArtifact(deep, makeRng(s), { known: true })!;
    ok(!!a.unidentified && !b.unidentified && sig(a) === sig(b), "大命の褒賞の秘宝だけ鑑定済みで、中身の抽選は同じ", `${a.baseName}/${b.baseName}`);
  }
  // G6：同じ枠の名品は、種類も強化も違っても、見えるものが全部同じ
  let groups = 0;
  for (const sl of ["weapon", "armor", "relic", "bag"] as const) {
    const shown = new Set<string>();
    for (const b of uniques.filter((x) => x.slot === sl)) for (const enc of [0, 1, 3]) {
      const it = forgeUnidentifiedUnique(b.unique!, enc)!;
      shown.add([it.name, visibleLabel(it), visiblePower(it), visibleShort(it), visibleValue(it), appraisalFee(it), sellPrice(it, SMITH_SELL_MUL)].join(" | ")); groups++;
      ok(!visibleLabel(it).includes(b.name) && !visiblePower(it).includes(uniqueDesc(b.unique) || "\0") && appraisalFee(it) === APPRAISE_FEE_UNIQUE && !canEquip(it), `G6 未鑑定の名品は、名前も挙動も見えず、装備できず、鑑定料は 30: ${b.name}`, visibleLabel(it));
      const known = forgeItem(b.name, null, enc)!;
      ok(identify(it) && it.name === known.name && sig(it) === sig(known) && itemPower(it) === itemPower(known), `G7 鑑定すると、（名品・強化）から作った品と一致する: ${b.name}+${enc}`, it.name);
    }
    ok(shown.size === 1, `G6 同じ枠の名品は、名前・説明・売値・鑑定料が全部同じ: ${sl}`, [...shown].join(" / "));
  }
  console.log(`  （${groups} 個の未鑑定の名品）`);
  const pick = forgeItem("崩し鶴嘴", null, 0)!, up = enchantUp(pick)!;
  ok(up.unique === "mw_pick" && up.dmg === 3 && up.name === "崩し鶴嘴+1" && enchantUp(forgeItem("行商の天秤", null, 0)!) === null, "G7 名品も打ち直せる（名品のまま）。鞄は打ち直せない", up.name);
  ok(itemWeaponClass(pick) === "melee", "崩し鶴嘴は剣の間合い");
  ok(forgeUnidentifiedUnique("mw_nope") === null && forgeUnidentifiedUnique("") === null, "知らない名品の id からは作らない（null）");
  // G13：区切りの決まった名品の数字は、その深さまでに出る普通の基の最大以下。数字そのものも、設計書 §9.4 の表と一致する。
  //   秘宝18点は対象外＝数字は段階4まで変えない（§8。天照の大御槍の攻撃5は、普通の基の最大4を超えている）。
  const WANT: Record<string, { dmg?: number; reduce?: number; capacity?: number }> = { mw_pick: { dmg: 2 }, mw_scale: { capacity: 3 } };
  const sectioned = uniques.filter((b) => b.section !== null);
  ok(sectioned.length === 2 && sectioned.every((b) => b.section === 1 && lordSection(b.minDepth) === b.section && !!WANT[b.unique!]), "区切りの決まった名品は、第1区切りの2点");
  for (const b of sectioned) {
    const it = forgeItem(b.name, null, 0)!;
    for (const k of ["dmg", "reduce", "capacity"] as const) {
      const top = Math.max(0, ...bases.filter((x) => !x.unique && !x.granted && x.slot === b.slot && x.minDepth <= b.minDepth).map((x) => forgeItem(x.name, null, 0)![k] ?? 0));
      ok((it[k] ?? 0) <= top, `G13 名品の数字が、出る深さの普通の基の最大以下: ${b.name}`, `${k} ${it[k] ?? 0} > ${top}`);
      ok((it[k] ?? 0) === (WANT[b.unique!][k] ?? 0), `G13 名品の数字が、設計書の表と一致: ${b.name}`, `${k} ${it[k] ?? 0}`);
    }
  }
}

console.log("== 段階2c：名品の挙動（G10・G11） ==");
{
  ok(uniqueEffectRows().join() === "mw_pick|weapon|melee_hit|wallMul=1.3,mw_scale|bag|荷物|freeHidden=1", "G10 名品の挙動の表が、期待値と一致する", uniqueEffectRows().join());
  ok(effectUniqueIds().every((id) => uniques.some((b) => b.unique === id)), "G10 挙動の表の id が、名品の表にある");
  const pick = forgeItem("崩し鶴嘴", null, 0)!, mods = gearMods(wearing(pick), "dive");
  ok(mods.weapon === "mw_pick", "G10 崩し鶴嘴は、装備していれば効く");
  for (const t of GEAR_TRIGGERS) ok(same(affixEffect(mods, t), t === "melee_hit" ? { wallMul: 1.3 } : {}), `G12 崩し鶴嘴は「近接が当たった」だけで効く: ${t}`);
  const hit = (byWall: boolean, m = mods) => meleeAffix(m, { targetHp: 30, targetMaxHp: 40, selfHp: 30, selfMaxHp: 40, byWall, boss: undefined });
  ok(hit(true).mul === 1.3 && same(hit(false), { mul: 1, flankMul: null, crit: false, weakTurns: 0 }), "G10 崩し鶴嘴：壁ぎわの敵にだけ ×1.3");
  for (const scene of ["raid", "town"] as const) ok(hit(true, gearMods(wearing(pick), scene)).mul === 1, `G11 崩し鶴嘴は ${scene} では効かない`);
  ok(hit(true, gearMods(wearing({ ...pick, unidentified: true }), "dive")).mul === 1 && hit(true, gearMods({ weapon: null, armor: pick }, "dive")).mul === 1, "G11 未鑑定・枠違いの崩し鶴嘴は効かない");
  ok(itemPower(pick).includes(uniqueDesc("mw_pick")) && itemPower(forgeItem("行商の天秤", null, 0)!).includes(uniqueDesc("mw_scale")), "名品の挙動の一行が、鑑定済みの品の説明に出る", itemPower(pick));
  ok(uniqueDesc("mw_nope") === "" && uniqueDesc(undefined) === "" && gearMods(wearing({ ...pick, unique: "mw_nope" }), "dive").weapon === null, "G8 知らない名品の id は、説明が空で、効かない");
  for (const b of uniques.filter((x) => x.exclusive)) { const it = forgeItem(b.name, null, 0)!; ok(gearMods(wearing(it), "dive").weapon === null && gearMods(wearing(it), "dive").armor === null, `秘宝は、銘の側の挙動を持たない（基の働きは今までどおり）: ${b.name}`); }
  // 壁ぎわの判定：上下左右だけ。斜めは見ない。盤の外は壁
  const board = (walls: [number, number][]) => { const f = { w: 5, h: 5, tiles: new Array(25).fill(1) } as unknown as Floor; for (const [x, y] of walls) f.tiles[y * 5 + x] = 0; return f; };
  ok(!besideWall(board([]), 2, 2), "besideWall 四方が床なら偽");
  for (const [x, y] of [[1, 2], [3, 2], [2, 1], [2, 3]] as [number, number][]) ok(besideWall(board([[x, y]]), 2, 2), "besideWall 上下左右のどれか1つが壁なら真", `${x},${y}`);
  ok(!besideWall(board([[1, 1], [3, 3], [1, 3], [3, 1]]), 2, 2), "besideWall 斜めの壁だけなら偽");
  ok(besideWall(board([]), 0, 2) && besideWall(board([]), 2, 4), "besideWall 盤の外は壁とみなす");
}

console.log("== 段階2c：行商の天秤（荷物の枠） ==");
{
  const hid = () => forgeUnidentifiedUnique("mw_pick")!, plain = () => forgeItem("短刀", null, 0)!;
  const man = (bag: Item | null, gear: Item[], stacks = 0): Character => ({ level: 1, equipment: { weapon: null, armor: null, relic: null, bag }, gearBag: gear, inventory: Array.from({ length: stacks }, (_, i) => ({ key: `k${i}`, qty: 1 })) }) as unknown as Character;
  const scale = forgeItem("行商の天秤", null, 0)!, sack = forgeItem("革袋", null, 0)!;
  ok(freeHiddenSlots(man(scale, []).equipment) === 1 && freeHiddenSlots(man(sack, []).equipment) === 0 && freeHiddenSlots(man(null, []).equipment) === 0 && freeHiddenSlots(man({ ...scale, unidentified: true }, []).equipment) === 0, "天秤を着けている間だけ、未鑑定の品1つぶん");
  ok(packCapacity(man(scale, [])) === 13 && packCapacity(man(sack, [])) === 13, "持てる量は革袋と同じ（+3）");
  ok(packUsed(man(scale, [hid(), hid(), plain()], 2)) === 4 && packUsed(man(sack, [hid(), hid(), plain()], 2)) === 5 && packUsed(man(scale, [plain(), plain()])) === 2, "天秤：未鑑定の品を1つだけ数えない（鑑定済みの品は数える）");
  const full = man(scale, Array.from({ length: 13 }, plain));
  ok(packUsed(full) === 13 && !packFits(full, plain()) && packFits(full, hid()), "天秤：満杯でも、未鑑定の品を1つだけ足せる");
  full.gearBag!.push(hid());
  ok(packUsed(full) === 13 && !packFits(full, hid()) && consumableSlots(full) === 0, "天秤：2つめは足せない・消耗品の枠も空かない");
  const free = full.gearBag![13];
  ok(!packFitsAfterDrop(full, free, plain()) && !packFitsAfterDrop(full, free, "consumable") && packFitsAfterDrop(full, free, hid()) && packFitsAfterDrop(full, full.gearBag![0], plain()) && packFitsAfterDrop(full, full.gearBag![0], "consumable"),
    "天秤：枠を使っていない品を手放しても枠は空かない。枠を使っている品なら空く");
  const over = man(null, Array.from({ length: 13 }, plain)); // 鞄を外して、容量10に13個
  ok(!packFits(over, plain()) && packFitsAfterDrop(over, over.gearBag![0], plain()), "容量を超えていても、1つ手放せば1つ入れられる（今までどおり）");
  const room = packCapacity(man(null, []));
  for (let st = 0; st <= room; st++) for (let g = 0; g + st <= room + 1; g++) { const c = man(null, Array.from({ length: g }, plain), st); ok(packUsed(c) === st + g && packFits(c, hid()) === st + g < room && consumableSlots(c) === room - g, "天秤が無ければ、枠の数え方は今までどおり"); }
}

console.log("== G14 主の名品は世界ごとに1回（印と荷物が同じ呼び出しで変わる） ==");
{
  ok(lordUniqueId(1) === "mw_pick" && [0, 2, 3, 5].every((s) => lordUniqueId(s) === null) && isLordUnique("mw_pick") && !isLordUnique("mw_scale") && !isLordUnique(undefined), "主の名品は、第1区切りの崩し鶴嘴だけ");
  ok(lordSection(10) === 1 && lordSection(20) === 2 && lordSection(9) === 0 && lordSection(5) === 0 && lordSection(10, { abyss: true }) === 0 && lordSection(50, { abyss: true }) === 0, "区切りは主の階だけ（関所・通常の階・奉献の潜行は 0）");
  const w = newWorld(7);
  ok(Array.isArray(w.lordGifts) && w.lordGifts.length === 0 && lordGift(w, 1) === null, "G14 人物がいなければ出さない");
  const ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" });
  w.diveCount = 4;
  const before = JSON.stringify(w), a = lordGift(w, 1, "ガレス")!, b = lordGift(w, 1)!;
  ok(JSON.stringify(w) === before, "G14 lordGift は世界を変えない");
  ok(!!a && a.unique === "mw_pick" && !!a.unidentified && !a.affix && a.name === "ただならぬ気配の武器" && JSON.stringify(a.history) === JSON.stringify([{ kind: "born", gen: 1, dive: 4, section: 1, bearer: "ミラ", host: "ガレス" }]), "G14 未鑑定で、来歴に born の1行を持つ", JSON.stringify(a));
  ok(!!b && b.history?.length === 1 && !("host" in b.history[0]) && lordGift(w, 2) === null && lordGift(w, 0) === null, "主に縁が無ければ host を持たない。ほかの区切りでは出ない");
  ok(lordGift.length === 3, "G14 lordGift は、世界・区切り・宿っていた者の名のほかを受け取らない（潜行の記録を見ない）");
  ok(stowGear(w, a) && ch.gearBag!.filter((x) => x === a).length === 1 && w.lordGifts!.join() === "mw_pick", "G14 荷物へ入れるのと同じ呼び出しで、印が付く");
  ok(!lordGiftOpen(w, "mw_pick") && lordGift(w, 1) === null, "G14 印があれば、もう出さない");
  stowGear(w, a);
  ok(ch.gearBag!.filter((x) => x === a).length === 1 && w.lordGifts!.length === 1, "stowGear を同じ品で2回呼んでも、品も印も増えない");
  stowGear(w, forgeItem("短刀", null, 0)!); stowGear(w, forgeItem("行商の天秤", null, 0)!); stowGear(w, forgeUnidentifiedUnique("mw_thunder")!);
  ok(w.lordGifts!.join() === "mw_pick" && ch.gearBag!.length === 4, "主の名品のほかは、荷物に入れても印が付かない");
  ch.gearBag = [];
  ok(lordGift(w, 1) === null, "G14 受け取った品を失っても、もう出さない（§10 の案 O）");
  fossilizeCurrent(w, "anonymous", { choice: "accept" }); createCharacter(w, "次代", "wanderer", { relation: "none" });
  ok(lordGift(w, 1) === null && w.lordGifts!.join() === "mw_pick", "G14 死んで代が替わっても、印は残る");
  retireCurrent(w); createCharacter(w, "三代", "wanderer", { relation: "none" });
  ok(lordGift(w, 1) === null, "G14 退隠しても、印は残る"); // 保存の往復は tools/save-format-check.ts と tools/stress-multigens.ts
  ok(!stowGear(newWorld(8), forgeItem("短刀", null, 0)!), "人物がいなければ、荷物へ入れない");
}

console.log("== G14 納品・密売の依頼は、名品を数えない・選ばない ==");
{
  const quest = (kind: "fetch" | "contraband", targetKind: string, need: number) => ({ id: "q", kind, targetKind, need, title: "", desc: "", rewardGold: 1, status: "active", issuedGeneration: 1 }) as Quest;
  const rng = makeRng(0x2c100000);
  const hiddenOf = (slot: "weapon" | "armor"): Item => { for (;;) { const it = rollItem(10, rng, { affixed: true }); if (it.slot === slot) return it; } };
  const relic = () => forgeItem("静心の護符", null, 0)!;
  // [依頼, 名品, 合う品を作る関数]。名品は、未鑑定の崩し鶴嘴と、枠に載った秘宝（未鑑定・鑑定済み）の両方
  const cases: [string, "fetch" | "contraband", string, () => Item, () => Item][] = [
    ["武器の納品×崩し鶴嘴", "fetch", "weapon", () => forgeUnidentifiedUnique("mw_pick")!, () => forgeItem("長剣", null, 1)!],
    ["武器の納品×鑑定済みの崩し鶴嘴", "fetch", "weapon", () => forgeItem("崩し鶴嘴", null, 0)!, () => hiddenOf("weapon")],
    ["武器の納品×秘宝", "fetch", "weapon", () => forgeUnidentifiedUnique("mw_thunder", 2)!, () => forgeItem("短刀", null, 1)!],
    ["防具の納品×秘宝", "fetch", "armor", () => forgeUnidentifiedUnique("mw_void", 1)!, () => forgeItem("革鎧", null, 1)!],
    ["防具の納品×鑑定済みの秘宝", "fetch", "armor", () => forgeItem("贖罪の白鎧", null, 1)!, () => hiddenOf("armor")],
    ["遺物の納品×秘宝", "fetch", "relic", () => forgeUnidentifiedUnique("mw_blink")!, relic],
    ["遺物の納品×鑑定済みの秘宝", "fetch", "relic", () => forgeItem("探査の水晶", null, 0)!, relic],
    ["密売×崩し鶴嘴", "contraband", "unidentified", () => forgeUnidentifiedUnique("mw_pick")!, () => hiddenOf("weapon")],
    ["密売×秘宝", "contraband", "unidentified", () => forgeUnidentifiedUnique("mw_crown")!, () => hiddenOf("armor")],
  ];
  for (const [nm, kind, target, uniq, fit] of cases) {
    const u = uniq(), a = fit(), b = fit(), c = fit();
    const other = kind === "fetch" ? forgeItem(target === "relic" ? "短刀" : "静心の護符", null, 0)! : forgeItem("短刀", null, 0)!; // 条件に合わない品
    const is = (q: Quest, bag: Item[], have: number, barred: number, label: string) => { const h = questHave(q, bag); ok(h.have === have && h.barred === barred, `G14 ${nm} ${label}`, JSON.stringify(h)); };
    ok(!questItemMatch(quest(kind, target, 1), u) && questItemMatch(quest(kind, target, 1), a) && !questItemMatch(quest(kind, target, 1), other), `G14 ${nm} 名品は合わない・合う品は合う・枠の違う品は合わない`);
    is(quest(kind, target, 1), [u, other], 0, 1, "① 名品だけ・必要数1 → 0 と 1");
    ok(questPick(quest(kind, target, 1), [u, other]) === null, `G14 ${nm} ① 選べる品は無い`);
    is(quest(kind, target, 2), [u, a, other], 1, 1, "② 名品1・合う品1・必要数2 → 1 と 1");
    ok(questPick(quest(kind, target, 2), [u, a, other]) === null, `G14 ${nm} ② 足りないので、選べる品は無い`);
    const bag = [c, u, a, other, b], keep = [...bag], got = questPick(quest(kind, target, 2), bag);
    is(quest(kind, target, 2), bag, 3, 1, "③ 名品1・合う品3・必要数2 → 3 と 1");
    ok(got?.length === 2 && !got.includes(u) && !got.includes(other) && bag.length === keep.length && bag.every((x, i) => x === keep[i]), `G14 ${nm} ③ 名品を選ばない・荷物を変えない`);
    const rest = [a, b, c].filter((x) => !got!.includes(x));
    ok(visibleValue(got![0]) <= visibleValue(got![1]) && rest.every((x) => visibleValue(x) >= visibleValue(got![1])), `G14 ${nm} ③ 見えている値打ちの安い順`);
  }
  ok(questHave(quest("fetch", "weapon", 1), undefined).have === 0 && questPick(quest("fetch", "weapon", 1), undefined) === null, "荷物が無くても例外を出さない");
}

console.log("== G16〜G18 来歴と刻銘 ==");
{
  const bare = (name = "ミラ"): { w: World; ch: Character } => { const w = newWorld(21); return { w, ch: createCharacter(w, name, "wanderer", { relation: "none" }) }; };
  { // G16：来歴は、数字と挙動に影響しない
    const plain = forgeItem("長剣", "push", 2)!, told: Item = { ...plain, history: Array.from({ length: 8 }, (_, i) => ({ kind: "slew" as const, gen: i, dive: i, section: 1, bearer: "ミラ", host: "ガレス" })) };
    const man = (it: Item): Character => ({ stats: { ...BASE_STATS }, equipment: { weapon: it, armor: null, relic: null, bag: null } }) as unknown as Character;
    ok(meleeDmg(man(plain)) === meleeDmg(man(told)) && armorReduce(man(plain)) === armorReduce(man(told)) && maxHp(man(plain)) === maxHp(man(told)) && visibleValue(plain) === visibleValue(told) && itemPower(plain) === itemPower(told)
      && JSON.stringify(gearMods(man(plain).equipment, "dive")) === JSON.stringify(gearMods(man(told).equipment, "dive")), "G16 来歴の有無で、攻撃・軽減・体力・売値・説明・効いている銘が同じ");
  }
  { // G17：同じ討伐で1行・9回で8行
    const { w, ch } = bare(); equipItem(w, forgeItem("長剣", null, 2)!); w.diveCount = 3;
    const it = ch.equipment.weapon!;
    ok(markLordSlain(w, 1, "ガレス") && JSON.stringify(it.history) === JSON.stringify([{ kind: "slew", gen: 1, dive: 3, section: 1, bearer: "ミラ", host: "ガレス" }]), "G17 主を討つと、来歴が1行付く", JSON.stringify(it.history));
    ok(!markLordSlain(w, 1, "ガレス") && it.history!.length === 1, "G17 同じ（世代・潜行・区切り）では、2回目は足さない");
    markLordSlain(w, 2); ok(it.history!.length === 2 && !("host" in it.history![1]), "G17 区切りが違えば足す。縁の無い主なら host を持たない");
    for (let d = 4; d < 11; d++) { w.diveCount = d; markLordSlain(w, 1); }
    ok(it.history!.length === HISTORY_MAX && HISTORY_MAX === 8 && it.history![0].dive === 3 && it.history![0].host === "ガレス" && it.history!.slice(1).map((h) => h.dive).join() === "4,5,6,7,8,9,10", "G17 9回ぶん足して8行。最初の1行を残し、古い順に落とす", JSON.stringify(it.history!.map((h) => h.dive)));
    ok(historyLines(it)[0] === "第1代ミラ、深度10の主（ガレスの成れの果て）を討つ" && historyLines(it)[1] === "第1代ミラ、深度10の主を討つ", "来歴の文", historyLines(it).join("／"));
    const pick = lordGift(w, 1, "ガレス")!; ok(historyLines(pick).length === 0, "G6 未鑑定の品では、来歴を出さない");
    stowGear(w, pick); identifyOwned(w, pick); equipItem(w, pick);
    ok(historyLines(pick)[0] === "第1代ミラ、深度10の主（ガレスの成れの果て）の跡から得た", "名品の来歴の文", historyLines(pick)[0]);
    for (let d = 20; d < 32; d++) { w.diveCount = d; markLordSlain(w, 1); }
    ok(pick.history!.length === 8 && pick.history![0].kind === "born" && pick.history![7].dive === 31 && !pick.affix && !pick.engraved, "G17・G18 名品は born の1行を残す。刻銘は起きない");
  }
  { // G18：刻銘は、銘なし・名品でない武器だけ。1回だけ
    for (const b of baseList().filter((x) => x.slot === "weapon" && !x.exclusive && !x.unique && !x.granted)) for (const n of [0, 3]) {
      const { w, ch } = bare(); equipItem(w, forgeItem(b.name, null, n)!); const it = ch.equipment.weapon!, id = it.id;
      const cut = markLordSlain(w, 1), same = forgeItem(b.name, "push", n)!;
      const { id: _a, engraved, history, ...rest } = it, { id: _b, ...want } = same;
      ok(cut && engraved === true && history!.length === 1 && it.id === id && JSON.stringify(Object.entries(rest).sort()) === JSON.stringify(Object.entries(want).sort()), `G18 刻んだ品は、同じ銘つきで作った品と同じ（刻銘の印と来歴のほか）: ${b.name}+${n}`, JSON.stringify(rest));
      const now = JSON.stringify({ ...it, history: 0 }); w.diveCount = 9;
      ok(!markLordSlain(w, 1) && JSON.stringify({ ...it, history: 0 }) === now && it.history!.length === 2, `G18 刻んだ武器でもう一度討っても、来歴のほかは変わらない: ${b.name}`);
      const up = enchantUp(it)!; ok(!!up.engraved && up.affix === "push" && up.history!.length === 2, `G7 打ち直しが、刻銘の印と来歴を保つ: ${b.name}`);
    }
    for (const it of [forgeItem("長剣", "hunt", 1)!, ...baseList().filter((b) => b.unique && b.slot === "weapon").map((b) => forgeItem(b.name, null, 0)!)]) {
      const { w } = bare(), was = JSON.stringify({ ...it, history: 0 }); equipItem(w, it);
      ok(!markLordSlain(w, 1) && JSON.stringify({ ...it, history: 0 }) === was && it.history!.length === 1, `G18 銘つき・名品には刻まない: ${it.name}`);
    }
    const { w, ch } = bare(), empty = JSON.stringify(w);
    ok(!markLordSlain(w, 1) && JSON.stringify(w) === empty, "G18 武器を持っていなければ、何も変わらない");
    equipItem(w, forgeItem("長剣", null, 1)!); const was = JSON.stringify(ch.equipment);
    ok(!markLordSlain(w, 0) && JSON.stringify(ch.equipment) === was, "区切りの外（奉献の潜行）では、来歴も刻銘も起きない");
    ok(!markLordSlain(w, 2) && !ch.equipment.weapon!.affix && ch.equipment.weapon!.history!.length === 1, "第2区切りの主では、来歴だけで、刻まない");
    ok(!markLordSlain(newWorld(3), 1), "人物がいなければ、何もしない");
  }
}

console.log("== G15・G19 亡骸の遺品と、守り手の残響の見え方 ==");
{
  const born = (seed = 31) => { const w = newWorld(seed); return { w, ch: createCharacter(w, "先代", "wanderer", { relation: "none" }) }; };
  const strip = (it: Item | undefined | null) => JSON.stringify(it);
  { // 化石化 → 取り戻し・見送り
    const { w } = born(); equipItem(w, forgeItem("長剣", null, 3)!); equipItem(w, forgeItem("革鎧", null, 1)!); markLordSlain(w, 1, "ガレス");
    const held = w.current!.equipment.weapon!, was = strip(held);
    const f = fossilizeCurrent(w, "grievous", { choice: "guard_relic" });
    ok(f.heirlooms?.length === 1 && strip(f.heirlooms[0]) === was && f.heirlooms[0] !== held && f.heirlooms[0].history !== held.history, "G19 握っていた武器だけが、銘・強化・来歴・刻銘の印ごと亡骸に残る（値の写し）", strip(f.heirlooms?.[0]));
    ok(f.origin.gearTags[0] === held.name, "本文に出す名前は、今までどおり");
    createCharacter(w, "次代", "wanderer", { relation: "none" });
    ok(heirloomOpen(w, f.id) && !heirloomOpen(w, "nobody"), "G19 遺品があり、継承の記録が無ければ、受け取れる");
    const w2 = structuredClone(w), f2 = w2.fossils.find((x) => x.id === f.id)!;
    const got = takeHeirloom(w, f.id, true);
    ok(got?.length === 1 && strip(got[0]) === was && f.heirlooms!.length === 0 && f.interventions.filter((iv) => iv.type === "inherit").length === 1, "G19 取り戻すと、そのまま戻り、亡骸は空になり、継承の記録が付く");
    const after = JSON.stringify(w);
    ok(!heirloomOpen(w, f.id) && takeHeirloom(w, f.id, true) === null && takeHeirloom(w, f.id, false) === null && JSON.stringify(w) === after, "G19 もう一度は受け取れない。何も書かない");
    ok(takeHeirloom(w2, f.id, false)?.length === 0 && strip(f2.heirlooms![0]) === was && f2.interventions.length === 1 && !heirloomOpen(w2, f.id), "G19 見送ると、遺品は残り、継承の記録が付き、もう受け取れない");
  }
  { // 遺品が無い亡骸：名前だけでは、品は出ない（G15）
    const { w } = born(); const f = fossilizeCurrent(w, "grievous", { choice: "guard_relic" });
    ok(Array.isArray(f.heirlooms) && f.heirlooms.length === 0, "武器を持たずに死ぬと、遺品は空");
    createCharacter(w, "次代", "wanderer", { relation: "none" });
    const named = w.fossils.find((x) => x.kind === "explorer")!; named.origin.gearTags = ["長剣+3"]; f.origin.gearTags = ["長剣+3"];
    ok(w.fossils.filter((x) => x.kind === "explorer").every((x) => x.heirlooms === undefined), "初期の化石は、遺品が未設定");
    const mate = fossilizeCompanion(w, { name: "相棒", archetype: "傭兵", gearTags: ["長剣"], alive: true } as never, { depth: 3, exposure: 0, bond: 2 });
    for (const x of [f, named, mate]) { const was = JSON.stringify(w); ok(!heirloomOpen(w, x.id) && takeHeirloom(w, x.id, true) === null && takeHeirAll(w, x.id).length === 0 && JSON.stringify(w) === was, `G15 遺品の無い亡骸からは、品が出ない・何も書かない: ${x.origin.name}`); }
  }
  { // 退隠と襲名
    const { w } = born(); equipItem(w, forgeItem("長剣", "hunt", 2)!); equipItem(w, forgeItem("革鎧", null, 1)!); equipItem(w, forgeItem("静心の護符", null, 0)!); equipItem(w, forgeItem("革袋", null, 0)!); stowGear(w, forgeItem("短刀", null, 1)!);
    const f = retireCurrent(w);
    ok(f.heirlooms?.map((it) => it.slot).join() === "weapon,armor,relic", "退隠では、武器・防具・遺物が残る（鞄と荷物は残らない）");
    createCharacter(w, "二代", "wanderer", { relation: "heir", ancestorFossilId: f.id });
    ok(takeHeirAll(w, f.id).length === 3 && takeHeirAll(w, f.id).length === 0 && f.heirlooms!.length === 0, "G15 襲名の相続は1回だけ。2人目には品が無い");
  }
  { // guardView：〈受け取れるか〉×〈番人なし・眠り・目覚め〉の6通り。読むだけ
    for (const open of [true, false]) for (const ward of ["none", "asleep", "awake"] as const) {
      const { w } = born(); equipItem(w, forgeItem("長剣", null, 1)!); const f = fossilizeCurrent(w, "grievous", { choice: "guard_relic" });
      if (!open) f.interventions.push({ type: "inherit", generation: 1 });
      // 古い記録に残っている taken・gear は、読まない（在るかどうかは世界だけで決まる）
      const echo = { fossilId: f.id, x: 5, y: 5, kind: "guard" as const, loot: { x: 6, y: 5, gear: "長剣", taken: open }, ...(ward === "none" ? {} : { ward: { x: 4, y: 5, awake: ward === "awake" } }) };
      const was = JSON.stringify([w, echo]), v = guardView(w, echo);
      ok(JSON.stringify(v) === JSON.stringify({ loot: open ? { x: 6, y: 5 } : null, sleeper: open && ward === "asleep" ? { x: 4, y: 5 } : null }) && JSON.stringify([w, echo]) === was, `G19 guardView 受け取れる=${open}・番人=${ward}`, JSON.stringify(v));
    }
    const v = guardView(newWorld(1), null); ok(v.loot === null && v.sleeper === null, "残響が無ければ、どちらも無い");
  }
}

console.log("== G20 武具図鑑 ==");
{
  const w = newWorld(41), ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" });
  const book = () => JSON.stringify(w.armory);
  ok(book() === '{"bases":[],"affixes":[],"uniques":[]}', "新しい世界の図鑑は空");
  equipItem(w, forgeItem("長剣", "hunt", 1)!); ok(book() === '{"bases":["長剣"],"affixes":["hunt"],"uniques":[]}', "G20 装備した時点で、基と銘が入る", book());
  const blade = ((): Item => { const r = makeRng(5); for (;;) { const it = rollItem(12, r, { affixed: true }); if (it.slot === "armor" && it.unidentified) return it; } })();
  const was = book(); stowGear(w, blade); ok(book() === was, "G20 未鑑定の品は入らない");
  identifyOwned(w, blade); ok(w.armory!.bases.includes(blade.baseName!) && w.armory!.affixes.includes(blade.affix!), "G20 鑑定した時点で入る");
  ch.gearBag = []; const kept = book(); recordArmory(w); recordArmory(w); ok(book() === kept, "G20 手放しても減らない・何度呼んでも同じ");
  const pick = forgeUnidentifiedUnique("mw_pick")!; stowGear(w, pick); ok(book() === kept, "未鑑定の名品は入らない");
  identifyOwned(w, pick); ok(w.armory!.uniques.join() === "mw_pick" && !w.armory!.bases.includes("崩し鶴嘴"), "G20 名品は id だけが入る");
  (w.stashGear ??= []).push(forgeItem("行商の天秤", null, 0)!, { id: "x", slot: "weapon", name: "謎", baseName: "知らない基", affix: "nope" }, { id: "y", slot: "weapon", name: "謎", unique: "mw_nope" } as Item);
  recordArmory(w); ok(w.armory!.uniques.join() === "mw_pick,mw_scale" && !/知らない基|nope/.test(book()), "G8 保管庫の品も見る。表に無い基・銘・名品は入らない");
  equipItem(w, forgeItem("短刀", null, 0)!); markLordSlain(w, 1); ok(w.armory!.affixes.includes("push"), "刻まれた銘も入る");
  const f = fossilizeCurrent(w, "grievous", { choice: "accept" }), dead = book(); createCharacter(w, "次代", "wanderer", { relation: "none" });
  ok(book() === dead, "G21 代が替わっても残る");
  f.heirlooms = [forgeItem("大薙刀", "break", 0)!]; takeHeirloom(w, f.id, false); recordArmory(w); ok(book() === dead, "G20 窓で見送った品は入らない");
  // 画面の中身
  const p = armoryPages(w), total = baseList().filter((b) => b.unique).length;
  ok(p.uniques.map((u) => u.section).join() === "1," && p.uniques.reduce((n, u) => n + u.total, 0) === total && p.uniques[0].found === 2 && p.uniques[1].found === 0 && p.uniques[1].total === 18 && p.uniques[1].rows.every((x) => x === null), "図鑑：名品は区切りごと。秘宝18点は、まだ全部「？？？」", JSON.stringify(p.uniques.map((u) => [u.section, u.found, u.total])));
  ok(p.uniques[0].rows.some((x) => x?.name === "崩し鶴嘴" && x.lore.length > 0 && x.power.includes(uniqueDesc("mw_pick"))), "図鑑：見つけた名品は、名前・由来・挙動");
  ok(p.affixes.total === AFFIXES.length && p.affixes.found === w.armory!.affixes.length && p.affixes.rows.every((a) => a.name && a.desc), "図鑑：銘は、見つけた名前と挙動、数／全数");
  ok(p.bases.map((b) => b.slot).join() === "weapon,armor,relic,bag" && p.bases.flatMap((b) => b.names).length === w.armory!.bases.length, "図鑑：基は枠ごと");
  ok(armoryPages({ ...w, armory: undefined }).affixes.found === 0, "図鑑の無い世界でも例外を出さない");
}

console.log("== 遺物の効果（派生値への反映） ==");
// 派生関数は ch.stats と ch.equipment.relic しか読まないので最小キャラで十分（world.ts を引かない）。
const RELIC_BASE: Record<string, string> = {
  calm: "静心の護符", reason: "理脈の指輪", greed: "貪欲の徽章", might: "闘魂の小手",
  vigor: "不屈の護符", ward: "守護の円環", fortune: "黄金の指輪", mending: "再生の雫",
};
const relicNamed = (kind: string) => forgeItem(RELIC_BASE[kind], null, 0);
const charWith = (relic: Item | null): Character =>
  ({ stats: { ...BASE_STATS }, equipment: { weapon: null, armor: null, relic } } as unknown as Character);
const base = charWith(null);
ok(meleeDmg(charWith(relicNamed("might"))) === meleeDmg(base) + 1, "might→近接+1");
ok(maxHp(charWith(relicNamed("vigor"))) === maxHp(base) + RELIC_VIGOR_HP, "vigor→最大HP+6");
ok(armorReduce(charWith(relicNamed("ward"))) === armorReduce(base) + 1, "ward→被ダメ-1");
ok(effectiveReason(charWith(relicNamed("reason"))) === effectiveReason(base) + 1, "reason→理+1（回帰）");
ok(xpMul(charWith(relicNamed("greed"))) === 1.5, "greed→XP×1.5（回帰）");
{
  const sacred = forgeItem("奉献の聖遺物", null, 0);
  ok(!!sacred && sacred.relic === "calm" && canEquip(sacred) && !bases.some((b) => b.name === "奉献の聖遺物" && !b.granted), "奉献の聖遺物は、表にある渡すだけの基（鑑定済み）");
  const rng = makeRng(0x2a600000);
  let leaked = 0;
  for (let i = 0; i < 20000; i++) if (rollItem(50, rng, i % 2 ? { boss: true } : {}).baseName === "奉献の聖遺物") leaked++;
  ok(leaked === 0, "奉献の聖遺物は、抽選に出ない", `${leaked}`);
}

console.log("== 遺物の表示（全 RelicKind が itemPower で名前を持つ） ==");
for (const kind of ["calm", "reason", "greed", "might", "vigor", "ward", "fortune", "mending"]) {
  const it = relicNamed(kind);
  ok(!!it && !!it.relic && !itemPower(it).includes("遺物"), `RELIC_DESC 欠落: ${kind}`, it ? itemPower(it) : "no-base");
}

// ── 武器クラスの解禁境界（v0.175.0 追加）──────────────────────────────────────────────
// #412 の穴＝薙鎌の minDepth を 3→8 に上げたのに、ボス経路（rollItem の depth+5 早期解禁）が D3〜D7 で薙刀クラスを
// 配り続けていた。通常経路しか測らなかったため受理ゲートも golden も検出できなかった。ここで両経路を固定する。
console.log("== 武器クラスの解禁境界（通常・boss 双方） ==");
const ENTRY_SPEC: Record<string, number> = { melee: 1, reach: 2, sweep: 8 }; // 剣 D1／槍 D2／薙刀 D8（設計の正＝変えるときはここも直す）
const entry = weaponClassEntryDepth();
for (const k of Object.keys(ENTRY_SPEC)) {
  ok(entry[k as keyof typeof entry] === ENTRY_SPEC[k], `武器クラス ${k} の入口深度`, `実測 ${entry[k as keyof typeof entry]} / 仕様 ${ENTRY_SPEC[k]}`);
}

// 不変条件：どの深度・どの経路で引いても、武器のクラスはその深度で既に解禁されたクラスに限る。
// ＝ボスの早期解禁は「同じクラスの上位品を少し早く」であって「まだ扱えないクラスの扉を開ける」ではない。
{
  const seenAt = new Map<string, Set<number>>(); // クラス → 出現した深度
  let violations = 0, firstBad = "";
  for (let depth = 1; depth <= 50; depth++) {
    for (const boss of [false, true]) {
      const rng = makeRng(0x5eed0000 + depth * 2 + (boss ? 1 : 0));
      for (let i = 0; i < 600; i++) {
        const it = rollItem(depth, rng, boss ? { boss: true } : {});
        const k = itemWeaponClass(it);
        if (!k) continue;
        if (!boss) (seenAt.get(k) ?? seenAt.set(k, new Set()).get(k)!).add(depth);
        if (entry[k] > depth) {
          violations++;
          if (!firstBad) firstBad = `D${depth}${boss ? "(boss)" : ""} で ${k}: ${it.baseName}`;
        }
      }
    }
  }
  ok(violations === 0, "未解禁クラスの武器がドロップしない（D1〜D50 × 通常/boss × 600回）", firstBad || `${violations} 件`);
  // 解禁の下側：薙刀クラスは D1〜D7 で一切出ない（#412 の意図＝序盤の面制圧を塞ぐ）。
  const sweepDepths = seenAt.get("sweep") ?? new Set<number>();
  for (let depth = 1; depth <= 7; depth++) ok(!sweepDepths.has(depth), `D${depth} に薙刀クラスが出ない`);
  // 解禁の上側：境界の D8 では実際に出る（ゲートを閉め過ぎて死蔵にしていないことの裏取り）。
  ok(sweepDepths.has(ENTRY_SPEC.sweep), `D${ENTRY_SPEC.sweep}（入口）で薙刀クラスが出る`);
}

console.log(`\n=== item-check: ${pass} pass / ${fail} fail ===`);
if (fail) process.exit(1);
