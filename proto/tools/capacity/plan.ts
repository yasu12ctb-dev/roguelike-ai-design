// 容量確認の「予定の項目の一覧」「結果の当てはめ方」「判定」（設計書 docs/stage-1-foundation-design.md §11.7 の 8）。
//   画面にも記憶域にも触れないので、Node で試験できる（judge-check.ts）。
//   決まり: 項目の名前と数は、結果で変えない。正式な結果として扱うのは、項目の名前が予定の一覧と過不足なく同じ回だけ。

/** 旧キーの状態。確かめる順（大 → 中 → 小 → 無し）。開き直しは、指定の最後の状態で1回。 */
export const SIZES = ["大", "中", "小", "無し"] as const;
export type Size = (typeof SIZES)[number];
export type Route = "ア" | "イ" | "ウ";
/** 合＝期待どおり／否＝保存の結果が期待と違う／不能＝操作が届かない・実施していない・確かめにならない。 */
export type Mark = "合" | "否" | "不能";
export type Item = { name: string; mark: Mark; detail: string };
export type Verdict = "合格" | "不合格" | "判定不能";

export const START = "出発点";
/** 経路ごとの5項目（§11.2 の番号）。 */
export const STEPS = ["1 操作の前は期待と違う", "2 操作が届いた", "3 記憶域が期待どおり", "4 開き直した画面が期待どおり", "5 旧キーが変わらない"] as const;
export const REOPEN = "6 閉じて開き直しても記憶域が同じ";
export const tagOf = (size: Size) => `旧キー${size}・`;
export const nameOf = (size: Size, route: Route, what: string) => `${tagOf(size)}${route} ${what}`;
export const probeName = (route: "ア" | "イ") => `検査の確認 ${route}`;

/** URL の指定から、確かめる状態を決める。指定が無ければ全部。順番は SIZES の順に直す。 */
export const sizesOf = (q: string | null): Size[] => (q === null ? [...SIZES] : SIZES.filter((s) => q.split(/[,、]/).map((x) => x.trim()).includes(s)));

/** 予定の項目の一覧。正式な回（4つの状態）は 2＋17×4＋1＝71件。ウは イ の終わりの状態から始めるので、出発点の項目は無い。 */
export function planOf(sizes: readonly Size[]): string[] {
  const out = [probeName("ア"), probeName("イ")];
  sizes.forEach((s, i) => {
    for (const r of ["ア", "イ"] as const) { out.push(nameOf(s, r, START)); for (const st of STEPS) out.push(nameOf(s, r, st)); }
    if (i === sizes.length - 1) out.push(nameOf(s, "イ", REOPEN));
    for (const st of STEPS) out.push(nameOf(s, "ウ", st));
  });
  return out;
}

/** 1つの経路で見たこと。 */
export type Seen = {
  /** 操作の前の記憶域が、期待と違っていたか（違っていないと、古い値のままでも合になってしまう）。 */
  before: boolean;
  /** 操作が届いたか。動いている画面の状態で見る（記憶域では見ない）。届かなかったときの経過が note。 */
  reached: boolean; note: string;
  /** 操作の直後の記憶域が、期待と違う点。 */
  d3: string[];
  /** 開き直した画面が期待と違う点（diff）。操作が届かず確かめられなかったときは unable に理由。 */
  d4: { diff: string[]; unable?: string };
  /** 旧キーの変化（操作の直後と、開き直したあと）。 */
  d5: string[];
};
/** 1〜5 の結果（§11.7 の 8「結果の当てはめ方」の 4・5・6）。
 *  操作が届かなければ 2・3・4 は不能（操作が無いのに記録が作られていないことを、否に数えない）。
 *  操作の前から期待どおりなら 1・3 は不能。それ以外は見たとおり。 */
export function marksOf(o: Seen): [Mark, string][] {
  const j = (xs: string[]) => xs.join("／");
  const m1: [Mark, string] = o.before ? ["合", ""] : ["不能", "操作の前から期待どおり。古い値のままでも合になってしまう"];
  const m2: [Mark, string] = o.reached ? ["合", ""] : ["不能", o.note];
  const m3: [Mark, string] = !o.reached ? ["不能", "操作が届かなかったので、保存の結果を確かめられない"] : !o.before ? ["不能", "操作の前から期待どおりで、確かめにならない"] : o.d3.length ? ["否", j(o.d3)] : ["合", ""];
  const m4: [Mark, string] = !o.reached ? ["不能", "操作が届かなかったので、実施していない"] : o.d4.diff.length ? ["否", j(o.d4.diff)] : o.d4.unable ? ["不能", o.d4.unable] : ["合", ""];
  const m5: [Mark, string] = o.d5.length ? ["否", j(o.d5)] : ["合", ""];
  return [m1, m2, m3, m4, m5];
}

/** 検査の確認（詰め物で埋めて、操作は届くのに 3 が否を出すこと）の結果。
 *  不能を先に見る: 出発点が入らない → 詰め物が1文字も入らない → 操作が届かない。そのあとで 3 を見る。 */
export function probeMark(p: { start: string | null; pad: number; reached: boolean; note: string; d3: string[]; kept: string }): [Mark, string] {
  if (p.start) return ["不能", `出発点が入らない（${p.start}）`];
  if (p.pad <= 0) return ["不能", "詰め物が1文字も入らない"];
  if (!p.reached) return ["不能", `操作が届かなかったので、保存が入らないことを確かめられない（${p.note}）`];
  if (p.d3.length) return ["合", `${p.kept}／${p.d3.join("／")}`];
  return ["否", "操作は届いたのに、3 が否を出さない"];
}

/** まだ結果の無い項目を、予定の名前のまま不能で埋める（回の中断・経路を実施しなかったとき）。 */
export function fillRest(plan: readonly string[], items: readonly Item[], reason: string, only: (name: string) => boolean = () => true): Item[] {
  const have = new Set(items.map((i) => i.name));
  return [...items, ...plan.filter((n) => !have.has(n) && only(n)).map((name) => ({ name, mark: "不能" as const, detail: reason }))];
}

/** 項目の名前が、予定の一覧と過不足なく同じか（重複も無い）。 */
export function complete(plan: readonly string[], items: readonly Item[]): boolean {
  const names = items.map((i) => i.name);
  return names.length === plan.length && new Set(names).size === names.length && plan.every((n) => names.includes(n));
}

export const verdictOf = (items: readonly Item[]): Verdict => (items.some((i) => i.mark === "否") ? "不合格" : items.some((i) => i.mark === "不能") || !items.length ? "判定不能" : "合格");
const count = (items: readonly Item[]) => ({ 合: items.filter((i) => i.mark === "合").length, 否: items.filter((i) => i.mark === "否").length, 不能: items.filter((i) => i.mark === "不能").length });

export type Summary = {
  /** 正式な結果として扱えるか（種類が正式・段階が完了か中断・項目が予定と過不足なく同じ）。 */
  formal: boolean;
  /** 項目が予定の一覧とそろっているか。 */
  complete: boolean;
  probes: Item[];
  /** 検査の確認が2つとも合か。合でなければ、状態ごとの判定は関門に使えない。 */
  probesOk: boolean;
  /** 判定は、正式な結果として扱える回にだけ持たせる（それ以外は null）。 */
  bySize: { size: Size; verdict: Verdict | null; 合: number; 否: number; 不能: number }[];
  overall: Verdict | null;
  total: { 合: number; 否: number; 不能: number };
};
export function summarize(r: { kind: "正式" | "部分"; ended: boolean; sizes: readonly Size[]; plan: readonly string[]; items: readonly Item[] }): Summary {
  const whole = complete(r.plan, r.items), probes = r.items.filter((i) => i.name.startsWith("検査の確認 "));
  const formal = r.kind === "正式" && r.ended && whole;
  return {
    formal, complete: whole, probes,
    probesOk: probes.length === 2 && probes.every((i) => i.mark === "合"),
    bySize: r.sizes.map((size) => { const mine = r.items.filter((i) => i.name.startsWith(tagOf(size))); return { size, verdict: formal ? verdictOf(mine) : null, ...count(mine) }; }),
    overall: formal ? verdictOf(r.items) : null, total: count(r.items),
  };
}

/** 結果の欄に出す文。部分試験と、正式として扱えない回には「合格」「不合格」の語を使わない。 */
export function reportOf(r: { kind: "正式" | "部分"; ended: boolean; sizes: readonly Size[]; plan: readonly string[]; items: readonly Item[]; reason?: string }): string {
  const s = summarize(r), lines: string[] = [];
  const marks = (x: { 合: number; 否: number; 不能: number }) => `合${x.合}・否${x.否}・不能${x.不能}`;
  const probes = `検査の確認: ${(["ア", "イ"] as const).map((p) => `${p} ${s.probes.find((i) => i.name === probeName(p))?.mark ?? "結果なし"}`).join("・")}`;
  if (s.formal) {
    lines.push(`容量確認（正式）: 全体 ${s.overall}（${marks(s.total)}）`, probes);
    for (const b of s.bySize) lines.push(`旧キー${b.size}: ${b.verdict}（${marks(b)}）${s.probesOk ? "" : "　※検査の確認が合でないので、関門には使えない"}`);
  } else {
    lines.push(r.kind === "部分" ? `部分試験（合否ではない）。範囲: ${r.sizes.join("・") || "検査の確認だけ"}` : !r.ended ? "終わったことを控えに確定できていない回なので、合否を出さない" : "項目の一覧がそろっていないので、合否を出さない");
    lines.push(probes);
    for (const b of s.bySize) lines.push(`旧キー${b.size}: ${marks(b)}`);
  }
  if (r.reason) lines.push(`中断: ${r.reason}`);
  const list = (m: Mark) => r.items.filter((i) => i.mark === m).map((i) => i.name);
  if (list("否").length) lines.push(`否: ${list("否").join("、")}`);
  if (list("不能").length) lines.push(`不能: ${list("不能").join("、")}`);
  return lines.join("\n");
}
