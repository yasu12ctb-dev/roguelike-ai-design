// 生成の枠の検査（段階1・1b）。設計書 docs/stage-1-foundation-design.md §1 の I9〜I14 と §11 の表に対応する。npm run check に入る。
//   「壊すと落ちること」の確認は tools/stage1-frame-mutation.ts（CI 外・手動）。基準表の作り方は tools/stage1-count-baseline.ts。
// 実行: node --experimental-strip-types tools/stage1-frame-check.ts
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { genFloor, isBossDepth, monsterHardcap, normalTarget, requiredSlots, type SpawnReport } from "../src/dungeon.ts";
import { diffMods } from "../src/difficulty.ts";
import { packFloor, unpackFloor } from "../src/save-format.ts";
import { newWorld } from "../src/world.ts";
import { COUNT_DIFFS, COUNT_SEEDS, classify, countSeed, countTable, type CountDiff, type CountRow } from "./stage1-count-baseline.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0, fails = 0;
const perTag = new Map<string, number>(), problems: string[] = [];
const ok = (c: boolean, m: string) => {
  checks++; if (c) return;
  fails++;
  const tag = m.split(" ")[0], n = (perTag.get(tag) ?? 0) + 1; perTag.set(tag, n);
  if (n <= 6) problems.push(m);
};

// ---------- I9：主の階の判定は dungeon.ts の定義だけ ----------
// 「8／10 で割った余り」「8／10 以上」の全出現を、ファイルごとの許可数と照合する（行頭からのコメントは除く）。増えたら、主の階の判定でないことを確かめてから表を直す。
const PERIOD = /%\s*(?:8|10|SEGMENT_LEN)\b|>=\s*(?:8|10|SEGMENT_LEN)\b/g;
const PERIOD_ALLOW: Record<string, [number, string]> = {
  "src/dungeon.ts": [5, "isBossDepth の2つ・isGateDepth の1つ・8方向の薙ぎ2つ"],
  "src/web/main.ts": [2, "縁の等級の点数・崩れる床が出る深度"],
  "tools/e2e-burst.mjs": [1, "予告マスの数"],
  "tools/sim-weapons.ts": [1, "8方向の薙ぎ"],
  "tools/stage1-frame-check.ts": [3, "旧い8階の式（比較用）2つ・主の階の期待値"],
};
function files(dir: string): string[] { return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|mjs)$/.test(n) ? [p] : []; }); }
for (const p of [...files(join(ROOT, "src")), ...files(join(ROOT, "tools"))]) {
  const rel = relative(ROOT, p).replaceAll("\\", "/");
  if (rel === "tools/stage1-frame-mutation.ts") continue; // わざと壊す文字列を持つ
  const code = readFileSync(p, "utf-8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n").replace(/(^|\s)\/\/ .*$/gm, "$1");
  const n = [...code.matchAll(PERIOD)].length, want = PERIOD_ALLOW[rel]?.[0] ?? 0;
  ok(n === want, `I9 ${rel}: 8／10 の周期に見える式が ${n} 件（許可は ${want} 件${PERIOD_ALLOW[rel] ? `＝${PERIOD_ALLOW[rel][1]}` : ""}）`);
}

// ---------- I13①：目標数の式 ----------
const oldSlots = (d: number) => (d >= 8 && d % 8 === 0 ? 1 : 0); // v0.176.0 まで
for (const diff of COUNT_DIFFS) for (let d = 1; d <= 100; d++) {
  const mods = diffMods(diff), hard = monsterHardcap(d, mods), was = oldSlots(d), now = requiredSlots(d);
  const raw = Math.min(Math.round(((36 + Math.min(d, 50)) * (42 + Math.min(d, 50))) / 120) + Math.floor(d / 3), d > 50 ? 42 + Math.min(18, d - 50) : 42);
  const old = Math.min(raw, hard - was), bound = raw > hard - Math.max(was, now);
  ok(normalTarget(d, mods) === (bound ? old - (now - was) : old), `I13① 深度${d} ${diff}: 目標数 ${normalTarget(d, mods)}（旧 ${old}・枠 ${was}→${now}）`);
}

// ---------- 階を実際に作る：I10・I11・I12・I13②・I14 ----------
const sum = { eliteWant: 0, elitePlaced: 0, eliteNoSpace: 0, eliteCapped: 0, escortWant: 0, escortPlaced: 0, escortCapped: 0 };
for (const diff of COUNT_DIFFS) for (let depth = 1; depth <= 100; depth++) for (let s = 1; s <= COUNT_SEEDS; s++) for (const abyss of depth === 50 ? [false, true] : [false]) {
  const w = newWorld(countSeed(s)); w.difficulty = diff;
  const rep: SpawnReport = {}, f = genFloor(w, depth, abyss ? { abyss } : undefined, rep), mods = diffMods(diff);
  const at = `深度${depth}${abyss ? "（奉献）" : ""} ${diff} s${s}`;
  const lords = f.monsters.filter((m) => m.boss === "area"), gates = f.monsters.filter((m) => m.boss === "gate");
  const near = (m: { x: number; y: number }) => Math.max(Math.abs(m.x - f.stairsDown.x), Math.abs(m.y - f.stairsDown.y)) <= 5;
  const wantLord = abyss || (depth >= 10 && String(depth).endsWith("0")) ? 1 : 0, wantGate = !abyss && String(depth).endsWith("5") ? 1 : 0;
  ok(lords.length === wantLord && lords.every(near) && lords.every((m) => (m.id === "abyss_lord") === abyss), `I10 ${at}: 主が ${lords.map((m) => m.id).join("・") || "なし"}（期待 ${wantLord}）`);
  ok(gates.length === wantGate && gates.every((m) => near(m) && m.kind.name.startsWith("関守の")), `I11 ${at}: 関所が ${gates.length}（期待 ${wantGate}）`);
  ok(isBossDepth(depth) === (wantLord === 1), `I10 ${at}: 告知の判定と配置が食い違う`);
  ok(f.w <= 60 && f.h <= 66 && f.w === 36 + Math.min(depth, 24) && f.h === 42 + Math.min(depth, 24), `I12 ${at}: 寸法 ${f.w}×${f.h}`);
  ok(f.monsters.length <= monsterHardcap(depth, mods), `I14 ${at}: 敵 ${f.monsters.length} が上限 ${monsterHardcap(depth, mods)} を超える`);

  // 生成の記録が、実際の盤面と合っているか（記録だけを見て合格にしない）
  const count = (re: RegExp) => f.monsters.filter((m) => re.test(m.id)).length;
  const real = { normal: count(/^m\d+_/), fodder: count(/^f\d+_/), escort: count(/^esc\d+_/), elite: count(/^elite/), gate: gates.length, lord: lords.length };
  for (const k of Object.keys(real) as (keyof typeof real)[]) {
    const t = rep[k] ?? { want: 0, placed: 0, noSpace: 0, capped: 0 };
    ok(t.placed === real[k] && t.want === t.placed + t.noSpace + t.capped, `I13② ${at}: ${k} の記録 ${JSON.stringify(t)} が盤面の ${real[k]} と合わない`);
    if (depth > 50) continue;
    if (k === "elite") { sum.eliteWant += t.want; sum.elitePlaced += t.placed; sum.eliteNoSpace += t.noSpace; sum.eliteCapped += t.capped; } // 任意の個体＝件数を出すだけ
    else if (k === "escort") { sum.escortWant += t.want; sum.escortPlaced += t.placed; sum.escortCapped += t.capped; ok(t.noSpace === 0, `I13② ${at}: 取り巻きを置く空きが無い ${JSON.stringify(t)}`); }
    else ok(t.placed === t.want, `I13② ${at}: ${k} を置き切れない ${JSON.stringify(t)}`);
  }
  ok((rep.normal?.want ?? -1) === normalTarget(depth, mods, { abyss }), `I13② ${at}: 通常敵の目標数が式と違う`);
  // native と spawned（1c が使う）：通常敵だけに付き、詰めて解いても変わらない
  ok(f.monsters.every((m) => (m.native === true) === (classify(m.id) === "normal")) && f.spawned === f.monsters.filter((m) => m.native).length, `native ${at}: 印か数が合わない`);
  if (s === 1) { const g = unpackFloor(JSON.parse(JSON.stringify(packFloor(f)))); ok(g.spawned === f.spawned && JSON.stringify(g.monsters) === JSON.stringify(f.monsters), `native ${at}: 保存の往復で変わる`); }
}

// ---------- I13③：変更の前の基準表と比べる ----------
const base = JSON.parse(readFileSync(join(ROOT, "tools", "fixtures", "stage1-count-baseline.json"), "utf-8")) as Record<CountDiff, CountRow[]> & { seeds: number };
const now = countTable(newWorld, genFloor);
const moved: string[] = [];
ok(base.seeds === COUNT_SEEDS, "I13③ 基準表の seed 数が違う");
for (const diff of COUNT_DIFFS) {
  ok(base[diff].length === 50, `I13③ ${diff}: 基準表が50階ぶん無い`);
  for (let d = 1; d <= 50; d++) {
    const a = base[diff][d - 1], b = now[diff][d - 1], gap = b.normal - a.normal, slots = requiredSlots(d) - oldSlots(d);
    ok(Math.abs(gap) <= 1.0, `I13③ 深度${d} ${diff}: 通常敵の平均が ${a.normal} → ${b.normal}`);
    ok(a.lord === oldSlots(d), `I13③ 深度${d}: 基準表の主の数が旧い式と違う`);
    // 差が出てよいのは、総数が上限に達していて、主・関所・中ボスの有無で1枠が入れ替わった階だけ＝総数は同じ
    const total = (r: CountRow) => r.normal + r.elite + r.gate + r.lord;
    if (Math.abs(gap) > 1e-9) ok(Math.abs(total(a) - total(b)) < 1e-9 && Math.abs(total(b) - monsterHardcap(d, diffMods(diff))) < 1e-9, `I13③ 深度${d} ${diff}: 通常敵の差 ${gap.toFixed(2)} を、上限の中の枠の入れ替わりで説明できない（総数 ${total(a)} → ${total(b)}）`);
    if (Math.abs(gap) > 1e-9) { moved.push(`${diff} 深度${d}: ${a.normal} → ${b.normal}（枠 ${slots >= 0 ? "+" : ""}${slots}）`); }
  }
}

console.log(`stage1-frame-check: ${checks} checks / ${fails} fail`);
console.log(`  中ボス: 目標 ${sum.eliteWant}・置けた ${sum.elitePlaced}・空き無し ${sum.eliteNoSpace}・上限 ${sum.eliteCapped} ／ 取り巻き: 目標 ${sum.escortWant}・置けた ${sum.escortPlaced}・上限 ${sum.escortCapped}（深度1〜50）`);
console.log(`  通常敵の平均が基準表と違う深度: ${moved.length} 件${moved.length ? "\n    " + moved.join("\n    ") : ""}`);
for (const p of problems) console.log("  ❌ " + p);
process.exit(fails ? 1 : 0);
