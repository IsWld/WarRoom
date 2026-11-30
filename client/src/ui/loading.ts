/** Full-screen loading view with a progress bar. */
import { el } from './dom.ts';

export interface LoadingScreen {
  readonly element: HTMLElement;
  set(fraction: number, message: string): void;
  remove(): void;
}

export function createLoadingScreen(parent: HTMLElement): LoadingScreen {
  const bar = el('div', { className: 'loading-bar-fill' });
  const message = el('div', { className: 'loading-message', textContent: 'Starting…' });
  const element = el('div', { className: 'loading-screen' }, [
    el('div', { className: 'loading-card' }, [
      el('div', { className: 'brand brand-large', textContent: 'WarRoom' }),
      el('div', { className: 'loading-bar' }, [bar]),
      message,
    ]),
  ]);
  parent.append(element);
  return {
    element,
    set(fraction, text) {
      bar.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
      message.textContent = text;
    },
    remove() {
      element.classList.add('done');
      setTimeout(() => element.remove(), 300);
    },
  };
}

/** Resolves after the browser has painted, so progress updates become visible. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}
