import { useEffect, useState } from 'preact/hooks';
import { getDebugState, patchDebug, subscribeDebug, type DebugState } from './debugStore.ts';
import { getQuestState, subscribeQuests, type QuestView } from './questStore.ts';
import { classLabel, getClassState, subscribeClass, type ClassState } from './classStore.ts';
import { DROP_RATE_MAX, DROP_RATE_MIN, parseDropRate } from './debugValues.ts';
import { isTextEntryTarget } from './typingTarget.ts';

export type TeleportTarget =
  | { kind: 'spawn'; zoneId: string; spawnId: string }
  | { kind: 'coordinates'; x: number; y: number };

export interface DebugActions {
  tickHz: number;
  xpGrant: number;
  rarities: readonly string[];
  onGrantXp: (amount: number) => void;
  onSetLevel: (level: number) => void;
  onSaveNow: () => Promise<void>;
  onLoad: () => Promise<void>;
  onWipeSave: () => Promise<void>;
  onForceRarity: (rarity: string | null) => void;
  onSpawnGear: (rarity: string, slot: string) => void;
  onGrantLoot: () => void;
  onClearInventory: () => void;
  onSetDropRate: (multiplier: number) => void;
  onTeleport: (target: TeleportTarget) => void;
  onToggleCollision: (show: boolean) => void;
  onToggleHitboxes: (show: boolean) => void;
  onGodMode: (enabled: boolean) => void;
  onKillAll: () => void;
  /** M10 QA: teleporting to the cairn does not open the entrance. */
  onHiddenMountDrop?: (grade: 'rare' | 'epic' | 'legendary') => void;
  onSpawnEach: () => void;
  onSetHp: (hp: number) => void;
  onRespawn: () => void;
  onSetStyle: (style: 'melee' | 'magic' | 'ranged') => void;
  onCompleteQuest: (questId: string) => void;
  onResetQuests: () => void;
  onSetBossPhase: (phase: 1 | 2) => void;
  onSetBossHp: (hp: number) => void;
  onKillBoss: () => void;
  onSetClass: (classId: string | null, rarity: string) => void;
  onResetClassQuests: () => void;
  onSetExtraSkills: (enabled: boolean) => void;
  onRefillMana: () => void;
  onSpawnClassChange: (rarity: string) => void;
}

export function DebugRoot(props: DebugActions) {
  const [debug, setDebug] = useState<DebugState>(getDebugState());
  useEffect(() => subscribeDebug(() => setDebug({ ...getDebugState() })), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Backquote' || event.repeat) return;
      if (isTextEntryTarget(event.target)) return;
      event.preventDefault();
      patchDebug({ visible: !getDebugState().visible });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!debug.visible) return null;
  return (
    <DebugPanel
      {...props}
      fps={debug.fps}
      tick={debug.tick}
      zoneId={debug.zoneId}
      x={debug.x}
      y={debug.y}
      showCollision={debug.showCollision}
      showHitboxes={debug.showHitboxes}
      godMode={debug.godMode}
    />
  );
}

/** Enter in a debug field presses the button on its row, then hands keys back to the game. */
export function submitOnEnter(event: {
  key: string;
  target: EventTarget | null;
  preventDefault: () => void;
}): void {
  if (event.key !== 'Enter' || !isTextEntryTarget(event.target)) return;
  const field = event.target as HTMLElement;
  const button = field.closest('.debug-row')?.querySelector('button');
  if (!button) return;
  event.preventDefault();
  button.click();
  field.blur();
}

/** A debug button gives focus back after it runs, so WASD keeps working. */
export function blurClickedButton(event: { target: EventTarget | null }): void {
  const target = event.target as HTMLElement | null;
  const button = target && typeof target.closest === 'function' ? target.closest('button') : null;
  button?.blur();
}

function DebugPanel(
  props: DebugActions & {
    fps: number;
    tick: number;
    zoneId: string;
    x: number;
    y: number;
    showCollision: boolean;
    showHitboxes: boolean;
    godMode: boolean;
  },
) {
  const [rarity, setRarity] = useState(props.rarities[0] ?? 'common');
  const [slot, setSlot] = useState('weapon');
  const [dropRate, setDropRate] = useState('1');
  const [dropNote, setDropNote] = useState('');
  const [x, setX] = useState('0');
  const [y, setY] = useState('0');
  const [hp, setHp] = useState('120');
  const [xp, setXp] = useState(String(props.xpGrant));
  const [level, setLevel] = useState('2');
  const [saveNote, setSaveNote] = useState('');
  const [bossHp, setBossHp] = useState('100');
  const [quests, setQuests] = useState<QuestView[]>(getQuestState().quests);
  useEffect(() => subscribeQuests(() => setQuests(getQuestState().quests)), []);
  const [classView, setClassView] = useState<ClassState>(getClassState());
  useEffect(() => subscribeClass(() => setClassView({ ...getClassState() })), []);
  const [debugClass, setDebugClass] = useState('warrior');
  const [classRarity, setClassRarity] = useState('legendary');

  return (
    <aside
      className="debug-panel"
      role="region"
      aria-label="Developer debug panel"
      onKeyDown={submitOnEnter}
      onClick={blurClickedButton}
    >
      <header className="debug-heading">
        <p className="debug-kicker">Developer</p>
        <h1>Debug</h1>
        <p className="debug-note">
          ` toggles this panel. C opens the character sheet. While the panel is open, F7 is god
          mode, F8 kills every monster here, and F9 spawns one of each. R on the death screen
          respawns either way.
        </p>
      </header>
      <dl className="debug-stats">
        <div>
          <dt>FPS</dt>
          <dd>{props.fps}</dd>
        </div>
        <div>
          <dt>Tick</dt>
          <dd>{props.tick}</dd>
        </div>
        <div>
          <dt>Sim</dt>
          <dd>{props.tickHz} Hz</dd>
        </div>
        <div className="debug-wide">
          <dt>Zone</dt>
          <dd>{props.zoneId}</dd>
        </div>
        <div className="debug-wide">
          <dt>Position</dt>
          <dd>
            {props.x.toFixed(1)}, {props.y.toFixed(1)}
          </dd>
        </div>
      </dl>
      <div className="debug-actions">
        <div className="debug-presets">
          <button
            type="button"
            onClick={() => props.onTeleport({ kind: 'spawn', zoneId: 'town', spawnId: 'default' })}
          >
            Town
          </button>
          <button
            type="button"
            onClick={() =>
              props.onTeleport({ kind: 'spawn', zoneId: 'overworld', spawnId: 'default' })
            }
          >
            Overworld
          </button>
          <button
            type="button"
            onClick={() =>
              props.onTeleport({
                kind: 'spawn',
                zoneId: 'overworld',
                spawnId: 'dungeon-entrance',
              })
            }
          >
            Dungeon entrance
          </button>
        </div>
        <label className="debug-check">
          <input
            type="checkbox"
            checked={props.showCollision}
            onChange={(event) => {
              props.onToggleCollision(event.currentTarget.checked);
              event.currentTarget.blur();
            }}
          />
          Show collision
        </label>
        <label className="debug-check">
          <input
            type="checkbox"
            checked={props.showHitboxes}
            onChange={(event) => {
              props.onToggleHitboxes(event.currentTarget.checked);
              event.currentTarget.blur();
            }}
          />
          Show hitboxes
        </label>
        <label className="debug-check">
          <input
            type="checkbox"
            checked={props.godMode}
            onChange={(event) => {
              props.onGodMode(event.currentTarget.checked);
              event.currentTarget.blur();
            }}
          />
          God mode
        </label>
        <div className="debug-presets">
          <button type="button" onClick={props.onKillAll}>
            Kill all
          </button>
          <button type="button" onClick={props.onSpawnEach}>
            Spawn each
          </button>
        </div>
        <p className="debug-note">Quests and boss</p>
        <div className="debug-presets">
          <button
            type="button"
            onClick={() =>
              props.onTeleport({ kind: 'spawn', zoneId: 'dungeon', spawnId: 'default' })
            }
          >
            Dungeon hall
          </button>
          <button
            type="button"
            onClick={() =>
              props.onTeleport({ kind: 'spawn', zoneId: 'dungeon', spawnId: 'boss-room' })
            }
          >
            Boss room
          </button>
        </div>
        <div className="debug-presets">
          <button
            type="button"
            onClick={() => props.onTeleport({ kind: 'spawn', zoneId: 'wilds', spawnId: 'default' })}
          >
            The Wilds
          </button>
        </div>
        <p className="debug-note">Hidden dungeon</p>
        <div className="debug-presets">
          <button
            type="button"
            onClick={() =>
              props.onTeleport({ kind: 'spawn', zoneId: 'wilds', spawnId: 'from-hidden-dungeon' })
            }
          >
            Hidden entrance
          </button>
          <button
            type="button"
            onClick={() =>
              props.onTeleport({ kind: 'spawn', zoneId: 'hidden-dungeon', spawnId: 'default' })
            }
          >
            Whispering Hollow
          </button>
          {(['rare', 'epic', 'legendary'] as const).map((grade) => (
            <button
              key={grade}
              type="button"
              disabled={props.zoneId !== 'hidden-dungeon'}
              onClick={() => props.onHiddenMountDrop?.(grade)}
            >
              {grade[0]?.toUpperCase() + grade.slice(1) + ' mount drop'}
            </button>
          ))}
        </div>
        <div className="debug-presets">
          {quests.map((quest) => (
            <button
              key={quest.id}
              type="button"
              aria-label={`Complete ${quest.title}`}
              disabled={quest.status !== 'active' && quest.status !== 'available'}
              onClick={() => props.onCompleteQuest(quest.id)}
            >
              Complete: {quest.title}
            </button>
          ))}
          <button type="button" onClick={props.onResetQuests}>
            Reset quests
          </button>
        </div>
        <div className="debug-presets">
          <button type="button" onClick={() => props.onSetBossPhase(1)}>
            Boss phase 1
          </button>
          <button type="button" onClick={() => props.onSetBossPhase(2)}>
            Boss phase 2
          </button>
          <button type="button" onClick={props.onKillBoss}>
            Kill boss
          </button>
        </div>
        <p className="debug-note">Class · now {classLabel(classView)}</p>
        <label>
          Set class
          <span className="debug-row">
            <select
              aria-label="Debug class"
              value={debugClass}
              onChange={(event) => setDebugClass(event.currentTarget.value)}
            >
              <option value="warrior">Warrior</option>
              <option value="archer">Archer</option>
              <option value="mage">Mage</option>
            </select>
            <select
              aria-label="Debug class rarity"
              value={classRarity}
              onChange={(event) => setClassRarity(event.currentTarget.value)}
            >
              {props.rarities.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => props.onSetClass(debugClass, classRarity)}>
              Set class
            </button>
          </span>
        </label>
        <div className="debug-presets">
          <button type="button" onClick={() => props.onSetClass(null, classRarity)}>
            Make classless
          </button>
          <button type="button" onClick={props.onResetClassQuests}>
            Reset class quests
          </button>
          <button type="button" onClick={props.onRefillMana}>
            Refill mana
          </button>
          <button
            type="button"
            onClick={() =>
              props.onSpawnClassChange(
                ['legendary', 'mythical', 'unique'].includes(classRarity) ? classRarity : 'epic',
              )
            }
          >
            Spawn Class Change
          </button>
        </div>
        <label className="debug-check">
          <input
            type="checkbox"
            checked={classView.extraUnlocked}
            onChange={(event) => props.onSetExtraSkills(event.currentTarget.checked)}
          />
          Unlock Legendary+ skills at any rarity
        </label>
        <label>
          Set boss HP
          <span className="debug-row">
            <input
              inputMode="numeric"
              aria-label="Boss HP"
              value={bossHp}
              onInput={(event) => setBossHp(event.currentTarget.value)}
            />
            <button
              type="button"
              onClick={() => {
                const parsed = Number(bossHp);
                if (!Number.isFinite(parsed)) {
                  console.log('[debug] boss hp ignored, value must be a number');
                  return;
                }
                props.onSetBossHp(parsed);
              }}
            >
              Set boss HP
            </button>
          </span>
        </label>
        <label>
          Set player HP
          <span className="debug-row">
            <input
              inputMode="decimal"
              aria-label="Player HP"
              value={hp}
              onInput={(event) => setHp(event.currentTarget.value)}
            />
            <button
              type="button"
              onClick={() => {
                const parsed = Number(hp);
                if (!Number.isFinite(parsed)) {
                  console.log('[debug] hp ignored, value must be a number');
                  return;
                }
                props.onSetHp(parsed);
              }}
            >
              Set
            </button>
          </span>
        </label>
        <label>
          Grant XP
          <span className="debug-row">
            <input
              inputMode="numeric"
              aria-label="XP amount"
              value={xp}
              onInput={(event) => setXp(event.currentTarget.value)}
            />
            <button
              type="button"
              onClick={() => {
                const amount = Number(xp);
                if (!Number.isInteger(amount) || amount <= 0) {
                  console.log('[debug] grant xp ignored, amount must be a positive integer');
                  return;
                }
                props.onGrantXp(amount);
              }}
            >
              Grant
            </button>
          </span>
        </label>
        <label>
          Set level
          <span className="debug-row">
            <input
              inputMode="numeric"
              aria-label="Level"
              value={level}
              onInput={(event) => setLevel(event.currentTarget.value)}
            />
            <button
              type="button"
              onClick={() => {
                const next = Number(level);
                if (!Number.isInteger(next) || next < 1) {
                  console.log('[debug] set level ignored, level must be a positive integer');
                  return;
                }
                props.onSetLevel(next);
              }}
            >
              Set level
            </button>
          </span>
        </label>
        <label>
          Item rarity
          <span className="debug-row">
            <select
              aria-label="Item rarity"
              value={rarity}
              onChange={(event) => setRarity(event.currentTarget.value)}
            >
              {props.rarities.map((tier) => (
                <option key={tier} value={tier}>
                  {tier}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => props.onForceRarity(rarity)}>
              Force drops
            </button>
            <button type="button" onClick={() => props.onForceRarity(null)}>
              Roll rarity
            </button>
          </span>
        </label>
        <label>
          Spawn at player
          <span className="debug-row">
            <select
              aria-label="Spawn slot"
              value={slot}
              onChange={(event) => setSlot(event.currentTarget.value)}
            >
              {['weapon', 'armour', 'helmet', 'boots', 'accessory', 'artifact'].map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => props.onSpawnGear(rarity, slot)}>
              Spawn at player
            </button>
          </span>
        </label>
        <div className="debug-presets">
          <button type="button" onClick={props.onGrantLoot}>
            Random loot roll
          </button>
          <button type="button" onClick={props.onClearInventory}>
            Clear inventory
          </button>
        </div>
        <label>
          Drop rate multiplier ({DROP_RATE_MIN} to {DROP_RATE_MAX})
          <span className="debug-row">
            <input
              inputMode="decimal"
              aria-label="Drop rate multiplier"
              value={dropRate}
              onInput={(event) => setDropRate(event.currentTarget.value)}
            />
            <button
              type="button"
              onClick={() => {
                const result = parseDropRate(dropRate);
                if ('error' in result) {
                  setDropNote(result.error);
                  return;
                }
                setDropRate(String(result.value));
                setDropNote(result.note);
                props.onSetDropRate(result.value);
              }}
            >
              Set drop rate
            </button>
          </span>
        </label>
        <p className="debug-note" aria-live="polite" data-testid="drop-rate-note">
          {dropNote}
        </p>
        <label>
          Coordinates in this zone
          <span className="debug-row">
            <input
              inputMode="decimal"
              aria-label="Teleport X"
              value={x}
              onInput={(event) => setX(event.currentTarget.value)}
            />
            <input
              inputMode="decimal"
              aria-label="Teleport Y"
              value={y}
              onInput={(event) => setY(event.currentTarget.value)}
            />
            <button
              type="button"
              onClick={() => {
                const parsedX = Number(x);
                const parsedY = Number(y);
                if (!Number.isFinite(parsedX) || !Number.isFinite(parsedY)) {
                  console.log('[debug] teleport ignored, coordinates must be numbers');
                  return;
                }
                props.onTeleport({ kind: 'coordinates', x: parsedX, y: parsedY });
              }}
            >
              Go
            </button>
          </span>
        </label>
        <div className="debug-presets">
          <button
            type="button"
            onClick={() => {
              void props.onSaveNow().then(
                () => setSaveNote('Saved'),
                (error: unknown) =>
                  setSaveNote(
                    error instanceof Error && error.message.startsWith('Not saved:')
                      ? error.message
                      : 'Save failed',
                  ),
              );
            }}
          >
            Save now
          </button>
          <button
            type="button"
            onClick={() => {
              void props.onLoad().then(
                () => setSaveNote('Loaded'),
                () => setSaveNote('Load failed'),
              );
            }}
          >
            Load
          </button>
          <button
            type="button"
            onClick={() => {
              void props.onWipeSave().then(
                () => setSaveNote('Wiped'),
                () => setSaveNote('Wipe failed'),
              );
            }}
          >
            Wipe save
          </button>
        </div>
        <p className="debug-note" aria-live="polite">
          {saveNote}
        </p>
      </div>
    </aside>
  );
}
