/**
 * What the player should not miss, and where everything else goes:
 * - toasts for wars, peace, capitulations, ready war goals and invitations (UI rule R11: at most
 *   6 on screen, three kinds);
 * - a log of everything, dated, behind the Log button (routine news goes only there);
 * - a full-screen summary when a war ends for the player (R14, Peak-End Rule);
 * - the help overlay (H or ?) and the game-over notice.
 */
import type { CountryView } from '../../../engine/src/view.ts';
import { el } from './dom.ts';

export type ToastKind = 'info' | 'bad' | 'good';

export interface Notifier {
  update(view: CountryView | null): void;
  toast(text: string, kind?: ToastKind): void;
  /** Adds to the log only (routine news). */
  log(text: string, kind?: ToastKind): void;
}

const MAX_TOASTS = 6;
const MAX_LOG = 200;

const HELP: [string, string][] = [
  ['Space', 'Pause / resume'],
  ['[  ]', 'Slower / faster'],
  ['Drag, WASD, arrows', 'Move the map'],
  ['Wheel, + −', 'Zoom'],
  ['1 – 4', 'Map modes'],
  ['Click a state', 'State details'],
  ['Click your counters', 'Select divisions (Shift adds)'],
  ['Right-click land', 'Move selected divisions there'],
  ['Esc', 'Clear selection / close'],
  ['C', 'Country panel (focus, research, production, construction, diplomacy)'],
  ['L', 'Message log'],
  ['F10', 'Save and load'],
  ['`', 'Debug console (type help)'],
  ['H or ?', 'This help'],
];

export interface NotifierOptions {
  country(tag: string): string;
  focus(id: string): string;
  tech(id: string): string;
  /** Current in-game date, for the log. */
  date(): string;
}

export function createNotifier(
  root: HTMLElement,
  slot: HTMLElement,
  names: NotifierOptions,
): Notifier {
  // --- Toasts and log ---
  const stack = el('div', { className: 'toasts' });
  root.append(stack);
  const entries: { date: string; text: string; kind: ToastKind }[] = [];
  const logList = el('div', { className: 'log-list' });
  const log = (text: string, kind: ToastKind = 'info') => {
    entries.unshift({ date: names.date(), text, kind });
    if (entries.length > MAX_LOG) entries.length = MAX_LOG;
    if (!logBox.classList.contains('hidden')) renderLog();
  };
  const toast = (text: string, kind: ToastKind = 'info') => {
    log(text, kind);
    const t = el('div', { className: `toast ${kind}`, textContent: text });
    stack.prepend(t);
    while (stack.children.length > MAX_TOASTS) stack.lastElementChild!.remove();
    setTimeout(() => t.classList.add('fade'), 7000);
    setTimeout(() => t.remove(), 8000);
  };
  const renderLog = () => {
    logList.replaceChildren(
      ...(entries.length === 0
        ? [el('p', { className: 'cp-muted', textContent: 'Nothing yet.' })]
        : entries.map((e) =>
            el('div', { className: `log-entry ${e.kind}` }, [
              el('span', { className: 'log-date', textContent: e.date }),
              el('span', { textContent: e.text }),
            ]),
          )),
    );
  };
  const logClose = el('button', {
    className: 'close-button',
    textContent: '×',
    title: 'Close (Esc)',
  });
  const logBox = el('div', { className: 'log-panel hidden' }, [
    el('div', { className: 'log-head' }, [el('h3', { textContent: 'Messages' }), logClose]),
    logList,
  ]);
  root.append(logBox);
  const toggleLog = () => {
    logBox.classList.toggle('hidden');
    if (!logBox.classList.contains('hidden')) renderLog();
  };
  logClose.addEventListener('click', () => logBox.classList.add('hidden'));
  const logButton = el('button', {
    className: 'toggle-button',
    textContent: 'Log',
    title: 'Message log (L)',
  });
  logButton.addEventListener('click', toggleLog);

  // --- Help ---
  const help = el('div', { className: 'event-modal hidden' }, [
    el('div', { className: 'event-box help-box' }, [
      el('h2', { textContent: 'How to play' }),
      el('p', {
        textContent:
          'Pick a country, then unpause. Set national focuses and research, keep your factories busy, ' +
          'build up the army and use diplomacy to justify war goals. Countries capitulate when most of ' +
          'their land is occupied. The country panel always starts with what needs doing next, and ' +
          'Auto buttons hand any part of the economy to the AI.',
      }),
      el(
        'table',
        { className: 'help-keys' },
        HELP.map(([k, v]) =>
          el('tr', {}, [
            el('td', { className: 'help-k', textContent: k }),
            el('td', { textContent: v }),
          ]),
        ),
      ),
      el('p', { className: 'cp-muted', textContent: 'Press H or Esc to close.' }),
    ]),
  ]);
  root.append(help);
  const helpButton = el('button', {
    className: 'toggle-button',
    textContent: '?',
    title: 'Help (H)',
  });
  helpButton.addEventListener('click', () => help.classList.toggle('hidden'));
  slot.append(logButton, helpButton);
  help.addEventListener('click', (e) => {
    if (e.target === help) help.classList.add('hidden');
  });
  window.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if (a instanceof HTMLInputElement || a instanceof HTMLSelectElement) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'h' || e.key === '?') help.classList.toggle('hidden');
    else if (e.key === 'l') toggleLog();
    else if (e.key === 'Escape') {
      help.classList.add('hidden');
      logBox.classList.add('hidden');
      summary.classList.add('hidden');
    }
  });

  // --- War summary (R14) ---
  const summary = el('div', { className: 'game-over war-summary hidden' });
  root.append(summary);
  summary.addEventListener('click', (e) => {
    if (e.target === summary) summary.classList.add('hidden');
  });
  let warStart: CountryView['stats'] | null = null;
  let warFocuses = 0;
  const showSummary = (title: string, line: string, v: CountryView) => {
    const start = warStart ?? v.stats;
    const delta = (now: number, then: number) => {
      const d = now - then;
      return d === 0 ? 'no change' : `${d > 0 ? '+' : ''}${d} since the war began`;
    };
    const close = el('button', { className: 'pg-start', textContent: 'Continue' });
    close.addEventListener('click', () => summary.classList.add('hidden'));
    summary.replaceChildren(
      el('div', { className: 'event-box summary-box' }, [
        el('h2', { textContent: title }),
        el('p', { textContent: line }),
        el('table', { className: 'help-keys' }, [
          el('tr', {}, [
            el('td', { className: 'help-k', textContent: 'Territory' }),
            el('td', {
              textContent: `${v.stats.provinces} provinces (${delta(v.stats.provinces, start.provinces)})`,
            }),
          ]),
          el('tr', {}, [
            el('td', { className: 'help-k', textContent: 'Held now' }),
            el('td', { textContent: `${v.stats.controlled} provinces under your control` }),
          ]),
          el('tr', {}, [
            el('td', { className: 'help-k', textContent: 'Army' }),
            el('td', {
              textContent: `${v.stats.divisions} divisions (${delta(v.stats.divisions, start.divisions)})`,
            }),
          ]),
          el('tr', {}, [
            el('td', { className: 'help-k', textContent: 'Focuses' }),
            el('td', {
              textContent: `${v.completedFocuses.length} completed (${v.completedFocuses.length - warFocuses} during the war)`,
            }),
          ]),
          el('tr', {}, [
            el('td', { className: 'help-k', textContent: 'Still at war with' }),
            el('td', { textContent: v.diplomacy.wars.map(names.country).join(', ') || 'Nobody' }),
          ]),
        ]),
        el('div', { className: 'event-options' }, [close]),
      ]),
    );
    summary.classList.remove('hidden');
  };

  // --- Game over ---
  const over = el('div', { className: 'game-over hidden' });
  root.append(over);

  let last: CountryView | null = null;
  return {
    toast,
    log,
    update(view) {
      const prev = last;
      last = view;
      if (!view || !prev || prev.tag !== view.tag) {
        over.classList.add('hidden');
        warStart = view && view.diplomacy.wars.length > 0 ? view.stats : null;
        warFocuses = view?.completedFocuses.length ?? 0;
        return;
      }
      const d = view.diplomacy;
      if (prev.diplomacy.wars.length === 0 && d.wars.length > 0) {
        warStart = prev.stats;
        warFocuses = prev.completedFocuses.length;
      }
      for (const t of d.wars)
        if (!prev.diplomacy.wars.includes(t)) toast(`At war with ${names.country(t)}`, 'bad');
      for (const t of prev.diplomacy.wars)
        if (!d.wars.includes(t)) toast(`Peace with ${names.country(t)}`, 'good');
      for (const t of d.capitulations.slice(prev.diplomacy.capitulations.length)) {
        const mine = t === view.tag;
        const enemy = prev.diplomacy.wars.includes(t);
        toast(
          mine ? 'You have capitulated' : `${names.country(t)} has capitulated`,
          mine ? 'bad' : enemy ? 'good' : 'info',
        );
        if (mine)
          showSummary(
            'Capitulation',
            `${names.country(view.tag)} has capitulated. The war is lost.`,
            view,
          );
        else if (enemy)
          showSummary(
            `${names.country(t)} has capitulated`,
            `Your war goals decided the peace. ${d.wars.length ? 'The war goes on elsewhere.' : 'You are at peace.'}`,
            view,
          );
      }
      for (const g of d.warGoals)
        if (!prev.diplomacy.warGoals.some((p) => p.target === g.target))
          toast(`War goal ready against ${names.country(g.target)}`, 'good');
      for (const i of d.invites)
        if (!prev.diplomacy.invites.includes(i))
          toast(`${names.country(i)} invites you to their faction`);
      // Routine news: log only (R11).
      if (
        prev.focus &&
        prev.focus.id !== view.focus?.id &&
        view.completedFocuses.includes(prev.focus.id)
      )
        log(`Focus completed: ${names.focus(prev.focus.id)}`, 'good');
      for (const t of view.techs)
        if (!prev.techs.includes(t)) log(`Research completed: ${names.tech(t)}`, 'good');
      if (view.manpower <= 0 && prev.manpower > 0) toast('Manpower exhausted', 'bad');
      if (d.wars.length === 0) warStart = null;
    },
  };
}

/** Shown when the player's country no longer owns any land. */
export function showGameOver(root: HTMLElement, text: string): void {
  const over = root.querySelector('.game-over:not(.war-summary)');
  if (!over) return;
  over.replaceChildren(
    el('div', { className: 'event-box' }, [
      el('h2', { textContent: 'Game over' }),
      el('p', { textContent: text }),
      el('p', {
        className: 'cp-muted',
        textContent:
          'You can keep watching, pick another country in the top bar, or load a save (F10).',
      }),
    ]),
  );
  over.classList.remove('hidden');
  over.addEventListener('click', () => over.classList.add('hidden'), { once: true });
}
