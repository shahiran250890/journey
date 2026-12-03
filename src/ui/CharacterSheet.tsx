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

const EQUIPPED_SLOTS = ['weapon', 'armour', 'helmet', 'boots', 'accessory', 'artifact'] as const;

export function CharacterRoot(props: {
  rules: CombatStatRules;
  onAllocate: (points: Stats) => void;
  onUnequip: (slot: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hud, setHud] = useState<HudState>(getHudState());
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.code === 'Escape') {
        if (!openRef.current) return;
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.code !== 'KeyC' || isTextEntryTarget(event.target)) return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;
  return (
    <CharacterSheet
      hud={hud}
      rules={props.rules}
      onClose={() => setOpen(false)}
      onAllocate={props.onAllocate}
      onUnequip={props.onUnequip}
    />
  );
}

function CharacterSheet(props: {
  hud: HudState;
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
  const effective = addStats(shown, props.hud.gearStats);
  const derived = derivedCombat(effective, props.rules);
  const crit = derived.critChance + props.hud.critChanceBonus;
  const pendingCost = sumStats(pending);
  const xpLabel = props.hud.atCap ? 'MAX' : `${props.hud.xpIntoLevel} / ${props.hud.xpForNext}`;
  return (
    <aside
      ref={sheetRef}
      className="sheet"
      role="dialog"
      aria-label="Character sheet"
      tabIndex={-1}
      data-blocks-gameplay="true"
    >
      <header className="debug-heading">
        <p className="debug-kicker">Character</p>
        <h1>Level {props.hud.level}</h1>
        <p className="debug-note">Classless. C toggles this sheet. Esc closes it.</p>
      </header>
      <p className="sheet-xp">
        XP {xpLabel}
        {props.hud.unspent > 0 ? ` · Unspent ${props.hud.unspent - pendingCost}` : ''}
      </p>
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
      <ul className="sheet-stats">
        {STAT_IDS.map((id) => (
          <li key={id} aria-label={`${id} ${shown[id]}`}>
            <span className="sheet-stat-id">{id}</span>
            <span className="sheet-stat-value">{shown[id]}</span>
            <span className="sheet-pending">
              {pending[id] > 0 ? `+${pending[id]} pending` : ''}
              {props.hud.gearStats[id] > 0 ? ` gear +${props.hud.gearStats[id]}` : ''}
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
          <dd>{formatAmount(crit * 100)}%</dd>
        </div>
        <div>
          <dt>Defence</dt>
          <dd>{formatAmount(derived.defence)}</dd>
        </div>
      </dl>
      <p className="debug-note">
        DEX does not change accuracy or cast speed. Hits land when they touch a body. Confirm is
        final. I opens the inventory.
      </p>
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
