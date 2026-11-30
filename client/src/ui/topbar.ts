/** Top bar: brand, game date, map mode buttons and view toggles. */
import type { MapMode } from '../map/map-modes.ts';
import { el } from './dom.ts';

export interface TopBar {
  readonly element: HTMLElement;
  setMode(id: string): void;
  setEdgeScroll(on: boolean): void;
  setDate(text: string): void;
  /** Slot after the date for the time controls. */
  readonly timeSlot: HTMLElement;
  /** Slot before the toggles for the country picker. */
  readonly playerSlot: HTMLElement;
}

export interface TopBarOptions {
  date: string;
  scenario: string;
  modes: readonly MapMode[];
  onMode(id: string): void;
  onEdgeScroll(on: boolean): void;
  edgeScroll: boolean;
  notice?: string;
}

export function createTopBar(parent: HTMLElement, options: TopBarOptions): TopBar {
  const buttons = new Map<string, HTMLButtonElement>();
  const modeGroup = el(
    'div',
    { className: 'mode-group', role: 'toolbar' } as Partial<HTMLDivElement>,
    options.modes.map((m) => {
      const b = el(
        'button',
        { className: 'mode-button', title: `${m.name} map mode (${m.hotkey})` },
        [el('span', { className: 'key', textContent: m.hotkey }), m.name],
      );
      b.dataset.mode = m.id;
      b.addEventListener('click', () => options.onMode(m.id));
      buttons.set(m.id, b);
      return b;
    }),
  );
  const edge = el('button', {
    className: 'toggle-button',
    title: 'Scroll the map when the mouse touches the window edge',
  });
  let edgeOn = options.edgeScroll;
  const paintEdge = () => {
    edge.textContent = `Edge scroll: ${edgeOn ? 'on' : 'off'}`;
    edge.classList.toggle('on', edgeOn);
  };
  edge.addEventListener('click', () => {
    edgeOn = !edgeOn;
    paintEdge();
    options.onEdgeScroll(edgeOn);
  });
  paintEdge();

  const date = el('div', { className: 'date', textContent: options.date });
  const timeSlot = el('div', { className: 'time-slot' });
  const playerSlot = el('div', { className: 'player-slot' });
  const element = el('header', { className: 'topbar' }, [
    el('div', { className: 'brand', textContent: 'WarRoom' }),
    el('div', { className: 'date-block' }, [
      date,
      el('div', { className: 'scenario', textContent: options.scenario }),
    ]),
    timeSlot,
    modeGroup,
    el('div', { className: 'spacer' }),
    playerSlot,
    options.notice ? el('div', { className: 'notice', textContent: options.notice }) : null,
    edge,
  ]);
  parent.append(element);
  return {
    element,
    timeSlot,
    playerSlot,
    setDate(text) {
      date.textContent = text;
    },
    setMode(id) {
      for (const [mode, b] of buttons) b.classList.toggle('active', mode === id);
    },
    setEdgeScroll(on) {
      edgeOn = on;
      paintEdge();
    },
  };
}
