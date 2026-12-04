import { EQUIP_SLOTS, type EquipSlot, type Equipment, type ItemInstance } from './types.ts';

export interface InventoryState {
  items: ItemInstance[];
  equipment: Equipment;
}

export function bagItems(state: InventoryState): ItemInstance[] {
  const worn = new Set(Object.values(state.equipment).filter((id) => id !== null));
  return state.items.filter((item) => !worn.has(item.instanceId));
}

export function bagCount(state: InventoryState): number {
  return bagItems(state).length;
}

export function addItem(
  state: InventoryState,
  item: ItemInstance,
  capacity: number,
): InventoryState | 'full' {
  if (state.items.some((candidate) => candidate.instanceId === item.instanceId)) {
    throw new Error('duplicate item');
  }
  if (bagCount(state) >= capacity) return 'full';
  return { items: [...state.items, item], equipment: state.equipment };
}

/** Equipping swaps the previous item of that slot back into the bag. */
export function equipItem(state: InventoryState, instanceId: string): InventoryState {
  const item = state.items.find((candidate) => candidate.instanceId === instanceId);
  if (!item) throw new Error('unknown item');
  // A consumable (Class Change) is used, never worn.
  if (item.slot === 'consumable') return state;
  return {
    items: state.items,
    equipment: { ...state.equipment, [item.slot]: item.instanceId },
  };
}

export function unequipItem(
  state: InventoryState,
  slot: EquipSlot,
  capacity: number,
): InventoryState | 'empty' | 'full' {
  if (state.equipment[slot] === null) return 'empty';
  if (bagCount(state) >= capacity) return 'full';
  return { items: state.items, equipment: { ...state.equipment, [slot]: null } };
}

export function removeItem(state: InventoryState, instanceId: string): InventoryState {
  const equipment = { ...state.equipment };
  for (const slot of EQUIP_SLOTS) {
    if (equipment[slot] === instanceId) equipment[slot] = null;
  }
  return {
    items: state.items.filter((item) => item.instanceId !== instanceId),
    equipment,
  };
}
