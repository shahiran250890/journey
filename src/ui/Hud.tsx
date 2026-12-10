import { useEffect, useState } from 'preact/hooks';
import { getHudState, subscribeHud, type HudState } from './hudStore.ts';
import { getQuestState, subscribeQuests } from './questStore.ts';
import { classLabel, getClassState, subscribeClass } from './classStore.ts';

const STYLE_LABEL = { melee: 'Melee', magic: 'Magic', ranged: 'Ranged' } as const;

export function Hud(props: {
  tickHz: number;
  onRespawn: () => void;
  onSetStyle: (style: HudState['style']) => void;
}) {
  const [hud, setHud] = useState<HudState>(getHudState());
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  const [gold, setGold] = useState(getQuestState().gold);
  useEffect(() => subscribeQuests(() => setGold(getQuestState().gold)), []);
  const [classText, setClassText] = useState(classLabel(getClassState()));
  const [classColor, setClassColor] = useState<string | null>(getClassState().rarityColor);
  useEffect(
    () =>
      subscribeClass(() => {
        setClassText(classLabel(getClassState()));
        setClassColor(getClassState().rarityColor);
      }),
    [],
  );
  const ratio = hud.maxHp > 0 ? Math.max(0, Math.min(1, hud.hp / hud.maxHp)) : 0;
  const xpRatio = hud.atCap
    ? 1
    : hud.xpForNext > 0
      ? Math.max(0, Math.min(1, hud.xpIntoLevel / hud.xpForNext))
      : 0;
  const xpLabel = hud.atCap ? 'MAX' : `${hud.xpIntoLevel}/${hud.xpForNext}`;
  const manaRatio = hud.maxMana > 0 ? Math.max(0, Math.min(1, hud.mana / hud.maxMana)) : 0;
  return (
    <>
      <section className="hud" aria-label="Player">
        <p className="hud-kicker">
          Level {hud.level} ·{' '}
          <span className="hud-class" style={classColor ? { color: classColor } : undefined}>
            {classText}
          </span>
        </p>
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
        <div className="mana-row">
          <div
            className="mana-track"
            aria-label="Mana"
            aria-valuemin={0}
            aria-valuemax={hud.maxMana}
            aria-valuenow={hud.mana}
            role="meter"
          >
            <div className="mana-fill" style={{ width: `${manaRatio * 100}%` }} />
          </div>
          <span className="mana-value">
            {hud.mana}/{hud.maxMana}
          </span>
        </div>
        <div className="xp-row">
          <div
            className="xp-track"
            aria-label="Experience"
            aria-valuemin={0}
            aria-valuemax={hud.atCap ? hud.xpIntoLevel : hud.xpForNext}
            aria-valuenow={hud.xpIntoLevel}
            role="meter"
          >
            <div className="xp-fill" style={{ width: `${xpRatio * 100}%` }} />
          </div>
          <span className="xp-value">{xpLabel}</span>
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
        <p className="hud-gold" aria-label="Gold">
          {gold} gold
        </p>
      </section>
      {hud.alive ? null : (
        <div className="death-screen" role="dialog" aria-label="You died">
          <div className="death-card">
            <p className="hud-kicker">Defeated</p>
            <h1>You died</h1>
            <p>You respawn in town at full health. Nothing you had is lost, class included.</p>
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
