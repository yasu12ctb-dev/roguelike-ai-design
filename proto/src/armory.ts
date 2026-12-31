// 品を「世界の中の持ち主」へ書く関数の置き場（docs/stage-2-items-design.md §3.1）。DOM に触らない。
//   装備と鑑定（2a）／荷物へ入れる stowGear と主の名品（2c）／来歴と刻銘・亡骸の遺品・武具図鑑（2d）。
import { affixDesc } from "./gear-effects.ts";
import { AFFIXES, affixByKey, baseList, canEquip, engrave, forgeUnidentifiedUnique, identify, isLordUnique, lordUniqueId, uniqueCatalog } from "./items.ts";
import { intervene } from "./world.ts";
import type { Floor } from "./dungeon.ts";
import type { Armory, Fossil, Item, ItemSlot, World } from "./types.ts";

/** 装備の枠へ品を書くただ1つの関数（G5）。未鑑定の品を渡すと、何も変えずに断る。
 *  入れ替わりで外れた品は prev で返す（荷物へ入れるか・保管庫へ入れるかは呼び出し側が決める）。 */
export function equipItem(world: World, item: Item): { ok: boolean; prev: Item | null } {
  const ch = world.current;
  if (!ch || !canEquip(item)) return { ok: false, prev: null };
  const prev = ch.equipment[item.slot] ?? null;
  ch.equipment[item.slot] = item;
  recordArmory(world);
  return { ok: true, prev: prev === item ? null : prev };
}

/** 装備の枠を空にして、入っていた品を返す（空なら null）。装備の枠へ書くのは equipItem とこれだけ。 */
export function unequipItem(world: World, slot: ItemSlot): Item | null {
  const ch = world.current;
  const cur = ch?.equipment[slot] ?? null;
  if (ch && cur) ch.equipment[slot] = null;
  return cur;
}

/** 持っている品（荷物の中）を鑑定し、同じ呼び出しで図鑑に足す（G20）。持っていない品・鑑定済みの品なら、何も変えずに false。
 *  画面側が呼ぶのはこちら。 */
export function identifyOwned(world: World, item: Item): boolean {
  const ch = world.current;
  if (!ch || !(ch.gearBag ?? []).includes(item)) return false;
  const done = identify(item);
  recordArmory(world);
  return done;
}

/** 荷物へ品を入れるただ1つの関数。主の名品なら、同じ呼び出しの中で受け取りの印（world.lordGifts）を付ける（G14）。
 *  容量は見ない（呼び出し側が、窓を全部閉じてから呼ぶ）。同じ実体がもう入っていれば、何もしない。人物がいなければ false。 */
export function stowGear(world: World, item: Item): boolean {
  const ch = world.current;
  if (!ch) return false;
  const bag = (ch.gearBag ??= []);
  if (!bag.includes(item)) bag.push(item);
  if (isLordUnique(item.unique)) {
    const got = (world.lordGifts ??= []);
    if (!got.includes(item.unique!)) got.push(item.unique!);
  }
  recordArmory(world);
  return true;
}

/** 主の名品を、この世界でまだ受け取っていないか。世界の印だけで決める（盤面の主の生死・潜行の記録は見ない。§4.0）。 */
export const lordGiftOpen = (world: World, id: string): boolean => !(world.lordGifts ?? []).includes(id);

/** その区切りの主の名品を、まだ受け取っていなければ、未鑑定で作って返す。世界は変えない（印は stowGear が付ける）。
 *  host＝主に宿っていた者の名（来歴に残すだけ）。区切りに主の名品が無い・受け取り済み・人物がいない、なら null。 */
export function lordGift(world: World, section: number, host?: string): Item | null {
  const id = lordUniqueId(section), ch = world.current;
  if (!id || !ch || !lordGiftOpen(world, id)) return null;
  const it = forgeUnidentifiedUnique(id);
  if (it) it.history = [{ kind: "born", gen: world.generation, dive: world.diveCount ?? 0, section, bearer: ch.name, ...(host ? { host } : {}) }];
  return it;
}

// ---------- 来歴と刻銘（G16〜G18） ----------
export const HISTORY_MAX = 8; // 1つの品の来歴の行数の上限

/** 主を討ったとき、装備している武器に来歴を1行足し、条件が合えば刻銘する。刻んだら true。
 *  同じ（世代・潜行・区切り）の行があれば足さない（G17）。区切りの外（奉献の潜行など、section が 0）では何もしない。 */
export function markLordSlain(world: World, section: number, host?: string): boolean {
  const ch = world.current, it = ch?.equipment.weapon;
  if (!ch || !it || section < 1) return false;
  const gen = world.generation, dive = world.diveCount ?? 0, rows = (it.history ??= []);
  if (!rows.some((h) => h.kind === "slew" && h.gen === gen && h.dive === dive && h.section === section)) {
    rows.push({ kind: "slew", gen, dive, section, bearer: ch.name, ...(host ? { host } : {}) });
    const keep = Math.max(0, rows.findIndex((h) => h.kind === "born")); // 最初の1行（born があればそれ）は残し、古い順に落とす
    while (rows.length > HISTORY_MAX) rows.splice(keep === 0 ? 1 : 0, 1);
  }
  const cut = engrave(it, section);
  recordArmory(world);
  return cut;
}

// ---------- 亡骸の遺品（G15・G19） ----------
const fossilOf = (world: World, id: string): Fossil | undefined => world.fossils.find((f) => f.id === id);

/** 亡骸の遺品を受け取れるか＝遺品があり、継承の記録が無い。世界だけで決める（盤面・潜行の記録は見ない。§4.0）。 */
export function heirloomOpen(world: World, fossilId: string): boolean {
  const f = fossilOf(world, fossilId);
  return !!f?.heirlooms?.length && !f.interventions.some((iv) => iv.type === "inherit");
}

type GuardEcho = NonNullable<Floor["echo"]>;
type Spot = { x: number; y: number };
/** 守り手の残響の盤面の見え方。遺品のマスと眠る番人が在るかは、盤面に持たせず、読むたびに世界から導く（§3.2.1）。何も書かない。 */
export function guardView(world: World, echo: GuardEcho | null | undefined): { loot: Spot | null; sleeper: Spot | null } {
  if (!echo?.loot || !heirloomOpen(world, echo.fossilId)) return { loot: null, sleeper: null };
  const { loot, ward } = echo;
  return { loot: { x: loot.x, y: loot.y }, sleeper: ward && !ward.awake ? { x: ward.x, y: ward.y } : null };
}

/** 亡骸の遺品を取り戻す・見送る。受け取れなければ null（何も書かない）。受け取れるなら、継承の記録を付け、
 *  accept なら遺品を外して返す・見送るなら遺品は亡骸に残して空を返す。名前からは作らない。
 *  窓が全部閉じたあと、返った品を装備か荷物へ入れるのと同じ同期の区間の中だけで呼ぶ。 */
export function takeHeirloom(world: World, fossilId: string, accept: boolean): Item[] | null {
  if (!heirloomOpen(world, fossilId)) return null;
  intervene(world, fossilId, "inherit");
  return accept ? takeHeirAll(world, fossilId) : [];
}

/** 襲名の相続：退隠した先代の遺品を全部外して返す（無ければ空）。人物を作るのと同じ同期の区間で呼ぶ。 */
export function takeHeirAll(world: World, fossilId: string): Item[] {
  const f = fossilOf(world, fossilId), items = f?.heirlooms ?? [];
  if (f && items.length) f.heirlooms = [];
  return items;
}

// ---------- 武具図鑑（G20・G21） ----------
/** 装備・荷物・保管庫の鑑定済みの品の、基・銘・名品を図鑑へ足す。足すだけ・何度呼んでも同じ。表に無い名前は入れない。名品は id だけ。 */
export function recordArmory(world: World): void {
  const book: Armory = (world.armory ??= { bases: [], affixes: [], uniques: [] });
  const add = (list: string[], key: string): void => { if (!list.includes(key)) list.push(key); };
  const ch = world.current;
  for (const it of [...Object.values(ch?.equipment ?? {}), ...(ch?.gearBag ?? []), ...(world.stashGear ?? [])]) {
    if (!it || it.unidentified) continue;
    if (it.unique) { if (UNIQUE_IDS.has(it.unique)) add(book.uniques, it.unique); }
    else if (it.baseName && BASE_NAMES.has(it.baseName)) add(book.bases, it.baseName);
    if (it.affix && affixByKey(it.affix)) add(book.affixes, it.affix);
  }
}
const UNIQUE_IDS = new Set(baseList().flatMap((b) => (b.unique ? [b.unique] : [])));
const BASE_NAMES = new Set(baseList().filter((b) => !b.unique).map((b) => b.name));

export interface ArmoryPages {
  /** 区切りごと（null＝まだ区切りの決まっていない名品）。まだ見つけていない品の行は null。 */
  uniques: { section: number | null; found: number; total: number; rows: ({ name: string; slot: ItemSlot; lore: string; power: string } | null)[] }[];
  affixes: { found: number; total: number; rows: { name: string; desc: string }[] };
  bases: { slot: ItemSlot; names: string[] }[];
}
/** 図鑑の画面に出す中身。画面側は並べるだけ。 */
export function armoryPages(world: World): ArmoryPages {
  const book = world.armory ?? { bases: [], affixes: [], uniques: [] };
  const all = uniqueCatalog(), sections = [...new Set(all.map((u) => u.section))].sort((a, b) => (a ?? 99) - (b ?? 99));
  const seen = AFFIXES.filter((a) => book.affixes.includes(a.key));
  return {
    uniques: sections.map((section) => {
      const rows = all.filter((u) => u.section === section).map((u) => (book.uniques.includes(u.id) ? { name: u.name, slot: u.slot, lore: u.lore, power: u.power } : null));
      return { section, found: rows.filter(Boolean).length, total: rows.length, rows };
    }),
    affixes: { found: seen.length, total: AFFIXES.length, rows: seen.map((a) => ({ name: a.name, desc: affixDesc(a.key) })) },
    bases: (["weapon", "armor", "relic", "bag"] as ItemSlot[]).map((slot) => ({ slot, names: baseList().filter((b) => b.slot === slot && book.bases.includes(b.name)).map((b) => b.name) })),
  };
}
