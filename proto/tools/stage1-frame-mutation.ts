// 生成の枠の検査そのものの検査（手動・CI 外）。設計書 §11 の「壊して確かめること」を写しの中で起こし、
// tools/stage1-frame-check.ts が狙った不変条件で落ちることを確かめる。作業ツリーは変えない。
// 実行: node --experimental-strip-types tools/stage1-frame-mutation.ts
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const D = "src/dungeon.ts", M = "src/web/main.ts";
type Mut = { id: string; what: string; expect: RegExp; edits: [string, string, string][] };
const MUTS: Mut[] = [
  { id: "I9-a", what: "web に独自の式を足す", expect: /❌ I9 src\/web\/main\.ts/, edits: [[M, "const isBoss = isBossDepth(nd);", "const isBoss = nd % 10 === 0;"]] },
  { id: "I9-b", what: "道具に旧い8階の式を足す", expect: /❌ I9 tools\/hardcap-check\.ts/, edits: [["tools/hardcap-check.ts", "if (isBossDepth(depth)) ok(", "if (depth % 8 === 0) ok("]] },
  { id: "I9-c", what: "別の式を言い換えて件数を合わせ、旧い8階の式を足す", expect: /❌ I9 src\/web\/main\.ts: 「nd % 8」/, edits: [[M, 'if (depth >= 8) kinds.push("crumble");', 'if (depth > 7) kinds.push("crumble");'], [M, "const isBoss = isBossDepth(nd);", "const isBoss = nd % 8 === 0;"]] },
  { id: "I9-d", what: "行頭のコメントの後ろに式を書く", expect: /❌ I9 src\/web\/main\.ts: 「nd % 10」/, edits: [[M, "  const isBoss = isBossDepth(nd);", "  /* 次の階 */ const isBoss = nd % 10 === 0;"]] },
  { id: "I9-e", what: "周期を別名の定数にする", expect: /❌ I9 src\/web\/main\.ts: 「nd % LORD_EVERY」/, edits: [[M, "const isBoss = isBossDepth(nd);", "const LORD_EVERY = 10, isBoss = nd % LORD_EVERY === 0;"]] },
  { id: "I9-f", what: "許可した式を、同じファイルのもう1か所で使う", expect: /❌ I9 src\/dungeon\.ts: 「depth % SEGMENT_LEN」/, edits: [[D, "if (areaBossAt(depth, opts)) {", "if (depth % SEGMENT_LEN === 0 && !opts?.abyss) {"]] },
  { id: "I10-a", what: "奉献の除外を外す", expect: /❌ I10 深度50（奉献）/, edits: [[D, "return isBossDepth(depth) && !opts?.abyss;", "return isBossDepth(depth);"]] },
  { id: "I10-b", what: "区切りを8階へ戻す", expect: /❌ I10 深度8 /, edits: [[D, "export const SEGMENT_LEN = 10;", "export const SEGMENT_LEN = 8;"]] },
  { id: "I11-a", what: "関所を置かない", expect: /❌ I11 深度5 /, edits: [[D, "} else if (isGateDepth(depth)) {", "} else if (false) {"]] },
  { id: "I11-b", what: "枠の予約から関所を外す", expect: /❌ I14 /, edits: [[D, " + (isGateDepth(depth) ? 1 : 0)", ""]] },
  { id: "I12", what: "頭打ちを深度50へ戻す", expect: /❌ I12 深度25 /, edits: [[D, "export const DIMS_STOP_DEPTH = 24;", "export const DIMS_STOP_DEPTH = 50;"]] },
  { id: "I13-a", what: "目標数を実際の寸法から出す", expect: /❌ I13① 深度2[5-9] /, edits: [[D, "const d = countDims(depth);", "const d = floorDims(depth);"]] },
  { id: "I13-b", what: "階を狭くしすぎる", expect: /❌ I13② .*(置き切れない|空きが無い)/, edits: [[D, "({ w: 36 + Math.min(depth, DIMS_STOP_DEPTH), h: 42 + Math.min(depth, DIMS_STOP_DEPTH) })", "({ w: 14, h: 14 })"]] },
  { id: "I13-c", what: "群れの増量を半分にする", expect: /❌ I13③ .*通常敵の平均/, edits: [[D, "Math.round(count * fodderMul)", "Math.round(count * fodderMul * 0.5)"]] },
  { id: "I13-d", what: "置いていない敵を置けたと記録する", expect: /❌ I13② .*盤面の/, edits: [[D, "floor.monsters.push(m); tNormal.placed++;", "if (i !== 0) floor.monsters.push(m); tNormal.placed++;"]] },
  { id: "I14", what: "必須枠の予約を外す", expect: /❌ I14 /, edits: [[D, "monsterHardcap(depth, mods) - requiredSlots(depth, opts)", "monsterHardcap(depth, mods)"]] },
  { id: "native-a", what: "関所に通常敵の印を付ける", expect: /❌ native /, edits: [[D, 'awake: false, intent: null, boss: "gate" }', 'awake: false, intent: null, boss: "gate", native: true }']] },
  { id: "native-b", what: "印の数を数えない", expect: /❌ native /, edits: [[D, "floor.spawned = floor.monsters.filter((m) => m.native).length;", ""]] },
];

function run(edits: Mut["edits"]): { code: number | null; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "frame-mut-"));
  try {
    for (const d of ["src", "tools"]) cpSync(join(ROOT, d), join(dir, d), { recursive: true, filter: (p) => !/\/shots\d*(\/|$)/.test(p) });
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules")); // 検査が構文木を読むのに typescript を使う
    for (const [file, a, b] of edits) {
      const p = join(dir, file), s = readFileSync(p, "utf-8");
      if (s.split(a).length !== 2) throw new Error(`置換先が1か所でない: ${file}: ${a}`);
      writeFileSync(p, s.replace(a, () => b));
    }
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, "tools", "stage1-frame-check.ts")], { encoding: "utf8" });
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
  console.log(`${hit ? "✅" : "❌"} ${m.id} ${m.what} → ${line.slice(0, 130)}`);
}
console.log(`stage1-frame-mutation: ${MUTS.length} 件中 ${hits} 件を検出`);
process.exit(base.code === 0 && hits === MUTS.length ? 0 : 1);
