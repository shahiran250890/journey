import { render } from 'preact';
import type { CombatStatRules, Stats } from '../core/progression.ts';
import { CharacterRoot } from './CharacterSheet.tsx';
import { ClassChoiceRoot, SkillBar } from './ClassPanels.tsx';
import { DebugRoot, type DebugActions } from './DebugPanel.tsx';
import { GameMenu, type GameMenuActions } from './GameMenu.tsx';
import { Hud } from './Hud.tsx';
import { InventoryRoot } from './Inventory.tsx';
import { LootToasts } from './LootToasts.tsx';
import { MountButton } from './MountButton.tsx';
import { HiddenEntrance } from './HiddenEntrance.tsx';
import { handleEscape } from './panelStore.ts';
import { QuestGiverRoot, QuestHud, QuestLogRoot } from './QuestPanels.tsx';
import { SaveBanner } from './SaveBanner.tsx';
import { TitleScreen, type TitleActions } from './TitleScreen.tsx';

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
    onUseItem: (itemId: string) => void;
    onUseSkill: (slot: 0 | 1 | 2) => void;
    onToggleMount: () => void;
    onOpenHiddenDungeon?: () => void;
    onUnlockClass: (classId: string) => void;
    onChooseClass: (classId: string) => void;
    menu: GameMenuActions;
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
      <SkillBar tickHz={actions.tickHz} onUse={actions.onUseSkill} />
      <MountButton onToggle={actions.onToggleMount} />
      <HiddenEntrance onOpen={() => actions.onOpenHiddenDungeon?.()} />
      <QuestHud />
      <LootToasts />
      <SaveBanner />
      <GameMenu {...actions.menu} />
      <CharacterRoot
        tickHz={actions.tickHz}
        rules={actions.rules}
        onAllocate={actions.onAllocate}
        onUnequip={actions.onUnequip}
      />
      <InventoryRoot
        onEquip={actions.onEquip}
        onUnequip={actions.onUnequip}
        onDrop={actions.onDrop}
        onUse={actions.onUseItem}
      />
      <ClassChoiceRoot onUnlock={actions.onUnlockClass} onChoose={actions.onChooseClass} />
      <QuestLogRoot onAbandon={actions.onAbandonQuest} />
      <QuestGiverRoot onAccept={actions.onAcceptQuest} onTurnIn={actions.onTurnInQuest} />
      <DebugRoot {...actions} />
    </>,
    parent,
  );
}

/** Shows the title screen in place of the game. */
export function mountTitle(parent: HTMLElement, actions: TitleActions): void {
  render(<TitleScreen {...actions} />, parent);
}

/** Removes whatever Preact rendered into the overlay. */
export function unmountUi(parent: HTMLElement): void {
  render(null, parent);
}
