import { useEffect, useState } from 'preact/hooks';
import { getHudState, subscribeHud, type HudState } from './hudStore.ts';

const STYLE_LABEL = { melee: 'Melee', magic: 'Magic', ranged: 'Ranged' } as const;

export function Hud(props: {
  tickHz: number;
  onRespawn: () => void;
  onSetStyle: (style: HudState['style']) => void;
}) {
  const [hud, setHud] = useState<HudState>(getHudState());
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  const ratio = hud.maxHp > 0 ? Math.max(0, Math.min(1, hud.hp / hud.maxHp)) : 0;
  return (
    <>
      <section className="hud" aria-label="Player">
        <p className="hud-kicker">Classless</p>
        <div className="hp-row">
          <div
            className="hp-track"
            aria-valuemin={0}
            aria-valuemax={hud.maxHp}
            aria-valuenow={hud.hp}
            role="meter"
          >
            <div className="hp-fill" style={{ width: `${ratio * 100}%` }} />
          </div>
          <span className="hp-value">
            {Math.ceil(hud.hp)}/{hud.maxHp}
          </span>
        </div>
        <div className="style-row">
          {(['melee', 'magic', 'ranged'] as const).map((style, index) => (
            <button
              key={style}
              type="button"
              className={hud.style === style ? 'style-on' : 'style-off'}
              onClick={() => props.onSetStyle(style)}
            >
              {index + 1} {STYLE_LABEL[style]}
            </button>
          ))}
        </div>
        <p className="hud-cooldowns">
          Dodge {readyLabel(hud.dodgeReady, hud.tick, props.tickHz)}
          {hud.godMode ? ' · God mode' : ''}
        </p>
      </section>
      {hud.alive ? null : (
        <div className="death-screen" role="dialog" aria-label="You died">
          <div className="death-card">
            <p className="hud-kicker">Defeated</p>
            <h1>You died</h1>
            <p>You respawn in town at full health. Nothing you had is lost.</p>
            <button type="button" autoFocus onClick={props.onRespawn}>
              Respawn
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function readyLabel(readyAt: number, tick: number, tickHz: number): string {
  const left = readyAt - tick;
  if (left <= 0 || tickHz <= 0) return 'ready';
  return `${(left / tickHz).toFixed(1)}s`;
}
