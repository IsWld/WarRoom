/**
 * Diplomacy and war goals (Phase 6). See docs/design/diplomacy.md.
 *
 * Factions, guarantees, puppets (subjects), justified war goals, world tension, calls to arms
 * and capitulation with a simple peace settlement. All data is plain JSON in `state.diplomacy`.
 */
import { removeDivisions } from './divisions.ts';
import { FIXED_ONE, fixedMul, toFixed, type Fixed } from './fixed.ts';
import type { System } from './sim.ts';
import { atWar, NO_COUNTRY, setWar, type GameState } from './state.ts';
import type { World } from './world.ts';

export type WarGoalKind = 'conquest' | 'puppet';
export const WAR_GOAL_KINDS: readonly WarGoalKind[] = ['conquest', 'puppet'];

export interface Faction {
  name: string;
  leader: number;
  /** Member country indices in join order; the leader is always first. */
  members: number[];
}

export interface WarGoal {
  holder: number;
  target: number;
  kind: WarGoalKind;
}

export interface Diplomacy {
  /** World tension, fixed-point 0–1. */
  tension: Fixed;
  factions: Faction[];
  /** Per country index: the overlord's index, or 0 for independent countries. */
  overlord: number[];
  /** [guarantor, target] pairs. */
  guarantees: [number, number][];
  warGoals: WarGoal[];
  justifying: (WarGoal & { daysLeft: number })[];
  /** Pending faction invitations to human players: faction leader → invited country. */
  invites: { leader: number; target: number }[];
  /** Countries that have capitulated at least once, in order. */
  capitulations: number[];
  /** [government, rebels] pairs of running civil wars; the loser is annexed. */
  civilWars: [number, number][];
}

export function emptyDiplomacy(countryCount: number): Diplomacy {
  return {
    tension: 0,
    factions: [],
    overlord: new Array<number>(countryCount).fill(0),
    guarantees: [],
    warGoals: [],
    justifying: [],
    invites: [],
    capitulations: [],
    civilWars: [],
  };
}

export function cloneDiplomacy(d: Diplomacy): Diplomacy {
  return {
    tension: d.tension,
    factions: d.factions.map((f) => ({ ...f, members: [...f.members] })),
    overlord: [...d.overlord],
    guarantees: d.guarantees.map(([a, b]) => [a, b]),
    warGoals: d.warGoals.map((g) => ({ ...g })),
    justifying: d.justifying.map((g) => ({ ...g })),
    invites: d.invites.map((i) => ({ ...i })),
    capitulations: [...d.capitulations],
    civilWars: (d.civilWars ?? []).map(([a, b]) => [a, b]),
  };
}

export interface DiplomacyDefines {
  justifyDays: number;
  justifyCost: Fixed;
  guaranteeCost: Fixed;
  /** A country capitulates when enemies control this share of its land provinces. */
  capitulationShare: Fixed;
  tensionJustify: Fixed;
  tensionDeclare: Fixed;
  tensionAnnex: Fixed;
  tensionDecay: Fixed;
  /** AI countries declare war on a war-goal target when their army is this much larger. */
  aiDeclareRatio: Fixed;
}

export const DEFAULT_DIPLOMACY_DEFINES: DiplomacyDefines = {
  justifyDays: 30,
  justifyCost: toFixed(50),
  guaranteeCost: toFixed(25),
  capitulationShare: toFixed(0.8),
  tensionJustify: toFixed(0.02),
  tensionDeclare: toFixed(0.05),
  tensionAnnex: toFixed(0.05),
  tensionDecay: toFixed(0.0005),
  aiDeclareRatio: toFixed(1),
};

const DEFINE_KEYS: Record<keyof DiplomacyDefines, string> = {
  justifyDays: 'justify_days',
  justifyCost: 'justify_cost',
  guaranteeCost: 'guarantee_cost',
  capitulationShare: 'capitulation_share',
  tensionJustify: 'tension_justify',
  tensionDeclare: 'tension_declare',
  tensionAnnex: 'tension_annex',
  tensionDecay: 'tension_decay',
  aiDeclareRatio: 'ai_declare_ratio',
};

export function diplomacyDefines(raw: Record<string, number>): DiplomacyDefines {
  const out = { ...DEFAULT_DIPLOMACY_DEFINES };
  for (const key of Object.keys(DEFINE_KEYS) as (keyof DiplomacyDefines)[]) {
    const v = raw[DEFINE_KEYS[key]];
    if (typeof v !== 'number') continue;
    out[key] = key === 'justifyDays' ? Math.round(v) : toFixed(v);
  }
  return out;
}

// ---------------------------------------------------------------- queries

export function factionOf(state: GameState, c: number): Faction | undefined {
  return state.diplomacy.factions.find((f) => f.members.includes(c));
}

export function sameFaction(state: GameState, a: number, b: number): boolean {
  const f = factionOf(state, a);
  return f !== undefined && f.members.includes(b);
}

export function overlordOf(state: GameState, c: number): number {
  return state.diplomacy.overlord[c] ?? NO_COUNTRY;
}

export function subjectsOf(state: GameState, c: number): number[] {
  const out: number[] = [];
  state.diplomacy.overlord.forEach((o, i) => {
    if (o === c) out.push(i);
  });
  return out;
}

/** Allies that fight alongside `c`: faction members, overlord and subjects. */
export function alliesOf(state: GameState, c: number): number[] {
  const set = new Set<number>([c]);
  const add = (x: number) => {
    if (x > NO_COUNTRY && isAlive(state, x)) set.add(x);
  };
  const lord = overlordOf(state, c);
  const top = lord > NO_COUNTRY ? lord : c;
  add(top);
  for (const m of factionOf(state, top)?.members ?? []) add(m);
  for (const x of [...set]) for (const s of subjectsOf(state, x)) add(s);
  set.delete(c);
  return [...set].sort((a, b) => a - b);
}

export function hasWarGoal(state: GameState, holder: number, target: number): boolean {
  return state.diplomacy.warGoals.some((g) => g.holder === holder && g.target === target);
}

export function isAlive(state: GameState, c: number): boolean {
  return state.provinces.owner.includes(c);
}

function landProvinceCount(state: GameState, world: World, c: number): number {
  let n = 0;
  const { owner } = state.provinces;
  for (let i = 0; i < owner.length; i++) if (owner[i] === c && isLand(world, i)) n++;
  return n;
}

function isLand(world: World, province: number): boolean {
  // Tests and headless setups may have no map: treat every province as land.
  return world.isLand.length === 0 || world.isLand[province] === 1;
}

// ---------------------------------------------------------------- validation (commands)

export function canJustify(
  state: GameState,
  world: World,
  holder: number,
  target: number,
  kind: string,
): string | null {
  if (!WAR_GOAL_KINDS.includes(kind as WarGoalKind)) return `Unknown war goal "${kind}"`;
  if (!isAlive(state, target)) return 'Target does not exist';
  if (atWar(state, holder, target)) return 'Already at war';
  if (sameFaction(state, holder, target)) return 'Cannot justify against an ally';
  if (overlordOf(state, holder) > NO_COUNTRY) return 'Subjects cannot justify war goals';
  if (overlordOf(state, target) === holder) return 'Target is your subject';
  const d = state.diplomacy;
  if (d.warGoals.some((g) => g.holder === holder && g.target === target))
    return 'Already have a war goal';
  if (d.justifying.some((g) => g.holder === holder)) return 'Already justifying a war goal';
  const ideology = world.ideologies[state.politics[holder]!.ideology];
  const needed = toFixed(ideology?.justify_tension ?? 0);
  if (d.tension < needed) return 'World tension is too low';
  if (state.politics[holder]!.politicalPower < world.diplomacyDefines.justifyCost)
    return 'Not enough political power';
  return null;
}

export function canDeclareWar(state: GameState, a: number, b: number): string | null {
  if (atWar(state, a, b)) return 'Already at war';
  if (sameFaction(state, a, b)) return 'Cannot declare war on an ally';
  if (overlordOf(state, a) > NO_COUNTRY) return 'Subjects cannot declare war';
  if (overlordOf(state, b) === a || overlordOf(state, a) === b)
    return 'Cannot declare war on your overlord or subject';
  if (!hasWarGoal(state, a, b)) return 'No war goal against the target';
  return null;
}

export function canCreateFaction(state: GameState, c: number): string | null {
  if (factionOf(state, c)) return 'Already in a faction';
  if (overlordOf(state, c) > NO_COUNTRY) return 'Subjects cannot lead factions';
  return null;
}

export function canInvite(state: GameState, leader: number, target: number): string | null {
  const f = factionOf(state, leader);
  if (!f || f.leader !== leader) return 'Only a faction leader can invite';
  if (!isAlive(state, target)) return 'Target does not exist';
  if (factionOf(state, target)) return 'Target is already in a faction';
  if (overlordOf(state, target) > NO_COUNTRY) return 'Target is a subject';
  for (const m of f.members) if (atWar(state, m, target)) return 'Target is at war with a member';
  if (state.diplomacy.invites.some((i) => i.leader === leader && i.target === target))
    return 'Already invited';
  return null;
}

// ---------------------------------------------------------------- actions

export function addTension(state: GameState, amount: Fixed): void {
  const t = state.diplomacy.tension + amount;
  state.diplomacy.tension = Math.max(0, Math.min(FIXED_ONE, t));
}

export function startJustification(
  state: GameState,
  world: World,
  holder: number,
  target: number,
  kind: WarGoalKind,
): void {
  state.politics[holder]!.politicalPower -= world.diplomacyDefines.justifyCost;
  state.diplomacy.justifying.push({
    holder,
    target,
    kind,
    daysLeft: world.diplomacyDefines.justifyDays,
  });
}

export function addWarGoal(
  state: GameState,
  world: World,
  holder: number,
  target: number,
  kind: WarGoalKind,
): void {
  if (holder === target || hasWarGoal(state, holder, target)) return;
  state.diplomacy.warGoals.push({ holder, target, kind });
  addTension(state, world.diplomacyDefines.tensionJustify);
}

/**
 * Starts a war between `attacker` and `defender` and calls both sides' allies: faction
 * members, overlords and subjects join their side; guarantors of the defender join it.
 */
export function declareWar(
  state: GameState,
  world: World,
  attacker: number,
  defender: number,
): void {
  const sideA = new Set([attacker, ...alliesOf(state, attacker)]);
  const sideB = new Set([defender, ...alliesOf(state, defender)]);
  for (const [g, t] of state.diplomacy.guarantees) {
    if (sideB.has(t) && !sideA.has(g) && isAlive(state, g)) {
      sideB.add(g);
      for (const a of alliesOf(state, g)) if (!sideA.has(a)) sideB.add(a);
    }
  }
  for (const x of sideA) sideB.delete(x);
  const a = [...sideA].sort((p, q) => p - q);
  const b = [...sideB].sort((p, q) => p - q);
  for (const x of a) for (const y of b) setWar(state, x, y, true);
  addTension(state, world.diplomacyDefines.tensionDeclare);
}

export function createFaction(state: GameState, leader: number, name: string): void {
  state.diplomacy.factions.push({ name, leader, members: [leader] });
}

export function joinFaction(state: GameState, leader: number, member: number): void {
  const f = factionOf(state, leader);
  if (!f || f.members.includes(member) || factionOf(state, member)) return;
  f.members.push(member);
  state.diplomacy.invites = state.diplomacy.invites.filter((i) => i.target !== member);
  // A new member joins the faction's wars.
  for (let e = 1; e < state.countryTags.length; e++) {
    if (f.members.some((m) => m !== member && atWar(state, m, e)) && !f.members.includes(e))
      setWar(state, member, e, true);
  }
}

export function leaveFaction(state: GameState, c: number): void {
  const d = state.diplomacy;
  const f = factionOf(state, c);
  if (!f) return;
  f.members = f.members.filter((m) => m !== c);
  if (f.members.length === 0) d.factions = d.factions.filter((x) => x !== f);
  else if (f.leader === c) f.leader = f.members[0]!;
  d.invites = d.invites.filter((i) => i.leader !== c);
}

/** Invitation: AI countries answer at once; human players get a pending invite. */
export function invite(state: GameState, leader: number, target: number): void {
  if (state.humans[target] === 1) {
    state.diplomacy.invites.push({ leader, target });
    return;
  }
  if (aiAcceptsInvite(state, leader, target)) joinFaction(state, leader, target);
}

export function aiAcceptsInvite(state: GameState, leader: number, target: number): boolean {
  return state.politics[leader]!.ideology === state.politics[target]!.ideology;
}

export function guarantee(state: GameState, world: World, g: number, t: number): void {
  if (state.diplomacy.guarantees.some(([a, b]) => a === g && b === t)) return;
  state.politics[g]!.politicalPower -= world.diplomacyDefines.guaranteeCost;
  state.diplomacy.guarantees.push([g, t]);
}

/** Makes `subject` a puppet of `lord`: it leaves its faction and takes the overlord's side. */
export function makePuppet(state: GameState, lord: number, subject: number): void {
  if (lord === subject) return;
  leaveFaction(state, subject);
  state.diplomacy.overlord[subject] = lord;
  for (const s of subjectsOf(state, subject)) state.diplomacy.overlord[s] = lord;
  state.diplomacy.guarantees = state.diplomacy.guarantees.filter(
    ([a, b]) => a !== subject && b !== subject,
  );
  for (let e = 1; e < state.countryTags.length; e++) {
    setWar(state, subject, e, atWar(state, lord, e));
  }
  setWar(state, subject, lord, false);
}

/** Transfers everything `target` owns to `taker` and removes `target` from the game. */
export function annexCountry(state: GameState, world: World, taker: number, target: number): void {
  const { owner, controller } = state.provinces;
  for (let i = 0; i < owner.length; i++) {
    if (owner[i] === target) owner[i] = taker;
    if (controller[i] === target) controller[i] = taker;
  }
  const div = state.divisions;
  for (let i = 0; i < div.count; i++) if (div.owner[i] === target) div.owner[i] = taker;
  removeCountry(state, target);
  addTension(state, world.diplomacyDefines.tensionAnnex);
}

/** Clears every diplomatic tie of a country that no longer owns land. */
function removeCountry(state: GameState, c: number): void {
  const d = state.diplomacy;
  leaveFaction(state, c);
  d.overlord[c] = NO_COUNTRY;
  d.overlord = d.overlord.map((o) => (o === c ? NO_COUNTRY : o));
  d.guarantees = d.guarantees.filter(([a, b]) => a !== c && b !== c);
  d.warGoals = d.warGoals.filter((g) => g.holder !== c && g.target !== c);
  d.justifying = d.justifying.filter((g) => g.holder !== c && g.target !== c);
  d.invites = d.invites.filter((i) => i.leader !== c && i.target !== c);
  d.civilWars = d.civilWars.filter(([a, b]) => a !== c && b !== c);
  for (let e = 0; e < state.countryTags.length; e++) setWar(state, c, e, false);
}

// ---------------------------------------------------------------- civil war

/**
 * Splits `c`: the given provinces (only those `c` owns) and the divisions standing in them go
 * to `rebel`, a country that owns no land yet. The rebels share `c`'s technology and take a
 * share of its manpower and stockpile in proportion to the land they take. The two sides are
 * at war, each with a conquest goal on the other, and the loser is annexed (see capitulate).
 * Foreign allies stay out; content brings them in through events.
 */
export function startCivilWar(
  state: GameState,
  world: World,
  c: number,
  rebel: number,
  provinces: readonly number[],
): boolean {
  if (rebel === c || isAlive(state, rebel) || !isAlive(state, c)) return false;
  const { owner, controller } = state.provinces;
  const taken = new Set(provinces.filter((p) => owner[p] === c));
  if (taken.size === 0) return false;
  let total = 0;
  for (let i = 0; i < owner.length; i++) if (owner[i] === c) total++;
  if (taken.size >= total) return false; // the government must keep something
  removeCountry(state, rebel);
  for (const p of taken) {
    owner[p] = rebel;
    if (controller[p] === c) controller[p] = rebel;
  }
  const div = state.divisions;
  for (let i = 0; i < div.count; i++)
    if (div.owner[i] === c && taken.has(div.location[i]!)) div.owner[i] = rebel;

  const from = state.politics[c]!;
  const to = state.politics[rebel]!;
  to.techs = [...from.techs];
  to.researchSlots = from.researchSlots;
  to.research = new Array(from.researchSlots).fill(null);
  to.stability = from.stability;
  to.warSupport = from.warSupport;
  const eco = state.economy[c]!;
  const reb = state.economy[rebel]!;
  const share = (x: number) => Math.floor((x * taken.size) / total);
  const men = share(eco.manpower);
  eco.manpower -= men;
  reb.manpower += men;
  for (let q = 0; q < eco.stockpile.length; q++) {
    const n = share(eco.stockpile[q] ?? 0);
    eco.stockpile[q] = (eco.stockpile[q] ?? 0) - n;
    reb.stockpile[q] = (reb.stockpile[q] ?? 0) + n;
  }

  const d = state.diplomacy;
  d.civilWars.push([c, rebel]);
  d.warGoals.push({ holder: c, target: rebel, kind: 'conquest' });
  d.warGoals.push({ holder: rebel, target: c, kind: 'conquest' });
  setWar(state, c, rebel, true);
  addTension(state, world.diplomacyDefines.tensionDeclare);
  return true;
}

// ---------------------------------------------------------------- capitulation

/** Share (fixed-point) of `c`'s land provinces controlled by countries at war with it. */
export function occupiedShare(state: GameState, world: World, c: number): Fixed {
  const { owner, controller } = state.provinces;
  let total = 0;
  let lost = 0;
  for (let i = 0; i < owner.length; i++) {
    if (owner[i] !== c || !isLand(world, i)) continue;
    total++;
    if (controller[i] !== c && atWar(state, c, controller[i]!)) lost++;
  }
  return total === 0 ? 0 : Math.floor((lost * FIXED_ONE) / total);
}

/**
 * Peace settlement when `c` capitulates. The enemy with a war goal on `c` that controls the
 * most of its land decides the outcome:
 * - puppet goal: `c` becomes its subject and gets its land back;
 * - conquest goal (or several): every enemy holding a conquest goal on `c` keeps the
 *   provinces it controls; the rest returns to `c`. If nothing is left, `c` is annexed.
 * With no war goals at all, `c` simply makes peace and gets its land back.
 */
export function capitulate(state: GameState, world: World, c: number): void {
  const d = state.diplomacy;
  const { owner, controller } = state.provinces;
  const enemies: number[] = [];
  for (let e = 1; e < state.countryTags.length; e++) if (atWar(state, c, e)) enemies.push(e);
  const held = new Map<number, number>();
  for (let i = 0; i < owner.length; i++) {
    if (owner[i] === c && controller[i] !== c)
      held.set(controller[i]!, (held.get(controller[i]!) ?? 0) + 1);
  }
  const goals = d.warGoals.filter((g) => g.target === c && enemies.includes(g.holder));
  let lead: WarGoal | undefined;
  for (const g of goals) {
    if (!lead || (held.get(g.holder) ?? 0) > (held.get(lead.holder) ?? 0)) lead = g;
  }
  d.capitulations.push(c);

  // A civil war ends with the winner taking the whole country.
  const civil = d.civilWars.find(([a, b]) => (a === c || b === c) && atWar(state, a, b));
  if (civil) {
    annexCountry(state, world, civil[0] === c ? civil[1] : civil[0], c);
    return;
  }

  const conquerors = new Set(
    lead?.kind === 'conquest'
      ? goals.filter((g) => g.kind === 'conquest').map((g) => g.holder)
      : [],
  );
  for (let i = 0; i < owner.length; i++) {
    if (owner[i] !== c || controller[i] === c) continue;
    if (conquerors.has(controller[i]!)) owner[i] = controller[i]!;
    else controller[i] = c;
  }
  // Provinces `c` occupied from its enemies go back to their owners.
  for (let i = 0; i < owner.length; i++) {
    if (controller[i] === c && owner[i] !== c && enemies.includes(owner[i]!))
      controller[i] = owner[i]!;
  }
  d.warGoals = d.warGoals.filter((g) => g.target !== c && g.holder !== c);

  if (!isAlive(state, c)) {
    removeDivisions(state.divisions, (i) => state.divisions.owner[i] === c);
    removeCountry(state, c);
    addTension(state, world.diplomacyDefines.tensionAnnex);
    return;
  }
  for (const e of enemies) setWar(state, c, e, false);
  // Its subjects make peace too.
  for (const s of subjectsOf(state, c)) for (const e of enemies) setWar(state, s, e, false);
  if (lead?.kind === 'puppet') makePuppet(state, lead.holder, c);
  else leaveFaction(state, c);
}

// ---------------------------------------------------------------- daily system

export const DIPLOMACY_SYSTEMS: System[] = [
  { id: 'diplomacy', everyHours: 24, run: dailyDiplomacy },
];

function dailyDiplomacy(state: GameState, world: World): void {
  const d = state.diplomacy;
  const defs = world.diplomacyDefines;

  // Justifications.
  const done = d.justifying.filter((j) => j.daysLeft <= 1);
  for (const j of d.justifying) j.daysLeft -= 1;
  d.justifying = d.justifying.filter((j) => j.daysLeft > 0);
  for (const j of done) {
    if (isAlive(state, j.target)) addWarGoal(state, world, j.holder, j.target, j.kind);
  }

  // Capitulation, in country order.
  for (let c = 1; c < state.countryTags.length; c++) {
    if (!isAlive(state, c)) continue;
    let enemies = false;
    for (let e = 1; e < state.countryTags.length && !enemies; e++) enemies = atWar(state, c, e);
    if (!enemies || landProvinceCount(state, world, c) === 0) continue;
    if (occupiedShare(state, world, c) >= defs.capitulationShare) capitulate(state, world, c);
  }

  // AI: declare war on targets of finished war goals when strong enough.
  for (const g of [...d.warGoals]) {
    const a = g.holder;
    if (state.humans[a] === 1 || atWar(state, a, g.target)) continue;
    if (canDeclareWar(state, a, g.target) !== null) continue;
    const mine = armySize(state, [a, ...alliesOf(state, a)]);
    const theirs = armySize(state, [
      g.target,
      ...alliesOf(state, g.target),
      ...guarantorsOf(state, g.target),
    ]);
    if (mine * FIXED_ONE >= fixedMul(defs.aiDeclareRatio, theirs * FIXED_ONE) && mine > 0)
      declareWar(state, world, a, g.target);
  }

  // Tension decays slowly while the world is at peace.
  let anyWar = false;
  for (let i = 0; i < state.wars.length && !anyWar; i++) anyWar = state.wars[i] === 1;
  if (!anyWar) addTension(state, -defs.tensionDecay);
}

function guarantorsOf(state: GameState, c: number): number[] {
  return state.diplomacy.guarantees.filter(([, t]) => t === c).map(([g]) => g);
}

function armySize(state: GameState, countries: number[]): number {
  const set = new Set(countries);
  let n = 0;
  const div = state.divisions;
  for (let i = 0; i < div.count; i++) if (set.has(div.owner[i]!)) n++;
  return n;
}
