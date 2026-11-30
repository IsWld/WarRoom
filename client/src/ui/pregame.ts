/**
 * Pre-game screen, shown over the map: scenario, the country to play (or observe), the seed and
 * the game rules (general rules, then AI paths per country). Resolves with the choices.
 */
import type { CountryDef, SetupDef } from '../../../engine/src/content/schemas.ts';
import type { GameRuleDef } from '../../../engine/src/scenario.ts';
import { el, swatch } from './dom.ts';

export interface PregameChoices {
  setupId: string;
  playerTag: string | null;
  seed: number;
  rules: Record<string, string>;
}

export interface PregameOptions {
  setups: readonly SetupDef[];
  countries: readonly CountryDef[];
  /** Tags that own land in the default setup (only these can be played). */
  playable: readonly string[];
  /** Pre-selected country so one click starts a game (UI rule R12). */
  defaultCountry?: string;
  rules: readonly GameRuleDef[];
  defaultSeed: number;
}

export function showPregame(parent: HTMLElement, options: PregameOptions): Promise<PregameChoices> {
  return new Promise((resolve) => {
    const names = new Map(options.countries.map((c) => [c.id, c]));
    let player: string | null = null;

    // Scenario.
    const setupSelect = el('select', { className: 'pg-select' });
    for (const s of options.setups)
      setupSelect.append(el('option', { value: s.id, textContent: `${s.name} (${s.start_date})` }));

    // Countries: a grid of buttons, majors first by number of states would need world data, so
    // the list is alphabetical with a filter.
    const filter = el('input', { className: 'pg-filter', placeholder: 'Filter countries…' });
    const grid = el('div', { className: 'pg-countries' });
    const observe = el('button', { className: 'pg-country observe on', textContent: 'Observe' });
    observe.title = 'Watch the AI play every country';
    const buttons: HTMLButtonElement[] = [observe];
    const pick = (tag: string | null, b: HTMLButtonElement) => {
      player = tag;
      for (const x of buttons) x.classList.toggle('on', x === b);
      start.textContent = tag ? `Start as ${names.get(tag)?.name ?? tag}` : 'Start observing';
    };
    observe.addEventListener('click', () => pick(null, observe));
    grid.append(observe);
    const sorted = [...options.playable].sort((a, b) =>
      (names.get(a)?.name ?? a).localeCompare(names.get(b)?.name ?? b),
    );
    for (const tag of sorted) {
      const c = names.get(tag);
      const b = el('button', { className: 'pg-country' }, [
        c ? swatch(c.color) : null,
        el('span', { textContent: c?.name ?? tag }),
      ]);
      b.dataset.tag = tag;
      b.dataset.name = (c?.name ?? tag).toLowerCase();
      b.addEventListener('click', () => pick(tag, b));
      buttons.push(b);
      grid.append(b);
    }
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase();
      for (const b of buttons.slice(1))
        b.style.display =
          !q || b.dataset.name!.includes(q) || b.dataset.tag!.toLowerCase() === q ? '' : 'none';
    });

    // Seed.
    const seed = el('input', {
      className: 'pg-seed',
      type: 'number',
      value: String(options.defaultSeed),
    });

    // Rules by group.
    const ruleSelects = new Map<string, HTMLSelectElement>();
    const groups = new Map<string, GameRuleDef[]>();
    for (const r of options.rules) {
      const g = r.group ?? 'General';
      groups.set(g, [...(groups.get(g) ?? []), r]);
    }
    const rulesBox = el('div', { className: 'pg-rules' });
    const groupNames = [...groups.keys()].sort((a, b) =>
      a === 'General' ? -1 : b === 'General' ? 1 : a.localeCompare(b),
    );
    for (const g of groupNames) {
      const rows = el('div', { className: 'pg-rule-rows' });
      for (const r of groups.get(g)!) {
        const select = el('select', { className: 'pg-select' });
        for (const o of r.options)
          select.append(
            el('option', { value: o.id, textContent: o.name, title: o.description ?? '' }),
          );
        select.value = r.default;
        ruleSelects.set(r.id, select);
        const country = r.country ? names.get(r.country) : undefined;
        rows.append(
          el('label', { className: 'pg-rule', title: r.description ?? '' }, [
            el('span', { className: 'pg-rule-name' }, [
              country ? swatch(country.color) : null,
              r.name,
            ]),
            select,
          ]),
        );
      }
      rulesBox.append(el('h3', { className: 'pg-group', textContent: g }), rows);
    }
    const randomAll = el('button', {
      className: 'pg-small',
      textContent: 'Randomise all AI paths',
    });
    randomAll.addEventListener('click', () => {
      for (const r of options.rules) {
        const random = r.options.find((o) => o.random);
        if (random && r.country) ruleSelects.get(r.id)!.value = random.id;
      }
    });
    const resetRules = el('button', { className: 'pg-small', textContent: 'Historical' });
    resetRules.addEventListener('click', () => {
      for (const r of options.rules) ruleSelects.get(r.id)!.value = r.default;
    });

    const start = el('button', { className: 'pg-start', textContent: 'Start observing' });
    const panel = el('div', { className: 'pregame' }, [
      el('div', { className: 'pg-head' }, [
        el('h1', { textContent: 'WarRoom' }),
        el('p', { textContent: 'Pick a country and press Start. Everything else is optional.' }),
      ]),
      el('div', { className: 'pg-body' }, [
        el('section', { className: 'pg-left' }, [
          el('h2', { textContent: 'Scenario' }),
          setupSelect,
          el('h2', { textContent: 'Country' }),
          filter,
          grid,
        ]),
        // Optional settings, folded away (R12): historical rules are the default.
        el('section', { className: 'pg-right' }, [
          el('details', { className: 'pg-optional' }, [
            el('summary', {
              textContent: 'Game rules and AI paths (optional, historical by default)',
            }),
            el('div', { className: 'pg-rule-actions' }, [resetRules, randomAll]),
            rulesBox,
          ]),
          el('details', { className: 'pg-optional' }, [
            el('summary', { textContent: 'Seed (optional)' }),
            el('p', {
              className: 'pg-note',
              textContent: 'The same seed and choices replay the same game.',
            }),
            seed,
          ]),
        ]),
      ]),
      el('div', { className: 'pg-foot' }, [start]),
    ]);
    // Pre-select the default country (R12) so Start works at once.
    const preset = buttons.find((b) => b.dataset.tag === options.defaultCountry);
    if (preset) {
      pick(options.defaultCountry!, preset);
      queueMicrotask(() => preset.scrollIntoView({ block: 'nearest' }));
    }
    const backdrop = el('div', { className: 'pregame-backdrop' }, [panel]);
    parent.append(backdrop);

    start.addEventListener('click', () => {
      const rules: Record<string, string> = {};
      for (const [id, s] of ruleSelects) rules[id] = s.value;
      backdrop.remove();
      resolve({
        setupId: setupSelect.value,
        playerTag: player,
        seed: Number.isFinite(Number(seed.value))
          ? Math.trunc(Number(seed.value))
          : options.defaultSeed,
        rules,
      });
    });
  });
}
