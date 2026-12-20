// 街の扉まで歩く操作だけを繰り返す道具（設計書 docs/stage-1-foundation-design.md §11.7 の 9「調べる」）。
//   扉で街へ戻った状態を作り、「開き直して、慰霊碑の傍の扉まで歩く」を n 回くり返して、着かなかった回の経過を残す。
//   容量確認の合否には使わない。使い捨ての配信元（記憶域が空）でだけ始める。walk-loop.mjs から開く。
//   指定: ?n=回数&size=大|中|小|無し
import { makeGame } from "./game.ts";
import { DEPTH, keysNow, material, setup } from "./setup.ts";
import { sizesOf } from "./plan.ts";

const $ = (id: string) => document.getElementById(id)!;
const say = (s: string) => { $("log").textContent += s + "\n"; };
const out = (stage: string, extra: Record<string, unknown> = {}) => { (window as any).__walk = { stage, ...extra }; $("result").textContent = `${stage} ${JSON.stringify(extra).slice(0, 400)}`; };
const game = makeGame($("game") as HTMLIFrameElement, say);

async function main() {
  const q = new URLSearchParams(location.search), n = Number(q.get("n") ?? 20), size = sizesOf(q.get("size") ?? "無し")[0] ?? "無し";
  if (keysNow().length) return out("blocked", { why: "記憶域が空ではない。何も書かず、始めない" });
  const why = setup(size, material().start);
  if (why) return out("blocked", { why });
  await game.open(); await game.resume();
  if (!(await game.doorToTown())) return out("error", { why: "扉で街へ戻れない" });
  const fails: { i: number; note: string }[] = [], ms: number[] = [];
  /** 扉の升の隣（上下左右）に自分が居るか。隣に居る間、扉の升に立った住人は動かない。 */
  const beside = () => { const p = (($("game") as HTMLIFrameElement).contentWindow as any).__dbg().townPlayer; return Math.abs(p.x - 28) + Math.abs(p.y - 30) <= 1; };
  let ok = 0, hidden = 0, stuck = 0;
  for (let i = 1; i <= n; i++) {
    out("running", { i, n, ok, fails: fails.length });
    const t0 = Date.now();
    try {
      await game.open(); const st = await game.resume();
      if (st?.mode !== "town") throw new Error(`街に居ない（${st?.mode}）`);
      if (!game.doorOnScreen()) { hidden++; if (beside()) stuck++; } // 住人が扉の升に立って始まった回。stuck は、そのうち自分が隣に居た回
      const w = await game.walkToTownDoor();
      if ("fail" in w) fails.push({ i, note: `${w.fail}: ${w.note}` });
      else if (!w.door.includes(`深度${DEPTH}`)) fails.push({ i, note: `扉の行き先が違う: ${w.door.slice(0, 40)}` });
      else ok++;
      await game.dismiss();
    } catch (e) { fails.push({ i, note: `止まった: ${(e as Error).message}` }); }
    ms.push(Date.now() - t0);
  }
  await game.close();
  out("done", { n, size, ok, hidden, stuck, fails, slowest: Math.max(0, ...ms), mean: Math.round(ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length)) });
}
main().catch((e) => out("error", { why: e?.message ?? String(e) }));
