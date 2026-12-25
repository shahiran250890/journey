import { useEffect, useState } from 'preact/hooks';
import { getHudState, subscribeHud, type HudState } from './hudStore.ts';
import { anyPanelOpen, subscribePanels } from './panelStore.ts';

/**
 * M9: touch/click control for the mount (M on the keyboard). Shown once the
 * player owns a mount, and hidden while a panel is open.
 */
export function MountButton(props: { onToggle: () => void }) {
  const [hud, setHud] = useState<HudState>(getHudState());
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  const [covered, setCovered] = useState(anyPanelOpen());
  useEffect(() => subscribePanels(() => setCovered(anyPanelOpen())), []);
  if (!hud.mountGrade || covered || !hud.alive) return null;
  const blocked = hud.mountBlockedHere && !hud.mounted;
  return (
    <button
      type="button"
      className={`mount-button${hud.mounted ? ' mount-button-on' : ''}`}
      aria-label={`M ${hud.mounted ? 'Dismiss mount' : 'Summon mount'}`}
      aria-pressed={hud.mounted}
      disabled={blocked}
      onClick={() => props.onToggle()}
    >
      <span className="skill-key">M</span>
      <span className="mount-button-text">
        {hud.mounted ? 'Dismiss' : blocked ? 'No riding here' : 'Mount'}
      </span>
    </button>
  );
}
