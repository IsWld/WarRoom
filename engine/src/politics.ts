/**
 * Politics, research, national focuses, events and decisions (Phase 5).
 * See docs/design/scripting.md. Daily system; AI countries choose focuses, research and event
 * options automatically and deterministically.
 */
import { FIXED_ONE, fixedMul, toFixed, type Fixed } from './fixed.ts';
import { nextInt } from './rng.ts';
import { evaluate, execute, type Effects, type Trigger } from './script.ts';
import type { System } from './sim.ts';
import type { GameState } from './state.ts';
import type { World } from './world.ts';

export const MODIFIER_KEYS = [
  'production_output',
  'construction_speed',
  'consumer_goods',
  'recruitable_population',
  'research_speed',
  'political_power_gain',
  'stability',
  'war_support',
  'division_attack',
  'division_defense',
  'division_speed',
] as const;
export type ModifierKey = (typeof MODIFIER_KEYS)[number];

export interface CountryPolitics {
  ideology: number;
  /** Base values (fixed-point 0–1); modifiers are added on top when read. */
  stability: Fixed;
  warSupport: Fixed;
  politicalPower: Fixed;
  flags: string[];
  spirits: number[];
  techs: number[];
  researchSlots: number;
  /** One entry per slot: tech index and fixed-point days of progress, or null. */
  research: ({ tech: number; progress: Fixed } | null)[];
  focus: { focus: number; progress: Fixed } | null;
  completedFocuses: number[];
  /** Events waiting for a human to choose an option. */
  pendingEvents: number[];
  firedEvents: number[];
  decisionsTaken: number[];
}

export function emptyPolitics(): CountryPolitics {
  return {
    ideology: 0,
    stability: toFixed(0.5),
    warSupport: toFixed(0.5),
    politicalPower: 0,
    flags: [],
    spirits: [],
    techs: [],
    researchSlots: 2,
    research: [null, null],
    focus: null,
    completedFocuses: [],
    pendingEvents: [],
    firedEvents: [],
    decisionsTaken: [],
  };
}

// Content definitions kept in the World (plain data).
export interface SpiritData {
  id: string;
  name: string;
  modifiers: Partial<Record<ModifierKey, number>>;
}
export interface TechData {
  id: string;
  name: string;
  category: string;
  year: number;
  days: number;
  prerequisites: string[];
  modifiers: Partial<Record<ModifierKey, number>>;
}
export interface FocusData {
  id: string;
  name: string;
  /** Country tag, or "generic" for every country without its own tree entry. */
  country: string;
  days: number;
  /** Each inner list is an any-of group; all groups must be satisfied. */
  prerequisites: string[][];
  mutually_exclusive: string[];
  available?: Trigger;
  effects?: Effects;
  ai_weight: number;
  ai_factors?: AiFactor[];
  x: number;
  y: number;
}
export interface AiFactor {
  if: Trigger;
  factor: number;
}
export interface EventOptionData {
  name: string;
  effects?: Effects;
  ai_weight: number;
  ai_factors?: AiFactor[];
}
export interface EventData {
  id: string;
  title: string;
  description: string;
  /** If set, the game checks this daily for every country and fires the event when true. */
  trigger?: Trigger;
  /** Average days before a triggered event fires once its trigger is true (0 = immediately). */
  mean_days: number;
  fire_once: boolean;
  options: EventOptionData[];
}
export interface DecisionData {
  id: string;
  name: string;
  cost: number;
  visible?: Trigger;
  available?: Trigger;
  effects?: Effects;
  once: boolean;
  ai_weight?: number;
  ai_factors?: AiFactor[];
}
export interface IdeologyData {
  id: string;
  name: string;
  /** World tension (0–1) needed before this ideology may justify war goals. */
  justify_tension?: number;
  modifiers: Partial<Record<ModifierKey, number>>;
}
export interface PoliticsDefines {
  basePoliticalPower: Fixed;
  aheadOfTimePenalty: Fixed;
}

export const DEFAULT_POLITICS_DEFINES: PoliticsDefines = {
  basePoliticalPower: toFixed(2),
  aheadOfTimePenalty: toFixed(0.2),
};

/** Sum of a modifier across ideology, spirits and techs (fixed-point). */
export function modifier(state: GameState, world: World, country: number, key: ModifierKey): Fixed {
  const pol = state.politics[country];
  if (!pol) return 0;
  let total = toFixed(world.ideologies[pol.ideology]?.modifiers[key] ?? 0);
  for (const s of pol.spirits) total += toFixed(world.spirits[s]?.modifiers[key] ?? 0);
  for (const t of pol.techs) total += toFixed(world.techs[t]?.modifiers[key] ?? 0);
  return total;
}

export function effectiveStability(state: GameState, world: World, country: number): Fixed {
  return Math.max(
    0,
    Math.min(
      FIXED_ONE,
      state.politics[country]!.stability + modifier(state, world, country, 'stability'),
    ),
  );
}

export function effectiveWarSupport(state: GameState, world: World, country: number): Fixed {
  return Math.max(
    0,
    Math.min(
      FIXED_ONE,
      state.politics[country]!.warSupport + modifier(state, world, country, 'war_support'),
    ),
  );
}

export function currentYear(state: GameState): number {
  // Days since 1970 → approximate year; exact calendar year is not needed for tech penalties.
  const day = state.startDay + Math.floor(state.tick / 24);
  return 1970 + Math.floor((day * 400) / 146097);
}

/** Focus tree entries that apply to a country: its own tree if it has one, else generic. */
export function focusesFor(state: GameState, world: World, country: number): number[] {
  const tag = state.countryTags[country]!;
  const own = world.focuses.map((f, i) => (f.country === tag ? i : -1)).filter((i) => i >= 0);
  if (own.length > 0) return own;
  return world.focuses.map((f, i) => (f.country === 'generic' ? i : -1)).filter((i) => i >= 0);
}

export function canStartFocus(
  state: GameState,
  world: World,
  country: number,
  f: number,
): string | null {
  const focus = world.focuses[f];
  if (!focus) return 'No such focus';
  const pol = state.politics[country]!;
  if (!focusesFor(state, world, country).includes(f)) return 'Not in your focus tree';
  if (pol.focus) return 'Already working on a focus';
  if (pol.completedFocuses.includes(f)) return 'Already completed';
  const done = (id: string) => pol.completedFocuses.includes(world.focusIds.indexOf(id));
  for (const group of focus.prerequisites) if (!group.some(done)) return 'Prerequisites not met';
  if (focus.mutually_exclusive.some(done)) return 'Excluded by a completed focus';
  if (!evaluate(state, world, country, focus.available)) return 'Not available yet';
  return null;
}

export function researchCost(state: GameState, world: World, country: number, t: number): Fixed {
  const tech = world.techs[t]!;
  const years = Math.max(0, tech.year - currentYear(state));
  const penalty = FIXED_ONE + years * world.politicsDefines.aheadOfTimePenalty;
  return fixedMul(toFixed(tech.days), penalty);
}

export function canResearch(
  state: GameState,
  world: World,
  country: number,
  t: number,
): string | null {
  const tech = world.techs[t];
  if (!tech) return 'No such technology';
  const pol = state.politics[country]!;
  if (pol.techs.includes(t)) return 'Already researched';
  if (pol.research.some((r) => r?.tech === t)) return 'Already being researched';
  for (const p of tech.prerequisites)
    if (!pol.techs.includes(world.techIds.indexOf(p))) return 'Prerequisites not met';
  return null;
}

export function canTakeDecision(
  state: GameState,
  world: World,
  country: number,
  d: number,
): string | null {
  const decision = world.decisions[d];
  if (!decision) return 'No such decision';
  const pol = state.politics[country]!;
  if (decision.once && pol.decisionsTaken.includes(d)) return 'Already taken';
  if (!evaluate(state, world, country, decision.visible)) return 'Not visible';
  if (!evaluate(state, world, country, decision.available)) return 'Not available';
  if (pol.politicalPower < toFixed(decision.cost)) return 'Not enough political power';
  return null;
}

/** Fills every empty research slot with the earliest available technology (AI and auto-assign). */
export function aiFillResearch(state: GameState, world: World, c: number): void {
  const pol = state.politics[c]!;
  for (let slot = 0; slot < pol.research.length; slot++) {
    if (pol.research[slot]) continue;
    let best = -1;
    for (let t = 0; t < world.techs.length; t++) {
      if (canResearch(state, world, c, t) !== null) continue;
      if (best < 0 || world.techs[t]!.year < world.techs[best]!.year) best = t;
    }
    if (best >= 0) pol.research[slot] = { tech: best, progress: 0 };
  }
}

export function takeDecision(state: GameState, world: World, country: number, d: number): void {
  const decision = world.decisions[d]!;
  const pol = state.politics[country]!;
  pol.politicalPower -= toFixed(decision.cost);
  pol.decisionsTaken.push(d);
  execute(state, world, country, decision.effects, (target, id) =>
    fireEvent(state, world, target, id),
  );
}

/** Fires an event for a country: humans get it queued, the AI picks an option at once. */
export function fireEvent(
  state: GameState,
  world: World,
  country: number,
  eventId: string,
  depth = 0,
): void {
  const e = world.eventIds.indexOf(eventId);
  if (e < 0 || depth > 8) return; // guard against event loops
  const pol = state.politics[country]!;
  if (!pol.firedEvents.includes(e)) pol.firedEvents.push(e);
  if (state.humans[country]) {
    if (!pol.pendingEvents.includes(e)) pol.pendingEvents.push(e);
    return;
  }
  chooseEventOption(state, world, country, e, aiOption(state, world, e, country), depth);
}

export function chooseEventOption(
  state: GameState,
  world: World,
  country: number,
  e: number,
  option: number,
  depth = 0,
): void {
  const event = world.events[e]!;
  const pol = state.politics[country]!;
  pol.pendingEvents = pol.pendingEvents.filter((x) => x !== e);
  const chosen = event.options[option];
  if (chosen)
    execute(state, world, country, chosen.effects, (c, id) =>
      fireEvent(state, world, c, id, depth + 1),
    );
}

/** Base weight times every factor whose trigger holds for `country`. */
export function aiWeight(
  state: GameState,
  world: World,
  country: number,
  base: number,
  factors: readonly AiFactor[] | undefined,
): number {
  let w = base;
  for (const f of factors ?? []) if (evaluate(state, world, country, f.if)) w *= f.factor;
  return w;
}

function aiOption(state: GameState, world: World, e: number, country: number): number {
  const options = world.events[e]!.options;
  const weights = options.map((o) =>
    Math.max(0, Math.round(aiWeight(state, world, country, o.ai_weight, o.ai_factors) * 100)),
  );
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return 0;
  let roll = nextInt(state.rng, total);
  for (let i = 0; i < options.length; i++) {
    roll -= weights[i]!;
    if (roll < 0) return i;
  }
  return 0;
}

export const POLITICS_SYSTEMS: System[] = [{ id: 'politics', everyHours: 24, run: dailyPolitics }];

function dailyPolitics(state: GameState, world: World): void {
  const n = state.countryTags.length;
  for (let c = 1; c < n; c++) {
    if (!state.provinces.owner.includes(c)) continue; // countries without land do nothing
    const pol = state.politics[c]!;
    const fire = (country: number, id: string) => fireEvent(state, world, country, id);

    // Political power.
    pol.politicalPower +=
      world.politicsDefines.basePoliticalPower + modifier(state, world, c, 'political_power_gain');

    // National focus.
    if (pol.focus) {
      pol.focus.progress += FIXED_ONE;
      const focus = world.focuses[pol.focus.focus]!;
      if (pol.focus.progress >= toFixed(focus.days)) {
        const f = pol.focus.focus;
        pol.focus = null;
        pol.completedFocuses.push(f);
        execute(state, world, c, focus.effects, fire);
      }
    }

    // Research.
    const speed = FIXED_ONE + modifier(state, world, c, 'research_speed');
    for (let slot = 0; slot < pol.research.length; slot++) {
      const r = pol.research[slot];
      if (!r) continue;
      r.progress += speed;
      if (r.progress >= researchCost(state, world, c, r.tech)) {
        pol.research[slot] = null;
        if (!pol.techs.includes(r.tech)) {
          pol.techs.push(r.tech);
          pol.techs.sort((a, b) => a - b);
        }
      }
    }

    // Triggered events.
    for (let e = 0; e < world.events.length; e++) {
      const event = world.events[e]!;
      if (!event.trigger) continue;
      if (event.fire_once && pol.firedEvents.includes(e)) continue;
      if (pol.pendingEvents.includes(e)) continue;
      if (!evaluate(state, world, c, event.trigger)) continue;
      if (event.mean_days > 0 && nextInt(state.rng, event.mean_days) !== 0) continue;
      fireEvent(state, world, c, event.id);
    }

    if (state.humans[c]) continue;

    // AI: pick a focus by weight (ties → first in the file).
    if (!pol.focus) {
      let best = -1;
      let bestWeight = 0;
      for (const f of focusesFor(state, world, c)) {
        if (canStartFocus(state, world, c, f) !== null) continue;
        const focus = world.focuses[f]!;
        const w = aiWeight(state, world, c, focus.ai_weight, focus.ai_factors);
        if (w > bestWeight) {
          best = f;
          bestWeight = w;
        }
      }
      if (best >= 0) pol.focus = { focus: best, progress: 0 };
    }
    // AI: take at most one decision a day, the highest-weight one it can take.
    {
      let best = -1;
      let bestWeight = 0;
      for (let d = 0; d < world.decisions.length; d++) {
        const decision = world.decisions[d]!;
        if (!decision.ai_weight) continue;
        if (canTakeDecision(state, world, c, d) !== null) continue;
        const w = aiWeight(state, world, c, decision.ai_weight, decision.ai_factors);
        if (w > bestWeight) {
          best = d;
          bestWeight = w;
        }
      }
      if (best >= 0) takeDecision(state, world, c, best);
    }
    // AI: fill empty research slots with the earliest available tech.
    aiFillResearch(state, world, c);
  }
}
