// 銘の挙動（docs/stage-2-items-design.md §9.3・§9.3.1。不変条件 G10〜G12）。DOM に触らない。
//   銘の効き目の量と、どの発動源で効くかは、この1つの表（AFFIX_EFFECTS）から出る。
//   画面側（web/main.ts）は「いま起きた発動源」を名前で渡して量を受け取るだけで、量の定数も、どの発動源で効くかの判定も持たない（G10）。
//   銘が効くのは、潜行中に、その品を装備している間だけ（G11）。荷物・保管庫の品は gearMods に入らない。街の防衛戦では何も効かない。
//   蝕の銘の「装備中の深蝕」だけは、品の数字（exposurePerTurn）として items.ts の銘の表にある（G1 の注記）。ここには置かない。
import type { Item, ItemSlot } from "./types.ts";

/** 場面。銘が効くのは dive（潜行）だけ。raid＝街の防衛戦、town＝街。 */
export type GearScene = "dive" | "raid" | "town";

/** 発動源（§9.3.1）。画面側は、起きたことをこの名前で渡す。 */
export const GEAR_TRIGGERS = [
  "melee_hit",     // 近接が当たった（自分の近接3本＝剣・槍・薙刀の、狙った1体）
  "melee_crit",    // 近接が会心だった（反撃の好機・初太刀・踏み込みのあとの近接）
  "melee_kill",    // 近接で倒した（会心の押し出しの壁の傷・近接の余波を含む）
  "parry",         // 受け流しが成功した（剣の構えで、隣接の通常の近接を受けた）
  "dodge",         // 見切った（潜行中に、敵の近接が空振りした）
  "melee_hurt",    // 近接の傷を受けた（隣接の敵の攻撃で体力が減った）
  "hurt",          // 傷を受けた（近接・遠隔で体力が減った）
  "lunge_through", // 踏み込みで貫いた（剣の踏み込みが敵を貫いて抜けた）
  "passive",       // 常時（潜行中に装備している間）
] as const;
export type GearTrigger = (typeof GEAR_TRIGGERS)[number];

/** 効き目の量。効かない項目は入らない（「なし」は空の記録）。名前は銘ごとに分ける＝取り違えると型と検査で分かる。 */
export interface AffixAmounts {
  // ── 近接が当たった ──
  huntMul?: number;        // 狩りの：敵の体力が huntBelow 以下のときの近接の倍率
  huntBelow?: number;
  gritMul?: number;        // 粘りの：自分の体力が gritBelow 以下のときの近接の倍率
  gritBelow?: number;
  flankMul?: number;       // 挟みの：挟撃の倍率（素の挟撃の倍率と差し替える）
  lordMul?: number;        // 鎮めの：主と関所の個体への近接の倍率
  freshCrit?: boolean;     // 初太刀の：無傷の敵への近接が会心になる
  weakTurns?: number;      // 呪詛の：当てた敵の攻撃を弱める手数
  wallMul?: number;        // 名品「崩し鶴嘴」：上下左右のどれかが壁の敵への近接の倍率
  // ── 近接が会心だった ──
  pushCells?: number;      // 押しの：会心の押し出しのマス数
  staggerTurns?: number;   // 崩しの：会心が当たった敵が動けない手数
  splashFrac?: number;     // 業火の：隣り合う他の敵へ、与えた傷のこの割合
  // ── 近接で倒した ──
  chaseStep?: boolean;     // 追いの：敵が動く前に1歩だけ動ける
  killHealFrac?: number;   // 飢えた：体力が最大値のこの割合だけ戻る
  killCleanse?: number;    // 祓いの：深蝕がこの量だけ引く
  // ── 受け流しが成功した ──
  riposteMul?: number;     // 返しの：その敵へ返す素の近接の倍率
  parryDiv?: number;       // 受けの：受け流しで受ける傷を割る数（素は2）
  // ── 見切った ──
  dodgeWindow?: number;    // 見切りの：見切りで作った反撃の好機の長さ（素は2手）
  // ── 近接の傷を受けた ──
  thornFrac?: number;      // 棘の：殴ってきた敵へ返す、受けた傷の割合
  leechFrac?: number;      // 喰らう：殴ってきた敵へ与え、同じだけ体力が戻る、受けた傷の割合
  // ── 傷を受けた ──
  hurtCleanse?: number;    // 聖別の：深蝕がこの量だけ引く
  nimbleFree?: boolean;    // 身軽な：次の自分の手番、1歩だけただで動ける
  nimbleRest?: number; // 身軽な：一度効いたあと、効かない手数
  // ── 踏み込みで貫いた ──
  lungeCritFor?: number;   // 踏みの：このあと何手以内の近接が会心になるか
  // ── 常時 ──
  closeSpearMul?: number;    // 懐の（槍）：隣接の威力の倍率（素は半分）
  closeSweepMul?: number;    // 懐の（薙刀）：隣接の敵1体を斬るときの威力の倍率（素は斬れない）
  exposureMul?: number;    // 静謐な：深蝕の溜まりの倍率
  spellCostMul?: number;   // 澄みの：術の深蝕の代償の倍率
}
export type AffixAmountName = keyof AffixAmounts;
/** 量の名前の一覧。画面側に同じ名前の定数が無いこと・量を読む箇所が決まった所だけであることを、tools/drop-budget.ts がこの一覧で照合する（G10）。
 *  名前は、画面側の状態の名前（counterTurns・nimbleStep・lungeCritTurns）とも、この下の関数の名前とも重ねない。 */
export const AFFIX_AMOUNT_NAMES = [
  "huntMul", "huntBelow", "gritMul", "gritBelow", "flankMul", "lordMul", "freshCrit", "weakTurns", "wallMul",
  "pushCells", "staggerTurns", "splashFrac",
  "chaseStep", "killHealFrac", "killCleanse",
  "riposteMul", "parryDiv",
  "dodgeWindow",
  "thornFrac", "leechFrac",
  "hurtCleanse", "nimbleFree", "nimbleRest",
  "lungeCritFor",
  "closeSpearMul", "closeSweepMul", "exposureMul", "spellCostMul",
] as const satisfies readonly AffixAmountName[];

interface AffixRow {
  slot: "weapon" | "armor";                             // 効く枠。武器の銘は武器の枠でだけ、防具の銘は防具の枠でだけ効く
  desc: string;                                         // 品の説明に出す一行
  on: Partial<Record<GearTrigger, AffixAmounts>>;       // 発動源ごとの量。書いていない発動源では効かない（G12）
}

/** 銘ごとの発動源と量（§9.3 の表・§10 の案 A）。「不動の」は段階2では作らない（案 B）。 */
const AFFIX_EFFECTS: ReadonlyMap<string, AffixRow> = new Map<string, AffixRow>([
  // ── 武器 ──
  ["push",     { slot: "weapon", desc: "会心の押し出しが2マスになる",           on: { melee_crit: { pushCells: 2 } } }],
  ["hunt",     { slot: "weapon", desc: "体力が半分以下の敵に強い",              on: { melee_hit: { huntMul: 1.25, huntBelow: 0.5 } } }],
  ["grit",     { slot: "weapon", desc: "自分の体力が半分以下のとき強い",        on: { melee_hit: { gritMul: 1.25, gritBelow: 0.5 } } }],
  ["flank",    { slot: "weapon", desc: "挟撃が強まる",                          on: { melee_hit: { flankMul: 1.35 } } }],
  ["firstcut", { slot: "weapon", desc: "無傷の敵への近接が会心になる",          on: { melee_hit: { freshCrit: true } } }],
  ["chase",    { slot: "weapon", desc: "倒した手番、敵が動く前に1歩動ける",     on: { melee_kill: { chaseStep: true } } }],
  ["riposte",  { slot: "weapon", desc: "受け流すと、その敵へ一撃を返す",        on: { parry: { riposteMul: 1 } } }],
  ["close",    { slot: "weapon", desc: "懐（隣接）の敵にも刃が届く",            on: { passive: { closeSpearMul: 0.75, closeSweepMul: 0.5 } } }],
  ["quell",    { slot: "weapon", desc: "主と関守に強い",                        on: { melee_hit: { lordMul: 1.25 } } }],
  ["break",    { slot: "weapon", desc: "会心が当たった敵は、次の1手動けない",   on: { melee_crit: { staggerTurns: 1 } } }],
  ["lunge",    { slot: "weapon", desc: "貫き抜けたあとの近接が会心になる",      on: { lunge_through: { lungeCritFor: 2 } } }],
  ["exorcise", { slot: "weapon", desc: "敵を倒すと深蝕がわずかに引く",          on: { melee_kill: { killCleanse: 0.01 } } }],
  ["hungry",   { slot: "weapon", desc: "敵を倒すと体力が戻る",                  on: { melee_kill: { killHealFrac: 0.04 } } }],
  ["clear",    { slot: "weapon", desc: "術の深蝕の代償が軽くなる",              on: { passive: { spellCostMul: 0.9 } } }],
  ["cursing",  { slot: "weapon", desc: "当てた敵の攻撃を弱める",                on: { melee_hit: { weakTurns: 3 } } }],
  ["hellfire", { slot: "weapon", desc: "会心が、隣り合う敵も焼く",              on: { melee_crit: { splashFrac: 0.5 } } }],
  // ── 防具 ──
  ["thorn",    { slot: "armor",  desc: "殴ってきた敵へ傷を返す",                on: { melee_hurt: { thornFrac: 0.4 } } }],
  ["guard",    { slot: "armor",  desc: "受け流しで受ける傷がさらに軽い",        on: { parry: { parryDiv: 3 } } }],
  ["nimble",   { slot: "armor",  desc: "傷を受けた次の手番、1歩だけ先に動ける", on: { hurt: { nimbleFree: true, nimbleRest: 4 } } }],
  ["foresee",  { slot: "armor",  desc: "見切りで作った反撃の好機が長く続く",    on: { dodge: { dodgeWindow: 3 } } }],
  ["serene",   { slot: "armor",  desc: "深蝕が溜まりにくい",                    on: { passive: { exposureMul: 0.9 } } }],
  ["consecr",  { slot: "armor",  desc: "傷を受けるたび深蝕が引く",              on: { hurt: { hurtCleanse: 0.06 } } }],
  ["devour",   { slot: "armor",  desc: "殴ってきた敵から体力を奪う",            on: { melee_hurt: { leechFrac: 0.3 } } }],
]);

interface UniqueRow {
  slot: ItemSlot; desc: string;
  on?: Partial<Record<GearTrigger, AffixAmounts>>; // 銘と同じ決まり（潜行中に装備している間だけ・書いていない発動源では効かない）
  freeHidden?: number;                             // 鞄：枠を使わずに持てる、未鑑定の品の数（場面によらない＝荷物は街でも同じ）
}
/** 名品ごとの挙動（§9.4）。キーは items.ts の表の名品の id。ここに無い名品（秘宝18点）は、基の発動効果・遺物の効果だけを持つ。 */
const UNIQUE_EFFECTS: ReadonlyMap<string, UniqueRow> = new Map<string, UniqueRow>([
  ["mw_pick",  { slot: "weapon", desc: "壁ぎわの敵に強い", on: { melee_hit: { wallMul: 1.3 } } }],
  ["mw_scale", { slot: "bag",    desc: "未鑑定の品を1つ、枠を使わずに持てる", freeHidden: 1 }],
]);
/** 銘のキーか名品の id から、挙動の行を引く（名前の空間は分かれている＝名品の id は mw_ で始まる）。 */
const effectRow = (key: string): { slot: ItemSlot; on?: Partial<Record<GearTrigger, AffixAmounts>> } | undefined => AFFIX_EFFECTS.get(key) ?? UNIQUE_EFFECTS.get(key);

/** 挙動を持つ名品の id の一覧（検査用）。 */
export const effectUniqueIds = (): string[] => [...UNIQUE_EFFECTS.keys()];
/** 品の説明に出す、名品の挙動の一行。挙動の無い名品・知らない id なら空（G8）。 */
export const uniqueDesc = (id: string | null | undefined): string => (id ? UNIQUE_EFFECTS.get(id)?.desc ?? "" : "");
/** 枠を使わずに持てる、未鑑定の品の数（行商の天秤）。装備している鞄だけを見る。 */
export function freeHiddenSlots(equipment: { bag?: Item | null } | null | undefined): number {
  const it = equipment?.bag;
  if (!it || it.unidentified || it.slot !== "bag" || !it.unique) return 0;
  const row = UNIQUE_EFFECTS.get(it.unique);
  return row?.slot === "bag" ? row.freeHidden ?? 0 : 0;
}

/** 挙動を持つ銘のキーの一覧（items.ts の銘の表と1対1。src/item-check.ts が照合する）。 */
export const effectAffixKeys = (): string[] => [...AFFIX_EFFECTS.keys()];
/** 品の説明に出す、銘の挙動の一行。知らないキーなら空（例外を出さない。G8）。 */
export const affixDesc = (key: string | null | undefined): string => (key ? AFFIX_EFFECTS.get(key)?.desc ?? "" : "");
/** 検査用：銘のキーごとに、発動源と量の名前（「発動源:名前=値」）を並べる。表そのものの写し。 */
export function affixEffectRows(): string[] {
  const out: string[] = [];
  for (const [key, row] of AFFIX_EFFECTS) {
    for (const t of GEAR_TRIGGERS) {
      const a = row.on[t];
      if (a) for (const [name, v] of Object.entries(a)) out.push(`${key}|${row.slot}|${t}|${name}=${v}`);
    }
  }
  return out;
}

/** 検査用：名品の挙動の表の写し（affixEffectRows と同じ形。鞄の量は「荷物:」で並べる）。 */
export function uniqueEffectRows(): string[] {
  const out: string[] = [];
  for (const [id, row] of UNIQUE_EFFECTS) {
    for (const t of GEAR_TRIGGERS) for (const [name, v] of Object.entries(row.on?.[t] ?? {})) out.push(`${id}|${row.slot}|${t}|${name}=${v}`);
    if (row.freeHidden) out.push(`${id}|${row.slot}|荷物|freeHidden=${row.freeHidden}`);
  }
  return out;
}

/** 効いている銘と名品（装備している武器と防具の、銘のキーか名品の id。名品に銘は付かないので、枠ごとに1つ）。銘が効かない場面では、両方とも null。 */
export interface GearMods { readonly weapon: string | null; readonly armor: string | null }
const NO_MODS: GearMods = Object.freeze({ weapon: null, armor: null });

/** 装備している品の銘と名品を1つの記録にして返す。読むのは装備の枠だけ（荷物・保管庫は読まない）。
 *  場面が潜行でなければ、何も効かない記録を返す（G11）。知らない銘・枠の合わない銘・未鑑定の品は効かない（G8）。 */
export function gearMods(equipment: { weapon?: Item | null; armor?: Item | null } | null | undefined, scene: GearScene): GearMods {
  if (scene !== "dive" || !equipment) return NO_MODS;
  const key = (it: Item | null | undefined, slot: "weapon" | "armor"): string | null => {
    if (!it || it.unidentified || it.slot !== slot) return null;
    if (it.unique) return UNIQUE_EFFECTS.get(it.unique)?.slot === slot ? it.unique : null;
    return it.affix && AFFIX_EFFECTS.get(it.affix)?.slot === slot ? it.affix : null;
  };
  const weapon = key(equipment.weapon, "weapon"), armor = key(equipment.armor, "armor");
  return weapon || armor ? { weapon, armor } : NO_MODS;
}

const NONE: AffixAmounts = Object.freeze({});
/** 発動源の名前を受けて、効き目の量を返す。表に無い組には「なし」（空の記録）を返す（G10・G12）。 */
export function affixEffect(mods: GearMods, trigger: GearTrigger): AffixAmounts {
  const w = mods.weapon ? effectRow(mods.weapon)?.on?.[trigger] : undefined;
  const a = mods.armor ? effectRow(mods.armor)?.on?.[trigger] : undefined;
  return w && a ? { ...w, ...a } : w ?? a ?? NONE;
}

// ---------- 反撃の好機・受け流し ----------
export const COUNTER_WINDOW = 2; // 反撃の好機の、素の長さ（手）
const PARRY_DIVISOR = 2;         // 受け流しで受ける傷を割る、素の数（半分）

/** 反撃の好機を作った出来事。dodge＝敵の近接が空振りした／ranged_dodge＝空振りしたのが遠隔の攻撃だけだった／parry＝受け流した。 */
export type CounterSource = "dodge" | "ranged_dodge" | "parry";
/** 反撃の好機の長さ。敵の近接を見切って作った好機だけが「見切りの」で延びる（§9.3.1）。
 *  遠隔の攻撃だけを見切ったとき・受け流しで作ったときは、素の長さのまま（§10 の案 C）。 */
export function counterWindow(mods: GearMods, source: CounterSource): number {
  return source === "ranged_dodge" ? COUNTER_WINDOW : affixEffect(mods, source).dodgeWindow ?? COUNTER_WINDOW;
}
/** 受け流した一撃の種類。plain＝隣接の通常の近接／charge＝突進してきた一撃。 */
export type ParriedAttack = "plain" | "charge";
/** 「受け流しが成功した」で効く銘の量。効くのは、隣接の通常の近接を受け流したときだけ（§9.3.1）。
 *  突進を受け流したときは「なし」＝素の受け流し（半分・素の好機）のまま。 */
export function parryAffix(mods: GearMods, attack: ParriedAttack): AffixAmounts {
  return attack === "plain" ? affixEffect(mods, "parry") : NONE;
}
/** 受け流しで受ける傷を割る数（素は2＝半分。「受けの」で3）。 */
export function parryDivisor(mods: GearMods, attack: ParriedAttack): number {
  return parryAffix(mods, attack).parryDiv ?? PARRY_DIVISOR;
}

// ---------- 近接が当たった ----------
/** 近接の状況（当てる直前）。byWall＝当てる敵の上下左右のどれかが壁（dungeon.ts の besideWall）。主か関所かは、敵の boss の値をそのまま渡す（どれが対象かは、ここで決める）。 */
export interface MeleeCtx { targetHp: number; targetMaxHp: number; selfHp: number; selfMaxHp: number; byWall: boolean; boss: "elite" | "area" | "gate" | null | undefined }
export interface MeleeAffix {
  mul: number;             // 近接の倍率（狩りの・粘りの・鎮めの・崩し鶴嘴。効かなければ 1）
  flankMul: number | null; // 挟撃の倍率の差し替え（挟みの。無ければ null＝素の倍率）
  crit: boolean;           // 会心になるか（初太刀の）
  weakTurns: number;       // 当てた敵の攻撃を弱める手数（呪詛の。無ければ 0）
}
const NO_MELEE: MeleeAffix = Object.freeze({ mul: 1, flankMul: null, crit: false, weakTurns: 0 });
/** 「近接が当たった」で効く銘を、状況から量にする。条件（半分以下・無傷・主か関所）の判定はここにある。 */
export function meleeAffix(mods: GearMods, ctx: MeleeCtx): MeleeAffix {
  const fx = affixEffect(mods, "melee_hit");
  if (fx === NONE) return NO_MELEE;
  let mul = 1;
  if (fx.huntMul && ctx.targetHp <= ctx.targetMaxHp * (fx.huntBelow ?? 0)) mul *= fx.huntMul;
  if (fx.gritMul && ctx.selfHp <= ctx.selfMaxHp * (fx.gritBelow ?? 0)) mul *= fx.gritMul;
  if (fx.lordMul && (ctx.boss === "area" || ctx.boss === "gate")) mul *= fx.lordMul;
  if (fx.wallMul && ctx.byWall) mul *= fx.wallMul;
  return {
    mul,
    flankMul: fx.flankMul ?? null,
    crit: !!fx.freshCrit && ctx.targetHp >= ctx.targetMaxHp,
    weakTurns: fx.weakTurns ?? 0,
  };
}

// ---------- 銘が作る一時の状態（G11：その品を外した時点で消える） ----------
/** 踏み込みで貫いた直後に入れる、「次の近接が会心」の残り手数。
 *  行動の途中で付くので、その手番の終わりの減算ぶんを1つ足す（＝そのあと lungeCritFor 手のあいだ効く）。効かなければ 0。 */
export function lungeCritGrant(mods: GearMods): number {
  const n = affixEffect(mods, "lunge_through").lungeCritFor ?? 0;
  return n > 0 ? n + 1 : 0;
}
/** 傷を受けたとき、「次の手番の1歩がただ」を付けるか。一度効いたあとの効かない間（cooldown > 0）は付かない。 */
export function nimbleGrant(mods: GearMods, cooldown: number): boolean {
  return !!affixEffect(mods, "hurt").nimbleFree && cooldown <= 0;
}
/** 「ただの1歩」を使ったあと、次に効くまでの手数。 */
export function nimbleCooldown(mods: GearMods): number {
  return affixEffect(mods, "hurt").nimbleRest ?? 0;
}

/** 銘が作る一時の状態。画面側が持ち、手番ごとに減らす。 */
export interface GearTemp {
  counterTurns: number;   // 反撃の好機の残り（見切りの で3手まで延びる）
  nimbleStep: boolean;    // 次の手番の1歩がただ（身軽な）
  lungeCritTurns: number; // 次の近接が会心になる残り（踏みの）
}
/** 装備を替えたあとに呼ぶ。外した銘が作った一時の状態を消す・切り詰める（G11）。
 *  延びた好機は素の長さへ切り詰め、ただで動ける1歩と踏み込みのあとの会心は消す。
 *  replaced＝中の品が入れ替わった・空になった枠（替わっていなければ null）。一時の状態は「それを作った品」のものなので、
 *  その枠の銘が作った状態は、新しい品が同じ銘を持っていても消す。ほかの枠の銘が作った状態は、その銘がいまも効いていれば残す。
 *  「追いの」の1歩は、倒した手番の中で使うか見送るかが決まり、手番をまたいで残らない（その間は装備を替えられない）。 */
export function onGearChanged(temp: GearTemp, mods: GearMods, replaced: ItemSlot | null): GearTemp {
  // その量を出す銘が、入れ替わっていない枠でいまも効いているか
  const kept = (trigger: GearTrigger, name: keyof AffixAmounts): boolean =>
    (["weapon", "armor"] as const).some((slot) => {
      const key = mods[slot];
      return slot !== replaced && !!key && !!effectRow(key)?.on?.[trigger]?.[name];
    });
  return {
    counterTurns: kept("dodge", "dodgeWindow") ? temp.counterTurns : Math.min(temp.counterTurns, COUNTER_WINDOW),
    nimbleStep: temp.nimbleStep && kept("hurt", "nimbleFree"),
    lungeCritTurns: kept("lunge_through", "lungeCritFor") ? temp.lungeCritTurns : 0,
  };
}
