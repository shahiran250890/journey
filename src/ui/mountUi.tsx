import { render } from 'preact';
import type { CombatStatRules, Stats } from '../core/progression.ts';
import { CharacterRoot } from './CharacterSheet.tsx';
import { DebugRoot, type DebugActions } from './DebugPanel.tsx';
import { Hud } from './Hud.tsx';
import { SaveBanner } from './SaveBanner.tsx';

export function mountUi(
  parent: HTMLElement,
  actions: DebugActions & {
    rules: CombatStatRules;
    onAllocate: (points: Stats) => void;
  },
): void {
  render(
    <>
      <Hud tickHz={actions.tickHz} onRespawn={actions.onRespawn} onSetStyle={actions.onSetStyle} />
      <SaveBanner />
      <CharacterRoot rules={actions.rules} onAllocate={actions.onAllocate} />
      <DebugRoot {...actions} />
    </>,
    parent,
  );
}
