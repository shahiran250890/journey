import { render } from 'preact';
import { DebugRoot, type DebugActions } from './DebugPanel.tsx';
import { Hud } from './Hud.tsx';

export function mountUi(parent: HTMLElement, actions: DebugActions): void {
  render(
    <>
      <Hud tickHz={actions.tickHz} onRespawn={actions.onRespawn} onSetStyle={actions.onSetStyle} />
      <DebugRoot {...actions} />
    </>,
    parent,
  );
}
