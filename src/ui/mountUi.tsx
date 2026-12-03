import { render } from 'preact';
import type { CombatStatRules, Stats } from '../core/progression.ts';
import { CharacterRoot } from './CharacterSheet.tsx';
import { DebugRoot, type DebugActions } from './DebugPanel.tsx';
import { Hud } from './Hud.tsx';
import { InventoryRoot } from './Inventory.tsx';
import { LootToasts } from './LootToasts.tsx';
import { SaveBanner } from './SaveBanner.tsx';

export function mountUi(
  parent: HTMLElement,
  actions: DebugActions & {
    rules: CombatStatRules;
    onAllocate: (points: Stats) => void;
    onEquip: (instanceId: string) => void;
    onUnequip: (slot: string) => void;
    onDrop: (instanceId: string) => void;
  },
): void {
  render(
    <>
      <Hud tickHz={actions.tickHz} onRespawn={actions.onRespawn} onSetStyle={actions.onSetStyle} />
      <LootToasts />
      <SaveBanner />
      <CharacterRoot
        rules={actions.rules}
        onAllocate={actions.onAllocate}
        onUnequip={actions.onUnequip}
      />
      <InventoryRoot
        onEquip={actions.onEquip}
        onUnequip={actions.onUnequip}
        onDrop={actions.onDrop}
      />
      <DebugRoot {...actions} />
    </>,
    parent,
  );
}
