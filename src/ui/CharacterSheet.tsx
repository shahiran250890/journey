import { useEffect, useRef, useState } from 'preact/hooks';
import {
  STAT_IDS,
  derivedCombat,
  stepPending,
  sumStats,
  zeroStats,
  type CombatStatRules,
  type Stats,
} from '../core/progression.ts';
import { isTextEntryTarget } from './typingTarget.ts';
import { getHudState, subscribeHud, type HudState } from './hudStore.ts';
import { multiplierLabel, percent, sheetExtras, speedLabel } from './sheetStats.ts';
import { closePanel, isPanelOpen, subscribePanels, togglePanel } from './panelStore.ts';
import { ClassSection } from './ClassPanels.tsx';
import { classLabel, getClassState, subscribeClass, type ClassState } from './classStore.ts';

const EQUIPPED_SLOTS = ['weapon', 'armour', 'helmet', 'boots', 'accessory', 'artifact'] as const;

export function CharacterRoot(props: {
  tickHz: number;
  rules: CombatStatRules;
  onAllocate: (points: Stats) => void;
  onUnequip: (slot: string) => void;
}) {
  const [open, setOpen] = useState(isPanelOpen('character'));
  const [hud, setHud] = useState<HudState>(getHudState());
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  const [classView, setClassView] = useState<ClassState>(getClassState());
  useEffect(() => subscribeClass(() => setClassView({ ...getClassState() })), []);
  useEffect(() => subscribePanels(() => setOpen(isPanelOpen('character'))), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.code !== 'KeyC' || isTextEntryTarget(event.target)) return;
      event.preventDefault();
      togglePanel('character');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;
  return (
    <CharacterSheet
      hud={hud}
      classView={classView}
      tickHz={props.tickHz}
      rules={props.rules}
      onClose={() => closePanel('character')}
      onAllocate={props.onAllocate}
      onUnequip={props.onUnequip}
    />
  );
}

function CharacterSheet(props: {
  hud: HudState;
  classView: ClassState;
  tickHz: number;
  rules: CombatStatRules;
  onClose: () => void;
  onAllocate: (points: Stats) => void;
  onUnequip: (slot: string) => void;
}) {
  const [pending, setPending] = useState<Stats>(zeroStats());
  const sheetRef = useRef<HTMLElement>(null);
  useEffect(() => {
    sheetRef.current?.focus();
  }, []);
  useEffect(() => {
    if (sumStats(pending) > props.hud.unspent) setPending(zeroStats());
  }, [pending, props.hud.unspent]);
  const shown = addStats(props.hud.stats, pending);
  const effective = addStats(
    addStats(addStats(shown, props.hud.gearStats), props.classView.bonus),
    props.hud.mountStats,
  );
  const derived = derivedCombat(effective, props.rules);
  const extras = sheetExtras({
    baseCritChance: derived.critChance,
    critChanceBonus: props.hud.critChanceBonus,
    critMultiplier: props.rules.critMultiplier ?? 1.5,
    critMultiplierBonus: props.hud.critMultiplierBonus,
    lifesteal: props.hud.lifesteal,
    healOnKillBonus: props.hud.healOnKillBonus,
    moveSpeedMultiplier: props.hud.currentSpeedMultiplier,
  });
  const pendingCost = sumStats(pending);
  const xpLabel = props.hud.atCap ? 'MAX' : `${props.hud.xpIntoLevel} / ${props.hud.xpForNext}`;
  return (
    <aside
      ref={sheetRef}
      className="sheet char-sheet"
      role="dialog"
      aria-label="Character sheet"
      tabIndex={-1}
      data-blocks-gameplay="true"
    >
      <div className="char-sheet-body">
        <div className="char-sheet-cols">
          <div className="char-sheet-info">
            <header className="debug-heading">
              <p className="debug-kicker">Character</p>
              <h1>Level {props.hud.level}</h1>
              <p className="debug-note">
                {classLabel(props.classView)}. C toggles this sheet. Esc closes it.
              </p>
            </header>
            <ClassSection tickHz={props.tickHz} />
            {props.hud.mountGrade ? (
              <p className="sheet-mount" aria-label="Mount">
                Mount: {props.hud.mountName} · {props.hud.mounted ? 'riding' : 'not riding'} · bonus
                always on:{' '}
                {STAT_IDS.filter((id) => props.hud.mountStats[id] > 0)
                  .map((id) => `${id} +${props.hud.mountStats[id]}`)
                  .join(', ')}
              </p>
            ) : null}
            <ul className="equip-slots" aria-label="Equipped gear">
              {EQUIPPED_SLOTS.map((slot) => {
                const item = props.hud.items.find(
                  (candidate) => candidate.equipped && candidate.slot === slot,
                );
                return (
                  <li key={slot} data-slot={slot}>
                    <span className="equip-slot-name">{slot}</span>
                    <span style={item ? { color: item.color } : undefined}>
                      {item ? `${item.rarity} ${item.name}` : 'Empty'}
                    </span>
                    {item ? (
                      <button type="button" onClick={() => props.onUnequip(slot)}>
                        Unequip
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="char-sheet-stats-col">
            <p className="sheet-xp">
              XP {xpLabel}
              {props.hud.unspent > 0 ? ` · Unspent ${props.hud.unspent - pendingCost}` : ''}
            </p>
            <ul className="sheet-stats">
              {STAT_IDS.map((id) => (
                <li key={id} aria-label={`${id} ${shown[id]}`}>
                  <span className="sheet-stat-id">{id}</span>
                  <span className="sheet-stat-value">{shown[id]}</span>
                  <span className="sheet-pending">
                    {pending[id] > 0 ? `+${pending[id]} pending` : ''}
                    {props.hud.gearStats[id] > 0 ? ` gear +${props.hud.gearStats[id]}` : ''}
                    {props.classView.bonus[id] > 0 ? ` class +${props.classView.bonus[id]}` : ''}
                    {props.hud.mountStats[id] > 0 ? ` mount +${props.hud.mountStats[id]}` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label={`Decrease ${id}`}
                    disabled={pending[id] <= 0}
                    onClick={() =>
                      setPending((current) => stepPending(current, id, -1, props.hud.unspent))
                    }
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label={`Increase ${id}`}
                    disabled={pendingCost >= props.hud.unspent}
                    onClick={() =>
                      setPending((current) => stepPending(current, id, 1, props.hud.unspent))
                    }
                  >
                    +
                  </button>
                </li>
              ))}
            </ul>
            <dl className="sheet-derived">
              <div>
                <dt>HP</dt>
                <dd>{derived.maxHp}</dd>
              </div>
              <div>
                <dt>Melee</dt>
                <dd>{formatAmount(derived.melee)}</dd>
              </div>
              <div>
                <dt>Ranged</dt>
                <dd>{formatAmount(derived.ranged)}</dd>
              </div>
              <div>
                <dt>Magic</dt>
                <dd>{formatAmount(derived.magic)}</dd>
              </div>
              <div>
                <dt>Crit</dt>
                <dd>{percent(extras.critChance)}</dd>
              </div>
              <div>
                <dt>Crit damage</dt>
                <dd>{multiplierLabel(extras.critDamage)}</dd>
              </div>
              <div>
                <dt>Lifesteal</dt>
                <dd>{percent(extras.lifesteal)}</dd>
              </div>
              <div>
                <dt>Kill heal bonus</dt>
                <dd>+{formatAmount(extras.healOnKillBonus)}</dd>
              </div>
              <div>
                <dt>Move speed</dt>
                <dd>{speedLabel(extras.moveSpeed)}</dd>
              </div>
              <div>
                <dt>Defence</dt>
                <dd>{formatAmount(derived.defence)}</dd>
              </div>
            </dl>
            <p className="debug-note">
              DEX does not change accuracy or cast speed. Hits land when they touch a body. Confirm
              is final. I opens the inventory.
            </p>
          </div>
        </div>
      </div>
      <div className="sheet-actions">
        <button
          type="button"
          disabled={pendingCost === 0}
          onClick={() => {
            props.onAllocate(pending);
            setPending(zeroStats());
          }}
        >
          Confirm
        </button>
        <button type="button" onClick={props.onClose}>
          Close
        </button>
      </div>
    </aside>
  );
}

function addStats(stats: Stats, pending: Stats): Stats {
  const next = { ...stats };
  for (const id of STAT_IDS) next[id] += pending[id];
  return next;
}

function formatAmount(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
