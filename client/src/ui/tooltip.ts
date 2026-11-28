/** Hover tooltip that follows the cursor over the map. */
import type { ProvinceInfo } from '../game/describe.ts';
import { el, swatch } from './dom.ts';

export interface Tooltip {
  show(info: ProvinceInfo, x: number, y: number): void;
  hide(): void;
}

export function createTooltip(parent: HTMLElement): Tooltip {
  const element = el('div', { className: 'tooltip hidden' });
  parent.append(element);
  let shownFor = -1;
  return {
    show(info, x, y) {
      if (shownFor !== info.index) {
        shownFor = info.index;
        const rows: Node[] = [];
        const row = (label: string, value: Node | string) =>
          rows.push(el('dt', { textContent: label }), el('dd', {}, [value]));
        if (info.owner) {
          row(
            'Owner',
            el('span', { className: 'with-swatch' }, [swatch(info.owner.color), info.owner.name]),
          );
        }
        row('Terrain', info.terrain);
        if (info.victoryPoints > 0) row('Victory points', String(info.victoryPoints));
        row('Province', `#${info.id}`);
        element.replaceChildren(
          el('div', {
            className: 'tooltip-title',
            textContent:
              info.stateName ??
              (info.kind === 'lake' ? 'Lake' : info.kind === 'sea' ? 'Sea zone' : 'Province'),
          }),
          el('dl', {}, rows),
        );
      }
      element.classList.remove('hidden');
      // Keep inside the window: flip to the left/top near the edges.
      const pad = 16;
      const w = element.offsetWidth;
      const h = element.offsetHeight;
      const left = x + pad + w > window.innerWidth ? x - pad - w : x + pad;
      const top = y + pad + h > window.innerHeight ? y - pad - h : y + pad;
      element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    },
    hide() {
      element.classList.add('hidden');
      shownFor = -1;
    },
  };
}
