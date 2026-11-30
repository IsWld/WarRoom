import type { GameState } from './state.ts';

/**
 * FNV-1a (32-bit) over every field of the game state, in a fixed order. Two states with the
 * same hash are, for practical purposes, identical. Used by the determinism harness and,
 * later, to detect desyncs in multiplayer.
 */
export function hashState(state: GameState): string {
  const h = new Fnv1a();
  h.int(state.version);
  h.int(state.tick);
  h.int(state.startDay);
  for (const word of state.rng) h.int(word);
  h.int(state.countryTags.length);
  for (const tag of state.countryTags) h.str(tag);
  h.int(state.provinces.count);
  h.array(state.provinces.owner);
  h.array(state.provinces.controller);
  const d = state.divisions;
  h.int(d.count);
  h.int(d.nextId);
  for (const a of [d.id, d.owner, d.template, d.location, d.strength, d.organization, d.progress]) {
    h.array(a.subarray(0, d.count));
  }
  for (let i = 0; i < d.count; i++) h.array(d.paths[i]!);
  h.array(state.wars);
  h.array(state.humans);
  h.int(state.stateCount);
  h.int(state.buildingCount);
  h.array(state.buildings);
  for (const e of state.economy) {
    h.int(e.manpower);
    h.array(e.stockpile);
    h.int(e.lines.length);
    for (const l of e.lines) h.array([l.equipment, l.factories, l.efficiency, l.progress]);
    h.int(e.construction.length);
    for (const c of e.construction) h.array([c.state, c.building, c.progress]);
    h.int(e.training.length);
    for (const t of e.training) h.array([t.template, t.province, t.daysLeft]);
  }
  for (const p of state.politics) {
    h.array([p.ideology, p.stability, p.warSupport, p.politicalPower, p.researchSlots]);
    h.int(p.flags.length);
    for (const f of p.flags) h.str(f);
    h.array(p.spirits);
    h.array(p.techs);
    for (const r of p.research) h.array(r ? [r.tech, r.progress] : [-1]);
    h.array(p.focus ? [p.focus.focus, p.focus.progress] : [-1]);
    h.array(p.completedFocuses);
    h.array(p.pendingEvents);
    h.array(p.firedEvents);
    h.array(p.decisionsTaken);
  }
  h.int(state.globalFlags.length);
  for (const f of state.globalFlags) h.str(f);
  const dip = state.diplomacy;
  h.int(dip.tension);
  h.int(dip.factions.length);
  for (const f of dip.factions) {
    h.str(f.name);
    h.int(f.leader);
    h.array(f.members);
  }
  h.array(dip.overlord);
  h.array(dip.guarantees.flat());
  h.int(dip.warGoals.length);
  for (const g of dip.warGoals) h.array([g.holder, g.target, g.kind === 'puppet' ? 1 : 0]);
  h.int(dip.justifying.length);
  for (const g of dip.justifying)
    h.array([g.holder, g.target, g.kind === 'puppet' ? 1 : 0, g.daysLeft]);
  h.array(dip.invites.flatMap((x) => [x.leader, x.target]));
  h.array(dip.capitulations);
  h.array(dip.civilWars.flat());
  return h.hex();
}

class Fnv1a {
  private h = 0x811c9dc5;

  byte(b: number): void {
    this.h ^= b & 0xff;
    this.h = Math.imul(this.h, 0x01000193);
  }

  /** Hashes a 32-bit integer (or a safe integer's low 32 bits plus high bits). */
  int(n: number): void {
    const lo = n >>> 0;
    const hi = Math.floor(n / 0x1_0000_0000) >>> 0;
    for (const word of [lo, hi]) {
      this.byte(word);
      this.byte(word >>> 8);
      this.byte(word >>> 16);
      this.byte(word >>> 24);
    }
  }

  str(s: string): void {
    this.int(s.length);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      this.byte(c);
      this.byte(c >>> 8);
    }
  }

  array(values: ArrayLike<number>): void {
    this.int(values.length);
    for (let i = 0; i < values.length; i++) this.int(values[i]!);
  }

  hex(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0');
  }
}
