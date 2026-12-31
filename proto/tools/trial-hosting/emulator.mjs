// 試験版の配信の試験：どの場面を動かすかと、Hosting エミュレータの起動（正本＝docs/trial-hosting-design.md §9「見本」と「配信する6点」）。
//   エミュレータは見本（架空の配信先）だけで動かす。候補を渡した試験では、Firebase CLI を1回も起動しない。
import { spawn } from "node:child_process";
import { childEnv } from "./deploy.mjs";

export const EMULATOR = "エミュレータ";
/** 動かす場面の名前。候補を渡したときは、--only で名指ししてもエミュレータは入らない。 */
export const scenesOf = (names, { candidate, only = "" }) => names.filter((n) => n.includes(only) && !(candidate && n === EMULATOR));

/** demo- で始まらないIDを渡すと、CLI がサイト一覧と Web 設定を外部へ取りに行く（15.16.0 の hosting/implicitInit.js）。起動する前に断る。 */
export function startEmulator({ projectId, cwd, home, cli, env = process.env }) {
  if (!/^demo-/.test(projectId)) throw new Error("エミュレータは、demo- で始まる架空のIDだけで動かす");
  return spawn(process.execPath, [cli.script, "emulators:start", "--only", "hosting", "--project", projectId, "--config", "firebase.json"], { cwd, env: { ...childEnv(env), HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
}
