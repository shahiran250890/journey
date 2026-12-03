import { useEffect, useState } from 'preact/hooks';
import { getHudState, subscribeHud, type HudState } from './hudStore.ts';

export function LootToasts() {
  const [hud, setHud] = useState<HudState>(getHudState());
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  if (hud.notices.length === 0) return null;
  return (
    <div className="loot-toasts" aria-live="polite">
      {hud.notices.slice(-4).map((notice) => (
        <p key={notice.id} data-rarity={notice.rarity}>
          {notice.text}
        </p>
      ))}
    </div>
  );
}
