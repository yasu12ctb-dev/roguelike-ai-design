// 試験版の配信：送信直前の照合と、1回だけの送信（正本＝docs/trial-hosting-design.md §4 の手順3・4）。
//   結果の照合はしない（verify.mjs result で、別に行う）。再送・差し戻し・停止・プロジェクトの作成は、この道具ではできない。
//   ユーザーの承認のあとに、1回の承認につき1回だけ動かす:
//     node tools/trial-hosting/deploy.mjs --sha SHA --out 出力 --files 6点の指紋 --config 設定のハッシュ --approved "承認のときの状態" --history h.json --account 承認アカウント --previous none|reflected|closed
//   --previous＝前の送信がどうなったか（人が作業記録で確かめて答える）。none＝まだ送信していない／reflected＝「反映」と決まった／closed＝異常が終わったとユーザーが決めた。ほかの答えでは送らない。
//   終わり方: 2・3＝CLI を起動する前に止めた（何も送っていない。3 は異常＝設計書 §5）／0・4＝CLI を起動した（結果は決まっていない）
import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, realpathSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { REPO, checkSource, iconsAt } from "./build.mjs";
import { beforeSend, checkOutput, currentState, hostOf, isMain, loadHistory, observe, parseState, readArgs, readTarget, stateText } from "./verify.mjs";

/** 認証や接続先を変えうる環境変数。1つでもあれば止まる。値は出さない。 */
export const authVars = (env) => Object.keys(env).filter((k) => /^(FIREBASE|GOOGLE|GCLOUD|GCP|CLOUDSDK)_/i.test(k)).sort();
const KEEP = ["HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE"];
export const childEnv = (env) => Object.fromEntries(KEEP.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));

/** 入っている Firebase CLI。版は package.json から読む（確かめるために CLI を起動しない）。 */
export function findCli(env) {
  for (const d of (env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const p = join(d, "firebase");
    try { accessSync(p, constants.X_OK); } catch { continue; }
    const script = realpathSync(p);
    for (let dir = dirname(script); dir !== dirname(dir); dir = dirname(dir)) {
      try { const j = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")); if (j.name === "firebase-tools") return { script, version: j.version }; } catch { /* 上の階へ */ }
    }
    throw new Error("PATH の firebase が firebase-tools ではない");
  }
  throw new Error("Firebase CLI が見つからない");
}
/** 承認アカウントが、この端末でログイン済みか。CLI の設定を読むだけで、中身は出さない。 */
export function isLoggedIn(account, env) {
  try {
    const c = JSON.parse(readFileSync(join(env.HOME, ".config/configstore/firebase-tools.json"), "utf8"));
    return [{ user: c.user, tokens: c.tokens }, ...(c.additionalAccounts ?? [])].some((a) => a.user?.email === account && !!a.tokens?.refresh_token);
  } catch { return false; }
}
export const commandOf = (target, account, sha) => ["deploy", "--only", "hosting", "--project", target.projectId, "--config", "firebase.json", "--account", account, "--message", `trial ${sha}`];

class Stop extends Error { constructor(message, anomaly = false) { super(message); this.anomaly = anomaly; } }

/** deps は試験のためのもの（偽の CLI・応答・リポジトリ）。コマンドとして動かすときは、いつも既定のものを使う。 */
export async function deploy(argv, { target: givenTarget, env = process.env, repo = REPO, tip, fetcher, cli, loggedIn = isLoggedIn, say = console.log } = {}) {
  let run;
  try {
    // ---- ここから CLI の起動まで、読むだけ ----
    const a = readArgs(argv, ["sha", "out", "files", "config", "approved", "history", "account", "previous"]);
    if (!["none", "reflected", "closed"].includes(a.previous)) throw new Stop("前の送信が終わっていない", true);
    const vars = authVars(env); if (vars.length) throw new Stop(`認証か接続先の環境変数がある: ${vars.join(" ")}`);
    if (!/^[^\s@-][^\s@]*@[^\s@]+$/.test(a.account)) throw new Stop("アカウントの書き方が違う");
    const target = givenTarget ?? readTarget(), out = resolve(a.out);
    checkSource(a.sha, { repo, ...(tip ? { tip } : {}) });
    const c = checkOutput(out, { target, sha: a.sha, icons: iconsAt(repo, a.sha) });
    if (c.bad.length) throw new Stop(`出力の検査に通らない:\n${c.bad.join("\n")}`);
    if (c.print !== a.files) throw new Stop("6点が、承認したものと違う");
    if (c.config !== a.config) throw new Stop("設定が、承認したものと違う");
    const found = cli ?? findCli(env);
    if (!loggedIn(a.account, env)) throw new Stop("承認アカウントでログインしていない");
    const approved = parseState(a.approved);
    const now = currentState(loadHistory(a.history), await observe(target, { knownApps: [c.app], ...(fetcher ? { fetcher } : {}) }));
    if (!beforeSend(now, approved)) throw new Stop(`送信直前の照合に通らない\n  承認のとき: ${stateText(approved)}\n  いま:       ${stateText(now)}`, true);
    say(`配信先: ${hostOf(target)}（プロジェクト ${target.projectId}）\n対象: ${a.sha}\nNode ${process.version}・firebase-tools ${found.version}\n送信を1回だけ行う。`);
    run = { script: found.script, args: commandOf(target, a.account, a.sha), cwd: out, env: childEnv(env) };
  } catch (e) {
    say(`CLI を起動する前に止めた（何も送っていない）: ${e.message}${e.anomaly ? "\n異常。設計書 §5 のとおり、何もせずに報告する。" : "\n原因を直して、手順1からやり直せる。"}`);
    return e.anomaly ? 3 : 2;
  }
  // ---- ここから先は、何があっても「送ったもの」として扱う。やり直さない ----
  const code = await new Promise((done) => {
    const p = spawn(process.execPath, [run.script, ...run.args], { cwd: run.cwd, env: run.env, stdio: ["ignore", "inherit", "inherit"], shell: false });
    p.once("error", () => done(null)); p.once("close", (n) => done(n));
  });
  say(`CLI を起動した（終了コード ${code ?? "なし"}）。送信の結果は、まだ決まっていない。再送しない。\n公開履歴を写し直し、verify.mjs result で決める。`);
  return code === 0 ? 0 : 4;
}
if (isMain(import.meta.url)) deploy(process.argv.slice(2)).then((c) => { process.exitCode = c; });
