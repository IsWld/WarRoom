/**
 * The player's country panel (left side): overview, national focus tree, research,
 * production, construction and diplomacy. Event pop-ups and a top-bar summary of the
 * country's numbers are here too. It renders from the worker's CountryView and sends commands;
 * names and layout come from content.
 */
import type { Command } from '../../../engine/src/commands.ts';
import type { LoadedContent } from '../../../engine/src/content/types.ts';
import type { CountryView } from '../../../engine/src/view.ts';
import type { AutoPart } from '../../../engine/src/commands.ts';
import {
  availableFrom,
  describeEffects,
  describeModifiers,
  type Names,
} from '../game/effects-text.ts';
import { nextActions, tabBadges, type NextAction } from '../game/next-actions.ts';
import { el } from './dom.ts';

type Rec = { id: string; name?: string; title?: string } & Record<string, unknown>;

export interface CountryPanelOptions {
  content: LoadedContent;
  /** Map state index by state id (for construction commands). */
  stateIndex(id: string): number;
  stateName(id: string): string;
  countryName(tag: string): string;
  /** All country tags that own land, for diplomacy targets. */
  countries(): string[];
  /** Province index where new divisions deploy, or -1. */
  deployProvince(): number;
  execute(commands: Command[]): Promise<{ reason: string }[]>;
  /** Pause while an event waits for an answer. */
  pause(): void;
}

export interface CountryPanel {
  update(view: CountryView | null): void;
}

const TABS = ['Overview', 'Focus', 'Research', 'Production', 'Construction', 'Diplomacy'] as const;
type Tab = (typeof TABS)[number];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const num = (x: number) =>
  x >= 1_000_000
    ? `${(x / 1_000_000).toFixed(1)}M`
    : x >= 10_000
      ? `${Math.round(x / 1000)}k`
      : String(Math.round(x));
const label = (id: string) => id.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function createCountryPanel(
  root: HTMLElement,
  summarySlot: HTMLElement,
  options: CountryPanelOptions,
): CountryPanel {
  const byId = (collection: string) =>
    new Map(((options.content.collections[collection] ?? []) as Rec[]).map((r) => [r.id, r]));
  const focuses = byId('focuses');
  const techs = byId('technologies');
  const equipment = byId('equipment');
  const buildings = byId('buildings');
  const spirits = byId('spirits');
  const decisions = byId('decisions');
  const events = byId('events');
  const ideologies = byId('ideologies');
  const templates = byId('templates');
  const resources = byId('resources');
  const nameOf = (m: Map<string, Rec>, id: string) =>
    m.get(id)?.name ?? m.get(id)?.title ?? label(id);
  const names: Names = {
    spirit: (id) => nameOf(spirits, id),
    tech: (id) => nameOf(techs, id),
    ideology: (id) => nameOf(ideologies, id),
    equipment: (id) => nameOf(equipment, id),
    building: (id) => nameOf(buildings, id),
    template: (id) => nameOf(templates, id),
    state: (id) => options.stateName(id),
    country: (tag) => options.countryName(tag),
    event: (id) => nameOf(events, id),
    spiritModifiers: (id) => (spirits.get(id)?.modifiers as Record<string, number>) ?? {},
  };

  let view: CountryView | null = null;
  let tab: Tab = 'Overview';
  let open = true;
  /** Full-screen view: the same tabs with room to breathe (the panel "pops out"). */
  let wide = false;
  let message = '';
  const run = async (commands: Command[]) => {
    const rejected = await options.execute(commands);
    message = rejected.length > 0 ? rejected[0]!.reason : '';
    if (message) render();
  };

  // --- Top-bar summary ---
  const summary = el('div', { className: 'country-summary' });
  summarySlot.prepend(summary);

  // --- Panel ---
  const tabBar = el('div', { className: 'cp-tabs' });
  const body = el('div', { className: 'cp-body' });
  const toggle = el('button', {
    className: 'cp-toggle',
    title: 'Show or hide the country panel (C)',
  });
  const panel = el('aside', { className: 'country-panel hidden' }, [tabBar, body]);
  const backdrop = el('div', { className: 'cp-backdrop hidden' });
  root.append(backdrop, panel, toggle);
  const setWide = (on: boolean) => {
    wide = on;
    if (on) open = true;
    render();
  };
  backdrop.addEventListener('click', () => setWide(false));
  toggle.addEventListener('click', () => {
    open = !open;
    render();
  });
  window.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if (a instanceof HTMLInputElement || a instanceof HTMLSelectElement) return;
    if (e.ctrlKey || e.metaKey || e.altKey || !view) return;
    if (e.key === 'c') {
      open = !open;
      if (!open) wide = false;
      render();
    } else if (e.key === 'f') setWide(!wide);
    else if (e.key === 'Escape' && wide) setWide(false);
  });
  const tabButtons = TABS.map((t) => {
    const b = el('button', { className: 'cp-tab' }, [
      el('span', { textContent: t }),
      el('span', { className: 'cp-badge hidden' }),
    ]);
    b.addEventListener('click', () => {
      tab = t;
      render();
    });
    tabBar.append(b);
    return b;
  });
  const expand = el('button', { className: 'cp-expand' });
  expand.addEventListener('click', () => setWide(!wide));
  tabBar.append(expand);

  // --- Event pop-up ---
  const modal = el('div', { className: 'event-modal hidden' });
  root.append(modal);
  let shownEvent = '';

  const button = (text: string, onClick: () => void, disabled = false, cls = 'cp-btn') => {
    const b = el('button', { className: cls, textContent: text, disabled });
    b.addEventListener('click', onClick);
    return b;
  };
  // Strings become spans so label and value sit apart (adjacent text would merge into one).
  const row = (...children: (Node | string | null)[]) =>
    el(
      'div',
      { className: 'cp-row' },
      children.map((c) => (typeof c === 'string' ? el('span', { textContent: c }) : c)),
    );
  const bar = (share: number, cls = '') => {
    const inner = el('div', { className: `cp-bar-fill ${cls}` });
    inner.style.width = pct(Math.max(0, Math.min(1, share)));
    return el('div', { className: 'cp-bar' }, [inner]);
  };
  const heading = (text: string) => el('h3', { className: 'cp-h', textContent: text });

  function renderSummary(v: CountryView) {
    const item = (k: string, val: string, title: string) =>
      el('div', { className: 'cs-item', title }, [
        el('span', { className: 'cs-k', textContent: k }),
        el('span', { className: 'cs-v', textContent: val }),
      ]);
    // One number each, with the breakdown on hover (R8) and a familiar comparison (R13).
    const used = v.lines.reduce((n, l) => n + l.factories, 0);
    const short = v.resources
      .filter((r) => r.needed > r.available)
      .map((r) => nameOf(resources, r.id));
    summary.replaceChildren(
      item(
        'PP',
        num(v.politicalPower),
        'Political power: a currency you spend on focuses, decisions, war goals and guarantees.',
      ),
      item(
        'Stab',
        pct(v.stability),
        'Stability: how content the country is, after ideology and national spirits. Low stability slows production.',
      ),
      item(
        'War',
        pct(v.warSupport),
        'War support: how willing people are to fight. Democracies need world tension before they can justify war goals.',
      ),
      item(
        'MP',
        num(v.manpower),
        'Manpower: men available to train new divisions and reinforce losses.',
      ),
      item(
        'Fac',
        `${v.industry.civilian}/${v.industry.military}`,
        `Civilian factories ${v.industry.civilian}: ${v.industry.consumerGoods} on consumer goods, ` +
          `${v.industry.trade} on trade, ${v.industry.construction} free for construction.\n` +
          `Military factories ${v.industry.military}: ${used} on production lines.` +
          (short.length ? `\nShort of: ${short.join(', ')}.` : ''),
      ),
    );
  }

  let actions: NextAction[] = [];
  let showLockedDecisions = false;

  /** The tab's open decisions, first thing in the tab (R7). */
  const lead = (t: Tab): Node[] => {
    const mine = actions.filter((a) => a.tab === t);
    if (mine.length === 0) return [];
    return [
      el(
        'div',
        { className: 'cp-next' },
        mine.map((a) => el('div', { textContent: `Next: ${a.text}` })),
      ),
    ];
  };
  /** One-click default handing this part to the AI's logic (R10). */
  const autoButton = (v: CountryView, part: AutoPart, text: string, title: string) => {
    const b = el('button', { className: 'cp-btn cp-auto', textContent: text, title });
    b.addEventListener('click', () => void run([{ type: 'AutoAssign', country: v.tag, part }]));
    return b;
  };
  const toggleRow = (label: string, on: boolean, flip: () => void) => {
    const b = el('button', {
      className: 'cp-btn cp-toggle-row',
      textContent: `${on ? '▾' : '▸'} ${label}`,
    });
    b.addEventListener('click', () => {
      flip();
      render();
    });
    return b;
  };

  /** A titled group; in the full-screen view groups flow into columns. */
  const section = (title: string | null, children: Node[], cls = '') =>
    el('section', { className: `cp-section ${cls}`.trim() }, [
      ...(title ? [heading(title)] : []),
      ...children,
    ]);
  const muted = (text: string) => el('p', { className: 'cp-muted', textContent: text });

  function overview(v: CountryView): Node[] {
    const todo =
      actions.length === 0
        ? [muted('Nothing needs your attention.')]
        : actions.map((a) => {
            const b = el('button', { className: 'cp-todo', textContent: `${a.text} →` });
            b.addEventListener('click', () => {
              // The focus tree needs room: it opens full screen.
              if (a.tab === 'Focus') wide = true;
              tab = a.tab;
              render();
            });
            return b;
          });
    const spiritCards: Node[] = v.spirits.length === 0 ? [muted('None')] : [];
    for (const s of v.spirits) {
      const r = spirits.get(s);
      const mods = describeModifiers((r?.modifiers as Record<string, number>) ?? {});
      spiritCards.push(
        el('div', { className: 'cp-card', title: String(r?.description ?? '') }, [
          el('strong', { textContent: nameOf(spirits, s) }),
          el('div', { className: 'cp-muted', textContent: String(r?.description ?? '') }),
          mods ? el('div', { className: 'cp-mods', textContent: mods }) : '',
        ]),
      );
    }
    const ready = v.decisions.filter((d) => d.available);
    const locked = v.decisions.filter((d) => !d.available);
    const decisionRows: Node[] = [];
    if (ready.length === 0) decisionRows.push(muted('None you can take now'));
    if (locked.length > 0)
      decisionRows.push(
        toggleRow(
          `Not yet available (${locked.length})`,
          showLockedDecisions,
          () => (showLockedDecisions = !showLockedDecisions),
        ),
      );
    for (const d of showLockedDecisions ? [...ready, ...locked] : ready) {
      decisionRows.push(
        row(
          el('span', {
            textContent: nameOf(decisions, d.id),
            title: String(decisions.get(d.id)?.description ?? ''),
          }),
          button(
            `${d.cost} PP`,
            () => void run([{ type: 'TakeDecision', country: v.tag, decision: d.id }]),
            !d.available,
          ),
        ),
      );
    }
    return [
      section('To do', todo),
      section(null, [
        el('div', { className: 'cp-title' }, [
          el('h2', { textContent: options.countryName(v.tag) }),
          el('span', { className: 'cp-sub', textContent: nameOf(ideologies, v.ideology) }),
        ]),
        row('Stability', bar(v.stability), pct(v.stability)),
        row('War support', bar(v.warSupport, 'gold'), pct(v.warSupport)),
        row('Political power', num(v.politicalPower)),
        row('Manpower', num(v.manpower)),
        row('Provinces', `${v.stats.controlled} of ${v.stats.provinces} held`),
        row('Divisions', String(v.stats.divisions)),
      ]),
      section('National spirits', spiritCards),
      section('Decisions', decisionRows),
    ];
  }

  // ---------------------------------------------------------------- focus

  let selectedFocus = '';
  let dragging = false;
  const focusEffects = (id: string) => describeEffects(focuses.get(id)?.effects, names);
  /** Focuses ruled out by a mutually exclusive focus that is done or under way. */
  function excludedFocuses(v: CountryView): Set<string> {
    const taken = [...v.completedFocuses, ...(v.focus ? [v.focus.id] : [])];
    const out = new Set<string>();
    for (const id of taken) {
      for (const x of (focuses.get(id)?.mutually_exclusive as string[]) ?? []) out.add(x);
    }
    for (const [id, f] of focuses) {
      if (((f.mutually_exclusive as string[]) ?? []).some((x) => taken.includes(x))) out.add(id);
    }
    return out;
  }

  function currentFocusCard(v: CountryView): Node[] {
    if (!v.focus) return [];
    return [
      el('div', { className: 'cp-card focus-current' }, [
        el('div', { className: 'cp-muted', textContent: 'Working on' }),
        el('strong', { textContent: nameOf(focuses, v.focus.id) }),
        bar(v.focus.progress / v.focus.days),
        row(
          `${Math.ceil(v.focus.days - v.focus.progress)} days left`,
          button('Cancel', () => void run([{ type: 'CancelFocus', country: v.tag }])),
        ),
      ]),
    ];
  }

  function focusTree(v: CountryView): Node[] {
    if (wide) return [...lead('Focus'), focusWide(v)];
    const out: Node[] = [...lead('Focus'), ...currentFocusCard(v)];
    if (!v.focus && v.availableFocuses.length === 0)
      out.push(muted('No focus can be started right now.'));
    // Choices available now first (R7); the whole tree opens full screen.
    if (!v.focus && v.availableFocuses.length > 0) {
      const rows = v.availableFocuses.map((id) =>
        row(
          el('span', {
            textContent: nameOf(focuses, id),
            title: [
              String(focuses.get(id)?.description ?? ''),
              ...focusEffects(id),
              `${Number(focuses.get(id)?.days ?? 70)} days`,
            ].join('\n'),
          }),
          button('Start', () => void run([{ type: 'StartFocus', country: v.tag, focus: id }])),
        ),
      );
      out.push(section('Available now', rows));
    }
    const open = el('button', {
      className: 'cp-btn cp-open-wide',
      textContent: '⤢ Open the whole focus tree',
      title: 'Full screen focus tree (F)',
    });
    open.addEventListener('click', () => {
      wide = true;
      render();
    });
    out.push(open);
    return out;
  }

  /** Full-screen focus tree: the graph on the left, the chosen focus explained on the right. */
  function focusWide(v: CountryView): HTMLElement {
    const nodes = v.tree.map((id) => focuses.get(id)!).filter(Boolean);
    const excluded = excludedFocuses(v);
    const xs = nodes.map((n) => Number(n.x ?? 0));
    const ys = nodes.map((n) => Number(n.y ?? 0));
    const minX = Math.min(0, ...xs);
    const W = 168;
    const H = 92;
    const NW = 152;
    const NH = 60;
    const grid = el('div', { className: 'focus-grid' });
    const width = (Math.max(0, ...xs) - minX + 1) * W + 16;
    const height = (Math.max(0, ...ys) + 1) * H + 16;
    grid.style.width = `${width}px`;
    grid.style.height = `${height}px`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'focus-lines');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    const pos = new Map(
      nodes.map((n) => [
        n.id,
        [(Number(n.x ?? 0) - minX) * W + W / 2 + 8, Number(n.y ?? 0) * H + 8] as const,
      ]),
    );
    for (const n of nodes) {
      const [x1, y1] = pos.get(n.id)!;
      for (const group of (n.prerequisites as string[][]) ?? []) {
        for (const p of group) {
          const from = pos.get(p);
          if (!from) continue;
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          const midY = (from[1] + NH + y1) / 2;
          line.setAttribute(
            'd',
            `M${from[0]},${from[1] + NH} V${midY} H${x1} V${y1}`, // elbow lines read as a tree
          );
          if (v.completedFocuses.includes(p)) line.setAttribute('class', 'done');
          if (group.length > 1) line.setAttribute('stroke-dasharray', '5 4');
          svg.append(line);
        }
      }
    }
    grid.append(svg);
    if (!selectedFocus || !focuses.has(selectedFocus))
      selectedFocus = v.focus?.id ?? v.availableFocuses[0] ?? v.tree[0] ?? '';
    for (const n of nodes) {
      const done = v.completedFocuses.includes(n.id);
      const active = v.focus?.id === n.id;
      const can = v.availableFocuses.includes(n.id);
      const state = done
        ? 'done'
        : active
          ? 'active'
          : can
            ? 'can'
            : excluded.has(n.id)
              ? 'excluded'
              : 'locked';
      const b = el(
        'button',
        {
          className: `focus-node ${state}${n.id === selectedFocus ? ' selected' : ''}`,
          title: String(n.description ?? ''),
        },
        [
          el('span', { className: 'focus-name', textContent: String(n.name ?? n.id) }),
          el('span', {
            className: 'focus-days',
            textContent: done
              ? 'Done'
              : active
                ? `${Math.ceil(v.focus!.days - v.focus!.progress)} days left`
                : `${Number(n.days ?? 70)} days`,
          }),
        ],
      );
      if (active) b.append(bar(v.focus!.progress / v.focus!.days));
      const [x, y] = pos.get(n.id)!;
      b.style.left = `${x - NW / 2}px`;
      b.style.top = `${y}px`;
      b.addEventListener('click', () => {
        selectedFocus = n.id;
        render();
      });
      b.addEventListener('dblclick', () => {
        if (can && !v.focus) void run([{ type: 'StartFocus', country: v.tag, focus: n.id }]);
      });
      grid.append(b);
    }

    const f = focuses.get(selectedFocus);
    const detail: Node[] = [...currentFocusCard(v)];
    if (f) {
      const can = v.availableFocuses.includes(f.id);
      const done = v.completedFocuses.includes(f.id);
      const from = availableFrom(f.available);
      const effects = focusEffects(f.id);
      const prereqs = ((f.prerequisites as string[][]) ?? []).map((g) =>
        g.map((p) => nameOf(focuses, p)).join(' or '),
      );
      const excl = ((f.mutually_exclusive as string[]) ?? []).map((x) => nameOf(focuses, x));
      detail.push(
        el('h2', { className: 'focus-detail-title', textContent: nameOf(focuses, f.id) }),
        el('p', { textContent: String(f.description ?? '') }),
        row('Takes', `${Number(f.days ?? 70)} days`),
        ...(from ? [row('Not before', from)] : []),
        ...(prereqs.length ? [heading('Needs'), ...prereqs.map((p) => muted(p))] : []),
        ...(excl.length ? [heading('Rules out'), muted(excl.join(', '))] : []),
        heading('Effects'),
        ...(effects.length
          ? effects.map((e) => el('div', { className: 'focus-effect', textContent: e }))
          : [muted('Opens the way to later focuses.')]),
        done
          ? muted('Completed.')
          : button(
              can && !v.focus
                ? 'Start this focus'
                : v.focus
                  ? 'Finish the current focus first'
                  : 'Not available yet',
              () => void run([{ type: 'StartFocus', country: v.tag, focus: f.id }]),
              !can || !!v.focus,
              'cp-btn focus-start',
            ),
      );
    }
    const legend = el(
      'div',
      { className: 'focus-legend' },
      [
        ['done', 'Done'],
        ['active', 'In progress'],
        ['can', 'Available'],
        ['locked', 'Not yet'],
        ['excluded', 'Ruled out'],
      ].map(([cls, text]) =>
        el('span', {}, [
          el('i', { className: `focus-node ${cls!} swatch` }),
          el('span', { textContent: text! }),
        ]),
      ),
    );
    const scroller = el('div', { className: 'focus-scroll' }, [grid]);
    // Drag the background to pan, like the map.
    scroller.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('.focus-node') || e.button !== 0) return;
      const start = { x: e.clientX, y: e.clientY, l: scroller.scrollLeft, t: scroller.scrollTop };
      dragging = true;
      scroller.classList.add('dragging');
      const move = (m: PointerEvent) => {
        scroller.scrollLeft = start.l - (m.clientX - start.x);
        scroller.scrollTop = start.t - (m.clientY - start.y);
      };
      const up = () => {
        dragging = false;
        scroller.classList.remove('dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        render();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    return el('div', { className: 'focus-wide' }, [
      el('div', { className: 'focus-main' }, [
        legend,
        el('div', { className: 'focus-scroll' }, [grid]),
      ]),
      el('aside', { className: 'focus-detail' }, detail),
    ]);
  }

  // ---------------------------------------------------------------- research

  function research(v: CountryView): Node[] {
    const slots = v.research.map((r, slot) =>
      r
        ? el('div', { className: 'cp-card' }, [
            el('strong', { textContent: nameOf(techs, r.tech) }),
            bar(r.progress / r.cost),
            el('div', {
              className: 'cp-muted',
              textContent: `${Math.ceil(r.cost - r.progress)} days left`,
            }),
          ])
        : el('div', { className: 'cp-card cp-muted', textContent: `Slot ${slot + 1}: empty` }),
    );
    const free = v.research.findIndex((r) => r === null);
    // Group by category so a wide screen shows one column per field (Chunking).
    const byCategory = new Map<string, string[]>();
    for (const t of v.availableTechs) {
      const c = String(techs.get(t)?.category ?? 'other');
      byCategory.set(c, [...(byCategory.get(c) ?? []), t]);
    }
    const available = [...byCategory].map(([category, list]) =>
      section(
        `Available: ${label(category)}`,
        list.map((t) => {
          const r = techs.get(t);
          return row(
            el('span', {
              textContent: `${nameOf(techs, t)} (${String(r?.year ?? '')})`,
              title: String(r?.description ?? ''),
            }),
            button(
              'Research',
              () => void run([{ type: 'StartResearch', country: v.tag, slot: free, tech: t }]),
              free < 0,
            ),
          );
        }),
      ),
    );
    return [
      ...lead('Research'),
      section('Research slots', [
        autoButton(
          v,
          'research',
          'Fill empty slots',
          'Pick the earliest available technology for every empty slot',
        ),
        ...slots,
      ]),
      ...(available.length
        ? available
        : [section('Available', [muted('Nothing new to research')])]),
      section('Researched', [muted(v.techs.map((t) => nameOf(techs, t)).join(', ') || 'None')]),
    ];
  }

  // ---------------------------------------------------------------- production

  function production(v: CountryView): Node[] {
    const used = v.lines.reduce((s, l) => s + l.factories, 0);
    const lines = v.lines.map((l, i) => {
      const set = (factories: number) =>
        void run([
          { type: 'SetProductionLine', country: v.tag, line: i, equipment: l.equipment, factories },
        ]);
      return el('div', { className: 'cp-card' }, [
        row(
          el('strong', { textContent: nameOf(equipment, l.equipment) }),
          button(
            '×',
            () => void run([{ type: 'RemoveProductionLine', country: v.tag, line: i }]),
            false,
            'cp-btn small',
          ),
        ),
        row(
          'Factories',
          el('span', { className: 'cp-stepper' }, [
            button('−', () => set(Math.max(0, l.factories - 1)), l.factories <= 0, 'cp-btn small'),
            el('span', { textContent: String(l.factories) }),
            button('+', () => set(l.factories + 1), false, 'cp-btn small'),
          ]),
        ),
        row('Efficiency', bar(l.efficiency), pct(l.efficiency)),
      ]);
    });
    const pick = el('select', { className: 'cp-select' });
    for (const [id] of equipment)
      pick.append(el('option', { value: id, textContent: nameOf(equipment, id) }));
    const over = used > v.industry.military;
    const deploy = options.deployProvince();
    return [
      ...lead('Production'),
      section(null, [
        row(
          'Military factories',
          el('span', {
            className: over ? 'cp-bad' : '',
            textContent: `${used} of ${v.industry.military} assigned`,
            title: over
              ? 'More factories are assigned than you have: lines share the shortfall and run slower.'
              : '',
          }),
        ),
        el('div', { className: 'cp-actions' }, [
          autoButton(
            v,
            'production',
            'Auto-assign factories',
            'Put every idle military factory on a line, as the AI would',
          ),
          autoButton(
            v,
            'training',
            'Auto-train',
            'Train divisions as the AI would, while manpower lasts',
          ),
        ]),
      ]),
      section(
        'Production lines',
        [
          el('div', { className: 'cp-cards' }, lines),
          row(
            pick,
            button(
              'Add line',
              () =>
                void run([
                  {
                    type: 'SetProductionLine',
                    country: v.tag,
                    line: -1,
                    equipment: pick.value,
                    factories: 1,
                  },
                ]),
            ),
          ),
        ],
        'cp-wide-2',
      ),
      section(
        'Stockpile',
        v.stockpile.map((s) => row(nameOf(equipment, s.id), num(s.amount))),
      ),
      section(
        'Resources (per day)',
        v.resources.map((r) =>
          row(
            nameOf(resources, r.id),
            el('span', {
              className: r.needed > r.available ? 'cp-bad' : '',
              textContent: `${r.available.toFixed(0)} / ${r.needed.toFixed(0)} needed`,
            }),
          ),
        ),
      ),
      section('Train divisions', [
        ...[...templates.keys()].map((id) =>
          row(
            nameOf(templates, id),
            button(
              'Train',
              () =>
                void run([
                  { type: 'TrainDivision', country: v.tag, template: id, province: deploy },
                ]),
              deploy < 0,
            ),
          ),
        ),
        ...(v.training.length
          ? [
              heading('In training'),
              ...v.training.map((t) =>
                row(
                  nameOf(templates, t.template),
                  t.daysLeft < 0 ? 'waiting for equipment' : `${t.daysLeft} days`,
                ),
              ),
            ]
          : []),
      ]),
    ];
  }

  // ---------------------------------------------------------------- construction

  function construction(v: CountryView): Node[] {
    const queue: Node[] = v.construction.length === 0 ? [muted('Nothing queued')] : [];
    v.construction.forEach((p, i) => {
      queue.push(
        el('div', { className: 'cp-card' }, [
          row(
            el('strong', {
              textContent: `${nameOf(buildings, p.building)} · ${options.stateName(p.state)}`,
            }),
            button(
              '×',
              () => void run([{ type: 'CancelConstruction', country: v.tag, index: i }]),
              false,
              'cp-btn small',
            ),
          ),
          bar(p.progress),
        ]),
      );
    });
    const build: Node[] = [];
    const byBuilding = new Map<string, { state: string; level: number }[]>();
    for (const b of v.buildable)
      byBuilding.set(b.building, [...(byBuilding.get(b.building) ?? []), b]);
    for (const [building, list] of byBuilding) {
      const pick = el('select', { className: 'cp-select' });
      for (const s of list.sort((a, b) =>
        options.stateName(a.state).localeCompare(options.stateName(b.state)),
      ))
        pick.append(
          el('option', {
            value: s.state,
            textContent: `${options.stateName(s.state)} (${s.level})`,
          }),
        );
      build.push(
        row(
          el('span', { className: 'cp-build-name', textContent: nameOf(buildings, building) }),
          pick,
          button(
            'Queue',
            () =>
              void run([
                {
                  type: 'QueueConstruction',
                  country: v.tag,
                  state: options.stateIndex(pick.value),
                  building,
                },
              ]),
          ),
        ),
      );
    }
    return [
      ...lead('Construction'),
      section(null, [
        autoButton(
          v,
          'construction',
          'Auto-queue',
          'Queue factories in the best states, as the AI would',
        ),
        row('Civilian factories', String(v.industry.civilian)),
        row('Consumer goods', String(v.industry.consumerGoods)),
        row('Trade', String(v.industry.trade)),
        row('Free for construction', String(v.industry.construction)),
      ]),
      section('Queue', queue, 'cp-wide-2'),
      section('Build', build),
    ];
  }

  // ---------------------------------------------------------------- diplomacy

  let target = '';
  function diplomacy(v: CountryView): Node[] {
    const d = v.diplomacy;
    const name = options.countryName;
    const status: Node[] = [
      row('World tension', bar(d.tension, 'bad'), pct(d.tension)),
      row('At war with', d.wars.map(name).join(', ') || 'Nobody'),
      row(
        'Faction',
        d.faction ? `${d.faction.name} (${d.faction.members.map(name).join(', ')})` : 'None',
      ),
    ];
    if (d.overlord) status.push(row('Overlord', name(d.overlord)));
    if (d.subjects.length) status.push(row('Subjects', d.subjects.map(name).join(', ')));
    if (d.guarantees.length) status.push(row('Guaranteeing', d.guarantees.map(name).join(', ')));
    const faction: Node[] = d.invites.map((leader) =>
      el('div', { className: 'cp-card' }, [
        el('strong', { textContent: `${name(leader)} invites you to join their faction` }),
        row(
          button(
            'Accept',
            () => void run([{ type: 'AnswerInvite', country: v.tag, leader, accept: true }]),
          ),
          button(
            'Decline',
            () => void run([{ type: 'AnswerInvite', country: v.tag, leader, accept: false }]),
          ),
        ),
      ]),
    );
    if (!d.faction) {
      const fname = el('input', { className: 'cp-input', placeholder: 'Faction name' });
      faction.push(
        row(
          fname,
          button(
            'Create faction',
            () =>
              void run([
                {
                  type: 'CreateFaction',
                  country: v.tag,
                  name: fname.value || `${name(v.tag)} Pact`,
                },
              ]),
          ),
        ),
      );
    } else
      faction.push(
        row(button('Leave faction', () => void run([{ type: 'LeaveFaction', country: v.tag }]))),
      );

    const goals: Node[] = d.warGoals.map((g) =>
      row(
        `${label(g.kind)}: ${name(g.target)}`,
        button(
          'Declare war',
          () => void run([{ type: 'DeclareWar', country: v.tag, target: g.target }]),
          d.wars.includes(g.target),
        ),
      ),
    );
    for (const g of d.justifying)
      goals.push(row(`Justifying ${g.kind} on ${name(g.target)}`, `${g.daysLeft} days`));
    if (goals.length === 0) goals.push(muted('None'));

    const pick = el('select', { className: 'cp-select' });
    for (const t of options
      .countries()
      .filter((t) => t !== v.tag)
      .sort((a, b) => name(a).localeCompare(name(b))))
      pick.append(el('option', { value: t, textContent: name(t) }));
    if (target) pick.value = target;
    pick.addEventListener('change', () => (target = pick.value));
    target = pick.value;
    const t = () => pick.value;
    return [
      ...lead('Diplomacy'),
      section(null, status),
      section('Faction', faction),
      section('War goals', goals),
      section('Act toward a country', [
        pick,
        el('div', { className: 'cp-actions' }, [
          button(
            'Justify conquest',
            () =>
              void run([{ type: 'JustifyWarGoal', country: v.tag, target: t(), goal: 'conquest' }]),
          ),
          button(
            'Justify puppet',
            () =>
              void run([{ type: 'JustifyWarGoal', country: v.tag, target: t(), goal: 'puppet' }]),
          ),
          button('Guarantee', () => void run([{ type: 'Guarantee', country: v.tag, target: t() }])),
          button(
            'Invite to faction',
            () => void run([{ type: 'InviteToFaction', country: v.tag, target: t() }]),
            d.faction?.leader !== v.tag,
          ),
        ]),
      ]),
    ];
  }

  function renderEvent(v: CountryView) {
    const id = v.pendingEvents[0];
    if (!id) {
      modal.classList.add('hidden');
      shownEvent = '';
      return;
    }
    if (id === shownEvent) return;
    shownEvent = id;
    options.pause();
    const e = events.get(id);
    const opts = ((e?.options as { name: string }[]) ?? []).map((o, i) =>
      button(
        o.name,
        () => {
          modal.classList.add('hidden');
          void run([{ type: 'ChooseEventOption', country: v.tag, event: id, option: i }]);
        },
        false,
        'event-option',
      ),
    );
    modal.replaceChildren(
      el('div', { className: 'event-box' }, [
        el('h2', { textContent: String(e?.title ?? id) }),
        el('p', { textContent: String(e?.description ?? '') }),
        el('div', { className: 'event-options' }, opts),
      ]),
    );
    modal.classList.remove('hidden');
  }

  function render() {
    const v = view;
    toggle.classList.toggle('hidden', !v);
    panel.classList.toggle('hidden', !v || !open);
    panel.classList.toggle('wide', wide);
    backdrop.classList.toggle('hidden', !v || !open || !wide);
    expand.textContent = wide ? '✕ Close' : '⤢';
    expand.title = wide ? 'Back to the map (Esc or F)' : 'Full screen view (F)';
    summary.classList.toggle('hidden', !v);
    toggle.textContent = open ? '‹' : '›';
    if (!v) {
      modal.classList.add('hidden');
      return;
    }
    actions = nextActions(v);
    const badges = tabBadges(actions);
    tabButtons.forEach((b, i) => {
      const n = badges.get(TABS[i]!) ?? 0;
      const badge = b.querySelector('.cp-badge')!;
      badge.textContent = String(n);
      badge.classList.toggle('hidden', n === 0);
    });
    renderSummary(v);
    renderEvent(v);
    if (!open) return;
    tabButtons.forEach((b, i) => b.classList.toggle('active', TABS[i] === tab));
    const scroll = body.scrollTop;
    const focusScroll = body.querySelector('.focus-scroll');
    const fx = focusScroll ? [focusScroll.scrollLeft, focusScroll.scrollTop] : null;
    const content =
      tab === 'Overview'
        ? overview(v)
        : tab === 'Focus'
          ? focusTree(v)
          : tab === 'Research'
            ? research(v)
            : tab === 'Production'
              ? production(v)
              : tab === 'Construction'
                ? construction(v)
                : diplomacy(v);
    // Keep an open drop-down or text field alive between daily refreshes.
    const a = document.activeElement;
    const busy =
      body.contains(a) &&
      (a instanceof HTMLInputElement ||
        a instanceof HTMLSelectElement ||
        a instanceof HTMLTextAreaElement);
    if (busy || dragging) return;
    body.replaceChildren(
      ...content,
      message ? el('p', { className: 'cp-bad', textContent: message }) : '',
    );
    body.scrollTop = scroll;
    const fs = body.querySelector('.focus-scroll');
    if (fs && fx) {
      fs.scrollLeft = fx[0]!;
      fs.scrollTop = fx[1]!;
    }
  }

  render();
  return {
    update(next) {
      if (next?.tag !== view?.tag) message = '';
      view = next;
      render();
    },
  };
}
