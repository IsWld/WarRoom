/** Panel listing content errors, shown instead of the map when content is broken. */
import type { ContentError } from '../../../engine/src/content/types.ts';
import { el } from './dom.ts';

export function formatContentError(e: ContentError): string {
  const file = e.file ? (e.line ? `${e.file}:${e.line}` : e.file) : undefined;
  return [e.mod, file, e.record].filter(Boolean).join(' › ');
}

export function showErrorPanel(
  parent: HTMLElement,
  title: string,
  errors: readonly ContentError[],
  hint?: string,
): HTMLElement {
  const shown = errors.slice(0, 200);
  const panel = el('div', { className: 'error-screen' }, [
    el('section', { className: 'panel error-panel' }, [
      el('div', { className: 'brand', textContent: 'WarRoom' }),
      el('h2', { textContent: title }),
      hint ? el('p', { className: 'muted', textContent: hint }) : null,
      el(
        'ul',
        { className: 'errors' },
        shown.map((e) =>
          el('li', {}, [
            el('div', { className: 'error-where', textContent: formatContentError(e) }),
            el('div', { className: 'error-message', textContent: e.message }),
          ]),
        ),
      ),
      errors.length > shown.length
        ? el('p', { className: 'muted', textContent: `…and ${errors.length - shown.length} more` })
        : null,
    ]),
  ]);
  parent.append(panel);
  return panel;
}
