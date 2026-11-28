/** Top bar: brand, game date, map mode buttons and view toggles. */
import type { MapMode } from '../map/map-modes.ts';
import { el } from './dom.ts';

export interface TopBar {
  readonly element: HTMLElement;
  setMode(id: string): void;
  setEdgeScroll(on: boolean): void;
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

  const element = el('header', { className: 'topbar' }, [
    el('div', { className: 'brand', textContent: 'WarRoom' }),
    el('div', { className: 'date-block' }, [
      el('div', { className: 'date', textContent: options.date }),
      el('div', { className: 'scenario', textContent: options.scenario }),
    ]),
    modeGroup,
    el('div', { className: 'spacer' }),
    options.notice ? el('div', { className: 'notice', textContent: options.notice }) : null,
    edge,
  ]);
  parent.append(element);
  return {
    element,
    setMode(id) {
      for (const [mode, b] of buttons) b.classList.toggle('active', mode === id);
    },
    setEdgeScroll(on) {
      edgeOn = on;
      paintEdge();
    },
  };
}
