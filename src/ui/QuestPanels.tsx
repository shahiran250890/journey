import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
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
  questSummaryText,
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

/** True when the whole quest title is inside the visible list. */
function titleFullyVisible(list: HTMLElement, head: Element): boolean {
  const title = head.querySelector('.quest-title');
  if (!title) return false;
  const sr = list.getBoundingClientRect();
  const top = sr.top + list.clientTop;
  const left = sr.left + list.clientLeft;
  const tr = title.getBoundingClientRect();
  return (
    tr.top >= Math.max(top, 0) - 0.5 &&
    tr.bottom <= Math.min(top + list.clientHeight, window.innerHeight) + 0.5 &&
    tr.left >= Math.max(left, 0) - 0.5 &&
    tr.right <= Math.min(left + list.clientWidth, window.innerWidth) + 0.5
  );
}

function actionHead(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest('.quest-head button')?.closest<HTMLElement>('.quest-head') ?? null;
}

function revealHead(list: HTMLElement, head: HTMLElement): void {
  if (titleFullyVisible(list, head)) return;
  const top = list.getBoundingClientRect().top + list.clientTop;
  const hr = head.getBoundingClientRect();
  if (hr.top < top || hr.height > list.clientHeight) {
    list.scrollTop -= top - hr.top + 4;
  } else {
    list.scrollTop += hr.bottom - (top + list.clientHeight) + 4;
  }
}

function updateQuestActions(list: HTMLElement | null): void {
  if (!list) return;
  for (const head of list.querySelectorAll<HTMLElement>('.quest-head')) {
    const clipped = !titleFullyVisible(list, head);
    for (const button of head.querySelectorAll('button')) {
      button.classList.toggle('quest-action-clipped', clipped);
    }
  }
}

/**
 * A quest action is hidden and inert unless its own quest title is fully visible.
 * The button remains focusable, and keyboard focus scrolls its title into view.
 */
function QuestList(props: { children: preact.ComponentChildren }) {
  const ref = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    updateQuestActions(ref.current);
  });

  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const update = () => updateQuestActions(list);
    const resize = new ResizeObserver(update);
    const observe = () => {
      resize.observe(list);
      for (const child of list.children) resize.observe(child);
    };
    observe();
    const mutations = new MutationObserver(() => {
      observe();
      update();
    });
    mutations.observe(list, { childList: true, subtree: true, characterData: true });

    const onFocus = (event: FocusEvent) => {
      const head = actionHead(event.target);
      if (head) {
        revealHead(list, head);
        update();
      }
    };
    const onClick = (event: MouseEvent) => {
      const head = actionHead(event.target);
      if (!head || titleFullyVisible(list, head)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Keyboard and assistive-technology activation: show the quest first.
      if (event.detail === 0) revealHead(list, head);
      update();
    };
    list.addEventListener('scroll', update, { passive: true });
    list.addEventListener('focusin', onFocus);
    list.addEventListener('click', onClick, true);
    window.addEventListener('resize', update);
    return () => {
      resize.disconnect();
      mutations.disconnect();
      list.removeEventListener('scroll', update);
      list.removeEventListener('focusin', onFocus);
      list.removeEventListener('click', onClick, true);
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <ul ref={ref} className="quest-list">
      {props.children}
    </ul>
  );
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
      <header className="debug-heading quest-panel-header">
        <p className="debug-kicker">Journal</p>
        <h1>Quest log</h1>
        <p className="debug-note">L toggles this log. Esc closes it. Gold: {quests.gold}</p>
      </header>
      {taken.length === 0 ? (
        <div className="quest-panel-empty">
          <p className="debug-note">
            No quests yet. Talk to {quests.giverName || 'the quest giver'} in town (E).
          </p>
        </div>
      ) : (
        <QuestList>
          {taken.map((quest) => (
            <li key={quest.id} data-status={quest.status} aria-label={quest.title}>
              <div className="quest-head">
                <p className="quest-title">{quest.title}</p>
                {quest.status === 'active' ? (
                  <button type="button" onClick={() => props.onAbandon(quest.id)}>
                    Abandon
                  </button>
                ) : null}
              </div>
              <p className="quest-meta">
                <span className="quest-status">
                  {classlessOnly(quest, quests.classed)
                    ? 'Classless only'
                    : STATUS_LABEL[quest.status]}
                </span>
              </p>
              <p className="quest-summary">{questSummaryText(quest, quests.mountGrade)}</p>
              <p className="quest-progress">{questObjective(quest, quests.classed)}</p>
              <p className="quest-reward">Reward: {rewardText(quest, quests.mountGrade)}</p>
              {quest.status === 'ready' ? (
                <p className="quest-note">
                  Objective met. Turn it in to {quests.giverName || 'the quest giver'}; it can no
                  longer be abandoned.
                </p>
              ) : null}
            </li>
          ))}
        </QuestList>
      )}
      <div className="quest-panel-footer">
        <button type="button" onClick={() => closePanel('quest-log')}>
          Close
        </button>
      </div>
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
      <header className="debug-heading quest-panel-header">
        <p className="debug-kicker">Quest giver</p>
        <h1>{quests.giverName}</h1>
        <p className="debug-note">
          “The wilds have grown restless. Help us and you will be paid.” E or Esc closes this.
        </p>
      </header>
      <QuestList>
        {quests.quests.map((quest) => (
          <li key={quest.id} data-status={quest.status} aria-label={quest.title}>
            <div className="quest-head">
              <p className="quest-title">{quest.title}</p>
              {quest.status === 'available' ? (
                <button
                  type="button"
                  disabled={levelLocked(quest, quests.level)}
                  onClick={() => props.onAccept(quest.id)}
                >
                  Accept
                </button>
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
            </div>
            <p className="quest-meta">
              <span className="quest-status">
                {classlessOnly(quest, quests.classed)
                  ? 'Classless only'
                  : STATUS_LABEL[quest.status]}
              </span>
              {quest.oneTime ? <span className="quest-tag"> One time only</span> : null}
              {quest.category === 'class' ? <span className="quest-tag"> Class quest</span> : null}
              {quest.category === 'mount' ? <span className="quest-tag"> Mount quest</span> : null}
            </p>
            <p className="quest-summary">{questSummaryText(quest, quests.mountGrade)}</p>
            {quest.status === 'active' ? (
              <p className="quest-progress">{questObjective(quest, quests.classed)}</p>
            ) : null}
            <p className="quest-reward">Reward: {rewardText(quest, quests.mountGrade)}</p>
            {quest.status === 'available' && levelLocked(quest, quests.level) ? (
              <p className="quest-warning" role="note">
                Requires level {quest.minLevel}. You are level {quests.level}.
              </p>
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
          </li>
        ))}
      </QuestList>
      <div className="quest-panel-footer">
        <button type="button" onClick={() => closePanel('quest-giver')}>
          Close
        </button>
      </div>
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
