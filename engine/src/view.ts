/**
 * Read-only summaries of the game state for the UI. Pure functions with no state changes; the
 * worker sends them to the main thread. Names and layout come from content on the client side,
 * so views carry ids and live numbers only.
 */
import { buildingLevel, canBuild, industry, isCoreHeld } from './economy.ts';
import { factionOf, overlordOf, subjectsOf } from './diplomacy.ts';
import { FIXED_ONE } from './fixed.ts';
import {
  canResearch,
  canStartFocus,
  canTakeDecision,
  effectiveStability,
  effectiveWarSupport,
  focusesFor,
  researchCost,
} from './politics.ts';
import { evaluate } from './script.ts';
import { atWar, NO_COUNTRY, type GameState } from './state.ts';
import type { World } from './world.ts';

const f = (x: number) => x / FIXED_ONE;

export interface CountryView {
  tag: string;
  ideology: string;
  /** 0–1 */
  stability: number;
  warSupport: number;
  politicalPower: number;
  manpower: number;
  industry: {
    civilian: number;
    military: number;
    consumerGoods: number;
    trade: number;
    construction: number;
  };
  resources: { id: string; available: number; needed: number }[];
  stockpile: { id: string; amount: number }[];
  lines: { equipment: string; factories: number; efficiency: number }[];
  construction: { state: string; building: string; progress: number }[];
  training: { template: string; daysLeft: number }[];
  /** Buildable state × building pairs for the construction panel. */
  buildable: { state: string; building: string; level: number }[];
  spirits: string[];
  focus: { id: string; progress: number; days: number } | null;
  completedFocuses: string[];
  /** Focuses that can be started now. */
  availableFocuses: string[];
  /** Focuses in this country's tree (its own or the generic one). */
  tree: string[];
  research: ({ tech: string; progress: number; cost: number } | null)[];
  techs: string[];
  availableTechs: string[];
  decisions: { id: string; cost: number; available: boolean }[];
  pendingEvents: string[];
  /** Totals for war summaries (UI rule R14). */
  stats: { provinces: number; controlled: number; divisions: number };
  diplomacy: {
    tension: number;
    faction: { name: string; leader: string; members: string[] } | null;
    overlord: string | null;
    subjects: string[];
    wars: string[];
    warGoals: { target: string; kind: string }[];
    justifying: { target: string; kind: string; daysLeft: number }[];
    guarantees: string[];
    invites: string[];
    /** Every country that has capitulated so far, in order (world-wide). */
    capitulations: string[];
  };
}

export function countryView(state: GameState, world: World, c: number): CountryView {
  const tags = state.countryTags;
  const pol = state.politics[c]!;
  const eco = state.economy[c]!;
  const ind = industry(state, world, c);
  const dip = state.diplomacy;
  const faction = factionOf(state, c);

  const buildable: CountryView['buildable'] = [];
  for (let s = 0; s < world.stateCount; s++) {
    if (!isCoreHeld(state, world, s, c)) continue;
    for (let b = 0; b < world.buildingIds.length; b++) {
      if (canBuild(state, world, c, s, b) === null)
        buildable.push({
          state: world.stateIds[s]!,
          building: world.buildingIds[b]!,
          level: buildingLevel(state, s, b),
        });
    }
  }

  const wars: string[] = [];
  for (let e = 1; e < tags.length; e++) if (atWar(state, c, e)) wars.push(tags[e]!);
  const tree = focusesFor(state, world, c);
  const lord = overlordOf(state, c);

  let provinces = 0;
  let controlled = 0;
  for (let i = 0; i < state.provinces.owner.length; i++) {
    if (state.provinces.owner[i] === c) provinces++;
    if (state.provinces.controller[i] === c) controlled++;
  }
  let divisions = 0;
  for (let i = 0; i < state.divisions.count; i++) if (state.divisions.owner[i] === c) divisions++;

  return {
    tag: tags[c]!,
    stats: { provinces, controlled, divisions },
    ideology: world.ideologyIds[pol.ideology] ?? '',
    stability: f(effectiveStability(state, world, c)),
    warSupport: f(effectiveWarSupport(state, world, c)),
    politicalPower: f(pol.politicalPower),
    manpower: eco.manpower,
    industry: {
      civilian: ind.civilian,
      military: ind.military,
      consumerGoods: ind.consumerGoods,
      trade: ind.trade,
      construction: ind.construction,
    },
    resources: world.resourceIds.map((id, r) => ({
      id,
      available: f(ind.resources[r]!),
      needed: f(ind.needed[r]!),
    })),
    stockpile: world.equipmentIds.map((id, q) => ({ id, amount: eco.stockpile[q] ?? 0 })),
    lines: eco.lines.map((l) => ({
      equipment: world.equipmentIds[l.equipment]!,
      factories: l.factories,
      efficiency: f(l.efficiency),
    })),
    construction: eco.construction.map((p) => {
      const cost = world.buildingCost[p.building] ?? 1;
      return {
        state: world.stateIds[p.state]!,
        building: world.buildingIds[p.building]!,
        progress: Math.min(1, p.progress / cost),
      };
    }),
    training: eco.training.map((t) => ({
      template: world.templateIds[t.template]!,
      daysLeft: t.daysLeft,
    })),
    buildable,
    spirits: pol.spirits.map((s) => world.spiritIds[s]!),
    focus: pol.focus
      ? {
          id: world.focusIds[pol.focus.focus]!,
          progress: f(pol.focus.progress),
          days: world.focuses[pol.focus.focus]!.days,
        }
      : null,
    completedFocuses: pol.completedFocuses.map((x) => world.focusIds[x]!),
    availableFocuses: tree
      .filter((x) => canStartFocus(state, world, c, x) === null)
      .map((x) => world.focusIds[x]!),
    tree: tree.map((x) => world.focusIds[x]!),
    research: pol.research.map((r) =>
      r
        ? {
            tech: world.techIds[r.tech]!,
            progress: f(r.progress),
            cost: f(researchCost(state, world, c, r.tech)),
          }
        : null,
    ),
    techs: pol.techs.map((t) => world.techIds[t]!),
    availableTechs: world.techIds.filter((_, t) => canResearch(state, world, c, t) === null),
    decisions: world.decisions
      .map((d, i) => ({ d, i }))
      .filter(({ d, i }) => {
        if (d.once && pol.decisionsTaken.includes(i)) return false;
        return evaluate(state, world, c, d.visible);
      })
      .map(({ d, i }) => ({
        id: d.id,
        cost: d.cost,
        available: canTakeDecision(state, world, c, i) === null,
      })),
    pendingEvents: pol.pendingEvents.map((e) => world.eventIds[e]!),
    diplomacy: {
      tension: f(dip.tension),
      faction: faction
        ? {
            name: faction.name,
            leader: tags[faction.leader]!,
            members: faction.members.map((m) => tags[m]!),
          }
        : null,
      overlord: lord > NO_COUNTRY ? tags[lord]! : null,
      subjects: subjectsOf(state, c).map((s) => tags[s]!),
      wars,
      warGoals: dip.warGoals
        .filter((g) => g.holder === c)
        .map((g) => ({ target: tags[g.target]!, kind: g.kind })),
      justifying: dip.justifying
        .filter((g) => g.holder === c)
        .map((g) => ({ target: tags[g.target]!, kind: g.kind, daysLeft: g.daysLeft })),
      guarantees: dip.guarantees.filter(([g]) => g === c).map(([, t]) => tags[t]!),
      invites: dip.invites.filter((i) => i.target === c).map((i) => tags[i.leader]!),
      capitulations: dip.capitulations.map((x) => tags[x]!),
    },
  };
}
