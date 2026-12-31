// 装備アイテム（4-16D・docs/stage-2-items-design.md）。武器=攻撃+ / 防具=被ダメ- / 遺物=パッシブ。
// ★品の三要素「銘(affix) × 基(base) × 強化(+N)」。銘は数字を足さない（挙動を表す。G1）。数字を伸ばすのは強化だけ。
//   値は fromTemplate で最終値に焼き込む＝progression.ts は無改修で波及する。
// 未鑑定で出るのは、銘つきの品と名品だけ（G4）。未鑑定の品は装備できず（G5）、name は見えている部分だけの名前になっている（G6）。
// 効果の適用は progression.ts（派生値）と web/main.ts（盤面）。銘の効き目の量と発動源は gear-effects.ts の表（G10）。ここは定義と抽選・鑑定・表示。

import { affixDesc, uniqueDesc } from "./gear-effects.ts";
import type { Rng } from "./rng.ts";
import type { Character, Item, ItemSlot } from "./types.ts";

/** 消耗品を1つ持ち物へ（純粋）。同種はスタック／空き枠（capacity）が無ければ false。
 *  web の addConsumable と同じ規則＝イベント報酬（Effect.item）から呼べるよう切り出した。 */
export function grantConsumable(ch: Character, key: string, capacity: number): boolean {
  ch.inventory ??= [];
  const slot = ch.inventory.find((s) => s.key === key);
  if (slot) { slot.qty += 1; return true; }
  if (ch.inventory.length >= capacity) return false;
  ch.inventory.push({ key, qty: 1 });
  return true;
}

// ---------- 基(base)＝テンプレ ----------
interface Template {
  slot: ItemSlot; name: string; minDepth: number;
  dmg?: number; reduce?: number; relic?: Item["relic"]; proc?: Item["proc"]; capacity?: number; reach?: number; sweep?: boolean; exposurePerTurn?: number;
  oddity?: boolean; // 異物＝蝕む基。基の名前は見えるので、未鑑定にはならない（段階2）
  exclusive?: boolean; // 秘宝＝通常の宝箱/討伐/店頭抽選には出さない。深層レアドロップ／統治者の大命の褒賞でのみ入手（2026-07-03）。
  granted?: boolean;   // 抽選にも秘宝の抽選にも出ない基。決まった場面で渡すだけ（奉献の聖遺物・段階2からの名品）
  // 名品（設計書 §9.4）：id があれば名品。銘は付かない・未鑑定では枠しか見えない・依頼に納められない。挙動は gear-effects.ts の表（id で引く）
  unique?: string;
  section?: number;    // 名品の区切り（1＝深度1〜10）。秘宝18点の割り振りは段階4＝未設定
  from?: UniqueFrom;   // 名品の入手先
  lore?: string;       // 名品の由来の一行（図鑑で読む＝2d）
}
/** 名品の入手先。lord＝その区切りの主を越える／trade＝冒険者との取引（段階3＝いまは手に入らない）。 */
export type UniqueFrom = "lord" | "trade";

// 実装の正。新装備はここに足すだけで宝箱/ボスドロップに乗る（銘・+N は自動で付与される）。
const TEMPLATES: Template[] = [
  // 武器（攻撃+）
  { slot: "weapon", name: "短刀",     minDepth: 1,  dmg: 1 },
  { slot: "weapon", name: "手斧",     minDepth: 2,  dmg: 1 },
  { slot: "weapon", name: "長剣",     minDepth: 4,  dmg: 2 },
  { slot: "weapon", name: "曲刀",     minDepth: 6,  dmg: 2 },
  { slot: "weapon", name: "刺突槍",   minDepth: 8,  dmg: 2, reach: 2 }, // 槍＝十字直線・貫通・斜め不可・踏み込み不可（reach:2）
  { slot: "weapon", name: "戦鎚",     minDepth: 11, dmg: 3 },
  { slot: "weapon", name: "大剣",     minDepth: 13, dmg: 3 },
  { slot: "weapon", name: "双刃",     minDepth: 18, dmg: 4 },
  { slot: "weapon", name: "深淵の刃", minDepth: 16, dmg: 4, exposurePerTurn: 0.02, oddity: true },
  // 発動効果つき武器（物量レビュー PR4・2026-06-28）：武器に初の「挙動差」。命中時に proc が発動（web 適用）。
  { slot: "weapon", name: "鋸刃刀",   minDepth: 7,  dmg: 2, proc: "rend" },   // 裂傷＝継続ダメ
  { slot: "weapon", name: "戦斧",     minDepth: 9,  dmg: 3, proc: "cleave" }, // 薙ぎ＝隣接にも余波
  { slot: "weapon", name: "鎖星",     minDepth: 12, dmg: 3, proc: "stun" },   // 当て止め（一定確率）
  { slot: "weapon", name: "断界刃",   minDepth: 22, dmg: 4, proc: "cleave" }, // 深層の薙ぎ（大）
  // ── 武器クラス〈槍〉（reach:2・v0.124.0・2026-07-06 ユーザー承認）＝十字4方向・射程2・直線貫通・斜め不可・踏み込み不可。
  //    攻撃力は同深度の剣より −1 目安（間合いと地形のチョークで真価／開所では弱い＝剣との二択）。
  { slot: "weapon", name: "木槍",     minDepth: 2,  dmg: 1, reach: 2 }, // 序盤から槍を試せる入口
  { slot: "weapon", name: "長槍",     minDepth: 12, dmg: 2, reach: 2 }, // 同深度の剣 鎖星/大剣=3 の −1
  { slot: "weapon", name: "十文字槍", minDepth: 19, dmg: 3, reach: 2 }, // 同深度の剣 双刃=4 の −1
  { slot: "weapon", name: "大身槍",   minDepth: 25, dmg: 3, reach: 2, proc: "rend" }, // 深層＝幅広の穂先が裂傷を刻む（断界刃=4 の −1・proc が補償）
  { slot: "weapon", name: "淵穿ち",   minDepth: 30, dmg: 4, reach: 2, exposurePerTurn: 0.02, oddity: true }, // 深淵の刃の槍版＝蝕む業物（−1 免除の代償に深蝕+）
  // ── 武器クラス〈薙刀〉（sweep:true・v0.127.0 導入／v0.150.0 抜本改定・2026-07-11 ユーザー承認＝図で仕様指定）＝距離2の横3マスバー。
  //    十字4方向のみ（斜め不可）・振った方向の距離2に横3マスの弧〔中央（距離2直線）=100%＝会心/挟撃/proc/siphon 対象／左右の肩=基礎ダメ×NAG_SHOULDER(0.8)〕。
  //    距離1（隣接8マス）＝完全な死角＝斬れない（懐は退く/押し出す/持ち替えで対処）・踏み込み不可・会心で生存者を押し出し+stagger。攻撃力は同深度の剣より −1 目安（面制圧特化＝剣・槍との三択）。
  { slot: "weapon", name: "薙鎌",     minDepth: 8,  dmg: 1, sweep: true }, // 薙刀クラスの入口（v0.174.0＝3→8。実機FB「薙刀が強すぎる」＝序盤から面制圧を持てるのを塞ぐ。剣 D1／槍 D2 に対し薙ぎの入口を最も遅くし、dmg2 の剣が揃う D8 で「攻撃力を捨てて面を取る」取引にする）
  { slot: "weapon", name: "薙刀",     minDepth: 10, dmg: 2, sweep: true }, // 同深度の剣 戦鎚=3 の −1
  { slot: "weapon", name: "大薙刀",   minDepth: 17, dmg: 3, sweep: true }, // 同深度の剣 双刃=4 近辺の −1
  { slot: "weapon", name: "夜叉薙",   minDepth: 26, dmg: 3, sweep: true, proc: "stun" }, // 深層＝当て止めが −1 を補償（大身槍と同じ流儀）
  // 防具（被ダメ-）＝武器と同数9種
  { slot: "armor",  name: "革鎧",     minDepth: 1,  reduce: 1 },
  { slot: "armor",  name: "外套",     minDepth: 2,  reduce: 1 },
  { slot: "armor",  name: "胸当て",   minDepth: 3,  reduce: 1 },
  { slot: "armor",  name: "鋲革鎧",   minDepth: 4,  reduce: 1 },
  { slot: "armor",  name: "鎖帷子",   minDepth: 6,  reduce: 2 },
  { slot: "armor",  name: "鱗鎧",     minDepth: 9,  reduce: 2 },
  { slot: "armor",  name: "重鎧",     minDepth: 14, reduce: 3 },
  { slot: "armor",  name: "板金鎧",   minDepth: 17, reduce: 3 },
  { slot: "armor",  name: "全身鎧",   minDepth: 20, reduce: 4 },
  // 発動効果つき防具（2026-07-01）：防具に初の「挙動差」。被弾時に proc が発動（web 適用）。武器14種と対称に 9→14。
  { slot: "armor",  name: "堅守の鎧", minDepth: 5,  reduce: 1, proc: "block" },   // 受け＝一定確率で一撃を軽減（旧名「受けの鎧」。銘「受けの」と名前がぶつかるので改名＝§10 の案 E）
  // 銘と同じ働きの基（萎えの槍＝弱体／棘鎧＝棘／清めの鎧＝清め）は、銘「呪詛の」「棘の」「聖別の」へ寄せて外した（§10 の案 E・段階2b）。
  { slot: "armor",  name: "威圧の鎧", minDepth: 11, reduce: 2, proc: "daunt" },   // 威圧＝殴った敵を恐慌させる
  { slot: "armor",  name: "怯ませの鎧", minDepth: 13, reduce: 3, proc: "stagger" }, // 怯み＝殴った敵を鈍化させる
  // 遺物（パッシブ：8効果＝calm/reason/greed/might/vigor/ward/fortune/mending）
  { slot: "relic",  name: "静心の護符",   minDepth: 2,  relic: "calm" },     // 深蝕レート減
  { slot: "relic",  name: "理脈の指輪",   minDepth: 4,  relic: "reason" },   // 理+1
  { slot: "relic",  name: "貪欲の徽章",   minDepth: 7,  relic: "greed" },    // 撃破XP×1.5
  { slot: "relic",  name: "不屈の護符",   minDepth: 3,  relic: "vigor" },    // 最大HP+6
  { slot: "relic",  name: "闘魂の小手",   minDepth: 5,  relic: "might" },    // 近接+1
  { slot: "relic",  name: "守護の円環",   minDepth: 6,  relic: "ward" },     // 被ダメ-1
  { slot: "relic",  name: "黄金の指輪",   minDepth: 8,  relic: "fortune" },  // 拾う金貨×1.5
  { slot: "relic",  name: "再生の雫",     minDepth: 10, relic: "mending" },  // 潜行中ゆっくり回復
  { slot: "relic",  name: "巨人の心臓",   minDepth: 13, relic: "vigor" },    // 最大HP+6（深層版）
  { slot: "relic",  name: "棘の護符",     minDepth: 16, relic: "thorns" },   // 反射（旧・鉄壁の徽章 ward 重複を解消＝PR3）
  { slot: "relic",  name: "昏き護符",     minDepth: 12, relic: "reason",  exposurePerTurn: 0.03, oddity: true }, // 理+1（異物）
  { slot: "relic",  name: "餓狼の爪",     minDepth: 15, relic: "siphon",  exposurePerTurn: 0.02, oddity: true }, // 吸命（旧・might 重複を解消＝PR3。強いが蝕む）
  { slot: "relic",  name: "強欲の眼",     minDepth: 16, relic: "greed",   exposurePerTurn: 0.025, oddity: true }, // 撃破XP×1.5（強いが蝕む）
  // 拡充（物量レビュー PR3・2026-06-28）：新5効果の基テンプレ。重複頼みを解消し収集/エンドゲームの幅を広げる。
  { slot: "relic",  name: "茨の指輪",     minDepth: 8,  relic: "thorns" },   // 反射（清い版）
  { slot: "relic",  name: "渇きの杯",     minDepth: 11, relic: "siphon" },   // 吸命（清い版）
  { slot: "relic",  name: "澄心の数珠",   minDepth: 6,  relic: "clarity" },  // 毒・侵蝕の蓄積を半減
  { slot: "relic",  name: "術理の宝珠",   minDepth: 10, relic: "potency" },  // 術ダメージ増
  { slot: "relic",  name: "不死鳥の灰",   minDepth: 18, relic: "revenant" },// 潜行中一度だけ致死を耐える
  // 鞄（持ち物の枠+。持ち物システム Phase2）
  { slot: "bag",    name: "革袋",         minDepth: 1,  capacity: 3 },
  { slot: "bag",    name: "探索者の背嚢", minDepth: 6,  capacity: 5 },
  { slot: "bag",    name: "深淵の嚢",     minDepth: 14, capacity: 8 },
  // ── 秘宝（artifact・2026-07-03・酒場の裏取引を廃止し「深層レアドロップ＋大命褒賞」で入手）──
  // exclusive:true＝通常の宝箱/討伐/店頭抽選には出さない（rollItem/rollItemOfSlot で除外＝golden 不変）。
  // ★攻撃/防御は控えめ・価値は「店に無い特殊効果」に置く＝数値インフレでバランスを崩さない。多くは蝕む。
  // 効果の適用は web（applyWeaponProc/applyArmorProc/relic フック）。深層で真価を発揮する。
  { slot: "weapon", name: "雷鳴の魔剣",   minDepth: 20, dmg: 3, proc: "arc",    exposurePerTurn: 0.02, exclusive: true, unique: "mw_thunder" }, // 連鎖/遠距離
  { slot: "weapon", name: "業炎の魔刀",   minDepth: 20, dmg: 3, proc: "blast",  exposurePerTurn: 0.02, exclusive: true, unique: "mw_blaze" }, // 範囲（半径2）
  { slot: "weapon", name: "貫きの長刀",   minDepth: 20, dmg: 4, proc: "pierce", exclusive: true, unique: "mw_piercer" }, // 直線の遠距離リーチ
  { slot: "weapon", name: "氷結の魔杖",   minDepth: 20, dmg: 2, proc: "freeze", exclusive: true, unique: "mw_frost" }, // 範囲凍結＋鈍化（無力化）
  { slot: "weapon", name: "吸命の魔剣",   minDepth: 20, dmg: 3, proc: "drain",  exposurePerTurn: 0.02, exclusive: true, unique: "mw_drain" }, // 魔法吸収（回復）
  { slot: "weapon", name: "布都の神槍",   minDepth: 20, dmg: 4, reach: 2, proc: "stun", exposurePerTurn: -0.015, exclusive: true, unique: "mw_futsu" }, // 伝説槍＝荒ぶるものを鎮める神威（当て止め）＋携えるだけで深蝕を薄める浄性（魔剣系の蝕と対）
  { slot: "weapon", name: "迦具土の焔槍", minDepth: 20, dmg: 3, reach: 2, proc: "blast", exposurePerTurn: 0.02, exclusive: true, unique: "mw_kagutsuchi" }, // 伝説槍＝母神を焼いた荒ぶる火（爆炎＝半径2の余波）＝業炎の魔刀の槍版・破壊の代償に蝕
  { slot: "weapon", name: "天照の大御槍", minDepth: 20, dmg: 5, reach: 2, proc: "cleave", exclusive: true, unique: "mw_amaterasu" }, // 伝説槍＝主神の威光（攻5＝全武器最高の別格）・光の薙ぎ＋reach2＝v0.131.0で浄性(-0.02)を撤去（欠点ゼロの是正・最強キットではあるが浄化なし）
  { slot: "armor",  name: "反射結界の鎧", minDepth: 20, reduce: 3, proc: "reflectall", exposurePerTurn: 0.02, exclusive: true, unique: "mw_mirror" }, // 近接も遠距離も反射
  { slot: "armor",  name: "虚無の法衣",   minDepth: 20, reduce: 3, proc: "negate", exclusive: true, unique: "mw_void" }, // 一定確率で完全無効
  { slot: "armor",  name: "疾風の外套",   minDepth: 20, reduce: 3, proc: "hasten", exclusive: true, unique: "mw_gale" }, // 進入時ヘイスト
  { slot: "armor",  name: "深淵順応の鎧", minDepth: 20, reduce: 3, proc: "adapt",  exclusive: true, unique: "mw_adapt" }, // 深蝕蓄積を大幅軽減
  { slot: "armor",  name: "贖罪の白鎧",   minDepth: 20, reduce: 3, proc: "purge",  exposurePerTurn: -0.015, exclusive: true, unique: "mw_atone" }, // 被弾で深蝕を強く祓う
  { slot: "relic",  name: "秘術の宝冠",   minDepth: 20, relic: "spellcrown", exposurePerTurn: 0.02, exclusive: true, unique: "mw_crown" }, // 術ダメ大幅増＋術コスト減
  { slot: "relic",  name: "転移の護符",   minDepth: 20, relic: "blink",   exclusive: true, unique: "mw_blink" }, // 致死で安全地帯へ転移（潜行1回）
  { slot: "relic",  name: "時詠みの懐中時計", minDepth: 20, relic: "timeslip", exclusive: true, unique: "mw_watch" }, // 被弾を低確率で完全回避
  { slot: "relic",  name: "探査の水晶",   minDepth: 20, relic: "farsight", exclusive: true, unique: "mw_crystal" }, // 進入時に地図/宝/化石を開示
  { slot: "relic",  name: "金蔓の指輪",   minDepth: 20, relic: "goldvein", exposurePerTurn: 0.02, exclusive: true, unique: "mw_vein" }, // 拾う金貨大幅増
  // ── 渡すだけの基（granted）＝どの抽選にも出ない。奉献の試練で佩用を選んだときに forgeItem で作る（4-13D・G5）。
  { slot: "relic",  name: "奉献の聖遺物", minDepth: 50, relic: "calm", granted: true },
  // ── 名品（段階2c・§9.4）＝第1区切りの5点のうち、段階2で作る2点。granted＝どの抽選にも出ない。残りの3点（坑道灯・落盤除けの胴・関守の鍵束）は段階3。
  //    数字は、出る深さの普通の基の最大以下（G13。src/item-check.ts）。強さは挙動の側に置く。
  { slot: "weapon", name: "崩し鶴嘴",   minDepth: 10, dmg: 2, granted: true, unique: "mw_pick", section: 1, from: "lord",
    lore: "坑を拓いた者たちの鶴嘴。岩を背にした相手ほど、よく砕く。" },
  { slot: "bag",    name: "行商の天秤", minDepth: 10, capacity: 3, granted: true, unique: "mw_scale", section: 1, from: "trade",
    lore: "正体の知れぬ品を片皿に載せると、なぜか釣り合う。" },
];
const TEMPLATE_BY_NAME = new Map(TEMPLATES.map((t) => [t.name, t]));
/** その区切りの主の名品の id（無ければ null）。 */
export function lordUniqueId(section: number): string | null {
  return TEMPLATES.find((t) => t.unique && t.from === "lord" && t.section === section)?.unique ?? null;
}
/** 主から受け取る名品か（受け取りの印 world.lordGifts の対象）。 */
export const isLordUnique = (id: string | null | undefined): boolean => !!id && TEMPLATES.some((t) => t.unique === id && t.from === "lord");

/** 図鑑（armory.ts の armoryPages）に出す名品の一覧。power は、鑑定済みの品の説明と同じ文。 */
export function uniqueCatalog(): { id: string; name: string; slot: ItemSlot; section: number | null; lore: string; power: string }[] {
  return TEMPLATES.filter((t) => t.unique).map((t) => ({ id: t.unique!, name: t.name, slot: t.slot, section: t.section ?? null, lore: t.lore ?? "", power: itemPower(fromTemplate(t)) }));
}

/** 秘宝（exclusive）の基名一覧（スロット別）。web の深層レアドロップ／大命褒賞が forgeItem で直接出す。 */
export function artifactBaseNames(slot?: ItemSlot): string[] {
  return TEMPLATES.filter((t) => t.exclusive && !t.granted && (!slot || t.slot === slot)).map((t) => t.name);
}

// ---------- 銘(affix)＝挙動 ----------
// 銘は数字を足さない（G1）。攻撃・軽減・持てる量は、基と強化だけで決まる。銘が持つ数は、蝕の銘の「装備中の深蝕」だけ。
// 表は名前・類・対象・出はじめ・重みまで。効き目の量と発動源は gear-effects.ts の表が持つ（キーは1対1。src/item-check.ts が照合する）。
// 重みは 恵 6・浄 3・蝕 2（docs/stage-2-items-design.md §9.3・§10 の案 A）。「不動の」は段階2では作らない（案 B）。
type AffixClass = "boon" | "corrupt" | "warding";
// 武器クラス（挙動が根本から違う三択＝剣／槍〔reach:2〕／薙刀〔sweep〕）。ボスの早期解禁ゲートと、銘の対象に使う。
export type WeaponClass = "melee" | "reach" | "sweep";
export interface Affix {
  key: string; name: string; klass: AffixClass; slots: ItemSlot[]; minDepth: number; weight: number;
  classes?: WeaponClass[]; // 武器の種類の限定（未設定＝どの武器にも付く）
  exposureAdd?: number;    // 蝕の銘＝品の深蝕の数字（exposurePerTurn）へ足す量。課すのは下り階段を降りるとき（設計書 §9.3）
}
const BOON = 6, WARD = 3, CORRUPT = 2;
export const AFFIXES: Affix[] = [
  // ── 武器 ──
  { key: "push",     name: "押しの",   klass: "boon",    slots: ["weapon"], minDepth: 1, weight: BOON },
  { key: "hunt",     name: "狩りの",   klass: "boon",    slots: ["weapon"], minDepth: 1, weight: BOON },
  { key: "grit",     name: "粘りの",   klass: "boon",    slots: ["weapon"], minDepth: 1, weight: BOON },
  { key: "flank",    name: "挟みの",   klass: "boon",    slots: ["weapon"], minDepth: 2, weight: BOON },
  { key: "firstcut", name: "初太刀の", klass: "boon",    slots: ["weapon"], minDepth: 3, weight: BOON },
  { key: "chase",    name: "追いの",   klass: "boon",    slots: ["weapon"], minDepth: 3, weight: BOON },
  { key: "riposte",  name: "返しの",   klass: "boon",    slots: ["weapon"], minDepth: 4, weight: BOON, classes: ["melee"] },          // 受け流しは剣の動作
  { key: "close",    name: "懐の",     klass: "boon",    slots: ["weapon"], minDepth: 4, weight: BOON, classes: ["reach", "sweep"] }, // 槍・薙刀の隣接
  { key: "quell",    name: "鎮めの",   klass: "boon",    slots: ["weapon"], minDepth: 4, weight: BOON },
  { key: "break",    name: "崩しの",   klass: "boon",    slots: ["weapon"], minDepth: 5, weight: BOON },
  { key: "lunge",    name: "踏みの",   klass: "boon",    slots: ["weapon"], minDepth: 5, weight: BOON, classes: ["melee"] },          // 踏み込みは剣の動作
  { key: "exorcise", name: "祓いの",   klass: "warding", slots: ["weapon"], minDepth: 5, weight: WARD },
  { key: "hungry",   name: "飢えた",   klass: "corrupt", slots: ["weapon"], minDepth: 6, weight: CORRUPT, exposureAdd: 0.02 },
  { key: "clear",    name: "澄みの",   klass: "warding", slots: ["weapon"], minDepth: 7, weight: WARD },
  { key: "cursing",  name: "呪詛の",   klass: "corrupt", slots: ["weapon"], minDepth: 8, weight: CORRUPT, exposureAdd: 0.025 },
  { key: "hellfire", name: "業火の",   klass: "corrupt", slots: ["weapon"], minDepth: 9, weight: CORRUPT, exposureAdd: 0.03 },
  // ── 防具 ──
  { key: "thorn",    name: "棘の",     klass: "boon",    slots: ["armor"],  minDepth: 1, weight: BOON },
  { key: "guard",    name: "受けの",   klass: "boon",    slots: ["armor"],  minDepth: 2, weight: BOON },
  { key: "nimble",   name: "身軽な",   klass: "boon",    slots: ["armor"],  minDepth: 3, weight: BOON },
  { key: "foresee",  name: "見切りの", klass: "boon",    slots: ["armor"],  minDepth: 4, weight: BOON },
  { key: "serene",   name: "静謐な",   klass: "warding", slots: ["armor"],  minDepth: 4, weight: WARD },
  { key: "consecr",  name: "聖別の",   klass: "warding", slots: ["armor"],  minDepth: 5, weight: WARD },
  { key: "devour",   name: "喰らう",   klass: "corrupt", slots: ["armor"],  minDepth: 8, weight: CORRUPT, exposureAdd: 0.03 },
];
const AFFIX_BY_KEY = new Map(AFFIXES.map((a) => [a.key, a]));
// 分解復元（itemByName）用＝名前の前方一致は「長い銘から」試す（銘が別の銘の前方部分でも誤爆しない）。
const AFFIXES_BY_LEN = [...AFFIXES].sort((a, b) => b.name.length - a.name.length);
/** 銘のキーから表の行を引く。知らないキーなら undefined（例外を出さない。G8）。 */
export const affixByKey = (key: string | null | undefined): Affix | undefined => (key ? AFFIX_BY_KEY.get(key) : undefined);

function weaponClass(t: Template): WeaponClass {
  return t.sweep ? "sweep" : t.reach && t.reach >= 2 ? "reach" : "melee";
}
/** その銘が、その基に付くか。遺物と鞄・秘宝（名品の枠に載る品）・渡すだけの基には付かない（G2）。 */
function affixFits(a: Affix, t: Template): boolean {
  if (t.exclusive || t.granted || !a.slots.includes(t.slot)) return false;
  return !a.classes || (t.slot === "weapon" && a.classes.includes(weaponClass(t)));
}

let n = 0;
const iid = () => `it_${(++n).toString(36)}`;
const round3 = (x: number) => Math.round(x * 1000) / 1000; // 深蝕の浮動小数ドリフト回避

/** 強化(+N)の基ステ加算（武器=dmg+N、防具=reduce+ceil(N/2)）。強化を持つのは武器と防具だけ（G2）。 */
const enchantable = (slot: ItemSlot) => slot === "weapon" || slot === "armor";
const enchantDmg = (slot: ItemSlot, n: number) => (slot === "weapon" ? n : 0);
const enchantReduce = (slot: ItemSlot, n: number) => (slot === "armor" ? Math.ceil(n / 2) : 0);

/** 本当の名前（銘＋基＋強化）。知らない銘のキーは、銘なしの名前になる（G8）。 */
function trueName(it: Pick<Item, "baseName" | "affix" | "enchant">): string {
  return `${affixByKey(it.affix)?.name ?? ""}${it.baseName}${it.enchant ? `+${it.enchant}` : ""}`;
}
/** 未鑑定の間の名前＝見えている部分だけ（G6）。銘つきは基と強化、名品は枠。 */
function hiddenName(it: Pick<Item, "slot" | "baseName" | "enchant" | "unique">): string {
  return it.unique ? `ただならぬ気配の${SLOT_LABEL[it.slot]}` : `何かを帯びた${it.baseName}${it.enchant ? `+${it.enchant}` : ""}`;
}

/** 基×銘×+N から Item を作る（値はここで最終値に焼く＝二重計算しない）。銘の数字は入らない（G1）。
 *  深蝕（exposurePerTurn）は、基（異物）と蝕の銘から決まる。 */
function fromTemplate(t: Template, affix: Affix | null = null, enchant = 0): Item {
  const enc = enchantable(t.slot) ? enchant : 0;
  const dmg = (t.dmg ?? 0) + enchantDmg(t.slot, enc);
  const reduce = (t.reduce ?? 0) + enchantReduce(t.slot, enc);
  const exp = round3((t.exposurePerTurn ?? 0) + (affix?.exposureAdd ?? 0));
  const item: Item = { id: iid(), slot: t.slot, name: "", baseName: t.name };
  if (dmg) item.dmg = dmg;
  if (reduce) item.reduce = reduce;
  if (t.relic) item.relic = t.relic;
  if (t.proc) item.proc = t.proc; // 発動効果は基テンプレ由来＝銘/+N と独立
  if (t.reach) item.reach = t.reach; // 射程（槍=2）も基テンプレ由来
  if (t.sweep) item.sweep = t.sweep; // 薙ぎ払い（薙刀）も基テンプレ由来
  if (t.capacity) item.capacity = t.capacity;
  if (exp) item.exposurePerTurn = exp;
  if (affix) item.affix = affix.key;
  if (t.unique) item.unique = t.unique; // 名品であることも基テンプレ由来
  if (enc) item.enchant = enc;
  item.name = trueName(item);
  return item;
}

/** 基(base)の一覧（名・スロット）。受理テスト（往復一致）や鋳造所量産の足場に使う。 */
export function baseList(): { name: string; slot: ItemSlot; minDepth: number; exclusive: boolean; granted: boolean; unique: string | null; section: number | null }[] {
  return TEMPLATES.map((t) => ({ name: t.name, slot: t.slot, minDepth: t.minDepth, exclusive: !!t.exclusive, granted: !!t.granted, unique: t.unique ?? null, section: t.section ?? null }));
}
/** その基に付けられる銘のキー（付かない基なら空）。 */
export function affixKeysFor(baseName: string): string[] {
  const t = TEMPLATE_BY_NAME.get(baseName);
  return t ? AFFIXES.filter((a) => affixFits(a, t)).map((a) => a.key) : [];
}

/** （基・銘・強化）から品を作るただ1つの関数（G7）。鑑定済みで返す。
 *  基が無い・知らない銘のキー・その基に付かない銘なら null。遺物と鞄の強化は 0 として扱う（G2）。 */
export function forgeItem(baseName: string, affixKey: string | null, enchant = 0): Item | null {
  const t = TEMPLATE_BY_NAME.get(baseName);
  if (!t) return null;
  let a: Affix | null = null;
  if (affixKey) {
    a = AFFIX_BY_KEY.get(affixKey) ?? null;
    if (!a || !affixFits(a, t)) return null;
  }
  return fromTemplate(t, a, Math.max(0, Math.floor(enchant)));
}

/** 名前から装備を復元（鑑定済み）。読むだけの判定（先代の武器の種類・鍛冶の話）と、段階2dで移す亡骸の品の経路が使う。
 *  合成名「銘＋基＋"+N"」を分解：末尾+Nを剥がし→基単独一致→だめなら既知の銘を長い順に前方一致で剥がす。
 *  テンプレに無い名（既定装備名）なら null（呼び出し側で形質化）。 */
export function itemByName(name: string): Item | null {
  let core = name, enchant = 0;
  const m = name.match(/\+(\d+)$/);
  if (m) { enchant = parseInt(m[1], 10); core = name.slice(0, name.length - m[0].length); }
  // (1) 銘なしで基に一致するか
  const t = TEMPLATE_BY_NAME.get(core);
  if (t) return fromTemplate(t, null, enchant);
  // (2) 銘を長い順に前方一致で剥がし、残りを基に照合
  for (const a of AFFIXES_BY_LEN) {
    if (!core.startsWith(a.name)) continue;
    const tt = TEMPLATE_BY_NAME.get(core.slice(a.name.length));
    if (tt && affixFits(a, tt)) return fromTemplate(tt, a, enchant);
  }
  return null;
}

/** 旧セーブ移行：保存された武器 Item に reach/sweep（武器クラスのフラグ）が欠けていれば baseName（無ければ name）から再導出して補完。
 *  冪等（既にどちらか設定済みなら触らない）・武器以外は no-op。 */
export function backfillWeaponClass(it: Item): void {
  if (it.slot !== "weapon" || it.reach !== undefined || it.sweep !== undefined) return;
  const t = it.baseName ? TEMPLATE_BY_NAME.get(it.baseName) : undefined;
  const src: { reach?: number; sweep?: boolean } | null = t ?? (it.name ? itemByName(it.name) : null); // baseName で引けなければ name から復元を試みる（超旧 Item）
  if (!src) return;
  if (src.reach) it.reach = src.reach;
  if (src.sweep) it.sweep = src.sweep;
}

/** 強化(+N)を1段上げた新 Item を返す（武具屋の打ち直し）。武器/防具のみ意味を持つ。
 *  名品であること・来歴・刻銘の印を保つ（G7）。基か銘が表に無い品は打ち直せない（null。数字を勝手に作り直さない＝G8）。 */
export function enchantUp(it: Item): Item | null {
  if (!it.baseName || !enchantable(it.slot)) return null;
  const up = forgeItem(it.baseName, it.affix ?? null, (it.enchant ?? 0) + 1);
  if (!up) return null;
  if (it.unique) up.unique = it.unique;
  if (it.engraved) up.engraved = true;
  if (it.history) up.history = it.history.map((h) => ({ ...h }));
  return up;
}

// ---------- 鑑定（docs/stage-2-items-design.md §4.1・§9.2） ----------
/** 装備できるか。未鑑定の品は装備できない（G5）。 */
const ENGRAVE_BY_SECTION: Record<number, string> = { 1: "push" }; // 主を討った武器に刻む銘（§10 の案 J）。第2区切り以降は段階4まで刻まない
/** 刻銘（G18）：銘なし・名品でない武器に、その区切りの銘を刻む。刻めなければ、何も変えずに false。
 *  できあがる品は、同じ銘つきで forgeItem した品と、刻銘の印のほかは同じ。 */
export function engrave(it: Item, section: number): boolean {
  const key = ENGRAVE_BY_SECTION[section];
  if (!key || it.slot !== "weapon" || it.affix || it.unique || it.unidentified) return false;
  const cut = forgeItem(it.baseName ?? "", key, it.enchant ?? 0);
  if (!cut) return false;
  it.affix = cut.affix; it.name = cut.name; it.engraved = true;
  if (cut.exposurePerTurn) it.exposurePerTurn = cut.exposurePerTurn;
  return true;
}

/** 来歴を文にする（1行＝1件）。未鑑定の品では出さない（正体の手がかりになる。G6）。数字と挙動には使わない（G16）。 */
export function historyLines(it: Item): string[] {
  if (it.unidentified) return [];
  return (it.history ?? []).map((h) => {
    const lord = `深度${h.section * 10}の主${h.host ? `（${h.host}の成れの果て）` : ""}`;
    return h.kind === "born" ? `第${h.gen}代${h.bearer}、${lord}の跡から得た` : `第${h.gen}代${h.bearer}、${lord}を討つ`;
  });
}

export const canEquip = (it: Item): boolean => !it.unidentified;

/** 未鑑定にする（作るときだけ）。隠すものが無い品（銘が無く名品でもない）は、鑑定済みのまま返す（G4）。 */
function conceal(it: Item): Item {
  if (!it.affix && !it.unique) return it;
  it.unidentified = true;
  it.name = hiddenName(it);
  return it;
}
/** 名品を、未鑑定で作る（宝箱と主の秘宝・主の名品）。名品でない基なら null。強化は隠れる（枠しか見えない）。 */
export function forgeUnidentifiedUnique(id: string, enchant = 0): Item | null {
  const t = TEMPLATES.find((x) => x.unique === id);
  return t ? conceal(fromTemplate(t, null, enchant)) : null;
}
/** 鑑定済みにし、伏せていた name を本当の名前へ戻す。未鑑定の旗を下ろすのは、ここだけ。鑑定したなら true。 */
export function identify(it: Item): boolean {
  if (!it.unidentified) return false;
  delete it.unidentified;
  it.name = trueName(it);
  return true;
}
/** 見えている部分だけの品（G6）。鑑定済みならその品そのもの。銘つきは、同じ基・同じ強化の銘なしの品。名品は枠だけ。
 *  隠れた部分（どの銘か・どの名品か）だけが違う2つの品は、ここから先の名前・説明・売値が同じになる。 */
function visiblePart(it: Item): Item {
  if (!it.unidentified) return it;
  if (it.unique) return { id: it.id, slot: it.slot, name: it.name, baseName: "", unidentified: true };
  const twin = forgeItem(it.baseName, null, it.enchant ?? 0);
  if (twin) return { ...twin, id: it.id, name: it.name, unidentified: true };
  const { affix: _a, exposurePerTurn: _x, ...rest } = it; // 知らない基（G8）＝保存された数字のまま、銘と深蝕だけを伏せる
  return rest;
}

// ---------- 抽選（docs/stage-2-items-design.md §9.1） ----------
export const AFFIX_CHANCE = 0.5;          // 落ちる武器・防具が銘つきになる率
export const AFFIX_CHANCE_BOSS = 0.7;     // 主・関所・中ボス・街の防衛戦
export const AFFIX_ENCHANT_CHANCE = 0.25; // 銘つきに、強化も付く率（銘なしは必ず強化が付く）

/** その基に付く銘を、深度で絞って重みで1つ引く。候補が無ければ null。 */
function rollAffix(t: Template, depth: number, rng: Rng): Affix | null {
  const pool = AFFIXES.filter((a) => a.minDepth <= depth && affixFits(a, t));
  if (!pool.length) return null;
  const total = pool.reduce((s, a) => s + a.weight, 0);
  let r = rng.next() * total;
  for (const a of pool) { r -= a.weight; if (r <= 0) return a; }
  return pool[pool.length - 1];
}
/** 強化の大きさ（現行の式のまま）。深度12未満の通常の抽選は +1、主・関所・中ボスは +1〜+2。 */
const enchantSize = (depth: number, rng: Rng, boss: boolean) => 1 + rng.int(1 + Math.floor(depth / 12) + (boss ? 1 : 0));

/** 基から、落ちる品を作る。武器と防具は必ず銘か強化を持つ（G3）。遺物と鞄は基そのもの（G2）。銘つきは未鑑定（G4）。 */
function rollGear(t: Template, depth: number, rng: Rng, opts: { boss?: boolean; affixed?: boolean }): Item {
  if (!enchantable(t.slot) || t.exclusive || t.granted) return fromTemplate(t);
  const want = opts.affixed || rng.next() < (opts.boss ? AFFIX_CHANCE_BOSS : AFFIX_CHANCE);
  const affix = want ? rollAffix(t, depth, rng) : null;
  const enchant = !affix || rng.next() < AFFIX_ENCHANT_CHANCE ? enchantSize(depth, rng, !!opts.boss) : 0;
  return conceal(fromTemplate(t, affix, enchant));
}

// 基抽選の深度加重（H&S＝深いほど上位基が出やすい／浅い基もゼロにはせず変異は残す）。
// minDepth が現在深度に近い基ほど重い。0=従来の均等、大きいほど深度相応へ尖る（テストプレイ調整候補）。
const BASE_DEPTH_FALLOFF = 0.2;
/** 解禁済み候補 src から、minDepth が現在深度に近い基ほど重く1つ引く（乱数は next() 1回＝均等版と同数）。 */
function pickBaseByDepth(src: Template[], depth: number, rng: Rng): Template {
  let total = 0;
  const w: number[] = new Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const x = 1 / (1 + Math.max(0, depth - src[i].minDepth) * BASE_DEPTH_FALLOFF);
    w[i] = x; total += x;
  }
  let r = rng.next() * total;
  for (let i = 0; i < src.length; i++) { r -= w[i]; if (r <= 0) return src[i]; }
  return src[src.length - 1];
}

/** その深度で通常ドロップから手に入りうる武器クラスの集合（＝プレイヤーが既に扱える可能性のあるクラス）。 */
function openWeaponClasses(depth: number): Set<WeaponClass> {
  const s = new Set<WeaponClass>();
  for (const t of TEMPLATES) if (!t.exclusive && !t.granted && t.slot === "weapon" && t.minDepth <= depth) s.add(weaponClass(t));
  return s;
}

/** 各武器クラスの「入口の深度」＝そのクラスで最も浅い基の minDepth。受理ゲート（item-check）が解禁境界を突合するための表。 */
export function weaponClassEntryDepth(): Record<WeaponClass, number> {
  const e: Record<WeaponClass, number> = { melee: Infinity, reach: Infinity, sweep: Infinity };
  for (const t of TEMPLATES) {
    if (t.exclusive || t.granted || t.slot !== "weapon") continue;
    const k = weaponClass(t);
    if (t.minDepth < e[k]) e[k] = t.minDepth;
  }
  return e;
}
/** Item から武器クラスを読む（テスト・照合用。基テンプレ由来の reach/sweep で決まる）。 */
export function itemWeaponClass(it: Item): WeaponClass | null {
  if (it.slot !== "weapon") return null;
  return it.sweep ? "sweep" : it.reach && it.reach >= 2 ? "reach" : "melee";
}

/** その深度・経路で抽選候補になる基テンプレ（＝ドロップ表）。rollItem と golden/検査が同じ1本を使う。
 *  ボスの早期解禁（depth+5）は「同じ武器クラスの上位品を少し早く見せる」装置であって、「まだ扱えない武器クラスの
 *  扉を開ける」装置ではない（v0.175.0）。＝そのクラスが depth で未解禁なら、その武器には +5 を適用しない。 */
function dropTemplates(depth: number, boss: boolean): Template[] {
  const open = boss ? openWeaponClasses(depth) : null;
  return TEMPLATES.filter((t) => { // 秘宝と渡すだけの基は通常ドロップに出さない
    if (t.exclusive || t.granted) return false;
    const bonus = boss && (t.slot !== "weapon" || open!.has(weaponClass(t))) ? 5 : 0;
    return t.minDepth <= depth + bonus;
  });
}
/** ドロップ表の基名（golden 指紋・検査用）。抽選を回さずに表そのものを突合できる＝Swift 移植の照合面。 */
export function dropTableNames(depth: number, opts: { boss?: boolean } = {}): string[] {
  return dropTemplates(depth, !!opts.boss).map((t) => t.name);
}

/** 深度に応じた装備を1つ抽選（銘・+N 込み）。基の選び方とドロップ表は段階1のまま。ボスは上位寄り。
 *  affixed＝奇物堂の棚。武器と防具だけから引き、必ず銘つき（＝未鑑定）で返す。 */
export function rollItem(depth: number, rng: Rng, opts: { boss?: boolean; affixed?: boolean } = {}): Item {
  let avail = dropTemplates(depth, !!opts.boss);
  if (opts.affixed) avail = avail.filter((t) => enchantable(t.slot));
  const src = avail.length ? avail : [TEMPLATES[0]];
  let t: Template;
  if (opts.boss) {
    const sorted = [...src].sort((a, b) => b.minDepth - a.minDepth);
    t = sorted[rng.int(Math.min(3, sorted.length))]; // 上位3種から
  } else {
    t = pickBaseByDepth(src, depth, rng); // 深度加重（深いほど上位基が出やすい）
  }
  return rollGear(t, depth, rng, opts);
}

/** 指定スロットの基を1つ抽選（武具屋＝武器担当/防具担当の品揃え用。必ずそのスロットが並ぶ）。
 *  武具屋は無銘・無強化の基だけを売る（§10 の案 H）＝鑑定済み。深度に合う候補が無ければ、そのスロットの最も浅い基。 */
export function rollItemOfSlot(depth: number, rng: Rng, slot: ItemSlot): Item {
  const ofSlot = TEMPLATES.filter((t) => t.slot === slot && !t.exclusive && !t.granted); // 秘宝は店頭に並べない
  const avail = ofSlot.filter((t) => t.minDepth <= depth);
  const src = avail.length ? avail : [[...ofSlot].sort((a, b) => a.minDepth - b.minDepth)[0]];
  return fromTemplate(pickBaseByDepth(src, depth, rng), null, 0); // 深度加重（深い街ほど上位基が並ぶ）
}

export const SLOT_LABEL: Record<ItemSlot, string> = { weapon: "武器", armor: "防具", relic: "遺物", bag: "鞄" };

// 消耗品（4-10G／持ち物システム Phase1）。装備とは別系統＝持ち物に入り、使うと消える。
// 効果：exposure＝深蝕を退ける（持続するので街でも有効）／healFrac＝最大HPの割合を回復（潜行中専用）。
export interface ConsumableDef {
  key: string; name: string; desc: string; price: number;
  minLevel?: number; // この等級未満では店頭に並ばない（深部向け上位品を序盤の棚に出さない）
  // 効果（web の applyConsumable が解釈）。exposure/healFrac＝街でも使える基本品。
  // curePoison/atkBuff/armBuff/haste/throw＝戦術系（潜行中限定）。identify＝持ち物の未鑑定を1つ見極める。
  use: {
    exposure?: number; healFrac?: number;
    curePoison?: boolean;  // 巡る毒（敵 venom）を中和（poisonTurns→0）
    atkBuff?: number;      // 近接強化を n 手（深蝕ゼロ＝術の clean 版・量は ATTACK_BUFF）
    armBuff?: number;      // 被ダメ軽減を n 手（量は ARMOR_BUFF）
    haste?: number;        // 疾走を n 手（離脱に）
    identify?: boolean;    // 手持ちの未鑑定の装備を1つ鑑定（1本で1品。§10 の案 G）
    // 投擲壺（v0.133.0）：手動照準で離れたマス（射程 THROW_RANGE）へ投げ、着弾3×3にAoE＋地形ハザードを残す。
    // 深蝕ゼロ＝術の業火床/凍霧（深蝕コスト）との住み分け＝「清いが有限」。web の throwConsumable/resolveThrow が解釈。
    throw?: {
      kind: "fire" | "venom" | "frost"; // 敷くハザード種＝業火床／毒の沼／凍霧
      dmg?: number;      // fire＝着弾の敵（＋巻き込まれたプレイヤー）への即ダメージ
      turns: number;     // 残す地形ハザードの寿命（手数）
      slow?: number;     // frost＝着弾の敵を鈍らせる手数
      poison?: boolean;  // venom＝着弾の敵に毒を回す（VENOM_TURNS・venomDmgAt）
    };
  };
}
export const CONSUMABLES: ConsumableDef[] = [
  { key: "soothe", name: "鎮静の薬",   desc: "深蝕を 0.6 退ける（携行できる薬師）", price: 16, use: { exposure: -0.6 } },
  { key: "salve",  name: "治癒の膏薬", desc: "最大HPの半分を癒す（潜行中に）",     price: 12, use: { healFrac: 0.5 } },
  // 上位品（深部向け・監査B5）：深層は深蝕が 2〜3+ まで嵩み最大HPも大きい。固定 0.6/半分では薄い。
  { key: "salve2",  name: "治癒の秘薬", desc: "最大HPの9割を癒す（潜行中に）",   price: 30, minLevel: 14, use: { healFrac: 0.9 } },
  { key: "soothe2", name: "鎮静の劑",   desc: "深蝕を 1.4 退ける（濃い薬）",     price: 44, minLevel: 16, use: { exposure: -1.4 } },
  { key: "soothe3", name: "浄化の聖水", desc: "深蝕を 2.6 退ける（祓いの聖水）", price: 96, minLevel: 30, use: { exposure: -2.6 } },
  // 戦術系（拡充・PR1）：NetHack 系譜の「アイテム使用の層」を厚く＝回復/除去の2系統だけだった穴を埋める。
  // すべて深蝕ゼロ＝術（深蝕コスト）に対する「清いが有限」の対。潜行中限定（街では空振り＝使用ガード）。
  { key: "antidote", name: "解毒の丸薬", desc: "巡る毒を中和する（潜行中）",                price: 14, minLevel: 6,  use: { curePoison: true } },
  { key: "idscroll", name: "鑑定の巻物", desc: "手持ちの未鑑定の品を1つ見極める（潜行中も使える）",      price: 24, use: { identify: true } },
  { key: "firebomb", name: "火炎瓶",     desc: "離れたマスへ投げ、着弾を炎で焼き業火床を残す（投擲・潜行中）",   price: 28, minLevel: 8,  use: { throw: { kind: "fire", dmg: 8, turns: 4 } } },
  { key: "fury",     name: "戦狂いの薬", desc: "数手のあいだ近接が冴える（潜行中）",        price: 36, minLevel: 12, use: { atkBuff: 5 } },
  { key: "aegis",    name: "守魂の薬",   desc: "数手のあいだ受ける傷が和らぐ（潜行中）",    price: 36, minLevel: 12, use: { armBuff: 5 } },
  { key: "swift",    name: "疾風の薬",   desc: "数手のあいだ駆け抜ける（離脱に・潜行中）",  price: 44, minLevel: 16, use: { haste: 3 } },
  { key: "venomjar", name: "毒の壺",     desc: "投げて着弾の敵に毒を回し、毒の沼を残す（投擲・潜行中）",       price: 34, minLevel: 12, use: { throw: { kind: "venom", poison: true, turns: 5 } } },
  { key: "frostjar", name: "凍てつく壺", desc: "投げて着弾の敵を凍てつかせ、凍霧を残す（投擲・潜行中）",       price: 40, minLevel: 16, use: { throw: { kind: "frost", slow: 4, turns: 5 } } },
  { key: "firebomb2",name: "業火の壺",   desc: "離れたマスへ投げ、着弾を業火で焼き尽くし業火床を残す（投擲・潜行中）", price: 72, minLevel: 28, use: { throw: { kind: "fire", dmg: 16, turns: 4 } } },
];
export const consumableByKey = (key: string): ConsumableDef | undefined => CONSUMABLES.find((c) => c.key === key);

/** 遺物の効果説明（全 RelicKind を網羅＝新 kind 追加時はここも更新）。 */
const RELIC_DESC: Record<NonNullable<Item["relic"]>, string> = {
  calm: "深蝕レート減", reason: "理＋1", greed: "撃破XP増", might: "近接＋1",
  vigor: "最大HP＋6", ward: "被ダメ−1", fortune: "拾う金貨増", mending: "潜行中ゆっくり回復",
  thorns: "被弾を反射", siphon: "近接で吸命", clarity: "毒・侵蝕を半減", potency: "術ダメージ増", revenant: "一度だけ致死を耐える",
  // 秘宝（2026-07-03）
  spellcrown: "術ダメージ大幅増＋術の深蝕コスト減", blink: "致死で安全地帯へ転移（潜行1回）",
  timeslip: "被弾を低確率で完全回避", farsight: "進入時に地図と宝箱/化石を開示", goldvein: "拾う金貨を大幅増",
};

/** 発動効果の説明（武器 PR4／防具 2026-07-01）。 */
const PROC_DESC: Record<NonNullable<Item["proc"]>, string> = {
  cleave: "薙ぎ（隣接の敵にも余波）", stun: "当て止め", rend: "裂傷（継続ダメ）", sap: "敵の攻撃を弱める",
  block: "受け（被害を軽減）", barbs: "棘（被弾を反射）", cleanse: "清め（被弾で深蝕減）", daunt: "威圧（敵を恐慌）", stagger: "怯み（敵を鈍化）",
  // 秘宝（2026-07-03）
  arc: "雷撃（別の敵へ連鎖・遠距離）", blast: "炎の範囲（半径2）", pierce: "貫通（直線の奥も打つ）", freeze: "凍結（範囲を無力化）", drain: "吸命（与ダメを回復）",
  reflectall: "反射結界（近接も遠距離も返す）", negate: "無効化（確率で一撃を0に）", hasten: "疾風（進入時ヘイスト）", adapt: "深淵順応（深蝕を大幅軽減）", purge: "浄化（被弾で深蝕を強く祓う）",
};
/** 効果の説明（鑑定済み前提）。銘つきの品は銘の、名品は名品の挙動の一行を足す（未鑑定の品は visiblePart が銘を伏せるので、ここへは銘が来ない。G6）。 */
export function itemPower(it: Item): string {
  let s: string;
  if (it.slot === "weapon") s = `攻＋${it.dmg ?? 0}${it.reach && it.reach >= 2 ? "・十字2マス貫通（斜め・踏み込み不可）" : ""}${it.sweep ? "・薙ぎ払い（2マス先の横3マスを薙ぐ・十字4方向・隣接は死角）" : ""}${it.proc ? `・${PROC_DESC[it.proc] ?? "発動効果"}` : ""}`;
  else if (it.slot === "armor") s = `被ダメ−${it.reduce ?? 0}${it.proc ? `・${PROC_DESC[it.proc] ?? "発動効果"}` : ""}`;
  else if (it.slot === "bag") s = `持てる量＋${it.capacity ?? 0}`;
  else s = (it.relic && RELIC_DESC[it.relic]) || "遺物";
  const ad = affixDesc(it.affix);
  if (ad) s += `・${ad}`;
  const ud = uniqueDesc(it.unique);
  if (ud) s += `・${ud}`;
  if (it.exposurePerTurn) s += it.exposurePerTurn > 0 ? "・装備中わずかに深蝕＋" : "・装備中わずかに深蝕−";
  return s;
}

// ---------- 見えている部分だけから出す、名前・説明・売値・鑑定料（G6） ----------
// 未鑑定の品を文字や数にする箇所は、必ずこの4つを通す。品の dmg・affix・exposurePerTurn を直接読まない。

/** 一覧表示用ラベル。未鑑定の銘つきは「何かを帯びた長剣+1（攻＋3・未鑑定）」、名品は「ただならぬ気配の武器（未鑑定）」。 */
export function visibleLabel(it: Item): string {
  if (!it.unidentified) return `${it.name}（${itemPower(it)}）`;
  return it.unique ? `${it.name}（未鑑定）` : `${it.name}（${itemPower(visiblePart(it))}・未鑑定）`;
}
/** 説明だけ（名前を別に出す画面用）。 */
export function visiblePower(it: Item): string {
  if (!it.unidentified) return itemPower(it);
  return it.unique ? "正体不明――鑑定するまで身につけられない" : `${itemPower(visiblePart(it))}・未鑑定――鑑定するまで身につけられない`;
}
/** 要約表示用の短いラベル（名前と強化まで）。性能は詳細画面（装備・持ち物）で読む。 */
export function visibleShort(it: Item): string {
  return it.unidentified ? `${it.name}（未鑑定）` : it.name;
}

/** 金貨での価値（4-10G 経済）。売却額＝この値。購入は店側で割増する。
 *  dmg/reduce は強化込みの最終値なので、ここで再計算してはならない（二重計算防止）。
 *  未鑑定の品は、見えている部分だけから決める（銘つき＝基と強化／名品＝枠。G6）。
 *  そのうえで買い叩かれる（UNIDENTIFIED_VALUE_MUL）＝奇物堂で買ってすぐ売っても得をしない。 */
export function visibleValue(it: Item): number {
  const v = visiblePart(it);
  let g: number;
  if (v.slot === "weapon") g = 6 + (v.dmg ?? 0) * 8;
  else if (v.slot === "armor") g = 6 + (v.reduce ?? 0) * 8;
  else if (v.slot === "bag") g = 8 + (v.capacity ?? 0) * 4; // 鞄
  else g = 14; // 遺物
  if (v.exposurePerTurn) g += v.exposurePerTurn > 0 ? 10 : 8; // 蝕=世界唯一の輸出品／浄=希少な守り＝ともに高値
  if (v.affix) g += 6;                                         // 鑑定済みの銘入りはプレミアム（未鑑定では銘が見えないので乗らない）
  if (it.unidentified) g = Math.round(g * UNIDENTIFIED_VALUE_MUL); // 正体の知れぬ品は買い叩かれる（同じ見え方なら同じ額）
  return g;
}

/** 未鑑定の品の評価の倍率。見えている部分の評価に掛ける。 */
export const UNIDENTIFIED_VALUE_MUL = 0.7;
/** 装備の売値の倍率（武具屋＝確実・高値／迷宮の行商人＝便利・安値）。 */
export const SMITH_SELL_MUL = 0.6, MERCHANT_SELL_MUL = 0.45;
/** 装備の売値。 */
export function sellPrice(it: Item, mul: number): number { return Math.max(1, Math.round(visibleValue(it) * mul)); }
/** 奇物堂の棚の段階と値段。値段は一律＝どの銘かを値段から読ませない。
 *  棚のどの品も、買ってすぐ売った額（鑑定してから売った額も）が、払った額を超えない（src/item-check.ts）。 */
export function oddmentsTier(level: number): number { return Math.max(4, level + 1); }
export function oddmentsPrice(tier: number): number { return 14 + tier * 3; }

export const APPRAISE_FEE_AFFIX = 12;  // 奇物堂の鑑定料：銘つき（§10 の案 G）
export const APPRAISE_FEE_UNIQUE = 30; // 同：名品
/** 奇物堂の鑑定料。見えている部分（銘つきか名品か）だけで決まる定額（G6）。鑑定済みなら 0。 */
export function appraisalFee(it: Item): number {
  return !it.unidentified ? 0 : it.unique ? APPRAISE_FEE_UNIQUE : APPRAISE_FEE_AFFIX;
}

/** golden の指紋用：名品の表（id・基の名前・枠・数字・強化の付く前の深蝕・区切り・入手先）。 */
export function uniqueTableRows(): string[] {
  return TEMPLATES.filter((t) => t.unique).map((t) => [t.unique, t.name, t.slot, t.minDepth, t.dmg ?? 0, t.reduce ?? 0, t.capacity ?? 0, t.relic ?? "", t.proc ?? "", t.reach ?? 0, t.sweep ? 1 : 0,
    Math.round((t.exposurePerTurn ?? 0) * 1000), t.exclusive ? 1 : 0, t.section ?? 0, t.from ?? ""].join("|"));
}
/** golden の指紋用：銘の表（キー・類・対象・出はじめ・重み・深蝕）。 */
export function affixTableRows(): string[] {
  return AFFIXES.map((a) => [a.key, a.name, a.klass, a.slots.join("+"), (a.classes ?? []).join("+"), a.minDepth, a.weight, Math.round((a.exposureAdd ?? 0) * 1000)].join("|"));
}
