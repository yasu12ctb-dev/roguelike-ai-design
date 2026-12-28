// 品の検査そのものの検査（手動・CI 外）。docs/stage-2-items-design.md §11 の G1〜G9 の「壊して確かめること」を写しの中で起こし、
// 対応する検査（src/item-check.ts・tools/drop-budget.ts・tools/stress-save.ts・src/golden.ts・tools/determinism.ts・tools/e2e-identify.mjs）が、
// 狙った不変条件で落ちることを確かめる。作業ツリーは変えない。
// 実行: node --experimental-strip-types tools/item-mutation.ts            （engine の分だけ。1分ほど）
//       PW_CHROMIUM="..." node --experimental-strip-types tools/item-mutation.ts --e2e   （実ブラウザの分も。写しの中でビルドする）
//       PW_CHROMIUM="..." node --experimental-strip-types tools/item-mutation.ts --e2e-only   （実ブラウザの分だけ。10分ほど）
//       … --e2e --only=G6-f,P1-d   （項目を id で絞る）
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const I = "src/items.ts", A = "src/armory.ts", L = "src/loot.ts", M = "src/web/main.ts";
const ITEM = "src/item-check.ts", DROP = "tools/drop-budget.ts", SAVE = "tools/stress-save.ts", GOLD = "src/golden.ts", DET = "tools/determinism.ts", E2E = "tools/e2e-identify.mjs";
type Mut = { id: string; what: string; run: string; expect: RegExp; edits: [string, string, string][] };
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
  { id: "G5-c", what: "聖遺物の佩用を、直接の代入に戻す", run: DROP, expect: /❌ G5 装備へ書く箇所が表と違う/, edits: [[M, "const { prev } = equipItem(world, relic);", "const prev = world.current!.equipment.relic; world.current!.equipment.relic = relic;"]] },
  { id: "G5-d", what: "画面側で、未鑑定の旗を直に下ろす", run: DROP, expect: /❌ G5 未鑑定の旗へ書く箇所が表と違う/, edits: [[M, "    if (!identifyOwned(world, it)) continue; // 持っていない・もう鑑定済み＝何も払わせない", "    delete it.unidentified;"]] },
  { id: "G5-e", what: "試験用の入口が、装備を直に書く", run: DROP, expect: /❌ G5 装備へ書く箇所が表と違う/, edits: [[M, "return it ? equipItem(world, it).ok : null; }, // 試験用の入口も equipItem を通る＝未鑑定は断られる", "if (it && world.current) world.current.equipment[it.slot] = it; return !!it; },"]] },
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
];

const onlyE2E = process.argv.includes("--e2e-only"), withE2E = onlyE2E || process.argv.includes("--e2e");
function run(m: Pick<Mut, "run" | "edits">): { code: number | null; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "item-mut-"));
  try {
    const browser = m.run === E2E;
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
    const r = spawnSync(process.execPath, [...(m.run.endsWith(".ts") ? ["--experimental-strip-types", "--no-warnings"] : []), join(dir, m.run)], { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: browser ? 600_000 : 240_000 });
    return { code: r.status, out: r.stdout + r.stderr + (r.error ? `\n時間切れ・起動失敗: ${r.error.message}` : "") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(","); // 項目を id で絞る（例: --e2e --only=G6-f,P1-d）
const muts = MUTS.filter((m) => (m.run === E2E ? withE2E : !onlyE2E) && (!only || only.includes(m.id)));
let hits = 0, bases = 0;
const runs = [...new Set(muts.map((m) => m.run))];
for (const script of runs) {
  const base = run({ run: script, edits: [] });
  if (base.code === 0) bases++;
  console.log(`${base.code === 0 ? "✅" : "❌"} 無改変の写しは通る: ${script}${base.code === 0 ? "" : "\n" + base.out.trim().split("\n").slice(-6).join("\n")}`);
}
for (const m of muts) {
  const r = run(m), hit = r.code !== 0 && m.expect.test(r.out);
  if (hit) hits++;
  const line = r.out.split("\n").find((l) => m.expect.test(l))?.trim() ?? r.out.trim().split("\n").slice(-3).join(" / ");
  console.log(`${hit ? "✅" : "❌"} ${m.id} ${m.what} → ${m.run}: ${hit ? "落ちた" : `落ちない（終了コード ${r.code}）`}  ${line.slice(0, 150)}`);
}
console.log(`\n=== item-mutation: 無改変 ${bases}/${runs.length} 通過・壊した ${hits}/${muts.length} 件で狙いどおり落ちた${withE2E ? "" : "（実ブラウザの分は --e2e）"} ===`);
process.exit(bases === runs.length && hits === muts.length ? 0 : 1);
