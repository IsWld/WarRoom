/** Tiny DOM helpers for the framework-free UI. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  children: (Node | string | null | undefined | false)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child) node.append(child);
  return node;
}

export function swatch(
  color: readonly [number, number, number],
  className = 'swatch',
): HTMLElement {
  const s = el('span', { className });
  s.style.background = `rgb(${color.join(',')})`;
  return s;
}
