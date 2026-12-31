// 偽の Firebase CLI（試験用）。何も送らず、呼ばれ方を「動かした場所の隣の calls.jsonl」へ1行書く。
//   出力フォルダの隣の mode.txt で、終わり方を選ぶ: ok＝成功／fail＝失敗／killed＝途中で切れる
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
const side = join(process.cwd(), "..");
appendFileSync(join(side, "calls.jsonl"), JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env).sort(), cwd: process.cwd() }) + "\n");
let mode = "ok"; try { mode = readFileSync(join(side, "mode.txt"), "utf8").trim(); } catch { /* 既定 */ }
if (mode === "killed") process.kill(process.pid, "SIGKILL");
process.exitCode = mode === "fail" ? 1 : 0;
