// 容量確認（設計書 docs/stage-1-foundation-design.md §11.2）で使う材料。Node の計測と、手元の配信のページの両方から読む。
//   世界・潜行の記録は、ゲームと同じ関数（newWorld・genFloor・encodeWorld・encodeDive）で組む。公開する中身には入れない。
import { awardSeal, createCharacter, fossilizeCurrent, newWorld } from "../../src/world.ts";
import { genFloor } from "../../src/dungeon.ts";
import { maxHp } from "../../src/progression.ts";
import type { DiveSnapshot } from "../../src/save-format.ts";
import type { World } from "../../src/types.ts";

/** 第 generation 世代の世界（先代は generation − 1 人）。いまの冒険者は深い階を歩ける強さにしておく。 */
export function worldOf(seed: number, name: string, generation = 1): World {
  const w = newWorld(seed); w.difficulty = "normal"; w.flags = ["intro_seen"];
  for (let g = 0; g < generation - 1; g++) { createCharacter(w, `先代${g}`, "wanderer", { relation: "none" }).depth = 5 + (g % 40); fossilizeCurrent(w, "grievous", { choice: "accept" }); }
  const ch = createCharacter(w, name, "wanderer", { relation: "none" });
  ch.level = 60; ch.stats = { body: 30, power: 30, reason: 20, heart: 20 }; w.diveCount = 1;
  awardSeal(w, "abyss_boss");
  if (w.generation !== generation) throw new Error(`世代が想定と違う: ${w.generation}`);
  return w;
}

export const AT = { x: 12, y: 12 };

/** 深度 depth まで全階を訪れ、その階の主を討って帰還の扉が立った潜行。現在の階だけ扉のまわりを片付ける。 */
export function deepDive(w: World, depth: number): DiveSnapshot {
  const cache: [number, ReturnType<typeof genFloor>][] = [];
  for (let d = 1; d <= depth; d++) cache.push([d, genFloor(w, d)]);
  const f = cache[depth - 1][1];
  f.monsters = []; f.fossils = []; f.chests = []; f.shrines = []; f.hazards = [];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) f.tiles[(AT.y + dy) * f.w + AT.x + dx] = 1;
  f.stairsUp = { x: AT.x - 3, y: AT.y - 3 }; f.stairsDown = { x: AT.x + 3, y: AT.y - 3 };
  f.returnDoor = { x: AT.x + 2, y: AT.y };
  w.current!.depth = depth;
  return { depth, hp: maxHp(w.current!), inAbyss: false, player: { ...AT }, floor: f, cache, pursuerCount: 0, turnsSinceFloor: 1, setPieceCooldown: 0, quietDescents: 0, wanderTurns: 0, wanderCount: 0, dryFloors: 0 };
}

/** 現在の階を除く、訪れた階の指紋（階ごとに 深度:敵の数:地形）。 */
export const floorsOf = (s: DiveSnapshot | null, depth: number): string =>
  s ? s.cache.filter(([d]) => d < depth).map(([d, f]) => [d, f.monsters.length, f.tiles.join("")].join(":")).join("|") : "";

/** 大きさと文字の種類（日本語まじり）だけを合わせた偽の中身。 */
export const filler = (chars: number, mark: string): string => (mark + "あ").padEnd(chars, "0123456789");

/** 旧版 v0.176.0 の記録の文字数（seed 1000〜1002 の最大。world は第100世代）。measure.ts が実測と同じことを毎回確かめ、違えば exit 1 にする。 */
export const LEGACY = { world: 64_319, dive20: 587_509, dive50: 2_405_779 };
export type LegacySize = "無し" | "小" | "中" | "大";
/** 旧キーの状態（設計書 §11.2）。無し＝旧キーが1つも無い（試験版の配信元）。小＝旧い世界（100世代）と退避。中は深度20まで、大は深度50までの旧い潜行を足す。 */
export function legacyOf(size: LegacySize): Record<string, string> {
  if (size === "無し") return {};
  const kv: Record<string, string> = { "sekitsui.world.v0": filler(LEGACY.world, "旧い世界"), "sekitsui.world.v0.bak": filler(LEGACY.world, "旧い退避") };
  if (size !== "小") kv["sekitsui.dive.v0"] = filler(size === "中" ? LEGACY.dive20 : LEGACY.dive50, "旧い潜行");
  return kv;
}
