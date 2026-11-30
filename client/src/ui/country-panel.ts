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

  let view: CountryView | null = null;
  let tab: Tab = 'Overview';
  let open = true;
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
  root.append(panel, toggle);
  toggle.addEventListener('click', () => {
    open = !open;
    render();
  });
  window.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if (a instanceof HTMLInputElement || a instanceof HTMLSelectElement) return;
    if (e.key === 'c' && !e.ctrlKey && !e.metaKey) {
      open = !open;
      render();
    }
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
  let showWholeTree = false;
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

  function overview(v: CountryView): Node[] {
    const todo =
      actions.length === 0
        ? [el('p', { className: 'cp-muted', textContent: 'Nothing needs your attention.' })]
        : actions.map((a) => {
            const b = el('button', { className: 'cp-todo', textContent: `${a.text} →` });
            b.addEventListener('click', () => {
              tab = a.tab;
              render();
            });
            return b;
          });
    const out: Node[] = [
      heading('To do'),
      ...todo,
      el('div', { className: 'cp-title' }, [
        el('h2', { textContent: options.countryName(v.tag) }),
        el('span', { className: 'cp-sub', textContent: nameOf(ideologies, v.ideology) }),
      ]),
      row('Stability', bar(v.stability), pct(v.stability)),
      row('War support', bar(v.warSupport, 'gold'), pct(v.warSupport)),
      row('Political power', num(v.politicalPower)),
      row('Manpower', num(v.manpower)),
      heading('National spirits'),
    ];
    if (v.spirits.length === 0) out.push(el('p', { className: 'cp-muted', textContent: 'None' }));
    for (const s of v.spirits) {
      const r = spirits.get(s);
      out.push(
        el('div', { className: 'cp-card', title: String(r?.description ?? '') }, [
          el('strong', { textContent: nameOf(spirits, s) }),
          el('div', { className: 'cp-muted', textContent: String(r?.description ?? '') }),
        ]),
      );
    }
    out.push(heading('Decisions'));
    const ready = v.decisions.filter((d) => d.available);
    const locked = v.decisions.filter((d) => !d.available);
    if (ready.length === 0)
      out.push(el('p', { className: 'cp-muted', textContent: 'None you can take now' }));
    if (locked.length > 0)
      out.push(
        toggleRow(
          `Not yet available (${locked.length})`,
          showLockedDecisions,
          () => (showLockedDecisions = !showLockedDecisions),
        ),
      );
    for (const d of showLockedDecisions ? [...ready, ...locked] : ready) {
      out.push(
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
    return out;
  }

  function focusTree(v: CountryView): Node[] {
    const out: Node[] = [...lead('Focus')];
    if (v.focus) {
      out.push(
        el('div', { className: 'cp-card' }, [
          el('strong', { textContent: nameOf(focuses, v.focus.id) }),
          bar(v.focus.progress / v.focus.days),
          row(
            `${Math.ceil(v.focus.days - v.focus.progress)} days left`,
            button('Cancel', () => void run([{ type: 'CancelFocus', country: v.tag }])),
          ),
        ]),
      );
    } else if (v.availableFocuses.length === 0)
      out.push(
        el('p', { className: 'cp-muted', textContent: 'No focus can be started right now.' }),
      );
    const nodes = v.tree.map((id) => focuses.get(id)!).filter(Boolean);
    const xs = nodes.map((n) => Number(n.x ?? 0));
    const ys = nodes.map((n) => Number(n.y ?? 0));
    const minX = Math.min(0, ...xs);
    const W = 118;
    const H = 64;
    const grid = el('div', { className: 'focus-grid' });
    grid.style.width = `${(Math.max(0, ...xs) - minX + 1) * W}px`;
    grid.style.height = `${(Math.max(0, ...ys) + 1) * H}px`;
    // Prerequisite lines.
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'focus-lines');
    svg.setAttribute('width', grid.style.width);
    svg.setAttribute('height', grid.style.height);
    const pos = new Map(
      nodes.map((n) => [
        n.id,
        [(Number(n.x ?? 0) - minX) * W + W / 2, Number(n.y ?? 0) * H] as const,
      ]),
    );
    for (const n of nodes) {
      const [x1, y1] = pos.get(n.id)!;
      for (const group of (n.prerequisites as string[][]) ?? []) {
        for (const p of group) {
          const from = pos.get(p);
          if (!from) continue;
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', String(from[0]));
          line.setAttribute('y1', String(from[1] + 44));
          line.setAttribute('x2', String(x1));
          line.setAttribute('y2', String(y1 + 4));
          if (group.length > 1) line.setAttribute('stroke-dasharray', '4 3');
          svg.append(line);
        }
      }
    }
    grid.append(svg);
    for (const n of nodes) {
      const done = v.completedFocuses.includes(n.id);
      const active = v.focus?.id === n.id;
      const can = v.availableFocuses.includes(n.id);
      const b = el('button', {
        className: `focus-node${done ? ' done' : ''}${active ? ' active' : ''}${can ? ' can' : ''}`,
        textContent: String(n.name ?? n.id),
        title: `${String(n.description ?? '')}\n${Number(n.days ?? 70)} days`,
        disabled: !can || !!v.focus,
      });
      const [x, y] = pos.get(n.id)!;
      b.style.left = `${x - W / 2 + 4}px`;
      b.style.top = `${y + 4}px`;
      b.addEventListener(
        'click',
        () => void run([{ type: 'StartFocus', country: v.tag, focus: n.id }]),
      );
      grid.append(b);
    }
    // Choices available now first (R7); the whole tree behind a toggle.
    if (!v.focus && v.availableFocuses.length > 0) {
      out.push(heading('Available now'));
      for (const id of v.availableFocuses) {
        const f = focuses.get(id);
        out.push(
          row(
            el('span', {
              textContent: nameOf(focuses, id),
              title: `${String(f?.description ?? '')}\n${Number(f?.days ?? 70)} days`,
            }),
            button('Start', () => void run([{ type: 'StartFocus', country: v.tag, focus: id }])),
          ),
        );
      }
    }
    out.push(toggleRow('Whole focus tree', showWholeTree, () => (showWholeTree = !showWholeTree)));
    if (showWholeTree) out.push(el('div', { className: 'focus-scroll' }, [grid]));
    return out;
  }

  function research(v: CountryView): Node[] {
    const out: Node[] = [
      ...lead('Research'),
      autoButton(
        v,
        'research',
        'Fill empty slots',
        'Pick the earliest available technology for every empty slot',
      ),
      heading('Research slots'),
    ];
    v.research.forEach((r, slot) => {
      out.push(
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
    });
    out.push(heading('Available'));
    const free = v.research.findIndex((r) => r === null);
    for (const t of v.availableTechs) {
      const r = techs.get(t);
      out.push(
        row(
          el('span', {
            textContent: `${nameOf(techs, t)} (${String(r?.year ?? '')})`,
            title: String(r?.category ?? ''),
          }),
          button(
            'Research',
            () => void run([{ type: 'StartResearch', country: v.tag, slot: free, tech: t }]),
            free < 0,
          ),
        ),
      );
    }
    out.push(
      heading('Researched'),
      el('p', {
        className: 'cp-muted',
        textContent: v.techs.map((t) => nameOf(techs, t)).join(', ') || 'None',
      }),
    );
    return out;
  }

  function production(v: CountryView): Node[] {
    const used = v.lines.reduce((s, l) => s + l.factories, 0);
    const out: Node[] = [
      ...lead('Production'),
      row('Military factories', `${used} of ${v.industry.military} assigned`),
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
      heading('Production lines'),
    ];
    v.lines.forEach((l, i) => {
      const set = (factories: number) =>
        void run([
          { type: 'SetProductionLine', country: v.tag, line: i, equipment: l.equipment, factories },
        ]);
      out.push(
        el('div', { className: 'cp-card' }, [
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
              button(
                '−',
                () => set(Math.max(0, l.factories - 1)),
                l.factories <= 0,
                'cp-btn small',
              ),
              el('span', { textContent: String(l.factories) }),
              button('+', () => set(l.factories + 1), false, 'cp-btn small'),
            ]),
          ),
          row('Efficiency', bar(l.efficiency), pct(l.efficiency)),
        ]),
      );
    });
    const pick = el('select', { className: 'cp-select' });
    for (const [id] of equipment)
      pick.append(el('option', { value: id, textContent: nameOf(equipment, id) }));
    out.push(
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
      heading('Stockpile'),
    );
    for (const s of v.stockpile) out.push(row(nameOf(equipment, s.id), num(s.amount)));
    out.push(heading('Resources (per day)'));
    for (const r of v.resources) {
      const short = r.needed > r.available;
      out.push(
        row(
          nameOf(resources, r.id),
          el('span', {
            className: short ? 'cp-bad' : '',
            textContent: `${r.available.toFixed(0)} / ${r.needed.toFixed(0)} needed`,
          }),
        ),
      );
    }
    out.push(heading('Train divisions'));
    const deploy = options.deployProvince();
    for (const [id] of templates) {
      out.push(
        row(
          nameOf(templates, id),
          button(
            'Train',
            () =>
              void run([{ type: 'TrainDivision', country: v.tag, template: id, province: deploy }]),
            deploy < 0,
          ),
        ),
      );
    }
    if (v.training.length > 0) {
      out.push(heading('In training'));
      for (const t of v.training)
        out.push(
          row(
            nameOf(templates, t.template),
            t.daysLeft < 0 ? 'waiting for equipment' : `${t.daysLeft} days`,
          ),
        );
    }
    return out;
  }

  function construction(v: CountryView): Node[] {
    const out: Node[] = [
      ...lead('Construction'),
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
      heading('Queue'),
    ];
    if (v.construction.length === 0)
      out.push(el('p', { className: 'cp-muted', textContent: 'Nothing queued' }));
    v.construction.forEach((p, i) => {
      out.push(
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
    out.push(heading('Build'));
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
      out.push(
        row(
          el('span', { textContent: nameOf(buildings, building) }),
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
    return out;
  }

  let target = '';
  function diplomacy(v: CountryView): Node[] {
    const d = v.diplomacy;
    const name = options.countryName;
    const out: Node[] = [
      ...lead('Diplomacy'),
      row('World tension', bar(d.tension, 'bad'), pct(d.tension)),
      row('At war with', d.wars.map(name).join(', ') || 'Nobody'),
      row(
        'Faction',
        d.faction ? `${d.faction.name} (${d.faction.members.map(name).join(', ')})` : 'None',
      ),
    ];
    if (d.overlord) out.push(row('Overlord', name(d.overlord)));
    if (d.subjects.length) out.push(row('Subjects', d.subjects.map(name).join(', ')));
    if (d.guarantees.length) out.push(row('Guaranteeing', d.guarantees.map(name).join(', ')));
    for (const leader of d.invites) {
      out.push(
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
    }
    if (!d.faction) {
      const fname = el('input', { className: 'cp-input', placeholder: 'Faction name' });
      out.push(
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
      out.push(
        row(button('Leave faction', () => void run([{ type: 'LeaveFaction', country: v.tag }]))),
      );

    out.push(heading('War goals'));
    for (const g of d.warGoals)
      out.push(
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
      out.push(row(`Justifying ${g.kind} on ${name(g.target)}`, `${g.daysLeft} days`));
    if (d.warGoals.length + d.justifying.length === 0)
      out.push(el('p', { className: 'cp-muted', textContent: 'None' }));

    out.push(heading('Act toward a country'));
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
    out.push(
      pick,
      el('div', { className: 'cp-actions' }, [
        button(
          'Justify conquest',
          () =>
            void run([{ type: 'JustifyWarGoal', country: v.tag, target: t(), goal: 'conquest' }]),
        ),
        button(
          'Justify puppet',
          () => void run([{ type: 'JustifyWarGoal', country: v.tag, target: t(), goal: 'puppet' }]),
        ),
        button('Guarantee', () => void run([{ type: 'Guarantee', country: v.tag, target: t() }])),
        button(
          'Invite to faction',
          () => void run([{ type: 'InviteToFaction', country: v.tag, target: t() }]),
          d.faction?.leader !== v.tag,
        ),
      ]),
    );
    return out;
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
    if (busy) return;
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
