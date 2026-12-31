// 品の検査そのものの検査（手動・CI 外）。docs/stage-2-items-design.md §11 の「壊して確かめること」を写しの中で起こし、
// 対応する検査（src/item-check.ts・tools/drop-budget.ts・tools/stress-save.ts・src/golden.ts・tools/determinism.ts・tools/e2e-identify.mjs・tools/e2e-affix.mjs）が、
// 狙った不変条件で落ちることを確かめる。作業ツリーは変えない。
// 実行: node --experimental-strip-types tools/item-mutation.ts            （engine の分だけ。3分ほど）
//       PW_CHROMIUM="..." node --experimental-strip-types tools/item-mutation.ts --e2e   （実ブラウザの分も。写しの中でビルドする）
//       PW_CHROMIUM="..." node --experimental-strip-types tools/item-mutation.ts --e2e-only   （実ブラウザの分だけ。20分ほど）
//       … --e2e --only=G6-f,P1-d   （項目を id で絞る）
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { cpus, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const I = "src/items.ts", A = "src/armory.ts", L = "src/loot.ts", M = "src/web/main.ts", G = "src/gear-effects.ts", DG = "src/dungeon.ts";
const ITEM = "src/item-check.ts", DROP = "tools/drop-budget.ts", SAVE = "tools/stress-save.ts", GOLD = "src/golden.ts", DET = "tools/determinism.ts", E2E = "tools/e2e-identify.mjs", E2A = "tools/e2e-affix.mjs", E2M = "tools/e2e-masterwork.ts", E2Q = "tools/e2e-quest-items.ts", E2H = "tools/e2e-heirloom.ts", E2R = "tools/e2e-armory.ts", E2C = "tools/e2e-echo.mjs";
const Q = "src/quests.ts", PR = "src/progression.ts", MULTI = "tools/stress-multigens.ts", FMT = "tools/save-format-check.ts", W = "src/world.ts";
const inBrowser = (script: string) => [E2E, E2A, E2M, E2Q, E2H, E2R, E2C].includes(script);
type Mut = { id: string; what: string; run: string; expect: RegExp; args?: string[]; edits: [string, string, string][] };
const MUTS: Mut[] = [
  // ---------- G1 銘は数字を足さない ----------
  { id: "G1-a", what: "武器の銘の1つに攻撃 +1 を足す", run: ITEM, expect: /❌ G1 銘の有無と種類によらず/, edits: [[I, "const dmg = (t.dmg ?? 0) + enchantDmg(t.slot, enc);", 'const dmg = (t.dmg ?? 0) + enchantDmg(t.slot, enc) + (affix?.key === "push" ? 1 : 0);']] },
  { id: "G1-b", what: "防具の銘の1つに軽減 +1 を足す", run: ITEM, expect: /❌ G1 銘の有無と種類によらず/, edits: [[I, "const reduce = (t.reduce ?? 0) + enchantReduce(t.slot, enc);", 'const reduce = (t.reduce ?? 0) + enchantReduce(t.slot, enc) + (affix?.key === "thorn" ? 1 : 0);']] },
  // ---------- G2 遺物・鞄・秘宝は銘も強化も持たない ----------
  { id: "G2-a", what: "遺物を銘の対象に入れる", run: ITEM, expect: /❌ G2 (付けられる銘が無い|遺物・鞄・秘宝に銘を付けて作れない)/, edits: [[I, '{ key: "push",     name: "押しの",   klass: "boon",    slots: ["weapon"],', '{ key: "push",     name: "押しの",   klass: "boon",    slots: ["weapon", "relic"],']] },
  { id: "G2-b", what: "遺物と鞄にも強化を付ける", run: ITEM, expect: /❌ G2 遺物と鞄は強化を持たない/, edits: [[I, "const enc = enchantable(t.slot) ? enchant : 0;", "const enc = enchant;"]] },
  { id: "G2-c", what: "秘宝（専用の基）にも銘を付けられるようにする", run: ITEM, expect: /❌ G2 (付けられる銘が無い|遺物・鞄・秘宝に銘を付けて作れない)/, edits: [[I, "if (t.exclusive || t.granted || !a.slots.includes(t.slot)) return false;", "if (t.granted || !a.slots.includes(t.slot)) return false;"]] },
  // ---------- G3 落ちる武器と防具は必ず銘か強化 ----------
  { id: "G3-a", what: "銘なしのとき強化を付けない（品の検査）", run: ITEM, expect: /❌ G3 落ちる武器と防具は、必ず銘か強化を持つ/, edits: [[I, "const enchant = !affix || rng.next() < AFFIX_ENCHANT_CHANCE ?", "const enchant = affix && rng.next() < AFFIX_ENCHANT_CHANCE ?"]] },
  { id: "G3-b", what: "銘なしのとき強化を付けない（量の検査）", run: DROP, expect: /❌ G3 落ちる武器と防具に、無銘・無強化の品がある/, edits: [[I, "const enchant = !affix || rng.next() < AFFIX_ENCHANT_CHANCE ?", "const enchant = affix && rng.next() < AFFIX_ENCHANT_CHANCE ?"]] },
  { id: "G3-c", what: "銘つきの率を 50% から 80% へ変える", run: ITEM, expect: /❌ 深度\d+: 落ちる武器と防具の銘つきは 80%|❌ 深度\d+: 落ちる武器と防具の銘つきは/, edits: [[I, "const want = opts.affixed || rng.next() < (opts.boss ? AFFIX_CHANCE_BOSS : AFFIX_CHANCE);", "const want = opts.affixed || rng.next() < (opts.boss ? AFFIX_CHANCE_BOSS : 0.8);"]] },
  // ---------- G4 未鑑定は銘つきと名品だけ ----------
  { id: "G4-a", what: "銘の無い品も未鑑定にする（無作為の未鑑定を戻すのと同じ向き）", run: ITEM, expect: /❌ G4 未鑑定の品は、銘つきか名品だけ/, edits: [[I, "  if (!it.affix && !it.unique) return it;\n  it.unidentified = true;", "  it.unidentified = true;"]] },
  { id: "G4-b", what: "銘つきの品を鑑定済みで落とす", run: ITEM, expect: /❌ G4 抽選から出る銘つきの品は未鑑定/, edits: [[I, "return conceal(fromTemplate(t, affix, enchant));", "return fromTemplate(t, affix, enchant);"]] },
  // ---------- G5 未鑑定は装備できない・装備へ書くのは equipItem だけ ----------
  { id: "G5-a", what: "canEquip を常に真にする", run: ITEM, expect: /❌ G5 canEquip が未鑑定で偽/, edits: [[I, "export const canEquip = (it: Item): boolean => !it.unidentified;", "export const canEquip = (_it: Item): boolean => true;"]] },
  { id: "G5-b", what: "equipItem が未鑑定を断らない", run: ITEM, expect: /❌ G5 equipItem に未鑑定の品を渡すと断られ/, edits: [[A, "if (!ch || !canEquip(item)) return { ok: false, prev: null };", "if (!ch) return { ok: false, prev: null };"]] },
  { id: "G5-c", what: "聖遺物の佩用を、直接の代入に戻す", run: DROP, expect: /❌ G5 装備へ書く箇所が表と違う/, edits: [[M, "const { prev } = wear(relic);", "const prev = world.current!.equipment.relic; world.current!.equipment.relic = relic;"]] },
  { id: "G5-d", what: "画面側で、未鑑定の旗を直に下ろす", run: DROP, expect: /❌ G5 未鑑定の旗へ書く箇所が表と違う/, edits: [[M, "    if (!identifyOwned(world, it)) continue; // 持っていない・もう鑑定済み＝何も払わせない", "    delete it.unidentified;"]] },
  { id: "G5-e", what: "試験用の入口が、装備を直に書く", run: DROP, expect: /❌ G5 装備へ書く箇所が表と違う/, edits: [[M, "return it ? wear(it).ok : null; }, // 試験用の入口も equipItem を通る＝未鑑定は断られる", "if (it && world.current) world.current.equipment[it.slot] = it; return !!it; },"]] },
  // ---------- G6 未鑑定の品から分かるのは見えている部分だけ ----------
  { id: "G6-a", what: "売値に銘の加算を入れる（未鑑定でも）", run: ITEM, expect: /❌ G6 未鑑定の銘つきの売値は/, edits: [[I, "if (v.affix) g += 6;", "if (it.affix) g += 6;"]] },
  { id: "G6-b", what: "売値に、隠れた深蝕の加算を入れる", run: ITEM, expect: /❌ G6 (銘だけが違う未鑑定の品は|蝕の銘の深蝕は)/, edits: [[I, "if (v.exposurePerTurn) g += v.exposurePerTurn > 0 ? 10 : 8;", "if (it.exposurePerTurn) g += it.exposurePerTurn > 0 ? 10 : 8;"]] },
  { id: "G6-c", what: "未鑑定の品の name を、本当の名前のままにする", run: ITEM, expect: /❌ G6 未鑑定の品の name は、基と強化だけ/, edits: [[I, "  it.name = hiddenName(it);\n  return it;", "  return it;"]] },
  { id: "G6-d", what: "未鑑定の品の説明を、本当の品から作る", run: ITEM, expect: /❌ G6 (銘だけが違う未鑑定の品は|蝕の銘の深蝕は)/, edits: [[I, "return it.unique ? `${it.name}（未鑑定）` : `${it.name}（${itemPower(visiblePart(it))}・未鑑定）`;", "return it.unique ? `${it.name}（未鑑定）` : `${it.name}（${itemPower(it)}・未鑑定）`;"]] },
  { id: "G6-e", what: "鑑定料を、銘の類で変える", run: ITEM, expect: /❌ G6 (銘だけが違う未鑑定の品は|未鑑定の銘つきの売値は)/, edits: [[I, "return !it.unidentified ? 0 : it.unique ? APPRAISE_FEE_UNIQUE : APPRAISE_FEE_AFFIX;", "return !it.unidentified ? 0 : it.unique ? APPRAISE_FEE_UNIQUE : APPRAISE_FEE_AFFIX + (it.exposurePerTurn ? 5 : 0);"]] },
  // ---------- G7 品は（基・銘・強化）から決まる・打ち直しが印を保つ ----------
  { id: "G7-a", what: "打ち直しで来歴を落とす", run: ITEM, expect: /❌ G7 打ち直しの前後で、名品・来歴・刻銘の印が残る/, edits: [[I, "  if (it.history) up.history = it.history.map((h) => ({ ...h }));\n", ""]] },
  { id: "G7-b", what: "打ち直しで刻銘の印を落とす", run: ITEM, expect: /❌ G7 打ち直しの前後で、名品・来歴・刻銘の印が残る/, edits: [[I, "  if (it.engraved) up.engraved = true;\n", ""]] },
  { id: "G7-c", what: "打ち直しで銘を落とす", run: ITEM, expect: /❌ enchantUp が強化を1つ上げ、銘と基を保つ/, edits: [[I, "const up = forgeItem(it.baseName, it.affix ?? null, (it.enchant ?? 0) + 1);", "const up = forgeItem(it.baseName, null, (it.enchant ?? 0) + 1);"]] },
  { id: "G7-d", what: "抽選のあとで、品の数字を直に書き換える", run: ITEM, expect: /❌ G7 （基・銘・強化）から作り直すと一致/, edits: [[I, "return conceal(fromTemplate(t, affix, enchant));", "{ const it = conceal(fromTemplate(t, affix, enchant)); if (it.dmg) it.dmg++; return it; }"]] },
  // ---------- G8 知らない銘のキー・基で例外を出さない ----------
  { id: "G8-a", what: "銘の表の引き当てに、非 null の決めつけを入れる（品の検査）", run: ITEM, expect: /❌ G8 例外を出さない/, edits: [[I, 'return `${affixByKey(it.affix)?.name ?? ""}${it.baseName}', "return `${it.affix ? affixByKey(it.affix)!.name : \"\"}${it.baseName}"]] },
  { id: "G8-b", what: "銘の表の引き当てに、非 null の決めつけを入れる（セーブの検査）", run: SAVE, expect: /G8 s\d+: .*throw/, edits: [[I, 'return `${affixByKey(it.affix)?.name ?? ""}${it.baseName}', "return `${it.affix ? affixByKey(it.affix)!.name : \"\"}${it.baseName}"]] },
  { id: "G8-c", what: "知らない基の未鑑定の品で、基の表を決めつける", run: SAVE, expect: /G8 s\d+: .*throw/, edits: [[I, "  if (twin) return { ...twin, id: it.id, name: it.name, unidentified: true };", "  if (!it.unique) return { ...twin, id: it.id, name: it.name, unidentified: true, dmg: twin!.dmg };"]] },
  // ---------- G9 決定論・正解データ ----------
  { id: "G9-a", what: "銘の重みを1つ変える", run: GOLD, expect: /✖ items: /, edits: [[I, '{ key: "hunt",     name: "狩りの",   klass: "boon",    slots: ["weapon"], minDepth: 1, weight: BOON },', '{ key: "hunt",     name: "狩りの",   klass: "boon",    slots: ["weapon"], minDepth: 1, weight: 5 },']] },
  { id: "G9-b", what: "秘宝の率を変える", run: GOLD, expect: /✖ loot: /, edits: [[L, "Math.min(0.6, 0.35 +", "Math.min(0.6, 0.15 +"]] },
  { id: "G9-c", what: "銘つきに強化が付く率を変える", run: GOLD, expect: /✖ items: /, edits: [[I, "export const AFFIX_ENCHANT_CHANCE = 0.25;", "export const AFFIX_ENCHANT_CHANCE = 0.3;"]] },
  { id: "G9-d", what: "銘の抽選に、乱数の種と無関係な値を混ぜる", run: DET, expect: /❌ loot s\d+: 品の抽選が一致しない/, edits: [[I, "const want = opts.affixed || rng.next() < (opts.boss ? AFFIX_CHANCE_BOSS : AFFIX_CHANCE);", "const want = opts.affixed || (rng.next() + (n & 1) * 0.3) < (opts.boss ? AFFIX_CHANCE_BOSS : AFFIX_CHANCE);"]] },
  // ---------- 実ブラウザ（--e2e のときだけ） ----------
  { id: "G5-f", what: "拾い物の窓の選択肢を戻す（未鑑定でも「装備する」を出す）", run: E2E, expect: /❌ G5 .*未鑑定の品の拾い物の窓に「装備する」が無い/, edits: [[M, "  const wearable = canEquip(item);", "  const wearable = true;"]] },
  { id: "G5-g", what: "荷物の窓が、未鑑定でも「装備する」を出す", run: E2E, expect: /❌ G5 .*荷物の中の未鑑定の品の窓に「装備する」が無い/, edits: [[M, "  if (!canEquip(item)) return manageUnidentified(ch, item); // 未鑑定＝「装備する」を出さない（G5）\n", ""]] },
  { id: "G6-f", what: "画面側の売値に、隠れた深蝕の加算を入れる", run: E2E, expect: /❌ G6 長剣\+1: 銘「押しの」と「飢えた」で、見える文字が全部同じ/, edits: [[M, "const sellGear = sellPrice;", "const sellGear = (it: Item, mul: number) => Math.max(1, Math.round((visibleValue(it) + (it.exposurePerTurn ? 10 : 0)) * mul));"]] },
  // ---------- 初回の実装検収（2026-12-28）の指摘 ----------
  { id: "P1-a", what: "未鑑定の品の買い叩き（0.7倍）を無くす", run: ITEM, expect: /❌ 奇物堂で買った品を、そのまま売っても得をしない/, edits: [[I, "export const UNIDENTIFIED_VALUE_MUL = 0.7;", "export const UNIDENTIFIED_VALUE_MUL = 1;"]] },
  { id: "P1-b", what: "武具屋の買取率を 0.6 から 0.9 へ上げる", run: ITEM, expect: /❌ 奇物堂で買った品を、そのまま売っても得をしない/, edits: [[I, "export const SMITH_SELL_MUL = 0.6, MERCHANT_SELL_MUL = 0.45;", "export const SMITH_SELL_MUL = 0.9, MERCHANT_SELL_MUL = 0.45;"]] },
  { id: "P1-c", what: "奇物堂の値段を下げる（14+段階×3 → 4+段階×3）", run: ITEM, expect: /❌ 奇物堂で買った品を、そのまま売っても得をしない/, edits: [[I, "export function oddmentsPrice(tier: number): number { return 14 + tier * 3; }", "export function oddmentsPrice(tier: number): number { return 4 + tier * 3; }"]] },
  { id: "P2-01", what: "試験用の入口に、名前から作り直す代替経路を戻す", run: DROP, expect: /❌ G7 名前から品を作り直す箇所が表と違う/, edits: [[M, "giveWeapon: (baseName: string) => { const it = forgeItem(baseName, null, 0);", "giveWeapon: (baseName: string) => { const it = forgeItem(baseName, null, 0) ?? itemByName(baseName);"]] },
  { id: "P2-02a", what: "装備を、文字列のキーで直に書く（ch[\"equipment\"]）", run: DROP, expect: /❌ G5 装備へ書く箇所が表と違う/, edits: [[M, "  const wearable = canEquip(item);\n  const head =", '  const wearable = canEquip(item);\n  ch["equipment"][item.slot] = item;\n  const head =']] },
  { id: "P2-02b", what: "装備を、テンプレート文字列のキーで直に書く（ch[`equipment`]）", run: DROP, expect: /❌ G5 装備へ書く箇所が表と違う/, edits: [[M, "  const wearable = canEquip(item);\n  const head =", "  const wearable = canEquip(item);\n  ch[`equipment`][item.slot] = item;\n  const head ="]] },
  { id: "P1-d", what: "未鑑定の品の買い叩きを無くす（画面で買って売る）", run: E2E, expect: /❌ 買った品をすぐ武具屋で売っても、金貨は増えない/, edits: [[I, "export const UNIDENTIFIED_VALUE_MUL = 0.7;", "export const UNIDENTIFIED_VALUE_MUL = 1;"]] },
  { id: "G6-g", what: "未鑑定の品の name を、本当の名前のままにする（画面）", run: E2E, expect: /❌ G6 .*で、見える文字が全部同じ/, edits: [[I, "  it.name = hiddenName(it);\n  return it;", "  return it;"]] },
  // ================= 段階2b：銘の挙動（G10〜G12・G8） =================
  // ---------- G10 銘の効き目は engine の1つの表から出る ----------
  { id: "G10-a", what: "表の量を1つ変える（狩りの ×1.25 → ×1.5）", run: ITEM, expect: /❌ G10 狩りの は「melee_hit」で、表の量を返す/, edits: [[G, "on: { melee_hit: { huntMul: 1.25, huntBelow: 0.5 } }", "on: { melee_hit: { huntMul: 1.5, huntBelow: 0.5 } }"]] },
  { id: "G10-b", what: "counterWindow が発動源を見ない（受け流しでも延びる）", run: ITEM, expect: /❌ G12 受け流しの好機は、どの銘でも2手/, edits: [[G, "affixEffect(mods, source).dodgeWindow ?? COUNTER_WINDOW;", 'affixEffect(mods, "dodge").dodgeWindow ?? COUNTER_WINDOW;']] },
  { id: "G10-c", what: "画面側に量を直書きする（棘の 40%）", run: DROP, expect: /❌ G10 銘の量を読む箇所が表と違う/, edits: [[M, "const recoil = Math.max(1, Math.round(dmg * near.thornFrac));", "const recoil = Math.max(1, Math.round(dmg * 0.4));"]] },
  { id: "G10-d", what: "画面側に量の数値を足す（業火の 50% を 0.5 と書く）", run: DROP, expect: /❌ G10 銘の処理の関数の中の数値が表と違う/, edits: [[M, "const splash = Math.max(1, Math.round(dmg * fx.splashFrac));", "const splash = Math.max(1, Math.round(dmg * (fx.splashFrac ? 0.5 : 0)));"]] },
  { id: "G10-e", what: "画面側に、量と同じ名前の定数を置く", run: DROP, expect: /❌ G10 画面側に、銘の量と同じ名前の宣言・項目がある/, edits: [[M, "let lungeCritTurns = 0;  // 踏みの", "const THORN_FRAC = 0.4; void THORN_FRAC;\nlet lungeCritTurns = 0;  // 踏みの"]] },
  { id: "G10-f", what: "見切りの好機を、画面側の数で直接入れる", run: DROP, expect: /❌ G10 反撃の好機へ代入する箇所が表と違う/, edits: [[M, 'counterTurns = Math.max(counterTurns, counterWindow(curMods(), res.dodgedMelee ? "dodge" : "ranged_dodge")); // 見切りの で延びるのは、潜行で敵の近接を見切ったときだけ（遠隔だけなら素）', "counterTurns = 2;"]] },
  { id: "G10-g", what: "好機の素の長さの定数を、画面側へ戻す", run: DROP, expect: /❌ G10 好機の素の長さ（COUNTER_WINDOW）の出現が表と違う/, edits: [[M, "let lungeCritTurns = 0;  // 踏みの", "const COUNTER_WINDOW = 2; void COUNTER_WINDOW;\nlet lungeCritTurns = 0;  // 踏みの"]] },
  // ---------- G11 潜行中に装備している間だけ効く ----------
  { id: "G11-a", what: "街の防衛戦でも効かせる（engine が場面を見ない）", run: ITEM, expect: /❌ G11 raid では効かない/, edits: [[G, 'if (scene !== "dive" || !equipment) return NO_MODS;', "if (!equipment) return NO_MODS;"]] },
  { id: "G11-b", what: "外しても、延びた好機を切り詰めない", run: ITEM, expect: /❌ G11 全部外すと、好機は2手へ/, edits: [[G, "counterTurns: kept(\"dodge\", \"dodgeWindow\") ? temp.counterTurns : Math.min(temp.counterTurns, COUNTER_WINDOW),", "counterTurns: temp.counterTurns,"]] },
  { id: "G11-c", what: "外しても、ただの1歩と貫いたあとの会心を消さない", run: ITEM, expect: /❌ G11 全部外すと、好機は2手へ/, edits: [[G, "nimbleStep: temp.nimbleStep && kept(\"hurt\", \"nimbleFree\"),", "nimbleStep: temp.nimbleStep,"]] },
  { id: "G11-d", what: "未鑑定の品・枠の合わない品でも効かせる", run: ITEM, expect: /❌ G11 (未鑑定の品は効かない|枠の合わない品は効かない)/, edits: [[G, "if (!it || it.unidentified || it.slot !== slot) return null;", "if (!it) return null;"]] },
  { id: "G11-e", what: "荷物の品も読む（画面側が、効いている銘を荷物から作る）", run: DROP, expect: /❌ G10 engine の銘の関数を呼ぶ箇所が表と違う/, edits: [[M, "return gearMods(world.current?.equipment, scene);", "return gearMods({ weapon: world.current?.gearBag?.[0] ?? world.current?.equipment.weapon, armor: world.current?.equipment.armor }, scene);"]] },
  { id: "G11-f", what: "拾い物の窓が、armory の関数を直に呼ぶ（装備を替えたあとの処理が抜ける）", run: DROP, expect: /❌ G11 装備の付け外しを呼ぶ箇所が表と違う/, edits: [[M, "  if (how === \"wear\" && wear(item).ok) {", "  if (how === \"wear\" && equipItem(world, item).ok) {"]] },
  { id: "G11-j", what: "荷物の品の深蝕も数える", run: ITEM, expect: /❌ G11 荷物の品の深蝕は数えない/, edits: [["src/progression.ts", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic].reduce(", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic, ...(ch.gearBag ?? [])].reduce("]] },
  { id: "G11-k", what: "街の防衛戦でも、装備の深蝕を課す", run: DROP, expect: /❌ G11 装備の深蝕を課す箇所が表と違う/, edits: [[M, "  gearChanged(); // 街の防衛戦では銘が効かない", "  if (world.current) addExp(equipExposure(world.current));\n  gearChanged(); // 街の防衛戦では銘が効かない"]] },
  // ---------- G12 各銘は、決めた発動源でだけ効く ----------
  { id: "G12-a", what: "表の発動源を取り違える（棘の を「傷を受けた」へ）", run: ITEM, expect: /❌ G1[02] 棘の は「(melee_hurt|hurt)」/, edits: [[G, "on: { melee_hurt: { thornFrac: 0.4 } }", "on: { hurt: { thornFrac: 0.4 } }"]] },
  { id: "G12-b", what: "受け流しの箇所に、見切りの発動源を渡す", run: DROP, expect: /❌ G10 engine の銘の関数を呼ぶ箇所が表と違う/, edits: [[M, '\n        counterTurns = Math.max(counterTurns, counterWindow(curMods(), "parry"));', '\n        counterTurns = Math.max(counterTurns, counterWindow(curMods(), "dodge"));']] },
  // ---------- 2b：初回の実装の検収の指摘（P2-01〜04）の回帰 ----------
  { id: "2b-P2-01a", what: "遠隔の攻撃を見切っても「近接を見切った」に数える（engine の結果）", run: ITEM, expect: /❌ G12 遠隔の攻撃だけを見切った: 近接の見切りに数えない/, edits: [[DG, "if (m.intent.ranged !== true) dodgedMelee = true;", "dodgedMelee = true;"]] },
  { id: "2b-P2-01b", what: "遠隔の攻撃だけを見切った好機も「見切りの」で延ばす（engine の長さ）", run: ITEM, expect: /❌ G12 遠隔の攻撃だけを見切った好機は、どの銘でも2手/, edits: [[G, "return source === \"ranged_dodge\" ? COUNTER_WINDOW : affixEffect(mods, source).dodgeWindow ?? COUNTER_WINDOW;", "return affixEffect(mods, source === \"ranged_dodge\" ? \"dodge\" : source).dodgeWindow ?? COUNTER_WINDOW;"]] },
  { id: "2b-P2-03a", what: "突進を受け流したときも、受け流しの銘を効かせる（engine）", run: ITEM, expect: /❌ G12 突進を受け流したときは、どの銘でも半分・返しなし/, edits: [[G, "return attack === \"plain\" ? affixEffect(mods, \"parry\") : NONE;", "return affixEffect(mods, \"parry\");"]] },
  { id: "2b-P2-04a", what: "同じ銘の別の品へ替えたとき、前の品が作った一時の状態を残す（engine）", run: ITEM, expect: /❌ G11 見切りの の防具を同じ銘の別の品へ替えると/, edits: [[G, "return slot !== replaced && !!key && !!effectRow(key)?.on?.[trigger]?.[name];", "return !!key && !!effectRow(key)?.on?.[trigger]?.[name];"]] },
  { id: "2b-P2-04d", what: "装備を替えたあと、入れ替わった枠を engine へ伝えない（静的な照合）", run: DROP, expect: /❌ G10 engine の銘の関数を呼ぶ箇所が表と違う/, edits: [[M, "onGearChanged({ counterTurns, nimbleStep, lungeCritTurns }, curMods(), replaced);", "onGearChanged({ counterTurns, nimbleStep, lungeCritTurns }, curMods(), null);"]] },
  // ---------- G8 知らない銘で例外を出さない ----------
  { id: "G8-d", what: "銘の挙動の表の引き当てに、非 null の決めつけを入れる（品の検査）", run: ITEM, expect: /❌ G8 例外を出さない/, edits: [[G, "return it.affix && AFFIX_EFFECTS.get(it.affix)?.slot === slot ? it.affix : null;", "return it.affix && AFFIX_EFFECTS.get(it.affix)!.slot === slot ? it.affix : null;"]] },
  { id: "G8-e", what: "銘の挙動の表の引き当てに、非 null の決めつけを入れる（セーブの検査）", run: SAVE, expect: /G8 s\d+: .*throw/, edits: [[G, "return it.affix && AFFIX_EFFECTS.get(it.affix)?.slot === slot ? it.affix : null;", "return it.affix && AFFIX_EFFECTS.get(it.affix)!.slot === slot ? it.affix : null;"]] },
  // ---------- 2b：実ブラウザ（--e2e のときだけ） ----------
  { id: "G12-c", what: "1つの銘の呼び出しを外す（剣の近接の「近接が当たった」）", run: E2A, expect: /❌ 呪詛の：当てた敵が弱る/, edits: [[M, "    meleeHitAffix(mon);                     // 銘（近接が当たった）\n", ""]] },
  { id: "G12-d", what: "受け流しの箇所に、見切りの発動源を渡す（画面）", run: E2A, expect: /❌ 見切りの［隣］受け流しで作った好機は2手/, edits: [[M, '\n        counterTurns = Math.max(counterTurns, counterWindow(curMods(), "parry"));', '\n        counterTurns = Math.max(counterTurns, counterWindow(curMods(), "dodge"));']] },
  { id: "G12-e", what: "術で倒しても「近接で倒した」にする", run: E2A, expect: /❌ 飢えた［隣］術で倒しても戻らない/, edits: [[M, "  if (meleeDepth > 0) meleeKillAffix(); // 銘（近接で倒した）", "  meleeKillAffix(); // 銘（近接で倒した）"]] },
  { id: "G12-f", what: "遠隔の傷でも「近接の傷を受けた」にする", run: E2A, expect: /❌ 棘の［隣］遠隔の傷では返さない/, edits: [[M, "    if (Math.max(Math.abs(m.x - player.x), Math.abs(m.y - player.y)) <= 1) {\n      const near = affixEffect(mods, \"melee_hurt\");", "    {\n      const near = affixEffect(mods, \"melee_hurt\");"]] },
  { id: "G12-g", what: "毒の傷でも「傷を受けた」にする", run: E2A, expect: /❌ 聖別の［隣］毒の傷では引かない/, edits: [[M, "poisonTurns--;\n    if (deathDoorTurns === 0) { hp -= poisonDmg; sfx(\"drain\"); log(`毒が回る……（HP -${poisonDmg}）`, \"warn\"); }", "poisonTurns--;\n    if (deathDoorTurns === 0) { hp -= poisonDmg; sfx(\"drain\"); log(`毒が回る……（HP -${poisonDmg}）`, \"warn\"); const src = floor.monsters.find((mm) => mm.hp > 0); if (src && world.current) hurtAffix(world.current, src, poisonDmg, false); }"]] },
  { id: "G12-i", what: "投げ物でも「近接が当たった」にする", run: E2A, expect: /❌ 呪詛の［隣］術・投げ物・相棒の攻撃では弱らない/, edits: [[M, "m.hp -= d; hitN++; floatFx(m.x, m.y, String(d), \"fl-dmg\"); flashFx(\"warp\", { x: m.x, y: m.y });", "m.hp -= d; hitN++; floatFx(m.x, m.y, String(d), \"fl-dmg\"); flashFx(\"warp\", { x: m.x, y: m.y }); meleeHitAffix(m);"]] },
  { id: "G12-j", what: "相棒が倒しても「近接で倒した」にする", run: E2A, expect: /❌ 飢えた［隣］相棒で倒しても戻らない/, edits: [[M, "downOrKill(cr.hit); }", "{ const dead = cr.hit; inMelee(() => downOrKill(dead)); } }"]] },
  { id: "G12-k", what: "毒で倒しても「近接で倒した」にする", run: E2A, expect: /❌ 飢えた［隣］毒で倒しても戻らない/, edits: [[M, "if (m.hp <= 0) downOrKill(m, `腐喰が${m.kind.name}を朽ち果てさせた。`);", "if (m.hp <= 0) inMelee(() => downOrKill(m, `腐喰が${m.kind.name}を朽ち果てさせた。`));"]] },
  { id: "G12-l", what: "影が引き受けた一撃（傷0）でも「傷を受けた」にする", run: E2A, expect: /❌ 聖別の［隣］影が引き受けた一撃では引かない/, edits: [[M, "  if (dmg > 0) {\n    const fx = affixEffect(mods, \"hurt\");", "  {\n    const fx = affixEffect(mods, \"hurt\");"]] },
  { id: "G12-m", what: "溜めの大技でも受け流せるようにする", run: E2A, expect: /❌ (溜めの大技は受け流せない|返しの［隣］溜めの大技では返さない)/, edits: [[M, "突進には効かない）\n      if (guardArmed && h.effect !== \"heavy\" && ", "突進には効かない）\n      if (guardArmed && "]] },
  { id: "G11-g", what: "装備を外しても、一時の状態を落とさない（画面）", run: E2A, expect: /❌ G11 見切りの：好機3手の間に防具を外すと、残り2手/, edits: [[M, "const it = unequipItem(world, slot); gearChanged(it ? slot : null); return it; }", "const it = unequipItem(world, slot); return it; }"]] },
  { id: "G11-h", what: "街の防衛戦でも効かせる（画面が場面を潜行と伝える）", run: E2A, expect: /❌ G11 防衛戦では、装備していても効いている銘は無い/, edits: [[M, 'const scene: GearScene = mode === "dive" ? "dive" : mode === "raid" ? "raid" : "town";', 'const scene: GearScene = mode === "town" ? "town" : "dive";']] },
  { id: "G11-i", what: "荷物の品も読む（画面）", run: E2A, expect: /❌ G11 荷物に銘つきの品があっても、効いている銘は無い/, edits: [[M, "return gearMods(world.current?.equipment, scene);", "return gearMods({ weapon: world.current?.gearBag?.find((x) => x.slot === \"weapon\" && x.affix) ?? world.current?.equipment.weapon, armor: world.current?.gearBag?.find((x) => x.slot === \"armor\" && x.affix) ?? world.current?.equipment.armor }, scene);"]] },
  { id: "2b-P2-01c", what: "遠隔の攻撃だけを見切っても、見切りの発動源を渡す（画面）", run: E2A, expect: /❌ P2-01 見切りの［隣］遠隔の攻撃だけを見切った好機は2手/, edits: [[M, "counterWindow(curMods(), res.dodgedMelee ? \"dodge\" : \"ranged_dodge\")", "counterWindow(curMods(), \"dodge\")"]] },
  { id: "2b-P2-02a", what: "受け流したあと時滑で逸れたとき、返しの一太刀を出さない", run: E2A, expect: /❌ P2-02 返しの：受け流したあと時滑で無傷になっても/, edits: [[M, "        hurtAffix(ch, h.monster, 0, parried); // 受け流しは成立している＝無傷でも、返しの一太刀は出る（傷が条件の銘は出ない）\n", ""]] },
  { id: "2b-P2-02b", what: "無傷でも、傷が条件の銘を出す", run: E2A, expect: /❌ (P2-02 時滑で無傷なら、傷が条件の銘|P2-02 影が引き受けて無傷なら、棘の|聖別の［隣］影が引き受けた一撃では引かない)/, edits: [[M, "  if (dmg > 0) {\n    const fx = affixEffect(mods, \"hurt\");", "  if (dmg >= 0) {\n    const fx = affixEffect(mods, \"hurt\");"]] },
  { id: "2b-P2-03b", what: "突進を受け流した一撃を、通常の近接として伝える（画面）", run: E2A, expect: /❌ P2-03 (返しの|受けの)［隣］突進/, edits: [[M, "parried = h.effect === \"charge\" ? \"charge\" : \"plain\";", "parried = \"plain\";"]] },
  { id: "2b-P2-04b", what: "同じ銘の別の品へ替えても、入れ替わった枠を伝えない（画面）", run: E2A, expect: /❌ P2-04 見切りの：同じ銘の別の防具へ直接替えると、残り2手/, edits: [[M, "gearChanged(r.ok && before !== item ? item.slot : null);", "gearChanged(null);"]] },
  { id: "2b-P2-04c", what: "装備できなかったときも、枠が入れ替わったと伝える（画面）", run: E2A, expect: /❌ P2-04 装備できなかったときは、延びた好機はそのまま/, edits: [[M, "gearChanged(r.ok && before !== item ? item.slot : null);", "gearChanged(item.slot);"]] },
  // ---------- 蝕の銘の深蝕を課す時期と量（初回の実装の検収の P2-05・第8稿の差分の検収の P2-06） ----------
  { id: "2b-P2-05a", what: "蝕の銘の深蝕を、潜行の手番ごとにも足す（画面）", run: E2A, expect: /❌ 蝕の深蝕：手番では増えない/, edits: [[M, "  // 帰還の試練（4-13C）：聖遺物携行中は深みが覚醒＝毎手 深蝕が騰がり、追手の怨霊が湧く。", "  if (world.current) addExp(equipExposure(world.current));\n  // 帰還の試練（4-13C）：聖遺物携行中は深みが覚醒＝毎手 深蝕が騰がり、追手の怨霊が湧く。"]] },
  { id: "2b-P2-05b", what: "下り階段を降りても、装備の深蝕を足さない（画面）", run: E2A, expect: /❌ 蝕の深蝕：「飢えた」で降りると/, edits: [[M, "if (oddity > 0) { addExp(oddity); log(", "if (oddity > 0) { log("]] },
  { id: "2b-P2-05c", what: "階段で「とどまる」を選んでも、装備の深蝕を足す（画面）", run: E2A, expect: /❌ 蝕の深蝕：階段で「とどまる」を選べば/, edits: [[M, "    if (r.pick === 1) {\n      // 異物（呪い装備）の深蝕＝降下1階ごとに1回（v2 微調整・滞在ターン非依存）。装備していなければ0。", "    addExp(equipExposure(world.current!) * ODDITY_DESCENT_MULT * heartFactor(world.current!));\n    if (r.pick === 1) {\n      // 異物（呪い装備）の深蝕＝降下1階ごとに1回（v2 微調整・滞在ターン非依存）。装備していなければ0。"]] },
  { id: "2b-P2-05d", what: "荷物の品の深蝕も、降下で数える（画面）", run: E2A, expect: /❌ 蝕の深蝕：荷物に入れただけの品は/, edits: [["src/progression.ts", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic].reduce((s, it) => s + (it?.exposurePerTurn ?? 0), 0);", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic, ...(ch.gearBag ?? [])].reduce((s, it) => s + (it?.exposurePerTurn ?? 0), 0);"]] },
  { id: "2b-P2-05e", what: "街の防衛戦の手番ごとに、装備の深蝕を足す（画面）", run: E2A, expect: /❌ 蝕の深蝕：街の防衛戦では/, edits: [[M, "  if (!floor || !world.current || !raid) return;\n  const ch = world.current;", "  if (!floor || !world.current || !raid) return;\n  const ch = world.current;\n  addExp(equipExposure(ch));"]] },
  { id: "2b-P2-06a", what: "遺物の枠の深蝕を、合計に入れない", run: E2A, expect: /❌ 蝕の深蝕：遺物の枠の深蝕も合計に入る/, edits: [["src/progression.ts", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic].reduce((s, it) => s + (it?.exposurePerTurn ?? 0), 0);", "[ch.equipment?.weapon, ch.equipment?.armor].reduce((s, it) => s + (it?.exposurePerTurn ?? 0), 0);"]] },
  { id: "2b-P2-06b", what: "降下の深蝕を、難易度ほかの共通の補正を通さずに足す（画面）", run: E2A, expect: /❌ 蝕の深蝕：「飢えた」で降りると/, edits: [[M, "if (oddity > 0) { addExp(oddity); log(", "if (oddity > 0) { ch.exposure += oddity; log("]] },
  { id: "2b-P2-06c", what: "合計が負のとき、降下で深蝕を引く（画面）", run: E2A, expect: /❌ 蝕の深蝕：合計が0以下なら/, edits: [[M, "      if (oddity > 0) { addExp(oddity);", "      if (oddity !== 0) { addExp(oddity);"]] },
  { id: "2b-P2-06d", what: "降下の深蝕に、心の係数を掛けない（画面）", run: E2A, expect: /❌ 蝕の深蝕：心の係数が掛かる/, edits: [[M, "const oddity = equipExposure(ch) * ODDITY_DESCENT_MULT * heartFactor(ch);", "const oddity = equipExposure(ch) * ODDITY_DESCENT_MULT;"]] },
  { id: "2b-P2-06e", what: "正の数字だけを合計する（負を打ち消しに使わない）", run: E2A, expect: /❌ 蝕の深蝕：正と負は合計してから課す/, edits: [["src/progression.ts", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic].reduce((s, it) => s + (it?.exposurePerTurn ?? 0), 0);", "[ch.equipment?.weapon, ch.equipment?.armor, ch.equipment?.relic].reduce((s, it) => s + Math.max(0, it?.exposurePerTurn ?? 0), 0);"]] },
  { id: "G12-h", what: "追いの一歩を待たずに、敵を動かす", run: E2A, expect: /❌ 追いの：倒すと、敵が動く前に入力を待つ/, edits: [[M, "if (chaseEarned) { chaseEarned = false; if (!hasted && hp > 0) await chaseStepPrompt(); }", "if (chaseEarned) { chaseEarned = false; }"]] },
  // ---------- 段階2c：名品 ----------
  { id: "G2c-a", what: "崩し鶴嘴の攻撃を +3 にする", run: ITEM, expect: /❌ G13 名品の数字が、設計書の表と一致: 崩し鶴嘴/, edits: [[I, 'name: "崩し鶴嘴",   minDepth: 10, dmg: 2,', 'name: "崩し鶴嘴",   minDepth: 10, dmg: 3,']] },
  { id: "G2c-b", what: "崩し鶴嘴の攻撃を +4 にする（その深さの普通の基を超える）", run: ITEM, expect: /❌ G13 名品の数字が、出る深さの普通の基の最大以下: 崩し鶴嘴/, edits: [[I, 'name: "崩し鶴嘴",   minDepth: 10, dmg: 2,', 'name: "崩し鶴嘴",   minDepth: 10, dmg: 4,']] },
  { id: "G2c-c", what: "壁ぎわの倍率を 1.4 にする", run: ITEM, expect: /❌ G10 名品の挙動の表が、期待値と一致する/, edits: [[G, "wallMul: 1.3 } } }", "wallMul: 1.4 } } }"]] },
  { id: "G14-a", what: "受け取りの印を、出す関数（lordGift）で付ける", run: ITEM, expect: /❌ G14 lordGift は世界を変えない/, edits: [[A, "  const it = forgeUnidentifiedUnique(id);", "  (world.lordGifts ??= []).push(id);\n  const it = forgeUnidentifiedUnique(id);"]] },
  { id: "G14-b", what: "荷物へ入れても、受け取りの印を付けない", run: ITEM, expect: /❌ G14 荷物へ入れるのと同じ呼び出しで、印が付く/, edits: [[A, "if (!got.includes(item.unique!)) got.push(item.unique!);", ""]] },
  { id: "G14-c", what: "依頼が、名品も合う品として数える", run: ITEM, expect: /❌ G14 .*① 名品だけ/, edits: [[Q, "return !it.unique && questShape(q, it);", "return questShape(q, it);"]] },
  { id: "G14-d", what: "必要数に足りなくても、あるだけ選ぶ", run: ITEM, expect: /❌ G14 .*② 足りないので/, edits: [[Q, "return fit.length >= need ? fit.slice(0, need) : null;", "return fit.slice(0, need);"]] },
  { id: "G14-e", what: "名品を数えなかったことを報告しない（barred が 0）", run: ITEM, expect: /❌ G14 .*① 名品だけ/, edits: [[Q, "barred: items.filter((it) => it.unique && questShape(q, it)).length", "barred: 0"]] },
  { id: "G14-f", what: "奉献の潜行の主にも、区切りを付ける", run: ITEM, expect: /❌ 区切りは主の階だけ/, edits: [[DG, "  return areaBossAt(depth, opts) ? depth / SEGMENT_LEN : 0;", "  return areaBossAt(depth) ? depth / SEGMENT_LEN : 0;"]] },
  { id: "G14-g", what: "荷物の配列へ、画面から直に品を足す", run: DROP, expect: /❌ G14 荷物の配列へ足す箇所が表と違う/, edits: [[M, '  stowGear(world, item);\n  sfx("pickup");', '  ch.gearBag.push(item);\n  sfx("pickup");']] },
  { id: "G14-h", what: "依頼の進捗が、荷物を自分で数える", run: DROP, expect: /❌ G14 依頼の条件の一行（questConditionLine）が/, edits: [[M, "      const p = questProgress(q);\n      return `${p.count}${label", "      const p = { count: `〔${(world.current?.gearBag ?? []).length}〕`, note: \"\" };\n      return `${p.count}${label"]] },
  { id: "G14-i", what: "印のある世界でも、主の名品を出す", run: MULTI, expect: /④ 印の有無と、提示の有無が合わない/, edits: [[A, "if (!id || !ch || !lordGiftOpen(world, id)) return null;", "if (!id || !ch) return null;"]] },
  { id: "G21-l", what: "代替わりで、受け取りの印を消す", run: MULTI, expect: /④ 受け取りの印が消えた/, edits: [[W, "  world.generation += 1;\n  world.current = null;\n  // 依頼（回収業", "  world.generation += 1; world.lordGifts = [];\n  world.current = null;\n  // 依頼（回収業"]] },
  { id: "G14-j", what: "行商の天秤が、鑑定済みの品も数えない", run: ITEM, expect: /❌ 天秤：未鑑定の品を1つだけ数えない/, edits: [[PR, "gear.filter((it) => it.unidentified).length;", "gear.length;"]] },
  // 実ブラウザ
  // ---------- G6 未鑑定の名品（画面）。種類だけが違う名品で、窓とログの文字が分かれれば落ちる ----------
  { id: "G6-h", what: "名品をしまうログに、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【しまうのログ】/, edits: [[M, "log(`${item.name} を荷物にしまった", "log(`${item.unique ? item.baseName : item.name} を荷物にしまった"]] },
  { id: "G6-i", what: "満杯で見送るログに、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【満杯で見送るのログ】/, edits: [[M, "log(`${item.name} は置いていった。`", "log(`${item.unique ? item.baseName : item.name} は置いていった。`"]] },
  { id: "G6-j", what: "満杯で名品を入れるログに、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【名品を入れるのログ】/, edits: [[M, "を置き、${item.name} を荷物に入れた。`", "を置き、${item.unique ? item.baseName : item.name} を荷物に入れた。`"]] },
  { id: "G6-k", what: "満杯の入れ替えの選択肢に、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【満杯（名品を置く）】/, edits: [[M, "options: [...swaps.map((g) => `「${visibleLabel(g)}」を置いて入れ替える`)", "options: [...swaps.map((g) => `「${g.unique ? g.baseName : visibleLabel(g)}」を置いて入れ替える`)"]] },
  { id: "G6-l", what: "保管庫の中身に、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【保管庫の中身】/, edits: [[M, "gear.map((it) => ({ label: SLOT_LABEL[it.slot], value: visibleLabel(it) }))", "gear.map((it) => ({ label: SLOT_LABEL[it.slot], value: it.unique ? it.baseName : visibleLabel(it) }))"]] },
  { id: "G6-m", what: "売る前の確認に、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【売る前の確認】/, edits: [[M, "text: `《${it.name}》／${SLOT_LABEL[it.slot]}", "text: `《${it.unique ? it.baseName : it.name}》／${SLOT_LABEL[it.slot]}"]] },
  { id: "G6-n", what: "売ったログに、本当の名前を出す", run: E2M, args: ["--only=見え方"], expect: /❌ G6 未鑑定の「崩し鶴嘴」と「.*【売るのログ】/, edits: [[M, "log(`${it.name} を武具屋に売った", "log(`${it.unique ? it.baseName : it.name} を武具屋に売った"]] },
  { id: "G14-k", what: "受け取りの印を、窓を出す前に付ける", run: E2M, args: ["--only=見送り"], expect: /❌ 見送り: 印も品も無いまま/, edits: [[M, "  if (gift) { pendingDrops.push(gift);", "  if (gift) { (world.lordGifts ??= []).push(gift.unique!); pendingDrops.push(gift);"]] },
  { id: "G14-l", what: "荷物へ入れても印を付けない（越え直すと増える）", run: E2M, args: ["--only=見送り"], expect: /❌ 受け取ったあとは、次の潜行で越えても出ない/, edits: [[A, "if (!got.includes(item.unique!)) got.push(item.unique!);", ""]] },
  { id: "G14-m", what: "もう受け取ったかを、世界の印でなく盤面だけで決める", run: E2M, args: ["--only=差し替え"], expect: /❌ 地点4: 主を越え直しても、出ない/, edits: [[A, "=> !(world.lordGifts ?? []).includes(id);", "=> true;"]] },
  { id: "G14-n", what: "主の名品を、鎮める決着では出さない", run: E2M, args: ["--only=決着"], expect: /❌ 鎮める: 主の名品の窓が1回出て/, edits: [[M, "spawnReturnDoor(boss); bossCrossed(boss); } // 帰還の扉", "spawnReturnDoor(boss); } // 帰還の扉"]] },
  { id: "G14-o", what: "画面が、近接に壁ぎわを渡さない", run: E2M, args: ["--only=鶴嘴"], expect: /❌ 壁ぎわの敵へは、崩し鶴嘴が ×1.3/, edits: [[M, "byWall: !!floor && besideWall(floor, mon.x, mon.y)", "byWall: false"]] },
  { id: "G14-p", what: "依頼が、名品も納める", run: E2Q, expect: /❌ .*① 「進行中の事ども」/, edits: [[Q, "return !it.unique && questShape(q, it);", "return questShape(q, it);"]] },
  { id: "G14-q", what: "名品の断り書きを出さない", run: E2Q, expect: /❌ .*① 「進行中の事ども」/, edits: [[M, 'note: barred ? "（名品は納められない）" : ""', 'note: ""']] },
  // ---------- G15〜G21 来歴・刻銘・亡骸の遺品・武具図鑑（2d） ----------
  { id: "G15-a", what: "遺品が空のとき、名前から作る", run: ITEM, expect: /❌ G15 遺品の無い亡骸からは、品が出ない/, edits: [[A, "identify, isLordUnique,", "identify, itemByName, isLordUnique,"], [A, "items = f?.heirlooms ?? [];", "items = f?.heirlooms?.length ? f.heirlooms : (f?.origin.gearTags ?? []).flatMap((t) => itemByName(t) ?? []);"]] },
  { id: "G15-b", what: "渡した遺品を、亡骸から外さない", run: MULTI, expect: /(④ 同じ名品が|⑤ )/, edits: [[A, "  if (f && items.length) f.heirlooms = [];\n", ""]] },
  { id: "G15-c", what: "名前からの作り直しを、襲名に戻す（呼び出し箇所の照合）", run: DROP, expect: /❌ .*(itemByName|名前から)/, edits: [[M, "const heirGear = heirAnc ? takeHeirAll(world, heirAnc.id) : [];", "const heirGear = heirAnc ? heirAnc.origin.gearTags.flatMap((t) => itemByName(t) ?? []) : [];"]] },
  { id: "G16-a", what: "来歴の行数を攻撃に足す", run: ITEM, expect: /❌ G16 /, edits: [[PR, "ch.stats.power + 1 + (ch.equipment?.weapon?.dmg ?? 0)", "ch.stats.power + 1 + (ch.equipment?.weapon?.history?.length ?? 0) + (ch.equipment?.weapon?.dmg ?? 0)"]] },
  { id: "G17-a", what: "来歴の重複の確認を外す", run: ITEM, expect: /❌ G17 同じ（世代・潜行・区切り）では/, edits: [[A, 'if (!rows.some((h) => h.kind === "slew" && h.gen === gen && h.dive === dive && h.section === section)) {', "{"]] },
  { id: "G17-b", what: "来歴の8行の上限を外す", run: ITEM, expect: /❌ G17 9回ぶん足して8行/, edits: [[A, "while (rows.length > HISTORY_MAX)", "while (rows.length > 99)"]] },
  { id: "G17-c", what: "来歴を、最初の1行から落とす", run: ITEM, expect: /❌ G17 (9回ぶん足して8行|・G18 名品は)/, edits: [[A, "rows.splice(keep === 0 ? 1 : 0, 1)", "rows.splice(0, 1)"]] },
  { id: "G18-a", what: "銘つきにも刻む", run: ITEM, expect: /❌ G18 銘つき・名品には刻まない/, edits: [[I, 'it.slot !== "weapon" || it.affix || it.unique', 'it.slot !== "weapon" || it.unique']] },
  { id: "G19-a", what: "マスと番人を、盤面の値だけで出す（guardView が世界を見ない）", run: ITEM, expect: /❌ G19 guardView 受け取れる=false/, edits: [[A, "if (!echo?.loot || !heirloomOpen(world, echo.fossilId)) return", "if (!echo?.loot) return"]] },
  { id: "G19-b", what: "確定の区間で、受け取れるかを確かめない", run: ITEM, expect: /❌ G19 もう一度は受け取れない/, edits: [[A, "  if (!heirloomOpen(world, fossilId)) return null;\n", ""]] },
  { id: "G19-c", what: "亡骸の遺品を、値の写しにしない", run: ITEM, expect: /❌ G19 握っていた武器だけが/, edits: [[W, "heirlooms: asHeirlooms([ch.equipment?.weapon]),", "heirlooms: ch.equipment?.weapon ? [ch.equipment.weapon] : [],"]] },
  { id: "G19-d", what: "盤面の遺品のマスを、guardView を通さずに読む", run: DROP, expect: /❌ G19 守り手の残響の盤面を直接読み書きする箇所が表と違う/, edits: [[M, "  if (guard.loot?.x === nx && guard.loot.y === ny) { void echoGuardTake(); return true; }", "  if (f.echo?.loot?.x === nx && f.echo.loot.y === ny) { void echoGuardTake(); return true; }"]] },
  { id: "G20-a", what: "鑑定したときの図鑑の記録を外す", run: ITEM, expect: /❌ G20 鑑定した時点で入る/, edits: [[A, "  const done = identify(item);\n  recordArmory(world);", "  const done = identify(item);"]] },
  { id: "G21-a", what: "化石化で、図鑑を空にする", run: MULTI, expect: /⑤ 図鑑か受け取りの印が減った/, edits: [[W, "  maybeFossilizeBondedActor(world, ch);\n", "  maybeFossilizeBondedActor(world, ch); world.armory = { bases: [], affixes: [], uniques: [] };\n"]] },
  // ---------- 2d：実ブラウザ（--e2e のときだけ） ----------
  { id: "G15-d", what: "取り戻しで、写しを渡す（takeHeirloom を呼ばない）", run: E2H, args: ["--only=亡骸から"], expect: /❌ 亡骸から (wear|stow): 長剣は世界に1つ/, edits: [[M, "const got = takeHeirloom(world, fossil.id, accept);", "const got: Item[] | null = accept ? [{ ...item }] : [];"]] },
  { id: "G15-e", what: "襲名を、名前からの作り直しに戻す", run: E2H, args: ["--only=襲名"], expect: /❌ 襲名2代目/, edits: [[M, "const heirGear = heirAnc ? takeHeirAll(world, heirAnc.id) : [];", "const heirGear = heirAnc ? heirAnc.origin.gearTags.flatMap((t) => itemByName(t) ?? []) : [];"]] },
  { id: "G19-e", what: "継承の記録を、窓の前に付ける", run: E2H, args: ["--only=窓の途中"], expect: /❌ .*窓の途中では、継承の記録が無い/, edits: [[M, "  const how = await askTake(ch, item);\n  const cur = ch.equipment[item.slot];\n  const toBag", "  intervene(world, fossil.id, \"inherit\");\n  const how = await askTake(ch, item);\n  const cur = ch.equipment[item.slot];\n  const toBag"]] },
  { id: "G19-f", what: "取り戻しを、名前からの作り直しに戻す", run: E2H, args: ["--only=マスから"], expect: /❌ マスから (wear|stow): 銘・強化・来歴がそのまま/, edits: [[M, "const got = takeHeirloom(world, fossil.id, accept);", "const got = takeHeirloom(world, fossil.id, accept)?.map((x) => itemByName(x.name) ?? x) ?? null;"]] },
  { id: "G19-g", what: "マスと番人を、盤面の値だけで出す（画面）", run: E2H, args: ["--only=潜行だけ古い"], expect: /❌ .*潜行だけ古い: マスも眠る番人も/, edits: [[A, "if (!echo?.loot || !heirloomOpen(world, echo.fossilId)) return", "if (!echo?.loot) return"]] },
  { id: "G19-h", what: "眠る番人の描画を、盤面の目覚めだけで決める", run: E2H, args: ["--only=亡骸から"], expect: /❌ 亡骸から .*: マスも眠る番人も/, edits: [[M, 'if (guard.sleeper?.x === x && guard.sleeper.y === y) { glyph = "番"', 'if (floor.echo?.ward && !floor.echo.ward.awake && floor.echo.ward.x === x && floor.echo.ward.y === y) { glyph = "番"']] },
  { id: "G19-i", what: "眠る番人が道を塞ぐ判定を、盤面の目覚めだけで決める", run: E2H, args: ["--only=亡骸から"], expect: /❌ 亡骸から .*: 番人のいた所を通れる/, edits: [[M, "  if (guard.sleeper?.x === nx && guard.sleeper.y === ny) {", "  if (f.echo?.ward && !f.echo.ward.awake && f.echo.ward.x === nx && f.echo.ward.y === ny) {"]] },
  { id: "G19-j", what: "名前だけの亡骸にも、守り手の残響を置く", run: E2H, args: ["--only=残響を置く条件"], expect: /❌ 対照: 品の名前だけの亡骸には、置かれない/, edits: [[M, '    if (echo.kind === "guard" && !heirloomOpen(world, f.id)) continue;\n', ""], [M, "if (!heirloomOpen(world, fossil.id) || tiles.length < 1)", "if (tiles.length < 1)"]] },
  { id: "G19-k", what: "試験用の入口が、名前だけを持たせる", run: E2C, expect: /❌ .*⑦/, edits: [[M, "  return it ? { heirlooms: [it] } : {};", "  return it ? {} : {};"]] },
  { id: "G19-l", what: "試験用の echoBoard の taken を、盤面から読む", run: E2C, expect: /❌ .*⑦/, edits: [[M, "taken: !g.loot }", "taken: !!(e.loot as { taken?: boolean }).taken }"]] },
  { id: "G19-m", what: "崩れ落ちた一行を、番人がいなくても出す", run: E2H, args: ["--only=盤面〈"], expect: /❌ .*崩れ落ちた一行は、眠る番人がいて/, edits: [[M, "const sleeper = !!guardView(world, floor?.echo?.fossilId === fossil.id ? floor.echo : null).sleeper;", "const sleeper = true;"]] },
  // --- #434 の検収の指摘（満杯で装備・番人の案内・鍛冶の話）---
  { id: "P434-a", what: "満杯で装備したとき、外す品の名を出さない（「これを見送る」に戻す）", run: E2H, args: ["--only=満杯で装備 "], expect: /❌ 満杯で装備 .*: どの選択肢も、外した/, edits: [[M, "how === \"wear\" ? item : null)", "null)"]] },
  { id: "P434-b", what: "拾い物の窓が、満杯でも「荷物へ」と言う", run: E2H, args: ["--only=満杯で装備 "], expect: /❌ 満杯で装備 .*: 装備の選択肢が/, edits: [[M, "const fits = !cur || packFits(", "const fits = true || packFits("]] },
  { id: "P434-c", what: "ふつうの拾い物だけ、外す品の名を出さない", run: E2H, args: ["--only=満杯で装備 拾い物"], expect: /❌ 満杯で装備 拾い物.*: どの選択肢も、外した/, edits: [[M, "await gearBagPush(cur, false, item);", "await gearBagPush(cur);"]] },
  { id: "P434-d", what: "置いていくと答えても、外した品を荷物へ入れる", run: E2H, args: ["--only=満杯で装備 "], expect: /❌ 満杯で装備 .*置いていく: .*どこにも無い/, edits: [[M, "if (cur) putInBag(ch, cur, room); }", "if (cur) stowGear(world, cur); }"]] },
  { id: "P434-e", what: "マスの案内が、眠る番人を見ない（いつも居ると言う）", run: E2H, args: ["--only=案内"], expect: /❌ 案内〈番人 (目覚め|なし)・鎮めていない〉: マスを覗いた文/, edits: [[M, "guardWords(f.echo!.fossilId, !!guard.sleeper).spot", "guardWords(f.echo!.fossilId, true).spot"]] },
  { id: "P434-f", what: "窓と選択肢が、眠る番人を見ない（いつも居ると言う）", run: E2H, args: ["--only=案内"], expect: /❌ 案内〈番人 (目覚め|なし)・鎮めていない〉: 窓と選択肢/, edits: [[M, "guardWords(fossil.id, !!guard.sleeper)", "guardWords(fossil.id, true)"]] },
  { id: "P434-g", what: "亡骸を覗いた文が、いつも番人が眠ると言う", run: E2H, args: ["--only=案内"], expect: /❌ 案内〈番人 (目覚め|なし).*: 亡骸を覗いた文/, edits: [[M, "      : guard.sleeper ? \"守り手", "      : true ? \"守り手"]] },
  { id: "P434-h", what: "案内が、鎮魂の記録を見ない", run: E2H, args: ["--only=案内"], expect: /❌ 案内〈番人 眠り・鎮めた〉: 窓と選択肢/, edits: [[M, "const calm = !!f?.interventions.some((iv) => iv.type === \"requiem\");", "const calm = false;"]] },
  { id: "P434-i", what: "鍛冶の話を、名前が読めるかで決める", run: E2H, args: ["--only=鍛冶の話"], expect: /❌ 鍛冶の話〈もう取り戻した〉/, edits: [[M, "const reclaimable = !!anc && heirloomOpen(world, anc.id);", "const reclaimable = !!ancWeapon && !!itemByName(ancWeapon);"]] },
  { id: "G17-d", what: "鎮めた・名を呼んだときにも来歴を付ける", run: E2H, args: ["--only=主を"], expect: /❌ 主を(鎮める|名を呼ぶ): 来歴も刻銘も付かない/, edits: [[M, "  log(\"主を越えた。\", \"cue\");\n", "  log(\"主を越えた。\", \"cue\"); lordSlain(mon);\n"]] },
  { id: "G20-b", what: "図鑑へ、保存に成功したときだけ記録する（鑑定した時点と、保存の直前の記録を外す）", run: E2R, args: ["--only=保存に失敗"], expect: /❌ 鑑定 → 保存に失敗 → 売る/, edits: [[A, "  const done = identify(item);\n  recordArmory(world);", "  const done = identify(item);"], [M, "  recordArmory(world); // 武具図鑑の取りこぼし", "  // 武具図鑑の取りこぼし"]] },

  { id: "G20-c", what: "保存の直前の図鑑の記録を外す", run: E2R, args: ["--only=図鑑の無い記録"], expect: /❌ 図鑑の無い記録も開けて/, edits: [[M, "  recordArmory(world); // 武具図鑑の取りこぼし", "  // 武具図鑑の取りこぼし"]] },
];

const onlyE2E = process.argv.includes("--e2e-only"), withE2E = onlyE2E || process.argv.includes("--e2e");
async function run(m: Pick<Mut, "run" | "edits" | "args">): Promise<{ code: number | null; out: string }> {
  const dir = mkdtempSync(join(tmpdir(), "item-mut-"));
  try {
    const browser = inBrowser(m.run);
    for (const d of browser ? ["src", "tools", "web", "content"] : ["src", "tools", "content"]) cpSync(join(ROOT, d), join(dir, d), { recursive: true, filter: (p) => !/\/shots\d*(\/|$)/.test(p) });
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    for (const [file, a, b] of m.edits) {
      const p = join(dir, file), s = readFileSync(p, "utf-8");
      if (s.split(a).length !== 2) throw new Error(`置換先が1か所でない: ${file}: ${a}`);
      writeFileSync(p, s.replace(a, () => b));
    }
    if (browser) {
      const b = spawnSync(join(dir, "node_modules", ".bin", "esbuild"), ["src/web/main.ts", "--bundle", "--format=esm", "--charset=utf8", "--minify", "--outfile=web/app.js", "--log-level=error"], { cwd: dir, encoding: "utf8" });
      if (b.status !== 0) return { code: b.status, out: "ビルド失敗: " + b.stdout + b.stderr };
    }
    return await new Promise((done) => {
      const r = spawn(process.execPath, [...(m.run.endsWith(".ts") ? ["--experimental-strip-types", "--no-warnings"] : []), join(dir, m.run), ...(m.args ?? [])], { cwd: dir, timeout: browser ? 600_000 : 240_000 });
      let out = "";
      r.stdout.setEncoding("utf8").on("data", (s) => { out += s; }); r.stderr.setEncoding("utf8").on("data", (s) => { out += s; });
      r.on("error", (e) => done({ code: null, out: `${out}\n起動失敗: ${e.message}` }));
      r.on("close", (code, sig) => done({ code, out: sig ? `${out}\n時間切れ・中断: ${sig}` : out }));
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (process.argv.includes("--check-edits")) { // 置換先が、いまの本体に1か所ずつあるかだけを見る（写しを作らない。数秒で終わる）
  let bad = 0;
  for (const m of MUTS) for (const [file, a] of m.edits) {
    const n = readFileSync(join(ROOT, file), "utf-8").split(a).length - 1;
    if (n !== 1) { bad++; console.log(`❌ ${m.id}: 置換先が ${n} か所（${file}）: ${a.slice(0, 80)}`); }
  }
  console.log(`=== item-mutation --check-edits: ${MUTS.length} 項目・置換先が1か所でないもの ${bad} 件 ===`);
  process.exit(bad ? 1 : 0);
}
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(","); // 項目を id で絞る（例: --e2e --only=G6-f,P1-d）
const muts = MUTS.filter((m) => (inBrowser(m.run) ? withE2E : !onlyE2E) && (!only || only.includes(m.id)));
let hits = 0, bases = 0;
const runs = [...new Set(muts.map((m) => m.run))];
/** 互いに独立な写しなので、並べて走らせる（engine の分は空いているコアの半分まで、実ブラウザの分は2つまで＝手番の待ち時間が狂わないように）。 */
async function each<T extends { run: string }>(list: T[], f: (x: T) => Promise<void>): Promise<void> {
  const lanes = (rest: T[], n: number) => Array.from({ length: n }, async () => { for (let x = rest.shift(); x; x = rest.shift()) await f(x); });
  await Promise.all(lanes(list.filter((x) => !inBrowser(x.run)), Math.max(1, Math.min(6, cpus().length >> 1))));
  await Promise.all(lanes(list.filter((x) => inBrowser(x.run)), 2));
}
await each(runs.map((r) => ({ run: r })), async ({ run: script }) => {
  const base = await run({ run: script, edits: [] });
  if (base.code === 0) bases++;
  console.log(`${base.code === 0 ? "✅" : "❌"} 無改変の写しは通る: ${script}${base.code === 0 ? "" : "\n" + base.out.trim().split("\n").slice(-6).join("\n")}`);
});
await each(muts, async (m) => {
  const r = await run(m), hit = r.code !== 0 && m.expect.test(r.out);
  if (hit) hits++;
  const line = r.out.split("\n").find((l) => m.expect.test(l))?.trim() ?? r.out.trim().split("\n").slice(-3).join(" / ");
  console.log(`${hit ? "✅" : "❌"} ${m.id} ${m.what} → ${m.run}: ${hit ? "落ちた" : `落ちない（終了コード ${r.code}）`}  ${line.slice(0, 150)}`);
});
console.log(`\n=== item-mutation: 無改変 ${bases}/${runs.length} 通過・壊した ${hits}/${muts.length} 件で狙いどおり落ちた${withE2E ? "" : "（実ブラウザの分は --e2e）"} ===`);
process.exit(bases === runs.length && hits === muts.length ? 0 : 1);
