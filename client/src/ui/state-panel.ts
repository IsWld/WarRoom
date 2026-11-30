/** Side panel with details of the selected state. */
import type { StateInfo } from '../game/describe.ts';
import { el, swatch } from './dom.ts';

export interface StatePanel {
  show(info: StateInfo): void;
  hide(): void;
  readonly open: boolean;
}

export function createStatePanel(parent: HTMLElement, onClose: () => void): StatePanel {
  const body = el('div', { className: 'side-panel-body' });
  const close = el('button', { className: 'close-button', title: 'Close (Esc)', textContent: '×' });
  close.addEventListener('click', onClose);
  const element = el('aside', { className: 'side-panel hidden' }, [close, body]);
  parent.append(element);
  let open = false;

  return {
    get open() {
      return open;
    },
    show(info) {
      open = true;
      const section = (title: string, children: (Node | null)[]) =>
        el('section', {}, [
          el('h3', { textContent: title }),
          ...children.filter((c): c is Node => c !== null),
        ]);
      const owner = info.owner;
      const parts: (Node | null)[] = [
        el('div', { className: 'panel-kicker', textContent: 'State' }),
        el('h2', { className: 'panel-title', textContent: info.name }),
        owner
          ? el('div', { className: 'owner-line' }, [
              swatch(owner.color, 'swatch swatch-large'),
              el('span', { textContent: owner.name }),
              el('span', { className: 'tag', textContent: owner.tag }),
            ])
          : el('div', { className: 'owner-line muted', textContent: 'Unowned' }),
        el('dl', { className: 'facts' }, [
          el('dt', { textContent: 'Provinces' }),
          el('dd', { textContent: String(info.provinceCount) }),
          el('dt', { textContent: 'Victory points' }),
          el('dd', { textContent: String(info.totalVictoryPoints) }),
          ...(info.manpower !== null
            ? [
                el('dt', { textContent: 'Manpower' }),
                el('dd', { textContent: info.manpower.toLocaleString('en-US') }),
              ]
            : []),
        ]),
        section('Cores', [
          info.cores.length === 0
            ? el('div', { className: 'muted', textContent: 'None' })
            : el(
                'ul',
                { className: 'core-list' },
                info.cores.map((c) =>
                  el('li', {}, [
                    swatch(c.color),
                    c.name,
                    el('span', { className: 'tag', textContent: c.tag }),
                  ]),
                ),
              ),
        ]),
        section('Terrain', [
          el(
            'div',
            { className: 'terrain-bar' },
            info.terrainMix.map((t) => {
              const seg = el('span', { title: `${t.name} ${Math.round(t.share * 100)}%` });
              seg.style.flexGrow = String(t.share);
              seg.style.background = `rgb(${t.color.join(',')})`;
              return seg;
            }),
          ),
          el(
            'ul',
            { className: 'terrain-list' },
            info.terrainMix.map((t) =>
              el('li', {}, [
                swatch(t.color),
                el('span', { textContent: t.name }),
                el('span', { className: 'num', textContent: `${Math.round(t.share * 100)}%` }),
              ]),
            ),
          ),
        ]),
        info.victoryPoints.length > 0
          ? section('Victory points', [
              el(
                'ul',
                { className: 'vp-list' },
                info.victoryPoints.map((v) =>
                  el('li', {}, [
                    el('span', { textContent: `Province #${v.provinceId}` }),
                    el('span', { className: 'num', textContent: String(v.points) }),
                  ]),
                ),
              ),
            ])
          : null,
      ];
      body.replaceChildren(...parts.filter((p): p is Node => p !== null));
      element.classList.remove('hidden');
    },
    hide() {
      open = false;
      element.classList.add('hidden');
    },
  };
}
