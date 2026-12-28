// 品の形・抽選・鑑定の決定論テスト（四本柱の大幅改修・段階2の 2a。docs/stage-2-items-design.md §11 の G1〜G9 の engine の分）。
//   G1 銘は数字を足さない／G2 遺物・鞄・秘宝に銘も強化も付かない／G3 落ちる武器と防具は必ず銘か強化を持つ／
//   G4 未鑑定は銘つきだけ／G5 未鑑定は装備できない／G6 未鑑定の品から分かるのは見えている部分だけ／
//   G7 （基・銘・強化）から作り直すと一致・打ち直しが印を保つ／G8 知らない銘・基で例外を出さない。G9 は golden と determinism。
//   名品（unique）の組の G6・G13 以降は、名品の表が入る 2c で足す。
// 実行：node --experimental-strip-types src/item-check.ts
import { equipItem, identifyOwned, unequipItem } from "./armory.ts";
import {
  AFFIXES, AFFIX_CHANCE, AFFIX_CHANCE_BOSS, AFFIX_ENCHANT_CHANCE, APPRAISE_FEE_AFFIX, affixKeysFor, appraisalFee, baseList, canEquip,
  enchantUp, forgeItem, identify, itemByName, itemPower, itemWeaponClass, rollItem, rollItemOfSlot, visibleLabel, visiblePower,
  visibleShort, visibleValue, weaponClassEntryDepth, oddmentsPrice, oddmentsTier, sellPrice,
  MERCHANT_SELL_MUL, SMITH_SELL_MUL, UNIDENTIFIED_VALUE_MUL,
} from "./items.ts";
import { rollBossGear, rollChest, rollKillGear } from "./loot.ts";
import { makeRng } from "./rng.ts";
import { BASE_STATS, RELIC_VIGOR_HP, meleeDmg, maxHp, armorReduce, effectiveReason, xpMul } from "./progression.ts";
import type { Character, Item, World } from "./types.ts";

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
    // 銘の名前が基の名前に含まれる組（基「受けの鎧」と銘「受けの」。基の改名は 2b＝§10 の案 E）があるので、名前は形そのものと照合する。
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
        if (g.artifact) { ok(!g.artifact.affix && !g.artifact.unidentified, "秘宝は銘を持たず、鑑定済みで出る（名品の枠は 2c）", g.artifact.name); rolls++; }
      }
      trail.floors = i % 5 === 4 ? 3 : 0;
      const c = rollChest<string, string>(depth, rng, trail, { keepsake: () => null, story: () => null });
      if (c.kind === "gear") check(c.item, `宝箱 D${depth}`);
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
  // 棚の段階ごとに、本物の棚の抽選を2万回。値段は一律なので、見えている部分の評価がいちばん高い品でも、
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
      ok(Number.isFinite(visibleValue(it)), `G8 売値が数になる: ${it.id}`);
      const dmg = it.dmg, reduce = it.reduce;
      identify(it);
      ok(it.dmg === dmg && it.reduce === reduce, `G8 数字は保存された値のまま: ${it.id}`);
    } catch (e) { threw = String(e); }
    ok(!threw, `G8 例外を出さない: ${it.id}`, threw);
  }
  ok(enchantUp(odd[0]) === null, "知らない銘の品は打ち直さない（数字を勝手に作り直さない）");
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
