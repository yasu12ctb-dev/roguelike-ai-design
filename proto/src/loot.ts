// 武具の落ちる量（4-16D・設計書 docs/stage-1-foundation-design.md §10）。DOM なし・乱数は受け取ったものだけを使う。
//   討伐と宝箱は「1階あたりの量」で決め、敵や箱の数で割る＝深い階で数が増えても総量は増えない。
//   関数が品そのものを返し、画面は受け取って提示するだけ。化石・出来事・依頼・店・街の防衛戦の品はここを通らない。
//   空振りの救済（docs/stage-1d-dry-floors-design.md）：武具が出ない階が続いたら、次に開けた宝箱から必ず1個出す。
//   続いた階数は呼び出し側が持つ入れ物（GearTrail）にあり、品を返す関数が自分で 0 に戻す。写しを渡すと本体が戻らない＝本物の経路は本体をそのまま渡す。
import { baseChests, floorDims, type Floor, type Monster } from "./dungeon.ts";
import { artifactBaseNames, forgeItem, forgeUnidentifiedUnique, rollItem } from "./items.ts";
import type { Rng } from "./rng.ts";
import type { Item } from "./types.ts";

export const KILL_GEAR_BUDGET = 0.5;   // 通常敵の討伐：1階を全滅させたときの武具の数
export const KILL_GEAR_CAP = 0.25;     // 1体あたりの上限（敵がごく少ない階）
export const CHEST_GEAR_BUDGET = 0.35; // 宝箱：1階を全部開けたときの武具の数（秘宝は別）
export const ELITE_GEAR_CHANCE = 0.7;  // 中ボス
export const ARTIFACT_MIN_DEPTH = 20;  // これより浅い階で秘宝は出ない
export const DRY_FLOORS_MAX = 2;       // この数を超えて武具の無い階が続いたら、次に開けた宝箱から必ず出す
const CHEST_TRAP = 0.15, CHEST_KEEPSAKE = 0.12;

/** 最後に武具が出てから、初めて入った階の数（いまの階を含む）。潜行ごとに1つ。 */
export interface GearTrail { floors: number }
/** 品が出たなら、続いた階数を 0 に戻す。 */
function found<T>(trail: GearTrail, got: T, any: boolean): T {
  if (any) trail.floors = 0;
  return got;
}

/** 宝箱の秘宝：1階を全部開けたときの数。深いほど段階で増える（20台・30台・40台・50以降）。 */
export function chestRelicBudget(depth: number): number {
  return depth < ARTIFACT_MIN_DEPTH ? 0 : depth < 30 ? 0.10 : depth < 40 ? 0.15 : depth < 50 ? 0.20 : 0.25;
}
/** その深度の宝箱の数の平均（配置の式から）。宝箱は開けると盤面から消えるので、残りの数では割らない。 */
export function expectedChests(depth: number): number {
  const { w, h } = floorDims(depth);
  return baseChests(w, h, depth) + 0.5;
}

/** 秘宝を1点。名品の枠に載る品なので、未鑑定で出る（§9.4）。known＝人が渡す品（大命の褒賞）は鑑定済み。武器と防具は深いほど +N が伸びる（深度20で+1・34で+2・48で+3）。 */
export function rollArtifact(depth: number, rng: Rng, opts: { known?: boolean } = {}): Item | null {
  const names = artifactBaseNames();
  if (!names.length) return null;
  const it = forgeItem(names[Math.floor(rng.next() * names.length)], null, 1 + Math.min(2, Math.floor((depth - ARTIFACT_MIN_DEPTH) / 14))); // 遺物の強化は 0 になる（G2）
  return it?.unique && !opts.known ? forgeUnidentifiedUnique(it.unique, it.enchant ?? 0) : it;
}

/** 通常敵の討伐で落ちる武具。階の生成時に置かれた個体（native）だけが落とす＝後から湧いた敵は、印が無いので落とさない。 */
export function rollKillGear(floor: Pick<Floor, "depth" | "spawned">, mon: Pick<Monster, "native" | "boss">, rng: Rng, trail: GearTrail): Item | null {
  if (!mon.native || mon.boss || !floor.spawned) return null;
  const item = rng.next() < Math.min(KILL_GEAR_CAP, KILL_GEAR_BUDGET / floor.spawned) ? rollItem(floor.depth, rng) : null; // 率は続いた階数によらない
  return found(trail, item, !!item);
}

/** 主・関所・中ボスの武具。主と関所は確定で1個、中ボスは高確率。主は深度20から秘宝を高確率で足す。 */
export function rollBossGear(depth: number, boss: NonNullable<Monster["boss"]>, rng: Rng, trail: GearTrail): { gear: Item | null; artifact: Item | null } {
  const gear = boss !== "elite" || rng.next() < ELITE_GEAR_CHANCE ? rollItem(depth, rng, { boss: true }) : null;
  const chance = boss !== "area" || depth < ARTIFACT_MIN_DEPTH ? 0 : Math.min(0.6, 0.35 + (depth - ARTIFACT_MIN_DEPTH) * 0.004);
  const artifact = chance && rng.next() < chance ? rollArtifact(depth, rng) : null;
  return found(trail, { gear, artifact }, !!(gear || artifact));
}

export type ChestLoot<K, S> =
  | { kind: "artifact"; item: Item }
  | { kind: "gear"; item: Item }
  | { kind: "trap" }
  | { kind: "keepsake"; keepsake: K }
  | { kind: "story"; story: S }
  | { kind: "gold"; gold: number };
/** 宝箱の中身。拾得品と所見は世界の状態を見るので呼び出し側が引く（無ければ null）。
 *  拾得品が無ければ所見へ、所見も無ければ金貨にする＝どちらも武具へは回さない。
 *  武具の無い階が続いていたら、秘宝の抽選のあと、必ず武具を返す（拾得品と所見は引かない＝拾得品は引いた時点で付与されるため）。 */
export function rollChest<K, S>(depth: number, rng: Rng, trail: GearTrail, draw: { keepsake: () => K | null; story: () => S | null }): ChestLoot<K, S> {
  const chests = expectedChests(depth), relic = chestRelicBudget(depth) / chests;
  if (relic > 0 && rng.next() < relic) {
    const item = rollArtifact(depth, rng);
    if (item) return found(trail, { kind: "artifact", item }, true);
  }
  if (trail.floors > DRY_FLOORS_MAX) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);
  const roll = rng.next(), gearFrom = CHEST_TRAP + CHEST_KEEPSAKE;
  if (roll < CHEST_TRAP) return { kind: "trap" };
  if (roll < gearFrom) {
    const keepsake = draw.keepsake();
    if (keepsake) return { kind: "keepsake", keepsake };
  } else if (roll < gearFrom + CHEST_GEAR_BUDGET / chests) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);
  const story = draw.story();
  return story ? { kind: "story", story } : { kind: "gold", gold: 5 + Math.round(depth * 0.35) + rng.int(4) };
}
