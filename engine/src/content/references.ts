/**
 * Cross-collection checks that a single record's schema cannot express: references between
 * provinces, states, terrain, countries and scenario setups. Run after loadMods.
 */
import type { CountryDef, ProvinceDef, SetupDef, StateDef, TerrainDef } from './schemas.ts';
import { validateEffects, validateTrigger, type ScriptContext } from '../script.ts';
import type { ContentError, LoadedContent } from './types.ts';

const SOURCE = 'content';

export function checkReferences(content: LoadedContent): ContentError[] {
  const errors: ContentError[] = [];
  const err = (record: string, message: string) => errors.push({ mod: SOURCE, record, message });

  const countries = (content.collections.countries ?? []) as CountryDef[];
  const provinces = (content.collections.provinces ?? []) as ProvinceDef[];
  const states = (content.collections.states ?? []) as StateDef[];
  const terrain = (content.collections.terrain ?? []) as TerrainDef[];
  const setups = (content.collections.setups ?? []) as SetupDef[];

  const countryIds = new Set(countries.map((c) => c.id));
  const terrainById = new Map(terrain.map((t) => [t.id, t]));
  const stateIds = new Set(states.map((s) => s.id));
  const provinceById = new Map(provinces.map((p) => [Number(p.id), p]));

  // Provinces: unique colors, known terrain, state only on land.
  const colorOwner = new Map<string, string>();
  for (const p of provinces) {
    const where = `provinces/${p.id}`;
    const colorKey = p.color.join(',');
    const other = colorOwner.get(colorKey);
    if (other !== undefined) err(where, `Color is already used by province ${other}`);
    else colorOwner.set(colorKey, p.id);

    const t = terrainById.get(p.terrain);
    if (!t) err(where, `Unknown terrain "${p.terrain}"`);
    else if (t.water !== (p.kind !== 'land')) {
      err(where, `Terrain "${p.terrain}" does not fit a ${p.kind} province`);
    }
    if (p.kind === 'land') {
      if (p.state === undefined) err(where, 'Land province has no state');
      else if (!stateIds.has(p.state)) err(where, `Unknown state "${p.state}"`);
    } else if (p.state !== undefined) {
      err(where, `A ${p.kind} province cannot belong to a state`);
    }
  }

  // States: provinces exist, are land, and agree with the province's own state column.
  const claimedBy = new Map<number, string>();
  for (const s of states) {
    const where = `states/${s.id}`;
    for (const id of s.provinces) {
      const p = provinceById.get(id);
      if (!p) {
        err(where, `Province ${id} does not exist`);
        continue;
      }
      if (p.kind !== 'land') err(where, `Province ${id} is ${p.kind}, not land`);
      const previous = claimedBy.get(id);
      if (previous !== undefined)
        err(where, `Province ${id} is also listed by state "${previous}"`);
      claimedBy.set(id, s.id);
      if (p.state !== undefined && p.state !== s.id) {
        err(where, `Province ${id} says it belongs to "${p.state}"`);
      }
    }
    for (const vp of Object.keys(s.victory_points ?? {})) {
      if (!s.provinces.includes(Number(vp)))
        err(where, `Victory points on province ${vp}, which is not in this state`);
    }
  }
  for (const p of provinces) {
    if (p.kind === 'land' && !claimedBy.has(Number(p.id))) {
      err(`provinces/${p.id}`, 'No state lists this province');
    }
  }

  // Setups: every state owned by a known country.
  for (const setup of setups) {
    const where = `setups/${setup.id}`;
    for (const s of states) {
      if (!(s.id in setup.states)) err(where, `State "${s.id}" has no owner`);
    }
    for (const [stateId, entry] of Object.entries(setup.states)) {
      if (!stateIds.has(stateId)) err(where, `Unknown state "${stateId}"`);
      for (const tag of [entry.owner, entry.controller, ...entry.cores]) {
        if (tag !== undefined && !countryIds.has(tag))
          err(where, `${stateId}: unknown country "${tag}"`);
      }
    }
  }

  errors.push(...checkScripts(content));
  return errors;
}

type Rec = { id: string } & Record<string, unknown>;

/** Checks triggers, effects and id references in focuses, events, decisions and technologies. */
export function checkScripts(content: LoadedContent): ContentError[] {
  const errors: ContentError[] = [];
  const col = (name: string) => (content.collections[name] ?? []) as Rec[];
  const ids = (name: string) => new Set(col(name).map((r) => r.id));
  const ctx: ScriptContext = {
    countries: ids('countries'),
    states: ids('states'),
    focuses: ids('focuses'),
    techs: ids('technologies'),
    spirits: ids('spirits'),
    ideologies: ids('ideologies'),
    events: ids('events'),
    equipment: ids('equipment'),
    buildings: ids('buildings'),
    templates: ids('templates'),
  };
  const report = (record: string, messages: string[]) => {
    for (const message of messages) errors.push({ mod: SOURCE, record, message });
  };
  const trig = (where: string, t: unknown, out: string[]) => {
    if (t !== undefined) validateTrigger(t as Record<string, unknown>, ctx, out, where);
  };
  const eff = (where: string, e: unknown, out: string[]) => {
    if (e !== undefined) validateEffects(e, ctx, out, where);
  };

  const factors = (where: string, list: unknown, out: string[]) => {
    ((list as { if: unknown }[] | undefined) ?? []).forEach((f, i) =>
      trig(`${where}[${i}].if`, f.if, out),
    );
  };
  for (const r of col('game_rules')) {
    const out: string[] = [];
    if (r.country !== undefined && !ctx.countries.has(String(r.country)))
      out.push(`unknown country "${String(r.country)}"`);
    const options = (r.options as { id: string; country_flags?: Record<string, string[]> }[]) ?? [];
    const seen = new Set<string>();
    for (const o of options) {
      if (seen.has(o.id)) out.push(`option "${o.id}" is listed twice`);
      seen.add(o.id);
      for (const t of Object.keys(o.country_flags ?? {}))
        if (!ctx.countries.has(t)) out.push(`option "${o.id}": unknown country "${t}"`);
    }
    report(`game_rules/${r.id}`, out);
  }

  for (const f of col('focuses')) {
    const out: string[] = [];
    factors('ai_factors', f.ai_factors, out);
    for (const group of (f.prerequisites as string[][]) ?? []) {
      for (const id of group)
        if (!ctx.focuses.has(id)) out.push(`prerequisites: unknown focus "${id}"`);
    }
    for (const id of (f.mutually_exclusive as string[]) ?? []) {
      if (!ctx.focuses.has(id)) out.push(`mutually_exclusive: unknown focus "${id}"`);
    }
    if (f.country !== 'generic' && !ctx.countries.has(String(f.country)))
      out.push(`unknown country "${String(f.country)}"`);
    trig('available', f.available, out);
    eff('effects', f.effects, out);
    report(`focuses/${f.id}`, out);
  }
  for (const t of col('technologies')) {
    const out: string[] = [];
    for (const id of (t.prerequisites as string[]) ?? [])
      if (!ctx.techs.has(id)) out.push(`prerequisites: unknown technology "${id}"`);
    report(`technologies/${t.id}`, out);
  }
  for (const e of col('events')) {
    const out: string[] = [];
    trig('trigger', e.trigger, out);
    ((e.options as { effects?: unknown; ai_factors?: unknown }[]) ?? []).forEach((o, i) => {
      eff(`options[${i}].effects`, o.effects, out);
      factors(`options[${i}].ai_factors`, o.ai_factors, out);
    });
    report(`events/${e.id}`, out);
  }
  for (const d of col('decisions')) {
    const out: string[] = [];
    trig('visible', d.visible, out);
    factors('ai_factors', d.ai_factors, out);
    trig('available', d.available, out);
    eff('effects', d.effects, out);
    report(`decisions/${d.id}`, out);
  }
  for (const setup of col('setups')) {
    const out: string[] = [];
    for (const [tag, c] of Object.entries(
      (setup.countries as Record<string, Record<string, unknown>>) ?? {},
    )) {
      if (!ctx.countries.has(tag)) out.push(`countries: unknown country "${tag}"`);
      if (c.ideology !== undefined && !ctx.ideologies.has(String(c.ideology)))
        out.push(`${tag}: unknown ideology "${String(c.ideology)}"`);
      for (const id of (c.spirits as string[]) ?? [])
        if (!ctx.spirits.has(id)) out.push(`${tag}: unknown national spirit "${id}"`);
      for (const id of (c.techs as string[]) ?? [])
        if (!ctx.techs.has(id)) out.push(`${tag}: unknown technology "${id}"`);
      for (const id of Object.keys((c.stockpile as Record<string, number>) ?? {})) {
        if (!ctx.equipment.has(id)) out.push(`${tag}: unknown equipment "${id}"`);
      }
    }
    const dip = setup.diplomacy as
      | {
          factions?: { members: string[] }[];
          guarantees?: [string, string][];
          subjects?: Record<string, string>;
          war_goals?: { holder: string; target: string }[];
          wars?: [string, string][];
        }
      | undefined;
    if (dip) {
      const tags = [
        ...(dip.factions ?? []).flatMap((f) => f.members),
        ...(dip.guarantees ?? []).flat(),
        ...Object.entries(dip.subjects ?? {}).flat(),
        ...(dip.war_goals ?? []).flatMap((g) => [g.holder, g.target]),
        ...(dip.wars ?? []).flat(),
      ];
      for (const t of new Set(tags))
        if (!ctx.countries.has(t)) out.push(`diplomacy: unknown country "${t}"`);
      const seen = new Map<string, number>();
      (dip.factions ?? []).forEach((f, i) => {
        for (const m of f.members) {
          if (seen.has(m))
            out.push(`diplomacy.factions[${i}]: ${m} is already in faction ${seen.get(m)}`);
          seen.set(m, i);
        }
      });
    }
    report(`setups/${setup.id}`, out);
  }
  return errors;
}
