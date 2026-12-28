// 品を「世界の中の持ち主」へ書く関数の置き場（docs/stage-2-items-design.md §3.1）。DOM に触らない。
//   2a は、装備と鑑定の3つ。主の名品（stowGear・lordGift）は 2c、亡骸の遺品と武具図鑑（takeHeirloom・recordArmory）は 2d でここへ足す。
import { canEquip, identify } from "./items.ts";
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
