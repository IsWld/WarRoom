/**
 * Toasts for what the player should not miss (wars, peace, capitulations, finished focuses and
 * research), a help overlay with the controls (H or ?), and a game-over notice.
 */
import type { CountryView } from '../../../engine/src/view.ts';
import { el } from './dom.ts';

export interface Notifier {
  update(view: CountryView | null): void;
  toast(text: string, kind?: 'info' | 'bad' | 'good'): void;
}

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
  ['F10', 'Save and load'],
  ['`', 'Debug console (type help)'],
  ['H or ?', 'This help'],
];

export function createNotifier(
  root: HTMLElement,
  slot: HTMLElement,
  names: { country(tag: string): string; focus(id: string): string; tech(id: string): string },
): Notifier {
  const stack = el('div', { className: 'toasts' });
  root.append(stack);
  const toast = (text: string, kind: 'info' | 'bad' | 'good' = 'info') => {
    const t = el('div', { className: `toast ${kind}`, textContent: text });
    stack.prepend(t);
    while (stack.children.length > 6) stack.lastElementChild!.remove();
    setTimeout(() => t.classList.add('fade'), 7000);
    setTimeout(() => t.remove(), 8000);
  };

  // Help overlay.
  const help = el('div', { className: 'event-modal hidden' }, [
    el('div', { className: 'event-box help-box' }, [
      el('h2', { textContent: 'How to play' }),
      el('p', {
        textContent:
          'Pick a country, then unpause. Set national focuses and research, keep your factories busy, ' +
          'build up the army and use diplomacy to justify war goals. Countries capitulate when most of ' +
          'their land is occupied.',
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
  slot.append(helpButton);
  help.addEventListener('click', (e) => {
    if (e.target === help) help.classList.add('hidden');
  });
  window.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if (a instanceof HTMLInputElement || a instanceof HTMLSelectElement) return;
    if (e.key === 'h' || e.key === '?') help.classList.toggle('hidden');
    else if (e.key === 'Escape') help.classList.add('hidden');
  });

  // Game over.
  const over = el('div', { className: 'game-over hidden' });
  root.append(over);

  let last: CountryView | null = null;
  return {
    toast,
    update(view) {
      const prev = last;
      last = view;
      if (!view || !prev || prev.tag !== view.tag) {
        over.classList.add('hidden');
        return;
      }
      const d = view.diplomacy;
      for (const t of d.wars)
        if (!prev.diplomacy.wars.includes(t)) toast(`At war with ${names.country(t)}`, 'bad');
      for (const t of prev.diplomacy.wars)
        if (!d.wars.includes(t)) toast(`Peace with ${names.country(t)}`, 'good');
      for (const t of d.capitulations.slice(prev.diplomacy.capitulations.length))
        toast(
          t === view.tag ? 'You have capitulated' : `${names.country(t)} has capitulated`,
          t === view.tag ? 'bad' : 'info',
        );
      for (const g of d.warGoals)
        if (!prev.diplomacy.warGoals.some((p) => p.target === g.target))
          toast(`War goal ready against ${names.country(g.target)}`, 'good');
      for (const i of d.invites)
        if (!prev.diplomacy.invites.includes(i))
          toast(`${names.country(i)} invites you to their faction`);
      if (
        prev.focus &&
        prev.focus.id !== view.focus?.id &&
        view.completedFocuses.includes(prev.focus.id)
      )
        toast(`Focus completed: ${names.focus(prev.focus.id)}`, 'good');
      for (const t of view.techs)
        if (!prev.techs.includes(t)) toast(`Research completed: ${names.tech(t)}`, 'good');
      if (view.manpower <= 0 && prev.manpower > 0) toast('Manpower exhausted', 'bad');
    },
  };
}

/** Shown when the player's country no longer owns any land. */
export function showGameOver(root: HTMLElement, text: string): void {
  const over = root.querySelector('.game-over');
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
