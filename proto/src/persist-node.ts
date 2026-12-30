// Node 専用の永続化（demo.ts / cli.ts 用）。ブラウザは localStorage を使う（web/main.ts）。
//   中身の形と読み込みの判定は web と同じ（save-format.ts）。旧い save/world.json には触れない。

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, constants } from "node:fs";
import { dirname } from "node:path";
import { recordArmory } from "./armory.ts";
import { encodeWorld, openWorld } from "./save-format.ts";
import type { World } from "./types.ts";

export function saveWorld(world: World, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  recordArmory(world); // 武具図鑑の取りこぼしの受け皿（web の save と同じ）
  writeFileSync(path, encodeWorld(world), "utf-8");
}

/** 判定を通らないファイルは例外＝呼び側は止まり、上書きしない。 */
export function loadWorld(path: string): World {
  const opened = openWorld(readFileSync(path, "utf-8").trim());
  if (opened.state === "ok") return opened.world;
  throw new Error(opened.state === "newer" ? `新しい版のセーブです: ${path}` : `読めないセーブです: ${path}`);
}

/** 既存のセーブを、まだ無い最小の番号の名前へ複写する（前の退避を置き換えない）。無ければ何もしない。失敗は例外。 */
export function backupWorld(path: string): string | null {
  if (!existsSync(path)) return null;
  for (let n = 1; ; n++) {
    const to = `${path.replace(/\.txt$/, "")}.bak-${n}.txt`;
    try { copyFileSync(path, to, constants.COPYFILE_EXCL); return to; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
}
