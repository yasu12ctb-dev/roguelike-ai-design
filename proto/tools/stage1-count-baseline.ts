// 段階1・1b の基準表（手動）。変更の前の engine で、敵の数を種類ごとに数えて JSON にする。
//   使い方（main 11fefaf のコードを別の場所へ取り出して渡す。作業ツリーの engine は使わない）:
//     git archive 11fefaf proto/src proto/package.json | tar -x -C <空のフォルダ>
//     node --experimental-strip-types tools/stage1-count-baseline.ts <空のフォルダ>/proto/src > tools/fixtures/stage1-count-baseline.json
//   数え方（COUNT_SEEDS・worldFor・classify）は stage1-frame-check.ts も同じものを使う。
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import type { World } from "../src/types.ts";

export const COUNT_SEEDS = 20;
export const COUNT_DIFFS = ["easy", "normal", "hard"] as const;
export type CountDiff = (typeof COUNT_DIFFS)[number];
export const countSeed = (s: number) => (s * 7919 + 1000) >>> 0;
/** 通常敵（通常の配置・群れの増量・取り巻き）／中ボス／関所／主。id の頭で分ける（旧 engine には印が無い）。 */
export function classify(id: string): "normal" | "elite" | "gate" | "lord" {
  return /^(m|f|esc)\d+_/.test(id) ? "normal" : id.startsWith("elite") ? "elite" : id.startsWith("gate") ? "gate" : "lord";
}
export interface CountRow { normal: number; elite: number; gate: number; lord: number }

/** 深度1〜50 × 3難易度 × 20 seed の、種類ごとの平均。 */
export function countTable(newWorld: (seed: number) => World, genFloor: (w: World, depth: number) => { monsters: { id: string }[] }): Record<CountDiff, CountRow[]> {
  const out = {} as Record<CountDiff, CountRow[]>;
  for (const diff of COUNT_DIFFS) {
    out[diff] = [];
    for (let depth = 1; depth <= 50; depth++) {
      const n: CountRow = { normal: 0, elite: 0, gate: 0, lord: 0 };
      for (let s = 1; s <= COUNT_SEEDS; s++) {
        const w = newWorld(countSeed(s)); w.difficulty = diff;
        for (const m of genFloor(w, depth).monsters) n[classify(m.id)]++;
      }
      out[diff].push({ normal: n.normal / COUNT_SEEDS, elite: n.elite / COUNT_SEEDS, gate: n.gate / COUNT_SEEDS, lord: n.lord / COUNT_SEEDS });
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const src = process.argv[2];
  if (!src) { console.error("旧い engine の src フォルダを渡してください"); process.exit(1); }
  const world = await import(pathToFileURL(join(src, "world.ts")).href), dungeon = await import(pathToFileURL(join(src, "dungeon.ts")).href);
  const t = countTable(world.newWorld, dungeon.genFloor);
  const rows = COUNT_DIFFS.map((d) => `  "${d}": [\n${t[d].map((r) => "    " + JSON.stringify(r)).join(",\n")}\n  ]`).join(",\n");
  console.log(`{\n  "source": "main 11fefaf",\n  "seeds": ${COUNT_SEEDS},\n${rows}\n}`);
}
