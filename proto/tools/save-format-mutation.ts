// 保存形式の検査そのものの検査（手動・CI 外）。設計書 §11 の「壊して確かめること」を1つずつ写しの中で起こし、
// tools/save-format-check.ts が、狙った不変条件の検査で落ちることを確かめる。作業ツリーは変えない。
// 実行: node --experimental-strip-types tools/save-format-mutation.ts
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const F = "src/save-format.ts", M = "src/web/main.ts", W = "src/world.ts", D = "src/demo.ts", A = "src/web/audio.ts";
type Mut = { id: string; what: string; expect: RegExp; edits: [string, string, string][] };
const MUTS: Mut[] = [
  { id: "I1-a", what: "窓口のキーの確認を外す", expect: /❌ I1 /, edits: [[F, "if (!own.has(k)) throw", "if (false) throw"]] },
  { id: "I1-b", what: "旧キーを消す呼び出しを足す", expect: /自己点検/, edits: [[M, "const booted: BootResult", "localStorage.removeItem(LEGACY_WORLD_KEY);\nconst booted: BootResult"]] },
  { id: "I1-c", what: "窓口を通さず新形式のキーへ書く", expect: /自己点検/, edits: [[M, "    store.set(KEYS.world, encodeWorld(world));\n  } catch {", "    localStorage.setItem(KEYS.world, encodeWorld(world));\n  } catch {"]] },
  { id: "I1-d", what: "旧キーを別名にして消す", expect: /自己点検 .*旧キーの定数/, edits: [[M, "const booted: BootResult", "const OLD_KEY = LEGACY_WORLD_KEY; localStorage.removeItem(OLD_KEY);\nconst booted: BootResult"]] },
  { id: "I1-e", what: "表に無いキーの変数で消す", expect: /自己点検 .*removeItem\(OLD_KEY\)/, edits: [[M, "const booted: BootResult", 'const OLD_KEY = "sekitsui." + "world" + ".v0"; localStorage.removeItem(OLD_KEY);\nconst booted: BootResult']] },
  { id: "I1-f", what: "設定のキーを1つ余分に消す", expect: /自己点検 .*removeItem\(BGM_KEY\)/, edits: [[A, "  try { localStorage.setItem(BGM_KEY", "  try { localStorage.removeItem(BGM_KEY); localStorage.setItem(BGM_KEY"]] },
  { id: "I1-g", what: "記憶域そのものを別名にする", expect: /自己点検 .*読めない書き方/, edits: [[M, "const booted: BootResult", "const ls = localStorage; ls.clear();\nconst booted: BootResult"]] },
  { id: "I1-h", what: "設定のキーの値を保存のキーへ替える", expect: /自己点検 .*設定のキー DPAD_KEY/, edits: [[M, 'const DPAD_KEY = "sekitsui.dpad";', "const DPAD_KEY = KEYS.world;"]] },
  { id: "demo-a", what: "デモを CLI の保存先へ書かせる", expect: /❌ デモ 新しい版の世界: CLI の保存先/, edits: [[D, 'join(saveDir, "world.v1.txt")', 'join(import.meta.dirname, "..", "save", "world.v1.txt")']] },
  { id: "demo-b", what: "デモの一時フォルダを消さない", expect: /❌ デモ .*一時フォルダが残った/, edits: [[D, "finally { rmSync(saveDir, { recursive: true, force: true }); }", "finally { /* 残す */ }"]] },
  { id: "I2-a", what: "検査値の確認を外す", expect: /I2③/, edits: [[F, "if (checksum(version, kind, json) !== m[3])", "if (false)"]] },
  { id: "I2-b", what: "検査値の対象から版を外す", expect: /I2⑥ 版だけ/, edits: [[F, "[`${version} ${kind} `, json]", "[`${kind} `, json]"]] },
  { id: "I2-c", what: "検査値の対象から種類を外す", expect: /I2⑥ 種類だけ/, edits: [[F, "[`${version} ${kind} `, json]", "[`${version} `, json]"]] },
  { id: "I2-d", what: "本文の版の照合を外す", expect: /I2④ 検査値も計算し直した/, edits: [[F, "if (!isObject(body) || body.version !== u.version)", "if (!isObject(body))"]] },
  { id: "I2-e", what: "本文の版の照合を補完のあとへ移す", expect: /I2④ 検査値も計算し直した/, edits: [[F, "if (!isObject(body) || body.version !== u.version)", "if (!isObject(body))"], [F, "return playable(world) ?", "return playable(world) && world.version === u.version ?"]] },
  { id: "I2-f", what: "補完の例外を捕まえない", expect: /I2⑤ town bad/, edits: [[F, "  } catch {\n    return { state: \"unreadable\" };\n  }", "  } finally { /* 捕まえない */ }"]] },
  { id: "I2-g", what: "difficulty の確認を外す", expect: /I2⑤ difficulty bogus/, edits: [[F, "if (typeof w.difficulty !== \"string\" || !Object.hasOwn(DIFFICULTY, w.difficulty)) return false;", ""]] },
  { id: "I2-h", what: "difficulty を継承込みで見る", expect: /I2⑤ difficulty toString/, edits: [[F, "!Object.hasOwn(DIFFICULTY, w.difficulty)", "!(w.difficulty in DIFFICULTY)"]] },
  { id: "I2-i", what: "fossils の確認を外す", expect: /I2⑤ fossils \[/, edits: [[F, "if (!isObject(f) || !isObject(f.origin) || typeof f.origin.name !== \"string\") return false;", ""]] },
  { id: "I2-j", what: "current の確認を外す", expect: /I2⑤ current/, edits: [[F, "return w.current === null || isObject(w.current);", "return true;"]] },
  { id: "I3-a", what: "版だけを 11 にする", expect: /I3 世代と版の組/, edits: [[W, "SAVE_VERSION = 10;", "SAVE_VERSION = 11;"]] },
  { id: "I3-b", what: "「新しい」を「読めない」と同じに扱う", expect: /❌ I3 /, edits: [[F, "return { state: \"newer\" };", "return { state: \"unreadable\" };"]] },
  { id: "I3-c", what: "block() の後も書く", expect: /I3 止めた後に/, edits: [[F, "if (!blocked) storage.setItem", "storage.setItem"]] },
  { id: "I3-d", what: "block() の後も消す", expect: /I3 止めた後に/, edits: [[F, "if (!blocked) storage.removeItem", "storage.removeItem"]] },
  { id: "I4-a", what: "退避の失敗を無視する", expect: /I4 .*退避に失敗/, edits: [[F, "catch { store.block(); return { state: \"halt-backup\", raw }; }", "catch { /* 無視 */ }"]] },
  { id: "I4-b", what: "退避をしない", expect: /I4 .*退避されていない/, edits: [[F, "try { store.set(KEYS.worldBak, raw); }", "try { /* しない */ }"]] },
  { id: "I5-a", what: "検査値の確認を外す（盤面）", expect: /I5 .*1文字替え/, edits: [[F, "if (checksum(version, kind, json) !== m[3])", "if (false)"]] },
  { id: "I5-b", what: "版の確認を外す", expect: /I5 .*版 9/, edits: [[F, "if (version < SAVE_VERSION) return { state: \"unreadable\" };", ""]] },
  { id: "I5-c", what: "未来の版の確認を外す", expect: /I5 .*版 11/, edits: [[F, "if (version > SAVE_VERSION) return { state: \"newer\" };", ""]] },
  { id: "I5-d", what: "種類の確認を外す", expect: /I5 .*別の種類/, edits: [[F, "if (!m || m[2] !== kind)", "if (!m)"], [F, "checksum(version, kind, json) !== m[3]", "checksum(version, m[2] as RecordKind, json) !== m[3]"]] },
  { id: "I6-a", what: "詰め替えで1マスずらす", expect: /❌ I6 /, edits: [[F, "tiles: Array.from(p.tiles, Number)", "tiles: Array.from(p.tiles.slice(1) + p.tiles[0], Number)"]] },
  { id: "I6-b", what: "2桁のタイルを通す", expect: /I6 2桁/, edits: [[F, "if (!Number.isInteger(t) || t < 0 || t > 9) throw", "if (false) throw"]] },
  { id: "I7", what: "詰め替えを外す", expect: /❌ I7 /, edits: [[F, "return { ...f, tiles, explored };", "return { ...f } as never;"], [F, "  const size = p.w * p.h;\n  if (typeof p.tiles", "  if (p) return p as never;\n  const size = p.w * p.h;\n  if (typeof p.tiles"]] },
  { id: "I8-a", what: "取り込みの判定を外す", expect: /I8 importSave/, edits: [[M, 'if (opened.state !== "ok") {', "if (false) {"]] },
  { id: "I8-b", what: "判定の前に書く", expect: /I8 importSave/, edits: [[M, "  const opened = openWorld(text);", "  store.remove(KEYS.dive);\n  const opened = openWorld(text);"]] },
];

function run(edits: Mut["edits"]): { code: number | null; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "save-mut-"));
  try {
    for (const d of ["src", "content"]) cpSync(join(ROOT, d), join(dir, d), { recursive: true });
    cpSync(join(ROOT, "tools", "save-format-check.ts"), join(dir, "tools", "save-format-check.ts"));
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    for (const [file, a, b] of edits) {
      const p = join(dir, file), s = readFileSync(p, "utf-8");
      if (s.split(a).length !== 2) throw new Error(`置換先が1か所でない: ${file}: ${a}`);
      writeFileSync(p, s.replace(a, () => b));
    }
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, "tools", "save-format-check.ts")], { encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const base = run([]);
let bad = base.code === 0 ? 0 : 1;
console.log(`${base.code === 0 ? "✅" : "❌"} 無改変の写しは通る`);
for (const m of MUTS) {
  const r = run(m.edits), hit = r.code !== 0 && m.expect.test(r.out);
  if (!hit) bad++;
  const line = r.out.split("\n").find((l) => m.expect.test(l))?.trim() ?? r.out.trim().split("\n").slice(0, 3).join(" / ");
  console.log(`${hit ? "✅" : "❌"} ${m.id} ${m.what} → ${line.slice(0, 120)}`);
}
console.log(`save-format-mutation: ${MUTS.length} 件中 ${MUTS.length + (base.code === 0 ? 0 : 1) - bad} 件を検出`);
process.exit(bad ? 1 : 0);
