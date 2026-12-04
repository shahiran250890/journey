import { render } from 'preact';
import type { CombatStatRules, Stats } from '../core/progression.ts';
import { CharacterRoot } from './CharacterSheet.tsx';
import { DebugRoot, type DebugActions } from './DebugPanel.tsx';
import { Hud } from './Hud.tsx';
import { InventoryRoot } from './Inventory.tsx';
import { LootToasts } from './LootToasts.tsx';
import { handleEscape } from './panelStore.ts';
import { QuestGiverRoot, QuestHud, QuestLogRoot } from './QuestPanels.tsx';
import { SaveBanner } from './SaveBanner.tsx';

export function mountUi(
  parent: HTMLElement,
  actions: DebugActions & {
    rules: CombatStatRules;
    onAllocate: (points: Stats) => void;
    onEquip: (instanceId: string) => void;
    onUnequip: (slot: string) => void;
    onDrop: (instanceId: string) => void;
    onAcceptQuest: (questId: string) => void;
    onTurnInQuest: (questId: string) => void;
    onAbandonQuest: (questId: string) => void;
  },
): void {
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.code !== 'Escape' || event.repeat) return;
      if (handleEscape(document.activeElement as HTMLElement | null) !== 'none') {
        event.preventDefault();
      }
    },
    true,
  );
  render(
    <>
      <Hud tickHz={actions.tickHz} onRespawn={actions.onRespawn} onSetStyle={actions.onSetStyle} />
      <QuestHud />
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
      <QuestLogRoot onAbandon={actions.onAbandonQuest} />
      <QuestGiverRoot onAccept={actions.onAcceptQuest} onTurnIn={actions.onTurnInQuest} />
      <DebugRoot {...actions} />
    </>,
    parent,
  );
}
