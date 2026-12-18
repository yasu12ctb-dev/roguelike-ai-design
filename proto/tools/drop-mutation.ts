// 武具の落ちる量の検査そのものの検査（手動・CI 外）。設計書 §11 の I16・I17 の「壊して確かめること」を写しの中で起こし、
// tools/drop-budget.ts が狙った不変条件で落ちることを確かめる。作業ツリーは変えない。
// 実行: node --experimental-strip-types tools/drop-mutation.ts
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "src/loot.ts", D = "src/dungeon.ts", M = "src/web/main.ts";
type Mut = { id: string; what: string; expect: RegExp; edits: [string, string, string][] };
const MUTS: Mut[] = [
  { id: "I16-a", what: "討伐の量を2個にする", expect: /❌ I16 深度\d+: 1階あたり/, edits: [[L, "KILL_GEAR_BUDGET = 0.5;", "KILL_GEAR_BUDGET = 2;"]] },
  { id: "I16-b", what: "所見が無いときの代わりの武具を戻す", expect: /❌ I16 深度\d+: 1階あたり/, edits: [[L, '{ kind: "gold", gold: 5 + Math.round(depth * 0.35) + rng.int(4) }', '{ kind: "gear", item: rollItem(depth, rng) }']] },
  { id: "I16-c", what: "宝箱の武具を1箱ごとの定数へ戻す", expect: /❌ I16 深度\d+: 1階あたり/, edits: [[L, "gearFrom + CHEST_GEAR_BUDGET / chests", "gearFrom + 0.31"]] },
  { id: "I16-d", what: "宝箱の秘宝を前の式へ戻す", expect: /❌ I16 深度\d+〜\d+: 宝箱の秘宝が/, edits: [[L, "relic = chestRelicBudget(depth) / chests", "relic = depth < 20 ? 0 : Math.min(0.18, 0.04 + (depth - 20) * 0.004)"]] },
  { id: "I16-e", what: "秘宝の段階を平らにする", expect: /❌ I16 深度40〜49: 宝箱の秘宝の目安/, edits: [[L, "depth < 50 ? 0.20 : 0.25", "0.15"]] },
  { id: "I16-f", what: "関所の武具を確定でなくする", expect: /❌ I16 深度5: 主・関所の確定の武具/, edits: [[L, 'boss !== "elite" || rng', 'boss === "area" || rng']] },
  { id: "I16-g", what: "関所にも秘宝を落とさせる", expect: /❌ I16 深度25: 関所が秘宝/, edits: [[L, 'boss !== "area" || depth < ARTIFACT_MIN_DEPTH', 'boss === "elite" || depth < ARTIFACT_MIN_DEPTH']] },
  { id: "I16-h", what: "主の秘宝を減らす", expect: /❌ I16 深度20: 主の秘宝/, edits: [[L, "Math.min(0.6, 0.35 +", "Math.min(0.6, 0.15 +"]] },
  { id: "I16-i", what: "画面側で武具を直に抽選する", expect: /❌ I16 武具を抽選する箇所/, edits: [[M, "    if (gear) pendingDrops.push(gear);", "    if (gear) pendingDrops.push(gear, rollItem(floor!.depth, rng));"]] },
  { id: "I17-a", what: "印の判定を外す", expect: /❌ I17 印の無い個体/, edits: [[L, "!mon.native || mon.boss", "mon.boss"]] },
  { id: "I17-b", what: "増殖の子に印を付ける", expect: /❌ I17 増殖の子/, edits: [[D, "hp: k.hp, x: b.x, y: b.y, awake: true, intent: null }", "hp: k.hp, x: b.x, y: b.y, awake: true, intent: null, native: true }"]] },
  { id: "I17-c", what: "残響の影に印を付ける（画面側）", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null, native: true });"]] },
  { id: "I17-f", what: "残響の影に、単引用符の添字で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); floor.monsters.at(-1)!['native'] = true;"]] },
  { id: "I17-g", what: "残響の影に、複合代入で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); floor.monsters.at(-1)!.native ||= true;"]] },
  { id: "I17-h", what: "残響の影に、変数に入れた名前の添字で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 文字列\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); { const key = \"native\"; floor.monsters.at(-1)![key] = true; }"]] },
  { id: "I17-i", what: "残響の影に、置換なしのテンプレート文字列の添字で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); floor.monsters.at(-1)![`native`] = true;"]] },
  { id: "I17-j", what: "残響の影に、分割代入で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); [floor.monsters.at(-1)!.native] = [true];"]] },
  { id: "I17-k", what: "残響の影に、Object.assign と引用符つきの名前で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); Object.assign(floor.monsters.at(-1)!, { 'native': true });"]] },
  { id: "I17-l", what: "native という名前の変数を作る（表に無い出現）", expect: /❌ I17 native の出現.*setupEchoBoard その他\":2/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); { const native = true; floor.monsters.at(-1)!.awake = native; }"]] },
  { id: "I17-d", what: "1体あたりの上限を外す", expect: /❌ I17 敵が1体の階の上限/, edits: [[L, "Math.min(KILL_GEAR_CAP, KILL_GEAR_BUDGET / floor.spawned)", "KILL_GEAR_BUDGET / floor.spawned"]] },
  { id: "I17-e", what: "生成時の数でなく今いる敵の数で割る", expect: /❌ I17 生成時の数が無い階/, edits: [[L, "|| !floor.spawned) return null;", ") return null;"], [L, "KILL_GEAR_BUDGET / floor.spawned)", "KILL_GEAR_BUDGET / (floor.spawned || 1))"]] },
];
function run(edits: Mut["edits"]): { code: number | null; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "drop-mut-"));
  try {
    for (const d of ["src", "tools"]) cpSync(join(ROOT, d), join(dir, d), { recursive: true, filter: (p) => !/\/shots\d*(\/|$)/.test(p) });
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    for (const [file, a, b] of edits) {
      const p = join(dir, file), s = readFileSync(p, "utf-8");
      if (s.split(a).length !== 2) throw new Error(`置換先が1か所でない: ${file}: ${a}`);
      writeFileSync(p, s.replace(a, () => b));
    }
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, "tools", "drop-budget.ts")], { encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const base = run([]);
let hits = 0;
console.log(`${base.code === 0 ? "✅" : "❌"} 無改変の写しは通る`);
for (const m of MUTS) {
  const r = run(m.edits), hit = r.code !== 0 && m.expect.test(r.out);
  if (hit) hits++;
  const line = r.out.split("\n").find((l) => m.expect.test(l))?.trim() ?? r.out.trim().split("\n").slice(0, 3).join(" / ");
  console.log(`${hit ? "✅" : "❌"} ${m.id} ${m.what} → ${line.length > 130 ? `${line.slice(0, 60)}…${line.slice(-68)}` : line}`);
}
console.log(`drop-mutation: ${MUTS.length} 件中 ${hits} 件を検出`);
process.exit(base.code === 0 && hits === MUTS.length ? 0 : 1);
