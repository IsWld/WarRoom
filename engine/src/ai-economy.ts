/**
 * Economic AI (Phase 7): once a day each AI country keeps its civilian factories busy building,
 * keeps every military factory on a production line, and trains divisions while it has the
 * manpower. All tuning lives in `defines.ai`. Deterministic: decisions depend only on the state.
 */
import { applyCommand, validateCommand, type Command } from './commands.ts';
import { buildingLevel, industry, isCoreHeld } from './economy.ts';
import { toFixed, type Fixed } from './fixed.ts';
import { currentYear, effectiveWarSupport } from './politics.ts';
import type { System } from './sim.ts';
import { atWar, type GameState } from './state.ts';
import type { World } from './world.ts';

export interface AiDefines {
  /** Build civilian factories until this year while at peace; military factories after. */
  civilianFactoriesUntil: number;
  /** ...or earlier, once war support reaches this (fixed-point 0–1). */
  militaryWarSupport: Fixed;
  /** Target army size per military factory. */
  divisionsPerMilitaryFactory: Fixed;
  /** Divisions in training at once. */
  maxTraining: number;
  /** Template the AI trains and equips for (falls back to the first template). */
  template: string;
}

export const DEFAULT_AI_DEFINES: AiDefines = {
  civilianFactoriesUntil: 1938,
  militaryWarSupport: toFixed(0.7),
  divisionsPerMilitaryFactory: toFixed(1.5),
  maxTraining: 3,
  template: 'infantry_division',
};

export function aiDefines(raw: Record<string, unknown>): AiDefines {
  const n = (key: string) => (typeof raw[key] === 'number' ? (raw[key] as number) : undefined);
  return {
    civilianFactoriesUntil:
      n('civilian_factories_until') ?? DEFAULT_AI_DEFINES.civilianFactoriesUntil,
    militaryWarSupport:
      n('military_war_support') !== undefined
        ? toFixed(n('military_war_support')!)
        : DEFAULT_AI_DEFINES.militaryWarSupport,
    divisionsPerMilitaryFactory:
      n('divisions_per_military_factory') !== undefined
        ? toFixed(n('divisions_per_military_factory')!)
        : DEFAULT_AI_DEFINES.divisionsPerMilitaryFactory,
    maxTraining: n('max_training') ?? DEFAULT_AI_DEFINES.maxTraining,
    template: typeof raw.template === 'string' ? raw.template : DEFAULT_AI_DEFINES.template,
  };
}

export const AI_ECONOMY_SYSTEMS: System[] = [{ id: 'ai-economy', everyHours: 24, run: aiEconomy }];

function run(state: GameState, world: World, command: Command): boolean {
  if (validateCommand(state, command, world) !== null) return false;
  applyCommand(state, command, world);
  return true;
}

function aiEconomy(state: GameState, world: World): void {
  if (world.stateCount === 0 || world.civilianFactory < 0) return;
  const n = state.countryTags.length;
  const owns = new Uint8Array(n);
  for (const o of state.provinces.owner) owns[o] = 1;
  for (let c = 1; c < n; c++) {
    if (!owns[c] || state.humans[c]) continue;
    aiEconomyFor(state, world, c, ALL_PARTS);
  }
}

export interface AutoParts {
  construction: boolean;
  production: boolean;
  training: boolean;
}

export const ALL_PARTS: AutoParts = { construction: true, production: true, training: true };

/**
 * One country's economic AI: the daily AI for AI countries, and the AutoAssign command that
 * lets a human hand parts of the economy to the same logic (UI rule R10).
 */
export function aiEconomyFor(state: GameState, world: World, c: number, parts: AutoParts): void {
  if (world.stateCount === 0 || world.civilianFactory < 0) return;
  const defs = world.aiDefines;
  const n = state.countryTags.length;
  const divisions = new Int32Array(n);
  for (let i = 0; i < state.divisions.count; i++) divisions[state.divisions.owner[i]!]!++;
  const year = currentYear(state);
  let template = world.templateIds.indexOf(defs.template);
  if (template < 0) template = 0;
  const tag = state.countryTags[c]!;
  const eco = state.economy[c]!;
  const ind = industry(state, world, c);
  let atWarNow = false;
  for (let e = 1; e < n && !atWarNow; e++) atWarNow = atWar(state, c, e);

  // 1. Construction: enough projects to use every free civilian factory.
  if (parts.construction) {
    const wantMilitary =
      atWarNow ||
      year >= defs.civilianFactoriesUntil ||
      effectiveWarSupport(state, world, c) >= defs.militaryWarSupport;
    const building =
      wantMilitary && world.militaryFactory >= 0 ? world.militaryFactory : world.civilianFactory;
    const projects = Math.ceil(
      ind.construction / Math.max(1, world.economy.maxFactoriesPerProject),
    );
    for (let tries = 0; eco.construction.length < projects && tries < 3; tries++) {
      const s = bestState(state, world, c, building);
      if (
        s < 0 ||
        !run(state, world, {
          type: 'QueueConstruction',
          country: tag,
          state: s,
          building: world.buildingIds[building]!,
        })
      )
        break;
    }
  }

  // 2. Production: put every unassigned military factory on a line, weighted by what the
  // AI's template needs (need × cost).
  if (parts.production) {
    let free = ind.military - eco.lines.reduce((sum, l) => sum + l.factories, 0);
    if (free > 0 && world.templateIds.length > 0) {
      const E = world.equipmentIds.length;
      const weights: number[] = [];
      for (let q = 0; q < E; q++)
        weights.push(
          world.templateEquipment[template * E + q]! * Math.max(1, world.equipmentCost[q]!),
        );
      const total = weights.reduce((a, b) => a + b, 0);
      while (free > 0 && total > 0) {
        // The equipment furthest below its share of factories gets the next one.
        const assigned = new Array<number>(E).fill(0);
        for (const l of eco.lines) assigned[l.equipment]! += l.factories;
        const all = assigned.reduce((a, b) => a + b, 0) + 1;
        let best = -1;
        let gap = -Infinity;
        for (let q = 0; q < E; q++) {
          if (weights[q] === 0) continue;
          const g = weights[q]! / total - assigned[q]! / all;
          if (g > gap) {
            gap = g;
            best = q;
          }
        }
        if (best < 0) break;
        const line = eco.lines.findIndex((l) => l.equipment === best);
        const ok = run(state, world, {
          type: 'SetProductionLine',
          country: tag,
          line,
          equipment: world.equipmentIds[best]!,
          factories: line >= 0 ? eco.lines[line]!.factories + 1 : 1,
        });
        if (!ok) break;
        free--;
      }
    }
  }

  // 3. Training: grow the army toward its target size while there is manpower.
  if (parts.training) {
    const target = Math.floor((ind.military * defs.divisionsPerMilitaryFactory) / 1000);
    const manpowerPerDivision = world.templates[template]?.manpower ?? 0;
    for (
      let k = 0;
      eco.training.length < defs.maxTraining &&
      divisions[c]! + eco.training.length < target &&
      eco.manpower >= manpowerPerDivision * (eco.training.length + 1) &&
      k < defs.maxTraining;
      k++
    ) {
      const province = deployProvince(state, world, c);
      if (province < 0) break;
      if (
        !run(state, world, {
          type: 'TrainDivision',
          country: tag,
          template: world.templateIds[template]!,
          province,
        })
      )
        break;
    }
  }
}

/** The fully held state with the most free building slots (ties: lowest index). */
function bestState(state: GameState, world: World, c: number, b: number): number {
  let best = -1;
  let bestFree = 0;
  for (let s = 0; s < world.stateCount; s++) {
    if (!isCoreHeld(state, world, s, c)) continue;
    let used = 0;
    for (let k = 0; k < world.buildingIds.length; k++)
      if (world.buildingShared[k]) used += buildingLevel(state, s, k);
    used += state.economy[c]!.construction.filter(
      (p) => p.state === s && world.buildingShared[p.building],
    ).length;
    const freeSlots = world.buildingShared[b] ? world.stateSlots[s]! - used : 1;
    if (freeSlots > bestFree) {
      best = s;
      bestFree = freeSlots;
    }
  }
  return best;
}

/** First province of the country's most populous fully held state, or -1. */
function deployProvince(state: GameState, world: World, c: number): number {
  let best = -1;
  let bestManpower = -1;
  for (let s = 0; s < world.stateCount; s++) {
    if (!isCoreHeld(state, world, s, c)) continue;
    if (world.stateManpower[s]! > bestManpower) {
      best = s;
      bestManpower = world.stateManpower[s]!;
    }
  }
  return best < 0 ? -1 : world.stateProvinceList[world.stateProvinceStart[best]!]!;
}
