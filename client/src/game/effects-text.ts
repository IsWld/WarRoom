/**
 * Plain-language descriptions of script effects and modifiers for tooltips and the focus
 * detail pane (UI rules R8, R13: the game explains its own numbers).
 */

export interface Names {
  spirit(id: string): string;
  tech(id: string): string;
  ideology(id: string): string;
  equipment(id: string): string;
  building(id: string): string;
  template(id: string): string;
  state(id: string): string;
  country(tag: string): string;
  event(id: string): string;
  /** Modifiers of a national spirit, for "Spirit: X (+10% production)". */
  spiritModifiers(id: string): Record<string, number>;
}

const MODIFIER_LABELS: Record<string, string> = {
  production_output: 'factory output',
  construction_speed: 'construction speed',
  consumer_goods: 'factories on consumer goods',
  recruitable_population: 'recruitable population',
  research_speed: 'research speed',
  political_power_gain: 'political power gain',
  stability: 'stability',
  war_support: 'war support',
  division_attack: 'division attack',
  division_defense: 'division defence',
  division_speed: 'division speed',
};

const signed = (x: number, unit = '%') => {
  const v = unit === '%' ? Math.round(x * 100) : Math.round(x);
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toLocaleString('en')}${unit === '%' ? '%' : ''}`;
};

export function describeModifiers(mods: Record<string, number>): string {
  return Object.entries(mods)
    .map(([k, v]) => `${signed(v)} ${MODIFIER_LABELS[k] ?? k.replace(/_/g, ' ')}`)
    .join(', ');
}

const isTag = (k: string) => /^[A-Z][A-Z0-9]{2}$/.test(k);

/** One line per visible effect. Flags and other bookkeeping are left out. */
export function describeEffects(effects: unknown, n: Names): string[] {
  if (!effects) return [];
  const blocks = (Array.isArray(effects) ? effects : [effects]) as Record<string, unknown>[];
  const out: string[] = [];
  const who = (t: unknown) => (t === 'ROOT' ? 'us' : n.country(String(t)));
  for (const block of blocks) {
    for (const [key, value] of Object.entries(block ?? {})) {
      const v = value as Record<string, unknown>;
      switch (key) {
        case 'add_stability':
          out.push(`${signed(Number(value))} stability`);
          break;
        case 'add_war_support':
          out.push(`${signed(Number(value))} war support`);
          break;
        case 'add_political_power':
          out.push(`${signed(Number(value), '')} political power`);
          break;
        case 'add_manpower':
          out.push(`${signed(Number(value), '')} manpower`);
          break;
        case 'add_spirit': {
          const mods = describeModifiers(n.spiritModifiers(String(value)));
          out.push(`New spirit: ${n.spirit(String(value))}${mods ? ` (${mods})` : ''}`);
          break;
        }
        case 'remove_spirit':
          out.push(`Ends spirit: ${n.spirit(String(value))}`);
          break;
        case 'add_tech':
          out.push(`Technology: ${n.tech(String(value))}`);
          break;
        case 'add_research_slot':
          out.push(`${signed(Number(value), '')} research slot`);
          break;
        case 'set_ideology':
          out.push(`Government becomes ${n.ideology(String(value))}`);
          break;
        case 'add_equipment':
          for (const [id, amount] of Object.entries(v))
            out.push(`${signed(Number(amount), '')} ${n.equipment(id)}`);
          break;
        case 'add_building':
          out.push(
            `${signed(Number(v.levels ?? 1), '')} ${n.building(String(v.building))} in ${n.state(String(v.state))}`,
          );
          break;
        case 'add_divisions':
          out.push(
            `${String(v.count)} × ${n.template(String(v.template))} appear in ${n.state(String(v.state))}`,
          );
          break;
        case 'transfer_state':
          out.push(`${n.state(String(v.state))} goes to ${who(v.to)}`);
          break;
        case 'annex_country':
          out.push(`Annex ${who(value)}`);
          break;
        case 'declare_war_on':
          out.push(`War with ${who(value)}`);
          break;
        case 'white_peace':
          out.push(`Peace with ${who(value)}`);
          break;
        case 'create_war_goal':
          out.push(`War goal (${String(v.type)}) on ${who(v.target)}`);
          break;
        case 'create_faction':
          out.push(`Found the faction "${String(value)}"`);
          break;
        case 'join_faction_of':
          out.push(`Join the faction of ${who(value)}`);
          break;
        case 'add_to_faction':
          out.push(`${who(value)} joins our faction`);
          break;
        case 'leave_faction':
          out.push('Leave our faction');
          break;
        case 'puppet':
          out.push(`${who(value)} becomes our puppet`);
          break;
        case 'release_subject':
          out.push(`Release ${who(value)}`);
          break;
        case 'give_guarantee':
          out.push(`Guarantee ${who(value)}`);
          break;
        case 'add_tension':
          out.push(`${signed(Number(value))} world tension`);
          break;
        case 'start_civil_war': {
          const states = Array.isArray(v.states) ? v.states.length : 0;
          out.push(`Civil war: ${who(v.tag)} rises in ${states} states`);
          break;
        }
        case 'country_event':
          out.push(`Event: ${n.event(String(value))}`);
          break;
        case 'fire_event_for':
          out.push(`Event for ${who(v.country)}: ${n.event(String(v.event))}`);
          break;
        case 'if': {
          const then = describeEffects(v.then, n);
          const other = describeEffects(v.else, n);
          if (then.length) out.push(`If conditions hold: ${then.join('; ')}`);
          if (other.length) out.push(`Otherwise: ${other.join('; ')}`);
          break;
        }
        default:
          if (isTag(key)) {
            const inner = describeEffects(value, n);
            if (inner.length) out.push(`${n.country(key)}: ${inner.join('; ')}`);
          }
      }
    }
  }
  return out;
}

/** The earliest date in an `available` trigger, if it has one (for "Not before …"). */
export function availableFrom(trigger: unknown): string | null {
  if (!trigger || typeof trigger !== 'object') return null;
  const t = trigger as Record<string, unknown>;
  return typeof t.date_after === 'string' ? t.date_after : null;
}
