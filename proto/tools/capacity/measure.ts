// 容量確認の「先に測るもの」（設計書 §11.2）。統合版の記録の文字数と、旧版 v0.176.0 の記録の文字数を測る。
// 実行: node --experimental-strip-types tools/capacity/measure.ts [seed…]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeDive, encodeWorld } from "../../src/save-format.ts";
import { deepDive, worldOf } from "./fixture.ts";

const ROOT = decodeURIComponent(new URL("../..", import.meta.url).pathname);
const OLD_REF = process.env.OLD_REF || "2f7c515"; // v0.176.0 を配信した main
const LIMIT = 2_621_376; // iOS 26.5 のシミュレータの Safari で、日本語まじりの文字列が入る合計（設計書 §2）
const seeds = process.argv.slice(2).map(Number).filter(Number.isFinite); if (!seeds.length) seeds.push(1000, 1001, 1002);
const DEPTHS = [10, 20, 30, 40, 50];
const n = (x: number) => x.toLocaleString("en-US");
const range = (xs: number[]) => { const a = Math.min(...xs), b = Math.max(...xs); return a === b ? n(a) : `${n(a)}〜${n(b)}`; };

// ---------- 統合版 ----------
const dive: Record<number, number[]> = {}, w1: number[] = [], w100: number[] = [];
for (const seed of seeds) {
  w1.push(encodeWorld(worldOf(seed, "計測者", 0)).length);
  w100.push(encodeWorld(worldOf(seed, "計測者", 100)).length);
  for (const d of DEPTHS) (dive[d] ??= []).push(encodeDive("dive", deepDive(worldOf(seed, "計測者", 0), d)).length);
}

// ---------- 旧版（v0.176.0 のコードで、同じ組み方をする） ----------
const TMP = mkdtempSync(join(tmpdir(), "capacity-old-"));
let old: { dive: Record<string, number[]>; w100: number[] };
try {
  execFileSync("tar", ["-x", "-C", TMP], { input: execFileSync("git", ["-C", join(ROOT, ".."), "archive", OLD_REF, "proto/src", "proto/content"], { maxBuffer: 1 << 28 }) });
  writeFileSync(join(TMP, "proto", "package.json"), '{"type":"module"}');
  writeFileSync(join(TMP, "proto", "gen.ts"), `
import { awardSeal, createCharacter, fossilizeCurrent, newWorld } from "./src/world.ts";
import { genFloor } from "./src/dungeon.ts";
const seeds = ${JSON.stringify(seeds)}, DEPTHS = ${JSON.stringify(DEPTHS)}, out = { dive: {}, w100: [] };
const worldOf = (seed, gens) => { const w = newWorld(seed); w.difficulty = "normal"; w.flags = ["intro_seen"];
  for (let g = 0; g < gens; g++) { createCharacter(w, "先代" + g, "wanderer", { relation: "none" }).depth = 5 + (g % 40); fossilizeCurrent(w, "grievous", { choice: "accept" }); }
  const ch = createCharacter(w, "計測者", "wanderer", { relation: "none" }); ch.level = 60; w.diveCount = 1; awardSeal(w, "abyss_boss"); return w; };
for (const seed of seeds) {
  out.w100.push(JSON.stringify(worldOf(seed, 100)).length);
  for (const d of DEPTHS) { const w = worldOf(seed, 0), cache = []; for (let i = 1; i <= d; i++) cache.push([i, genFloor(w, i)]);
    (out.dive[d] ??= []).push(JSON.stringify({ depth: d, hp: 1, inAbyss: false, player: { x: 12, y: 12 }, floor: cache[d - 1][1], cache, pursuerCount: 0, turnsSinceFloor: 1, setPieceCooldown: 0, quietDescents: 0, wanderTurns: 0, wanderCount: 0 }).length); }
}
process.stdout.write(JSON.stringify(out));`);
  old = JSON.parse(execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(TMP, "proto", "gen.ts")], { encoding: "utf8", maxBuffer: 1 << 26 }));
} finally { rmSync(TMP, { recursive: true, force: true }); }

// ---------- 表 ----------
console.log(`seed ${seeds.join("・")}／normal／上限 ${n(LIMIT)} 文字（日本語まじり）\n`);
console.log("| その深度まで全階を訪れた潜行（扉も同じ形） | 統合版 | 旧版 v0.176.0 |\n|---|---|---|");
for (const d of DEPTHS) console.log(`| ${d} | ${range(dive[d])} | ${range(old.dive[d])} |`);
console.log(`\n世界: 1世代 ${range(w1)}／100世代 ${range(w100)}（旧版の100世代 ${range(old.w100)}）。退避は、読めなかった世界の生の文字列なので世界と同じ大きさ。\n`);
const mx = (xs: number[]) => Math.max(...xs);
const W = mx(w100), D50 = mx(dive[50]);
const legacy = { 小: mx(old.w100) * 2, 中: mx(old.w100) * 2 + mx(old.dive[20]), 大: mx(old.w100) * 2 + mx(old.dive[50]) };
const routine = W + W + D50, peak = routine + D50; // 世界＋退避＋潜行／扉で戻る瞬間はさらに扉
console.log("| 旧キーの状態 | 旧キーの合計 | ふだん（世界＋退避＋深度50の潜行） | 扉で戻る瞬間（さらに扉） |\n|---|---|---|---|");
const pct = (x: number) => `${n(x)}（${(x / LIMIT * 100).toFixed(1)}%${x > LIMIT ? "・超える" : ""}）`;
console.log(`| 無し | 0 | ${pct(routine)} | ${pct(peak)} |`);
for (const [k, v] of Object.entries(legacy)) console.log(`| ${k} | ${n(v)} | ${pct(v + routine)} | ${pct(v + peak)} |`);
console.log(`\n扉で戻る瞬間に旧キーへ残せる文字数: ${n(LIMIT - peak)}／ふだん: ${n(LIMIT - routine)}`);
