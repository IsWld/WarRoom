/** Thin status line at the bottom: cursor coordinates, zoom and frame timings. */
import { el } from './dom.ts';

export interface StatusBar {
  setCursor(text: string): void;
  setZoom(text: string): void;
  setPerf(text: string): void;
}

export function createStatusBar(parent: HTMLElement): StatusBar {
  const cursor = el('span', { className: 'status-cursor' });
  const zoom = el('span', { className: 'status-zoom' });
  const perf = el('span', { className: 'status-perf' });
  parent.append(
    el('footer', { className: 'statusbar' }, [
      cursor,
      el('span', { className: 'spacer' }),
      perf,
      zoom,
    ]),
  );
  return {
    setCursor: (t) => (cursor.textContent = t),
    setZoom: (t) => (zoom.textContent = t),
    setPerf: (t) => (perf.textContent = t),
  };
}
