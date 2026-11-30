/**
 * The trigger/effect language used by focuses, events, decisions and technologies.
 * See docs/design/scripting.md. Scripts are plain data from content; this module evaluates
 * them against the state for one root country and validates them at load time.
 */
import { parseDay } from './calendar.ts';
import {
  addTension,
  addWarGoal,
  createFaction,
  factionOf,
  guarantee,
  hasWarGoal,
  joinFaction,
  leaveFaction,
  makePuppet,
  overlordOf,
  sameFaction,
} from './diplomacy.ts';
import { applyCommand, validateCommand, type Command } from './commands.ts';
import { toFixed } from './fixed.ts';
import { effectiveStability, effectiveWarSupport } from './politics.ts';
import { atWar, NO_COUNTRY, type GameState } from './state.ts';
import type { World } from './world.ts';

export type Trigger = Record<string, unknown>;
export type Effects = Record<string, unknown> | Record<string, unknown>[];

/** Callback used by `country_event` / `fire_event_for` (implemented by the politics system). */
export type FireEvent = (country: number, event: string) => void;

function countryArg(state: GameState, root: number, value: unknown): number {
  if (value === 'ROOT') return root;
  return typeof value === 'string' ? state.countryTags.indexOf(value) : -1;
}

function stateIndex(world: World, id: unknown): number {
  return typeof id === 'string' ? world.stateIds.indexOf(id) : -1;
}

function eachStateProvince(world: World, s: number, fn: (p: number) => boolean): boolean {
  if (s < 0) return false;
  for (let k = world.stateProvinceStart[s]!; k < world.stateProvinceStart[s + 1]!; k++) {
    if (!fn(world.stateProvinceList[k]!)) return false;
  }
  return world.stateProvinceStart[s + 1]! > world.stateProvinceStart[s]!;
}

/** Evaluates a trigger for `root`. An empty or missing trigger is true. */
export function evaluate(
  state: GameState,
  world: World,
  root: number,
  trigger: Trigger | undefined,
): boolean {
  if (!trigger) return true;
  const pol = state.politics[root]!;
  for (const [key, value] of Object.entries(trigger)) {
    let ok: boolean;
    switch (key) {
      case 'tag':
        ok = countryArg(state, root, value) === root;
        break;
      case 'country_exists': {
        const c = countryArg(state, root, value);
        ok = c > NO_COUNTRY && state.provinces.owner.includes(c);
        break;
      }
      case 'has_war_with': {
        const c = countryArg(state, root, value);
        ok = c > NO_COUNTRY && atWar(state, root, c);
        break;
      }
      case 'is_at_war': {
        let any = false;
        for (let c = 1; c < state.countryTags.length; c++) if (atWar(state, root, c)) any = true;
        ok = any === value;
        break;
      }
      case 'owns_state':
        ok = eachStateProvince(
          world,
          stateIndex(world, value),
          (p) => state.provinces.owner[p] === root,
        );
        break;
      case 'controls_state':
        ok = eachStateProvince(
          world,
          stateIndex(world, value),
          (p) => state.provinces.controller[p] === root,
        );
        break;
      case 'date_after':
        ok = Math.floor(state.tick / 24) + state.startDay > parseDay(String(value));
        break;
      case 'date_before':
        ok = Math.floor(state.tick / 24) + state.startDay < parseDay(String(value));
        break;
      case 'has_flag':
        ok = pol.flags.includes(String(value));
        break;
      case 'has_global_flag':
        ok = state.globalFlags.includes(String(value));
        break;
      case 'has_completed_focus':
        ok = pol.completedFocuses.includes(world.focusIds.indexOf(String(value)));
        break;
      case 'has_tech':
        ok = pol.techs.includes(world.techIds.indexOf(String(value)));
        break;
      case 'has_spirit':
        ok = pol.spirits.includes(world.spiritIds.indexOf(String(value)));
        break;
      case 'ideology':
        ok = world.ideologyIds[pol.ideology] === value;
        break;
      case 'stability_above':
        ok = effectiveStability(state, world, root) > toFixed(Number(value));
        break;
      case 'war_support_above':
        ok = effectiveWarSupport(state, world, root) > toFixed(Number(value));
        break;
      case 'political_power_above':
        ok = pol.politicalPower > toFixed(Number(value));
        break;
      case 'num_divisions_above': {
        let n = 0;
        for (let i = 0; i < state.divisions.count; i++) if (state.divisions.owner[i] === root) n++;
        ok = n > Number(value);
        break;
      }
      case 'is_in_faction':
        ok = (factionOf(state, root) !== undefined) === value;
        break;
      case 'is_faction_leader':
        ok = (factionOf(state, root)?.leader === root) === value;
        break;
      case 'is_in_faction_with': {
        const c = countryArg(state, root, value);
        ok = c > NO_COUNTRY && c !== root && sameFaction(state, root, c);
        break;
      }
      case 'is_subject':
        ok = overlordOf(state, root) > NO_COUNTRY === value;
        break;
      case 'is_subject_of': {
        const c = countryArg(state, root, value);
        ok = c > NO_COUNTRY && overlordOf(state, root) === c;
        break;
      }
      case 'has_war_goal_on': {
        const c = countryArg(state, root, value);
        ok = c > NO_COUNTRY && hasWarGoal(state, root, c);
        break;
      }
      case 'has_capitulated': {
        const c = countryArg(state, root, value);
        ok = c > NO_COUNTRY && state.diplomacy.capitulations.includes(c);
        break;
      }
      case 'tension_above':
        ok = state.diplomacy.tension > toFixed(Number(value));
        break;
      case 'all':
        ok = (value as Trigger[]).every((t) => evaluate(state, world, root, t));
        break;
      case 'any':
        ok = (value as Trigger[]).some((t) => evaluate(state, world, root, t));
        break;
      case 'not':
        ok = !evaluate(state, world, root, value as Trigger);
        break;
      default:
        ok = false; // unknown triggers are rejected at load time; be safe at run time
    }
    if (!ok) return false;
  }
  return true;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1000, x));
}

function runCommand(state: GameState, world: World, command: Command): void {
  if (validateCommand(state, command, world) === null) applyCommand(state, command, world);
}

/** Applies an effect block for `root`. */
export function execute(
  state: GameState,
  world: World,
  root: number,
  effects: Effects | undefined,
  fire: FireEvent,
): void {
  if (!effects) return;
  const blocks = Array.isArray(effects) ? effects : [effects];
  const pol = state.politics[root]!;
  const eco = state.economy[root]!;
  const tag = state.countryTags[root]!;
  for (const block of blocks) {
    for (const [key, value] of Object.entries(block)) {
      switch (key) {
        case 'add_stability':
          pol.stability = clamp01(pol.stability + toFixed(Number(value)));
          break;
        case 'add_war_support':
          pol.warSupport = clamp01(pol.warSupport + toFixed(Number(value)));
          break;
        case 'add_political_power':
          pol.politicalPower = Math.max(0, pol.politicalPower + toFixed(Number(value)));
          break;
        case 'set_flag':
          if (!pol.flags.includes(String(value))) {
            pol.flags.push(String(value));
            pol.flags.sort();
          }
          break;
        case 'clear_flag':
          pol.flags = pol.flags.filter((f) => f !== value);
          break;
        case 'set_global_flag':
          if (!state.globalFlags.includes(String(value))) {
            state.globalFlags.push(String(value));
            state.globalFlags.sort();
          }
          break;
        case 'clear_global_flag':
          state.globalFlags = state.globalFlags.filter((f) => f !== value);
          break;
        case 'add_spirit': {
          const s = world.spiritIds.indexOf(String(value));
          if (s >= 0 && !pol.spirits.includes(s)) pol.spirits.push(s);
          break;
        }
        case 'remove_spirit': {
          const s = world.spiritIds.indexOf(String(value));
          pol.spirits = pol.spirits.filter((x) => x !== s);
          break;
        }
        case 'add_tech': {
          const t = world.techIds.indexOf(String(value));
          if (t >= 0 && !pol.techs.includes(t)) {
            pol.techs.push(t);
            pol.techs.sort((a, b) => a - b);
          }
          break;
        }
        case 'add_research_slot':
          pol.researchSlots = Math.max(1, Math.min(10, pol.researchSlots + Number(value)));
          while (pol.research.length < pol.researchSlots) pol.research.push(null);
          pol.research.length = pol.researchSlots;
          break;
        case 'set_ideology': {
          const i = world.ideologyIds.indexOf(String(value));
          if (i >= 0) pol.ideology = i;
          break;
        }
        case 'add_manpower':
          eco.manpower = Math.max(0, eco.manpower + Math.round(Number(value)));
          break;
        case 'add_equipment':
          for (const [id, amount] of Object.entries(value as Record<string, number>)) {
            const q = world.equipmentIds.indexOf(id);
            if (q >= 0)
              eco.stockpile[q] = Math.max(0, (eco.stockpile[q] ?? 0) + Math.round(amount));
          }
          break;
        case 'add_building': {
          const v = value as { state: string; building: string; levels?: number };
          const s = world.stateIds.indexOf(v.state);
          const b = world.buildingIds.indexOf(v.building);
          if (s >= 0 && b >= 0) {
            const k = s * state.buildingCount + b;
            state.buildings[k] = Math.min(
              world.buildingMax[b]!,
              state.buildings[k]! + (v.levels ?? 1),
            );
          }
          break;
        }
        case 'transfer_state': {
          const v = value as { state: string; to: string };
          const to = countryArg(state, root, v.to);
          const s = stateIndex(world, v.state);
          if (to > NO_COUNTRY && s >= 0) {
            eachStateProvince(world, s, (p) => {
              state.provinces.owner[p] = to;
              state.provinces.controller[p] = to;
              return true;
            });
          }
          break;
        }
        case 'annex_country': {
          const target = countryArg(state, root, value);
          if (target > NO_COUNTRY)
            runCommand(state, world, {
              type: 'Annex',
              country: tag,
              target: state.countryTags[target]!,
            });
          break;
        }
        case 'declare_war_on': {
          const target = countryArg(state, root, value);
          if (target > NO_COUNTRY)
            runCommand(state, world, {
              type: 'DeclareWar',
              country: tag,
              target: state.countryTags[target]!,
              free: true,
            });
          break;
        }
        case 'white_peace': {
          const target = countryArg(state, root, value);
          if (target > NO_COUNTRY)
            runCommand(state, world, {
              type: 'WhitePeace',
              country: tag,
              target: state.countryTags[target]!,
            });
          break;
        }
        case 'country_event':
          fire(root, String(value));
          break;
        case 'fire_event_for': {
          const v = value as { event: string; country: string };
          const c = countryArg(state, root, v.country);
          if (c > NO_COUNTRY) fire(c, v.event);
          break;
        }
        case 'add_tension':
          addTension(state, toFixed(Number(value)));
          break;
        case 'create_war_goal': {
          const v = value as { target: string; type: string };
          const target = countryArg(state, root, v.target);
          if (
            target > NO_COUNTRY &&
            target !== root &&
            (v.type === 'conquest' || v.type === 'puppet')
          )
            addWarGoal(state, world, root, target, v.type);
          break;
        }
        case 'create_faction':
          if (!factionOf(state, root)) createFaction(state, root, String(value));
          break;
        case 'join_faction_of': {
          // Root joins the faction that `value` is in.
          const c = countryArg(state, root, value);
          const f = c > NO_COUNTRY ? factionOf(state, c) : undefined;
          if (f && !factionOf(state, root)) joinFaction(state, f.leader, root);
          break;
        }
        case 'add_to_faction': {
          const c = countryArg(state, root, value);
          const f = factionOf(state, root);
          if (f && c > NO_COUNTRY) joinFaction(state, f.leader, c);
          break;
        }
        case 'leave_faction':
          if (value === true) leaveFaction(state, root);
          break;
        case 'puppet': {
          const c = countryArg(state, root, value);
          if (c > NO_COUNTRY && c !== root && state.provinces.owner.includes(c))
            makePuppet(state, root, c);
          break;
        }
        case 'release_subject': {
          const c = countryArg(state, root, value);
          if (c > NO_COUNTRY && overlordOf(state, c) === root)
            state.diplomacy.overlord[c] = NO_COUNTRY;
          break;
        }
        case 'give_guarantee': {
          const c = countryArg(state, root, value);
          if (c > NO_COUNTRY && c !== root) {
            pol.politicalPower += world.diplomacyDefines.guaranteeCost; // scripted guarantees are free
            guarantee(state, world, root, c);
          }
          break;
        }
        case 'if': {
          const v = value as { limit?: Trigger; then?: Effects; else?: Effects };
          execute(
            state,
            world,
            root,
            evaluate(state, world, root, v.limit) ? v.then : v.else,
            fire,
          );
          break;
        }
        default:
          break; // rejected at load time
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Load-time validation

type ArgKind =
  | 'tag'
  | 'state'
  | 'date'
  | 'string'
  | 'number'
  | 'bool'
  | 'triggers'
  | 'trigger'
  | 'object';

const TRIGGERS: Record<string, ArgKind> = {
  tag: 'tag',
  country_exists: 'tag',
  has_war_with: 'tag',
  is_at_war: 'bool',
  owns_state: 'state',
  controls_state: 'state',
  date_after: 'date',
  date_before: 'date',
  has_flag: 'string',
  has_global_flag: 'string',
  has_completed_focus: 'string',
  has_tech: 'string',
  has_spirit: 'string',
  ideology: 'string',
  stability_above: 'number',
  war_support_above: 'number',
  political_power_above: 'number',
  num_divisions_above: 'number',
  is_in_faction: 'bool',
  is_faction_leader: 'bool',
  is_in_faction_with: 'tag',
  is_subject: 'bool',
  is_subject_of: 'tag',
  has_war_goal_on: 'tag',
  has_capitulated: 'tag',
  tension_above: 'number',
  all: 'triggers',
  any: 'triggers',
  not: 'trigger',
};

const EFFECTS: Record<string, ArgKind> = {
  add_stability: 'number',
  add_war_support: 'number',
  add_political_power: 'number',
  set_flag: 'string',
  clear_flag: 'string',
  set_global_flag: 'string',
  clear_global_flag: 'string',
  add_spirit: 'string',
  remove_spirit: 'string',
  add_tech: 'string',
  add_research_slot: 'number',
  set_ideology: 'string',
  add_manpower: 'number',
  add_equipment: 'object',
  add_building: 'object',
  transfer_state: 'object',
  annex_country: 'tag',
  declare_war_on: 'tag',
  white_peace: 'tag',
  add_tension: 'number',
  create_war_goal: 'object',
  create_faction: 'string',
  join_faction_of: 'tag',
  add_to_faction: 'tag',
  leave_faction: 'bool',
  puppet: 'tag',
  release_subject: 'tag',
  give_guarantee: 'tag',
  country_event: 'string',
  fire_event_for: 'object',
  if: 'object',
};

export interface ScriptContext {
  countries: ReadonlySet<string>;
  states: ReadonlySet<string>;
  focuses: ReadonlySet<string>;
  techs: ReadonlySet<string>;
  spirits: ReadonlySet<string>;
  ideologies: ReadonlySet<string>;
  events: ReadonlySet<string>;
  equipment: ReadonlySet<string>;
  buildings: ReadonlySet<string>;
}

function checkArg(
  kind: ArgKind,
  key: string,
  value: unknown,
  ctx: ScriptContext,
  errors: string[],
  path: string,
): void {
  const at = `${path}.${key}`;
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  switch (kind) {
    case 'tag':
      if (value !== 'ROOT' && !ctx.countries.has(String(value)))
        errors.push(`${at}: unknown country "${String(value)}"`);
      break;
    case 'state':
      if (!ctx.states.has(String(value))) errors.push(`${at}: unknown state "${String(value)}"`);
      break;
    case 'date':
      try {
        parseDay(String(value));
      } catch {
        errors.push(`${at}: must be a date written YYYY-MM-DD`);
      }
      break;
    case 'string':
      if (typeof value !== 'string' || value === '') errors.push(`${at}: must be a name`);
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value))
        errors.push(`${at}: must be a number`);
      break;
    case 'bool':
      if (typeof value !== 'boolean') errors.push(`${at}: must be true or false`);
      break;
    case 'trigger':
      if (!isObj(value)) errors.push(`${at}: must be a trigger mapping`);
      else validateTrigger(value, ctx, errors, at);
      break;
    case 'triggers':
      if (!Array.isArray(value)) errors.push(`${at}: must be a list of triggers`);
      else
        value.forEach((t, i) =>
          isObj(t)
            ? validateTrigger(t, ctx, errors, `${at}[${i}]`)
            : errors.push(`${at}[${i}]: must be a trigger mapping`),
        );
      break;
    case 'object':
      if (!isObj(value)) errors.push(`${at}: must be a mapping`);
      break;
  }
  // Reference checks for names.
  const ref = (set: ReadonlySet<string>, what: string) => {
    if (typeof value === 'string' && !set.has(value))
      errors.push(`${at}: unknown ${what} "${value}"`);
  };
  if (key === 'has_completed_focus') ref(ctx.focuses, 'focus');
  if (key === 'has_tech' || key === 'add_tech') ref(ctx.techs, 'technology');
  if (key === 'has_spirit' || key === 'add_spirit' || key === 'remove_spirit')
    ref(ctx.spirits, 'national spirit');
  if (key === 'ideology' || key === 'set_ideology') ref(ctx.ideologies, 'ideology');
  if (key === 'country_event') ref(ctx.events, 'event');
}

export function validateTrigger(
  trigger: Record<string, unknown>,
  ctx: ScriptContext,
  errors: string[],
  path: string,
): void {
  for (const [key, value] of Object.entries(trigger)) {
    const kind = TRIGGERS[key];
    if (!kind) errors.push(`${path}: unknown trigger "${key}"`);
    else checkArg(kind, key, value, ctx, errors, path);
  }
}

export function validateEffects(
  effects: unknown,
  ctx: ScriptContext,
  errors: string[],
  path: string,
): void {
  const blocks = Array.isArray(effects) ? effects : [effects];
  blocks.forEach((block, i) => {
    const at = Array.isArray(effects) ? `${path}[${i}]` : path;
    if (typeof block !== 'object' || block === null || Array.isArray(block)) {
      errors.push(`${at}: must be a mapping of effects`);
      return;
    }
    for (const [key, value] of Object.entries(block as Record<string, unknown>)) {
      const kind = EFFECTS[key];
      if (!kind) {
        errors.push(`${at}: unknown effect "${key}"`);
        continue;
      }
      checkArg(kind, key, value, ctx, errors, at);
      const v = value as Record<string, unknown>;
      if (key === 'if' && typeof v === 'object' && v !== null) {
        if (v.limit !== undefined) checkArg('trigger', 'limit', v.limit, ctx, errors, `${at}.if`);
        if (v.then !== undefined) validateEffects(v.then, ctx, errors, `${at}.if.then`);
        if (v.else !== undefined) validateEffects(v.else, ctx, errors, `${at}.if.else`);
      }
      if (key === 'add_equipment' && typeof v === 'object' && v !== null) {
        for (const id of Object.keys(v))
          if (!ctx.equipment.has(id)) errors.push(`${at}.add_equipment: unknown equipment "${id}"`);
      }
      if (key === 'add_building' && typeof v === 'object' && v !== null) {
        if (!ctx.states.has(String(v.state)))
          errors.push(`${at}.add_building: unknown state "${String(v.state)}"`);
        if (!ctx.buildings.has(String(v.building)))
          errors.push(`${at}.add_building: unknown building "${String(v.building)}"`);
      }
      if (key === 'transfer_state' && typeof v === 'object' && v !== null) {
        if (!ctx.states.has(String(v.state)))
          errors.push(`${at}.transfer_state: unknown state "${String(v.state)}"`);
        if (v.to !== 'ROOT' && !ctx.countries.has(String(v.to)))
          errors.push(`${at}.transfer_state: unknown country "${String(v.to)}"`);
      }
      if (key === 'create_war_goal' && typeof v === 'object' && v !== null) {
        if (v.target !== 'ROOT' && !ctx.countries.has(String(v.target)))
          errors.push(`${at}.create_war_goal: unknown country "${String(v.target)}"`);
        if (v.type !== 'conquest' && v.type !== 'puppet')
          errors.push(`${at}.create_war_goal: type must be conquest or puppet`);
      }
      if (key === 'fire_event_for' && typeof v === 'object' && v !== null) {
        if (!ctx.events.has(String(v.event)))
          errors.push(`${at}.fire_event_for: unknown event "${String(v.event)}"`);
        if (v.country !== 'ROOT' && !ctx.countries.has(String(v.country)))
          errors.push(`${at}.fire_event_for: unknown country "${String(v.country)}"`);
      }
    }
  });
}
