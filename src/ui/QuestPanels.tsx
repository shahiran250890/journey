import { useEffect, useRef, useState } from 'preact/hooks';
import {
  anyPanelOpen,
  closePanel,
  isPanelOpen,
  openPanel,
  subscribePanels,
  togglePanel,
} from './panelStore.ts';
import {
  getQuestState,
  classlessOnly,
  levelLocked,
  questObjective,
  rewardNeedsBag,
  rewardText,
  subscribeQuests,
  type QuestState,
  type QuestView,
} from './questStore.ts';
import { isTextEntryTarget } from './typingTarget.ts';

const STATUS_LABEL: Record<QuestView['status'], string> = {
  available: 'Available',
  active: 'In progress',
  ready: 'Ready to turn in',
  done: 'Completed',
};

function useQuestState(): QuestState {
  const [quests, setQuests] = useState<QuestState>(getQuestState());
  useEffect(() => subscribeQuests(() => setQuests({ ...getQuestState() })), []);
  return quests;
}

function usePanelOpen(id: 'quest-log' | 'quest-giver'): boolean {
  const [open, setOpen] = useState(isPanelOpen(id));
  useEffect(() => subscribePanels(() => setOpen(isPanelOpen(id))), [id]);
  return open;
}

/** L toggles the quest log anywhere. */
export function QuestLogRoot(props: { onAbandon: (questId: string) => void }) {
  const open = usePanelOpen('quest-log');
  const quests = useQuestState();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.code !== 'KeyL' || isTextEntryTarget(event.target)) return;
      event.preventDefault();
      togglePanel('quest-log');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;
  const taken = quests.quests.filter((quest) => quest.status !== 'available');
  return (
    <FocusPanel className="quest-panel" label="Quest log">
      <header className="debug-heading">
        <p className="debug-kicker">Journal</p>
        <h1>Quest log</h1>
        <p className="debug-note">L toggles this log. Esc closes it. Gold: {quests.gold}</p>
      </header>
      {taken.length === 0 ? (
        <p className="debug-note">
          No quests yet. Talk to {quests.giverName || 'the quest giver'} in town (E).
        </p>
      ) : (
        <ul className="quest-list">
          {taken.map((quest) => (
            <li key={quest.id} data-status={quest.status} aria-label={quest.title}>
              <p className="quest-title">
                {quest.title}{' '}
                <span className="quest-status">
                  {classlessOnly(quest, quests.classed)
                    ? 'Classless only'
                    : STATUS_LABEL[quest.status]}
                </span>
              </p>
              <p className="quest-summary">{quest.summary}</p>
              <p className="quest-progress">{questObjective(quest, quests.classed)}</p>
              <p className="quest-reward">Reward: {rewardText(quest)}</p>
              {quest.status === 'active' ? (
                <button type="button" onClick={() => props.onAbandon(quest.id)}>
                  Abandon
                </button>
              ) : null}
              {quest.status === 'ready' ? (
                <p className="quest-note">
                  Objective met. Turn it in to {quests.giverName || 'the quest giver'}; it can no
                  longer be abandoned.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => closePanel('quest-log')}>
        Close
      </button>
    </FocusPanel>
  );
}

/** E near the quest giver opens the offer and turn-in panel. */
export function QuestGiverRoot(props: {
  onAccept: (questId: string) => void;
  onTurnIn: (questId: string) => void;
}) {
  const open = usePanelOpen('quest-giver');
  const quests = useQuestState();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.code !== 'KeyE' || isTextEntryTarget(event.target)) return;
      if (isPanelOpen('quest-giver')) {
        event.preventDefault();
        closePanel('quest-giver');
        return;
      }
      if (!getQuestState().nearGiver || anyPanelOpen()) return;
      event.preventDefault();
      openPanel('quest-giver');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    // Death or a teleport moves the player away: the conversation ends.
    if (open && !quests.nearGiver) closePanel('quest-giver');
  }, [open, quests.nearGiver]);
  if (!open) return null;
  return (
    <FocusPanel className="quest-panel" label={quests.giverName}>
      <header className="debug-heading">
        <p className="debug-kicker">Quest giver</p>
        <h1>{quests.giverName}</h1>
        <p className="debug-note">
          “The wilds have grown restless. Help us and you will be paid.” E or Esc closes this.
        </p>
      </header>
      <ul className="quest-list">
        {quests.quests.map((quest) => (
          <li key={quest.id} data-status={quest.status} aria-label={quest.title}>
            <p className="quest-title">
              {quest.title}{' '}
              <span className="quest-status">
                {classlessOnly(quest, quests.classed)
                  ? 'Classless only'
                  : STATUS_LABEL[quest.status]}
              </span>
              {quest.oneTime ? <span className="quest-tag"> One time only</span> : null}
              {quest.category === 'class' ? <span className="quest-tag"> Class quest</span> : null}
              {quest.category === 'mount' ? <span className="quest-tag"> Mount quest</span> : null}
            </p>
            <p className="quest-summary">{quest.summary}</p>
            {quest.status === 'active' ? (
              <p className="quest-progress">{questObjective(quest, quests.classed)}</p>
            ) : null}
            <p className="quest-reward">Reward: {rewardText(quest)}</p>
            {quest.status === 'available' && levelLocked(quest, quests.level) ? (
              <p className="quest-warning" role="note">
                Requires level {quest.minLevel}. You are level {quests.level}.
              </p>
            ) : null}
            {quest.status === 'available' ? (
              <button
                type="button"
                disabled={levelLocked(quest, quests.level)}
                onClick={() => props.onAccept(quest.id)}
              >
                Accept
              </button>
            ) : null}
            {quest.status === 'ready' && quest.requiresClassless && quests.classed ? (
              <p className="quest-warning" role="alert">
                You already have a class. Use a Class Change item to become classless, then turn
                this in.
              </p>
            ) : null}
            {quest.status === 'ready' && quests.bagFull && rewardNeedsBag(quest) ? (
              <p className="quest-warning" role="alert">
                Your bag is full. Make room for the reward (I opens the bag), then turn this in.
              </p>
            ) : null}
            {quest.status === 'ready' ? (
              <button
                type="button"
                disabled={
                  (quests.bagFull && rewardNeedsBag(quest)) ||
                  (quest.requiresClassless && quests.classed)
                }
                onClick={() => props.onTurnIn(quest.id)}
              >
                Turn in
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => closePanel('quest-giver')}>
        Close
      </button>
    </FocusPanel>
  );
}

function FocusPanel(props: {
  className: string;
  label: string;
  children: preact.ComponentChildren;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <aside
      ref={ref}
      className={props.className}
      role="dialog"
      aria-label={props.label}
      tabIndex={-1}
      data-blocks-gameplay="true"
    >
      {props.children}
    </aside>
  );
}

/** Active quests at a glance, the talk prompt, and the boss's health bar. */
export function QuestHud() {
  const quests = useQuestState();
  const [panelOpen, setPanelOpen] = useState(anyPanelOpen());
  useEffect(() => subscribePanels(() => setPanelOpen(anyPanelOpen())), []);
  const tracked = quests.quests.filter(
    (quest) => quest.status === 'active' || quest.status === 'ready',
  );
  const boss = quests.boss;
  return (
    <>
      {tracked.length > 0 ? (
        <section className="quest-tracker" aria-label="Quest tracker">
          <p className="hud-kicker">Quests · L log</p>
          {tracked.map((quest) => (
            <p key={quest.id} data-status={quest.status}>
              {quest.title}:{' '}
              {quest.status === 'ready' && !classlessOnly(quest, quests.classed)
                ? `done, return to ${quests.giverName}`
                : questObjective(quest, quests.classed)}
            </p>
          ))}
        </section>
      ) : null}
      {quests.nearGiver && !panelOpen ? (
        <p className="talk-prompt" role="status">
          Press E to talk to {quests.giverName}
        </p>
      ) : null}
      {boss && boss.alive && boss.engaged ? (
        <section className="boss-bar" aria-label="Boss">
          <p>
            {boss.name} · Phase {boss.phase}
          </p>
          <div
            className="boss-track"
            role="meter"
            aria-label="Boss health"
            aria-valuemin={0}
            aria-valuemax={boss.maxHp}
            aria-valuenow={boss.hp}
          >
            <div
              className={boss.phase === 2 ? 'boss-fill boss-fill-enraged' : 'boss-fill'}
              style={{ width: `${Math.max(0, Math.min(1, boss.hp / boss.maxHp)) * 100}%` }}
            />
          </div>
          <span className="boss-hp">
            {Math.ceil(boss.hp)}/{boss.maxHp}
          </span>
        </section>
      ) : null}
    </>
  );
}
