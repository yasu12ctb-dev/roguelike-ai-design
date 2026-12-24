// 街の扉まで歩く操作だけを繰り返す道具（設計書 docs/stage-1-foundation-design.md §11.7 の 9「調べる」）。
//   扉で街へ戻った状態を作り、「開き直して、慰霊碑の傍の扉まで歩く」を n 回くり返して、着かなかった回の経過を残す。
//   容量確認の合否には使わない。使い捨ての配信元（記憶域が空）でだけ始める。walk-loop.mjs から開く。
//   鍵も控えも見ずに記憶域へ書くので、確認のページとは別の配信（serve.mjs の start({ walk: true })）にだけ載る。
//   指定: ?n=回数&size=大|中|小|無し&at=x,y&sends=手数&ms=時間&dead=効かない手&away=離れるための手&wait=待ち
//   at  固定試験用。扉で街へ戻った直後の記憶域を、街での自分の升だけ x,y に書き換えて写しを取り、毎回その写しへ戻してから開き直す。
//       住人の置かれ方は「読み込んだ時刻」と「世界の年代記の行数」で決まる（main.ts の rng）。歩く途中で住人にぶつかって
//       出会いの場面に答えると年代記が増えるので、時計の固定（e2e-lib.mjs の pinClock）だけでは同じ置かれ方にならない。
//       毎回同じ記録から始めれば、時計の固定と合わせて、毎回同じ置かれ方になる。
//   sends・ms・dead・away・wait  歩く操作の上限を、この回だけ変える（試験が、短い上限で同じ経路を通すため）。
//       上限を変えられるのは、このページだけ。確認のページ（page.ts）は値を渡さず、URL に書かれても読まない。
import { KEYS, encodeWorld, openWorld } from "../../src/save-format.ts";
import { makeGame, type WalkLimits } from "./game.ts";
import { DEPTH, keysNow, material, setup } from "./setup.ts";
import { sizesOf } from "./plan.ts";

const $ = (id: string) => document.getElementById(id)!;
const say = (s: string) => { $("log").textContent += s + "\n"; };
const out = (stage: string, extra: Record<string, unknown> = {}) => { (window as any).__walk = { stage, ...extra }; $("result").textContent = `${stage} ${JSON.stringify(extra).slice(0, 400)}`; };
const game = makeGame($("game") as HTMLIFrameElement, say);

async function main() {
  const q = new URLSearchParams(location.search), n = Number(q.get("n") ?? 20), size = sizesOf(q.get("size") ?? "無し")[0] ?? "無し";
  const at = q.get("at")?.split(",").map(Number) as [number, number] | undefined;
  const lim: Partial<WalkLimits> = {};
  for (const key of ["sends", "ms", "dead", "away", "wait"] as const) { const v = q.get(key); if (v !== null && Number.isFinite(Number(v))) lim[key] = Number(v); }
  if (keysNow().length) return out("blocked", { why: "記憶域が空ではない。何も書かず、始めない" });
  const why = setup(size, material().start);
  if (why) return out("blocked", { why });
  await game.open(); await game.resume();
  if (!(await game.doorToTown())) return out("error", { why: "扉で街へ戻れない" });
  /** 固定試験の、毎回の始まりの記憶域（全部のキーと値）。at が無ければ null で、前の回の続きから始める。 */
  let fixed: [string, string][] | null = null;
  if (at) {
    await game.close();
    const o = openWorld(localStorage.getItem(KEYS.world) ?? "");
    if (o.state !== "ok") return out("error", { why: "支度: 世界の記録が解けない" });
    o.world.town.pos = { x: at[0], y: at[1] };
    localStorage.setItem(KEYS.world, encodeWorld(o.world));
    fixed = keysNow().map((k) => [k, localStorage.getItem(k)!]);
  }
  const restore = async () => { if (!fixed) return; await game.close(); localStorage.clear(); for (const [k, v] of fixed) localStorage.setItem(k, v); };
  /** 記憶域の全部のキーと値の指紋（毎回同じ記録から始まったかを、試験が見る）。 */
  const printNow = () => { let x = 0x811c9dc5; for (const k of keysNow().sort()) for (const s of [k, localStorage.getItem(k)!]) for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); } return (x >>> 0).toString(16); };
  const fails: { i: number; note: string }[] = [], ms: number[] = [];
  /** 扉の升の隣（上下左右）に自分が居るか。隣に居る間、扉の升に立った住人は動かない。 */
  const beside = () => { const [x, y] = game.townAt(); return Math.abs(x - 28) + Math.abs(y - 30) <= 1; };
  const starts: string[] = [], prints: string[] = [];
  let ok = 0, hidden = 0, stuck = 0;
  /** 着いた回の、送ったキーの回数と最後の14手（試験が、実際に送られたキーと突き合わせる）。 */
  const walks: { i: number; sent: number; trace: string[] }[] = [];
  /** 歩く操作を始めた時点と、返った時点（このページの performance.now()）。試験は、この間の入力だけを、歩く操作の入力として数える。 */
  const spans: { i: number; from: number; to: number }[] = [];
  for (let i = 1; i <= n; i++) {
    out("running", { i, n, ok, fails: fails.length });
    const t0 = Date.now();
    try {
      await restore(); prints.push(printNow());
      await game.open(); const st = await game.resume();
      if (st?.mode !== "town") throw new Error(`街に居ない（${st?.mode}）`);
      starts.push(game.townAt().join(","));
      if (!game.doorOnScreen()) { hidden++; if (beside()) stuck++; } // 住人が扉の升に立って始まった回。stuck は、そのうち自分が隣に居た回
      const from = performance.now(), w = await game.walkToTownDoor(lim);
      spans.push({ i, from, to: performance.now() });
      if ("fail" in w) fails.push({ i, note: `${w.fail}: ${w.note}` });
      else if (!w.door.includes(`深度${DEPTH}`)) fails.push({ i, note: `扉の行き先が違う: ${w.door.slice(0, 40)}` });
      else { ok++; walks.push({ i, sent: w.sent, trace: w.trace }); }
      await game.dismiss(); // 次の回の支度（歩く操作の外）
    } catch (e) { fails.push({ i, note: `止まった: ${(e as Error).message}` }); }
    ms.push(Date.now() - t0);
  }
  await game.close();
  out("done", { n, size, ok, hidden, stuck, starts: [...new Set(starts)], prints: [...new Set(prints)], fails, walks, spans, slowest: Math.max(0, ...ms), mean: Math.round(ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length)) });
}
main().catch((e) => out("error", { why: e?.message ?? String(e) }));
