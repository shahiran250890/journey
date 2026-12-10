import { withArticle } from '../core/text.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { rarityAtLeast, rarityLabel, type RarityId } from '../core/loot/types.ts';
import { isTextEntryTarget } from './typingTarget.ts';
import { getHudState, subscribeHud, type HudItem, type HudState } from './hudStore.ts';
import { closePanel, isPanelOpen, openPanel, subscribePanels } from './panelStore.ts';
import { classLabel, getClassState, subscribeClass, type ClassState } from './classStore.ts';

const CONFIRM_FROM = 'epic';

export function InventoryRoot(props: {
  onEquip: (instanceId: string) => void;
  onUnequip: (slot: string) => void;
  onDrop: (instanceId: string) => void;
  onUse: (instanceId: string) => void;
}) {
  const [classView, setClassView] = useState<ClassState>(getClassState());
  useEffect(() => subscribeClass(() => setClassView({ ...getClassState() })), []);
  const [open, setOpen] = useState(isPanelOpen('inventory'));
  const [hud, setHud] = useState<HudState>(getHudState());
  useEffect(() => subscribeHud(() => setHud({ ...getHudState() })), []);
  useEffect(() => subscribePanels(() => setOpen(isPanelOpen('inventory'))), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.code !== 'KeyI' || isTextEntryTarget(event.target)) return;
      event.preventDefault();
      if (isPanelOpen('inventory')) {
        closePanel('drop-confirm');
        closePanel('use-confirm');
        closePanel('inventory');
      } else openPanel('inventory');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  if (!open) return null;
  return (
    <InventoryPanel
      hud={hud}
      onClose={() => {
        closePanel('drop-confirm');
        closePanel('use-confirm');
        closePanel('inventory');
      }}
      onEquip={props.onEquip}
      onUnequip={props.onUnequip}
      onDrop={props.onDrop}
      onUse={props.onUse}
      classView={classView}
    />
  );
}

function InventoryPanel(props: {
  hud: HudState;
  onClose: () => void;
  onEquip: (instanceId: string) => void;
  onUnequip: (slot: string) => void;
  onDrop: (instanceId: string) => void;
  onUse: (instanceId: string) => void;
  classView: ClassState;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [useId, setUseState] = useState<string | null>(null);
  // The use confirm is its own panel too: Esc cancels it before the bag closes.
  const setUseId = (id: string | null) => {
    setUseState(id);
    if (id === null) closePanel('use-confirm');
    else openPanel('use-confirm');
  };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [confirmId, setConfirmState] = useState<string | null>(null);
  // The drop confirm is its own panel, so Esc cancels it before the bag closes.
  const setConfirmId = (id: string | null) => {
    setConfirmState(id);
    if (id === null) closePanel('drop-confirm');
    else openPanel('drop-confirm');
  };
  useEffect(() => {
    panelRef.current?.focus();
    const unsubscribe = subscribePanels(() => {
      if (!isPanelOpen('drop-confirm')) setConfirmState(null);
      if (!isPanelOpen('use-confirm')) setUseState(null);
    });
    return () => {
      unsubscribe();
      closePanel('drop-confirm');
      closePanel('use-confirm');
    };
  }, []);
  const bag = props.hud.items.filter((item) => !item.equipped);
  const selected = props.hud.items.find((item) => item.instanceId === selectedId) ?? null;
  const hovered = props.hud.items.find((item) => item.instanceId === hoverId) ?? null;
  const cells = Array.from({ length: props.hud.capacity }, (_, index) => bag[index] ?? null);
  const equipped = (slot: string) =>
    props.hud.items.find((item) => item.equipped && item.slot === slot) ?? null;
  return (
    <aside
      ref={panelRef}
      className="inventory"
      role="dialog"
      aria-label="Inventory"
      tabIndex={-1}
      data-blocks-gameplay="true"
    >
      <header className="debug-heading">
        <p className="debug-kicker">Pack</p>
        <h1>
          Inventory {bag.length}/{props.hud.capacity}
        </h1>
        <p className="debug-note">
          I toggles this pack. Esc closes it. Walk over a drop to pick it up.
        </p>
      </header>
      <div className="inventory-body">
        <div className="inventory-grid" role="list">
          {cells.map((item, index) => (
            <button
              key={item?.instanceId ?? `empty-${index}`}
              type="button"
              role="listitem"
              className={item && item.instanceId === selectedId ? 'slot slot-on' : 'slot'}
              style={item ? { borderColor: item.color, color: item.color } : undefined}
              disabled={!item}
              aria-label={
                item ? `${rarityLabel(item.rarity as RarityId)} ${item.name}` : 'Empty slot'
              }
              onClick={() => setSelectedId(item?.instanceId ?? null)}
              onMouseEnter={() => setHoverId(item?.instanceId ?? null)}
              onMouseLeave={() => setHoverId(null)}
              onFocus={() => setHoverId(item?.instanceId ?? null)}
              onBlur={() => setHoverId(null)}
            >
              {item ? item.name : ''}
            </button>
          ))}
        </div>
        <div className="inventory-side">
          <ul className="equip-slots">
            {['weapon', 'armour', 'helmet', 'boots', 'accessory', 'artifact'].map((slot) => {
              const item = equipped(slot);
              return (
                <li key={slot}>
                  <span className="equip-slot-name">{slot}</span>
                  <span style={item ? { color: item.color } : undefined}>
                    {item ? item.name : 'Empty'}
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
          {selected ? (
            <ItemDetail
              item={selected}
              equipped={equipped(selected.slot)}
              classed={props.classView.classId !== null}
              onUse={() => setUseId(selected.instanceId)}
              onEquip={() => props.onEquip(selected.instanceId)}
              onDrop={() => {
                if (rarityAtLeast(selected.rarity as RarityId, CONFIRM_FROM)) {
                  setConfirmId(selected.instanceId);
                  return;
                }
                props.onDrop(selected.instanceId);
                setSelectedId(null);
              }}
            />
          ) : (
            <p className="debug-note">Select an item to equip or drop it.</p>
          )}
        </div>
      </div>
      {hovered ? <ItemTooltip item={hovered} equipped={equipped(hovered.slot)} /> : null}
      {useId ? (
        <div className="confirm" role="alertdialog" aria-label="Confirm Class Change">
          <p>
            Use the Class Change item? You stop being {withArticle(classLabel(props.classView))} and
            become classless. The item is used up. You keep your level, stats, gear, gold, and
            quests, and you can unlock a class again with a new rarity.
          </p>
          <div className="sheet-actions">
            <button
              type="button"
              onClick={() => {
                props.onUse(useId);
                setUseId(null);
                setSelectedId(null);
              }}
            >
              Become classless
            </button>
            <button type="button" onClick={() => setUseId(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {confirmId ? (
        <div className="confirm" role="alertdialog" aria-label="Confirm drop">
          <p>
            Drop this{' '}
            {props.hud.items.find((item) => item.instanceId === confirmId)?.name ?? 'item'}? It
            lands on the ground. Epic and above ask first.
          </p>
          <div className="sheet-actions">
            <button
              type="button"
              onClick={() => {
                props.onDrop(confirmId);
                setConfirmId(null);
                setSelectedId(null);
              }}
            >
              Drop
            </button>
            <button type="button" onClick={() => setConfirmId(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      <button type="button" onClick={props.onClose}>
        Close
      </button>
    </aside>
  );
}

function ItemDetail(props: {
  item: HudItem;
  equipped: HudItem | null;
  classed: boolean;
  onUse: () => void;
  onEquip: () => void;
  onDrop: () => void;
}) {
  const consumable = props.item.slot === 'consumable';
  return (
    <div className="item-detail">
      <p style={{ color: props.item.color }}>
        {rarityLabel(props.item.rarity as RarityId)} {props.item.name}
      </p>
      <ItemStats item={props.item} equipped={props.equipped} />
      {consumable && !props.classed ? (
        <p className="debug-note">You are classless, so there is no class to change yet.</p>
      ) : null}
      <div className="sheet-actions">
        {consumable ? (
          <button type="button" disabled={!props.classed} onClick={props.onUse}>
            Use
          </button>
        ) : (
          <button type="button" onClick={props.onEquip}>
            Equip
          </button>
        )}
        <button type="button" onClick={props.onDrop}>
          Drop
        </button>
      </div>
    </div>
  );
}

function ItemTooltip(props: { item: HudItem; equipped: HudItem | null }) {
  return (
    <div className="item-tooltip" role="tooltip">
      <p style={{ color: props.item.color }}>
        {rarityLabel(props.item.rarity as RarityId)} {props.item.name}
      </p>
      <ItemStats item={props.item} equipped={props.equipped} />
    </div>
  );
}

function ItemStats(props: { item: HudItem; equipped: HudItem | null }) {
  if (props.item.slot === 'consumable') {
    return (
      <p className="debug-note">
        Use it to return to classless (keeps level, stats, gear, and quests). Used once.
      </p>
    );
  }
  const worn = props.equipped;
  const same = worn?.instanceId === props.item.instanceId;
  return (
    <>
      <ul className="item-lines">
        {props.item.lines.map((line, index) => (
          <li key={`${line.stat}-${line.source}-${index}`}>
            {line.stat} +{line.amount}
            {line.source === 'affix' ? ' affix' : ''}
          </li>
        ))}
        {props.item.passive ? <li>{props.item.passive}</li> : null}
        {props.item.lines.length === 0 && !props.item.passive ? <li>No stat lines</li> : null}
      </ul>
      <p className="debug-note">
        {same || !worn
          ? worn
            ? 'Equipped.'
            : `Equipped ${props.item.slot}: empty`
          : `Equipped ${worn.name}: ${summary(worn)}. This: ${summary(props.item)} (${delta(props.item, worn)}).`}
      </p>
    </>
  );
}

function summary(item: HudItem): string {
  if (item.passive && item.lines.length === 0) return item.passive;
  return item.lines.map((line) => `${line.stat} +${line.amount}`).join(', ') || 'nothing';
}

function delta(item: HudItem, equipped: HudItem): string {
  const stats = new Set([
    ...item.lines.map((line) => line.stat),
    ...equipped.lines.map((line) => line.stat),
  ]);
  const parts: string[] = [];
  for (const stat of stats) {
    const next = total(item, stat);
    const current = total(equipped, stat);
    const change = next - current;
    if (change === 0) continue;
    parts.push(`${stat} ${change > 0 ? '+' : ''}${change}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'same stats';
}

function total(item: HudItem, stat: string): number {
  return item.lines.reduce((sum, line) => (line.stat === stat ? sum + line.amount : sum), 0);
}
