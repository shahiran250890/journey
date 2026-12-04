import { useEffect, useRef, useState } from 'preact/hooks';
import { STAT_IDS } from '../core/progression.ts';
import { classLabel, getClassState, subscribeClass, type ClassState } from './classStore.ts';
import { anyPanelOpen, closePanel, isPanelOpen, openPanel, subscribePanels } from './panelStore.ts';

function useClassState(): ClassState {
  const [view, setView] = useState<ClassState>(getClassState());
  useEffect(() => subscribeClass(() => setView({ ...getClassState() })), []);
  return view;
}

/**
 * Q, F, R: the class skills and their cooldowns. Hidden while classless, and
 * while a panel is open (skills are paused then, and the bar would cover it).
 */
export function SkillBar(props: { tickHz: number; onUse: (slot: 0 | 1 | 2) => void }) {
  const view = useClassState();
  const [covered, setCovered] = useState(anyPanelOpen());
  useEffect(() => subscribePanels(() => setCovered(anyPanelOpen())), []);
  if (!view.classId || covered) return null;
  return (
    <section className="skill-bar" aria-label="Class skills">
      {view.skills.map((skill, index) => {
        const cooling = skill.cooldownLeft > 0;
        const share = skill.cooldownTicks > 0 ? skill.cooldownLeft / skill.cooldownTicks : 0;
        const label = !skill.unlocked
          ? 'Legendary+'
          : cooling
            ? `${(skill.cooldownLeft / props.tickHz).toFixed(1)}s`
            : !skill.affordable
              ? 'No mana'
              : 'Ready';
        const classes = ['skill-slot'];
        if (!skill.unlocked) classes.push('skill-locked');
        if (cooling) classes.push('skill-cooling');
        if (skill.unlocked && !skill.affordable) classes.push('skill-no-mana');
        if (skill.refused) classes.push('skill-refused');
        return (
          <button
            key={skill.id}
            type="button"
            className={classes.join(' ')}
            data-skill={skill.id}
            aria-label={`${skill.key} ${skill.name} ${label}, ${skill.manaCost} mana`}
            disabled={!skill.unlocked}
            onClick={() => props.onUse(index as 0 | 1 | 2)}
          >
            <span className="skill-key">{skill.key}</span>
            <span className="skill-name">{skill.name}</span>
            <span className="skill-state">
              {label} · <span className="skill-cost">{skill.manaCost} MP</span>
            </span>
            {cooling ? (
              <span className="skill-shade" style={{ height: `${share * 100}%` }} />
            ) : null}
          </button>
        );
      })}
    </section>
  );
}

/**
 * Opens on its own when a new class becomes available (Path A) or the
 * special class quest is turned in (Path B). The player picks one class.
 */
export function ClassChoiceRoot(props: {
  onUnlock: (classId: string) => void;
  onChoose: (classId: string) => void;
}) {
  const view = useClassState();
  const [open, setOpen] = useState(isPanelOpen('class-choice'));
  useEffect(() => subscribePanels(() => setOpen(isPanelOpen('class-choice'))), []);
  const seen = useRef<string>('');
  useEffect(() => {
    const key = view.pending ? 'pending' : view.offer.join(',');
    const grew = view.pending
      ? seen.current !== 'pending'
      : view.offer.some((id) => !seen.current.split(',').includes(id));
    seen.current = key;
    if (!view.classId && grew && (view.pending || view.offer.length > 0)) openPanel('class-choice');
    if (view.classId || (!view.pending && view.offer.length === 0)) closePanel('class-choice');
  }, [view.pending, view.offer.join(','), view.classId]);
  if (!open) return null;
  const choices = view.pending
    ? view.options
    : view.options.filter((option) => view.offer.includes(option.id));
  return (
    <aside
      className="sheet class-choice"
      role="dialog"
      aria-label="Choose a class"
      data-blocks-gameplay="true"
    >
      <header className="debug-heading">
        <p className="debug-kicker">{view.pending ? 'The Calling' : 'Class unlocked'}</p>
        <h1>Choose a class</h1>
        <p className="debug-note">
          {view.pending
            ? 'Your reward: pick Warrior, Archer, or Mage. Its rarity is rolled among Legendary, Mythical, and Unique.'
            : choices.length > 1
              ? 'Your stats meet more than one class. Pick one; its rarity is rolled with the standard odds.'
              : 'Your stats meet this class. Its rarity is rolled with the standard odds.'}{' '}
          A class is kept until you use a Class Change item.
        </p>
      </header>
      <ul className="class-options">
        {choices.map((option) => (
          <li key={option.id} data-class={option.id}>
            <h2>{option.name}</h2>
            {/* The Calling's reward has no stat requirement, so only Path A shows it. */}
            {view.pending ? null : <p className="debug-note">Needs {option.requirement}</p>}
            <p className="debug-note">Skills: {option.skills.join(', ')}</p>
            <button
              type="button"
              onClick={() => (view.pending ? props.onChoose(option.id) : props.onUnlock(option.id))}
            >
              Become {option.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="sheet-actions">
        <button type="button" onClick={() => closePanel('class-choice')}>
          Later
        </button>
      </div>
    </aside>
  );
}

/** The class block on the character sheet. */
export function ClassSection(props: { tickHz: number }) {
  const view = useClassState();
  const canChoose = !view.classId && (view.pending || view.offer.length > 0);
  return (
    <section className="sheet-class" aria-label="Class">
      <p
        className="sheet-class-name"
        style={view.rarityColor ? { color: view.rarityColor } : undefined}
      >
        {classLabel(view)}
      </p>
      {view.classId ? (
        <>
          <p className="debug-note">
            Class bonus:{' '}
            {STAT_IDS.filter((id) => view.bonus[id] > 0)
              .map((id) => `${id} +${view.bonus[id]}`)
              .join(' · ')}
          </p>
          <ul className="sheet-skills">
            {view.skills.map((skill) => (
              <li key={skill.id}>
                <span className="skill-key">{skill.key}</span> {skill.name}
                {skill.effect ? ` (${skill.effect})` : ''} ·{' '}
                {(skill.cooldownTicks / props.tickHz).toFixed(1)}s cooldown
                {skill.unlocked ? '' : ' · needs Legendary or above'}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="debug-note">
          Melee, magic, ranged, and dodge are always available. Unlock a class with stats (Warrior
          STR 60 + VIT 40, Archer AGI 60 + DEX 40, Mage INT 60 + DEX 40) or the class quest.
        </p>
      )}
      {canChoose ? (
        <button type="button" onClick={() => openPanel('class-choice')}>
          Choose a class
        </button>
      ) : null}
    </section>
  );
}
