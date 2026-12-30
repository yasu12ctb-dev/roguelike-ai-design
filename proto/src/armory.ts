// 品を「世界の中の持ち主」へ書く関数の置き場（docs/stage-2-items-design.md §3.1）。DOM に触らない。
//   2a は、装備と鑑定の3つ。2c で、荷物へ入れる stowGear と、主の名品の lordGift・lordGiftOpen を足した。亡骸の遺品と武具図鑑（takeHeirloom・recordArmory）は 2d でここへ足す。
import { canEquip, forgeUnidentifiedUnique, identify, isLordUnique, lordUniqueId } from "./items.ts";
import type { Item, ItemSlot, World } from "./types.ts";

/** 装備の枠へ品を書くただ1つの関数（G5）。未鑑定の品を渡すと、何も変えずに断る。
 *  入れ替わりで外れた品は prev で返す（荷物へ入れるか・保管庫へ入れるかは呼び出し側が決める）。 */
export function equipItem(world: World, item: Item): { ok: boolean; prev: Item | null } {
  const ch = world.current;
  if (!ch || !canEquip(item)) return { ok: false, prev: null };
  const prev = ch.equipment[item.slot] ?? null;
  ch.equipment[item.slot] = item;
  return { ok: true, prev: prev === item ? null : prev };
}

/** 装備の枠を空にして、入っていた品を返す（空なら null）。装備の枠へ書くのは equipItem とこれだけ。 */
export function unequipItem(world: World, slot: ItemSlot): Item | null {
  const ch = world.current;
  const cur = ch?.equipment[slot] ?? null;
  if (ch && cur) ch.equipment[slot] = null;
  return cur;
}

/** 持っている品（荷物の中）を鑑定する。持っていない品・鑑定済みの品なら、何も変えずに false。
 *  画面側が呼ぶのはこちら（図鑑への記録は 2d でここへ足す。G20）。 */
export function identifyOwned(world: World, item: Item): boolean {
  const ch = world.current;
  if (!ch || !(ch.gearBag ?? []).includes(item)) return false;
  return identify(item);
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
