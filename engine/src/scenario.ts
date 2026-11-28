/**
 * Creates a game state from merged content, the map model and a scenario setup.
 */
import { parseDay } from './calendar.ts';
import { toFixed } from './fixed.ts';
import type { CountryDef, SetupDef } from './content/schemas.ts';
import type { LoadedContent } from './content/types.ts';
import type { MapModel } from './map/model.ts';
import { applyCommands } from './sim.ts';
import { createState, setWar, type GameState } from './state.ts';
import type { World } from './world.ts';

export interface NewGameOptions {
  setupId: string;
  seed: number;
  /** Needed to place the setup's starting divisions; without it none are created. */
  world?: World;
}

export function createGameFromContent(
  content: LoadedContent,
  map: Pick<MapModel, 'provinceCount' | 'state' | 'stateIds'>,
  options: NewGameOptions,
): GameState {
  const setups = (content.collections.setups ?? []) as SetupDef[];
  const setup = setups.find((s) => s.id === options.setupId);
  if (!setup) throw new Error(`Unknown scenario setup "${options.setupId}"`);
  const countries = (content.collections.countries ?? []) as CountryDef[];

  // Province owner: the setup's owner of the province's state; water has no owner.
  const owners: (string | undefined)[] = new Array(map.provinceCount);
  const controllers: (string | undefined)[] = new Array(map.provinceCount);
  for (let i = 0; i < map.provinceCount; i++) {
    const s = map.state[i]!;
    if (s < 0) continue;
    const entry = setup.states[map.stateIds[s]!];
    if (!entry) throw new Error(`Setup "${setup.id}" has no owner for state "${map.stateIds[s]}"`);
    owners[i] = entry.owner;
    controllers[i] = entry.controller ?? entry.owner;
  }

  const world = options.world;
  const state = createState({
    seed: options.seed,
    startDay: parseDay(setup.start_date),
    countryTags: countries.map((c) => c.id),
    provinceCount: map.provinceCount,
    owners,
    stateCount: world?.stateCount ?? 0,
    buildingCount: world?.buildingIds.length ?? 0,
  });
  for (let i = 0; i < map.provinceCount; i++) {
    const tag = controllers[i];
    if (tag !== undefined) state.provinces.controller[i] = state.countryTags.indexOf(tag);
  }

  if (world) {
    // Starting buildings.
    world.stateIds.forEach((stateId, si) => {
      for (const [buildingId, level] of Object.entries(setup.states[stateId]?.buildings ?? {})) {
        const b = world.buildingIds.indexOf(buildingId);
        if (b < 0)
          throw new Error(`Setup "${setup.id}": unknown building "${buildingId}" in ${stateId}`);
        state.buildings[si * state.buildingCount + b] = Math.min(level, world.buildingMax[b]!);
      }
    });
    // Starting economies.
    for (const [tag, eco] of Object.entries(setup.countries ?? {})) {
      const c = state.countryTags.indexOf(tag);
      if (c < 0) throw new Error(`Setup "${setup.id}": unknown country "${tag}"`);
      const target = state.economy[c]!;
      target.manpower = eco.manpower;
      for (const [equipmentId, amount] of Object.entries(eco.stockpile)) {
        const q = world.equipmentIds.indexOf(equipmentId);
        if (q < 0) throw new Error(`Setup "${setup.id}": unknown equipment "${equipmentId}"`);
        target.stockpile[q] = amount;
      }
      const pol = state.politics[c]!;
      if (eco.ideology !== undefined) {
        const i = world.ideologyIds.indexOf(eco.ideology);
        if (i < 0) throw new Error(`Setup "${setup.id}": unknown ideology "${eco.ideology}"`);
        pol.ideology = i;
      }
      if (eco.stability !== undefined) pol.stability = Math.round(eco.stability * 1000);
      if (eco.war_support !== undefined) pol.warSupport = Math.round(eco.war_support * 1000);
      if (eco.political_power !== undefined)
        pol.politicalPower = Math.round(eco.political_power * 1000);
      for (const id of eco.spirits) {
        const sp = world.spiritIds.indexOf(id);
        if (sp < 0) throw new Error(`Setup "${setup.id}": unknown national spirit "${id}"`);
        pol.spirits.push(sp);
      }
      for (const id of eco.techs) {
        const t = world.techIds.indexOf(id);
        if (t < 0) throw new Error(`Setup "${setup.id}": unknown technology "${id}"`);
        if (!pol.techs.includes(t)) pol.techs.push(t);
      }
      pol.techs.sort((a, b) => a - b);
      if (eco.research_slots !== undefined) {
        pol.researchSlots = eco.research_slots;
        pol.research = new Array(eco.research_slots).fill(null);
      }
      for (const line of eco.production) {
        const q = world.equipmentIds.indexOf(line.equipment);
        if (q < 0) throw new Error(`Setup "${setup.id}": unknown equipment "${line.equipment}"`);
        target.lines.push({
          equipment: q,
          factories: line.factories,
          efficiency: world.economy.efficiencyCap,
          progress: 0,
        });
      }
    }
  }

  // Diplomacy: factions (first member leads), guarantees, subjects, war goals, wars.
  const dip = setup.diplomacy;
  if (dip) {
    const c = (t: string) => {
      const i = state.countryTags.indexOf(t);
      if (i <= 0) throw new Error(`Setup "${setup.id}": unknown country "${t}" in diplomacy`);
      return i;
    };
    state.diplomacy.tension = toFixed(dip.tension);
    for (const f of dip.factions) {
      const members = f.members.map(c);
      state.diplomacy.factions.push({ name: f.name, leader: members[0]!, members });
    }
    for (const [g, t] of dip.guarantees) state.diplomacy.guarantees.push([c(g), c(t)]);
    for (const [sub, lord] of Object.entries(dip.subjects))
      state.diplomacy.overlord[c(sub)] = c(lord);
    for (const g of dip.war_goals)
      state.diplomacy.warGoals.push({ holder: c(g.holder), target: c(g.target), kind: g.type });
    for (const [a, b] of dip.wars) setWar(state, c(a), c(b), true);
  }

  // Starting armies.
  if (world) {
    for (const div of setup.divisions ?? []) {
      const province = world.indexById.get(div.province);
      if (province === undefined)
        throw new Error(`Setup "${setup.id}": no province with id ${div.province}`);
      for (let k = 0; k < (div.count ?? 1); k++) {
        const rejected = applyCommands(
          state,
          [{ type: 'SpawnDivision', country: div.owner, template: div.template, province }],
          world,
        );
        if (rejected.length > 0) throw new Error(`Setup "${setup.id}": ${rejected[0]!.reason}`);
      }
    }
  }
  return state;
}
