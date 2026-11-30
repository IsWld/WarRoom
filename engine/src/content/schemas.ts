/**
 * Zod schemas for every content collection. These are the single source of truth for what a
 * mod may contain; later they will also generate the modding reference automatically.
 *
 * To add a collection: define its schema here and register it in CORE_SCHEMAS.
 */
import { z } from 'zod';
import { parseDay } from '../calendar.ts';
import type { ContentSchemas, Validator } from './types.ts';

const tag = z.string().regex(/^[A-Z]{3}$/, 'must be three capital letters, e.g. "GER"');
const colorChannel = z.number().int().min(0).max(255);
const isoDay = z.string().refine((s) => {
  try {
    parseDay(s);
    return true;
  } catch {
    return false;
  }
}, 'must be a real date written YYYY-MM-DD');

export const countrySchema = z
  .object({
    id: tag,
    name: z.string().min(1),
    /** Map color as [red, green, blue], each 0–255. */
    color: z.tuple([colorChannel, colorChannel, colorChannel]),
    /** Optional adjective for UI text, e.g. "German". */
    adjective: z.string().min(1).optional(),
  })
  .strict();

const slug = z.string().regex(/^[a-z0-9_]+$/, 'must be a lowercase slug: a-z, 0-9 and _');
const rgb = z.tuple([colorChannel, colorChannel, colorChannel]);
const ratio = z.number().min(0).max(1);
const positiveIntString = z.string().regex(/^[1-9][0-9]*$/, 'must be a positive whole number');

/** One row of map/provinces.csv. CSV values arrive as strings and are converted here. */
export const provinceSchema = z
  .object({
    id: positiveIntString,
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'must be a color written #rrggbb')
      .transform((hex): [number, number, number] => [
        parseInt(hex.slice(1, 3), 16),
        parseInt(hex.slice(3, 5), 16),
        parseInt(hex.slice(5, 7), 16),
      ]),
    kind: z.enum(['land', 'sea', 'lake']),
    terrain: slug,
    state: z
      .string()
      .optional()
      .transform((v) => (v === undefined || v === '' ? undefined : v))
      .pipe(slug.optional()),
  })
  .strict();

export const stateSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    provinces: z.array(z.number().int().positive()).min(1),
    manpower: z.number().int().nonnegative().optional(),
    /** Slots shared by civilian factories, military factories and dockyards. */
    building_slots: z.number().int().nonnegative().default(0),
    /** Resources produced per day, e.g. { steel: 12, oil: 4 }. */
    resources: z.record(slug, z.number().nonnegative()).default({}),
    /** Province id → victory points. */
    victory_points: z
      .record(z.string().regex(/^[1-9][0-9]*$/), z.number().int().positive())
      .optional(),
  })
  .strict();

export const terrainSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    color: rgb,
    movement_cost: z.number().positive(),
    /** Multiplies attackers' attacks into this terrain (1 = no effect). */
    attack_modifier: z.number().positive().default(1),
    water: z.boolean(),
  })
  .strict();

const nonNegative = z.number().nonnegative();

/** A battalion type; divisions are built from these. See docs/design/land-warfare.md. */
export const battalionSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    soft_attack: nonNegative,
    hard_attack: nonNegative,
    defense: nonNegative,
    breakthrough: nonNegative,
    organization: nonNegative,
    hp: z.number().positive(),
    speed: z.number().positive(),
    width: z.number().positive(),
    hardness: z.number().min(0).max(1),
    manpower: z.number().int().nonnegative(),
    /** Equipment needed at full strength, e.g. { infantry_equipment: 100 }. */
    equipment: z.record(slug, z.number().int().nonnegative()).default({}),
  })
  .strict();

export const resourceSchema = z.object({ id: slug, name: z.string().min(1) }).strict();

export const buildingSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    /** Construction points to build one level. */
    cost: z.number().positive(),
    max_level: z.number().int().positive(),
    /** Factories and dockyards share a state's building slots. */
    shared_slots: z.boolean(),
  })
  .strict();

export const equipmentSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    /** Production points per unit. */
    cost: z.number().positive(),
    /** Resources needed per assigned factory per day. */
    resources: z.record(slug, z.number().nonnegative()).default({}),
  })
  .strict();

export const templateSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    battalions: z.record(slug, z.number().int().positive()),
  })
  .strict();

export const setupDivisionSchema = z
  .object({
    owner: tag,
    template: slug,
    /** Province id from provinces.csv. */
    province: z.number().int().positive(),
    count: z.number().int().positive().default(1),
  })
  .strict();

export const setupStateSchema = z
  .object({
    owner: tag,
    controller: tag.optional(),
    cores: z.array(tag).default([]),
    /** Buildings at the start, e.g. { civilian_factory: 3, infrastructure: 5 }. */
    buildings: z.record(slug, z.number().int().nonnegative()).default({}),
  })
  .strict();

export const setupCountrySchema = z
  .object({
    manpower: z.number().int().nonnegative().default(0),
    stockpile: z.record(slug, z.number().int().nonnegative()).default({}),
    production: z
      .array(z.object({ equipment: slug, factories: z.number().int().positive() }).strict())
      .default([]),
    ideology: slug.optional(),
    stability: ratio.optional(),
    war_support: ratio.optional(),
    political_power: z.number().nonnegative().optional(),
    spirits: z.array(slug).default([]),
    techs: z.array(slug).default([]),
    research_slots: z.number().int().min(1).max(10).optional(),
  })
  .strict();

/** A scenario start position, e.g. 1936. States are keyed by state id. */
const warGoalKind = z.enum(['conquest', 'puppet']);
export const setupDiplomacySchema = z
  .object({
    tension: ratio.default(0),
    factions: z
      .array(z.object({ name: z.string().min(1), members: z.array(tag).min(1) }).strict())
      .default([]),
    guarantees: z.array(z.tuple([tag, tag])).default([]),
    /** Subject tag → overlord tag. */
    subjects: z.record(tag, tag).default({}),
    war_goals: z
      .array(z.object({ holder: tag, target: tag, type: warGoalKind }).strict())
      .default([]),
    /** Pairs already at war on the start date. */
    wars: z.array(z.tuple([tag, tag])).default([]),
  })
  .strict();

export const setupSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    start_date: isoDay,
    states: z.record(slug, setupStateSchema),
    divisions: z.array(setupDivisionSchema).default([]),
    /** Per-country starting economy. */
    countries: z.record(tag, setupCountrySchema).default({}),
    diplomacy: setupDiplomacySchema.optional(),
  })
  .strict();

export const mapDefinesSchema = z
  .object({
    image: z.string().min(1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    projection: z.literal('equirectangular'),
    standard_parallel: z.number().min(-89).max(89),
    lon_min: z.number().min(-180).max(180),
    lon_max: z.number().min(-180).max(180),
    lat_max: z.number().min(-90).max(90),
  })
  .strict()
  .refine((m) => m.lon_max > m.lon_min, 'lon_max must be greater than lon_min');

const modifiers = z
  .object({
    production_output: z.number(),
    construction_speed: z.number(),
    consumer_goods: z.number(),
    recruitable_population: z.number(),
    research_speed: z.number(),
    political_power_gain: z.number(),
    stability: z.number(),
    war_support: z.number(),
    division_attack: z.number(),
    division_defense: z.number(),
    division_speed: z.number(),
  })
  .partial()
  .strict()
  .default({});
/** Scripts are validated by engine/src/script.ts (validateTrigger / validateEffects). */
const trigger = z.record(z.string(), z.unknown());
const effects = z.union([
  z.record(z.string(), z.unknown()),
  z.array(z.record(z.string(), z.unknown())),
]);

export const ideologySchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    color: rgb,
    justify_tension: ratio.default(0),
    modifiers,
  })
  .strict();

export const spiritSchema = z
  .object({ id: slug, name: z.string().min(1), description: z.string().default(''), modifiers })
  .strict();

export const technologySchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    category: slug,
    year: z.number().int().min(1800).max(2200),
    /** Research time in days at normal speed. */
    days: z.number().positive(),
    prerequisites: z.array(slug).default([]),
    modifiers,
  })
  .strict();

/**
 * AI weight factors: each entry whose trigger is true for the country multiplies the base
 * ai_weight. Content uses these with game-rule flags to steer the AI down a path.
 */
const aiFactors = z.array(z.object({ if: trigger, factor: z.number().nonnegative() }).strict());

export const focusSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    description: z.string().default(''),
    /** Country tag, or "generic". */
    country: z.union([tag, z.literal('generic')]),
    days: z.number().positive().default(70),
    /** All groups must be met; each group is satisfied by any one of its focuses. */
    prerequisites: z.array(z.array(slug).min(1)).default([]),
    mutually_exclusive: z.array(slug).default([]),
    available: trigger.optional(),
    effects: effects.optional(),
    ai_weight: z.number().nonnegative().default(1),
    ai_factors: aiFactors.default([]),
    /** Position in the tree view (grid units). */
    x: z.number().default(0),
    y: z.number().default(0),
  })
  .strict();

export const eventSchema = z
  .object({
    id: slug,
    title: z.string().min(1),
    description: z.string().default(''),
    trigger: trigger.optional(),
    mean_days: z.number().int().nonnegative().default(0),
    fire_once: z.boolean().default(true),
    options: z
      .array(
        z
          .object({
            name: z.string().min(1),
            effects: effects.optional(),
            ai_weight: z.number().nonnegative().default(1),
            ai_factors: aiFactors.default([]),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const decisionSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    description: z.string().default(''),
    cost: z.number().nonnegative().default(0),
    visible: trigger.optional(),
    available: trigger.optional(),
    effects: effects.optional(),
    once: z.boolean().default(true),
    /** AI countries take the decision when it is available and the weight is above 0. */
    ai_weight: z.number().nonnegative().default(0),
    ai_factors: aiFactors.default([]),
  })
  .strict();

/**
 * Pre-game rules. Each option sets global flags (and optionally country flags) at the start;
 * content reacts through triggers such as has_global_flag in ai_factors. An option with
 * `random: true` picks one of the rule's other options with the game seed.
 */
export const gameRuleSchema = z
  .object({
    id: slug,
    name: z.string().min(1),
    description: z.string().default(''),
    /** Groups rules in the pre-game screen, e.g. "General" or "AI paths". */
    group: z.string().default('General'),
    /** Country the rule is about (shown next to its name), if any. */
    country: tag.optional(),
    default: slug,
    options: z
      .array(
        z
          .object({
            id: slug,
            name: z.string().min(1),
            description: z.string().default(''),
            global_flags: z.array(slug).default([]),
            country_flags: z.record(tag, z.array(slug)).default({}),
            random: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .refine((r) => r.options.some((o) => o.id === r.default), 'default must be one of the options');

export const politicsDefinesSchema = z
  .object({
    base_political_power: z.number().nonnegative(),
    ahead_of_time_penalty: z.number().nonnegative(),
  })
  .strict();

export const diplomacyDefinesSchema = z
  .object({
    justify_days: z.number().int().positive(),
    justify_cost: z.number().nonnegative(),
    guarantee_cost: z.number().nonnegative(),
    capitulation_share: ratio,
    tension_justify: ratio,
    tension_declare: ratio,
    tension_annex: ratio,
    tension_decay: ratio,
    ai_declare_ratio: z.number().positive(),
  })
  .partial()
  .strict();

export const aiDefinesSchema = z
  .object({
    civilian_factories_until: z.number().int(),
    military_war_support: ratio,
    divisions_per_military_factory: z.number().nonnegative(),
    max_training: z.number().int().nonnegative(),
    template: slug,
  })
  .partial()
  .strict();

export const combatDefinesSchema = z
  .object({
    width: z.number().positive(),
    blocked_hit_chance: ratio,
    unblocked_hit_chance: ratio,
    strength_damage_per_hit: nonNegative,
    organization_damage_per_hit: nonNegative,
    random_spread: ratio,
    organization_recovery: nonNegative,
  })
  .strict();

export const economyDefinesSchema = z
  .object({
    consumer_goods: ratio,
    resources_per_trade_factory: z.number().positive(),
    construction_per_factory: z.number().positive(),
    max_factories_per_project: z.number().int().positive(),
    output_per_factory: z.number().positive(),
    efficiency_start: ratio,
    efficiency_growth: ratio,
    efficiency_cap: ratio,
    recruitable_share: ratio,
    training_days: z.number().int().positive(),
    reinforce_rate: ratio,
  })
  .strict();

export const supplyDefinesSchema = z
  .object({
    base: z.number().nonnegative(),
    per_infrastructure: z.number().nonnegative(),
    attrition: ratio,
  })
  .strict();

export const definesSchema = z
  .object({
    game: z
      .object({
        /** Date of tick 0 for the default scenario. */
        start_date: isoDay,
        /** Seed used when the player does not choose one. */
        default_seed: z.number().int(),
        /** Game hours simulated per real second at speeds 1–5. */
        speeds: z.array(z.number().positive()).length(5).default([2, 6, 24, 72, 240]),
      })
      .passthrough(),
    /** Map image and projection. Optional until a mod provides a map. */
    map: mapDefinesSchema.optional(),
    combat: combatDefinesSchema.optional(),
    economy: economyDefinesSchema.optional(),
    politics: politicsDefinesSchema.optional(),
    diplomacy: diplomacyDefinesSchema.optional(),
    ai: aiDefinesSchema.optional(),
    supply: supplyDefinesSchema.optional(),
  })
  .passthrough();

export type CountryDef = z.infer<typeof countrySchema>;
export type ProvinceDef = z.output<typeof provinceSchema>;
export type StateDef = z.infer<typeof stateSchema>;
export type TerrainDef = z.infer<typeof terrainSchema>;
export type SetupDef = z.output<typeof setupSchema>;
export type MapDefines = z.infer<typeof mapDefinesSchema>;
export type BattalionDef = z.infer<typeof battalionSchema>;
export type TemplateDef = z.infer<typeof templateSchema>;
export type BuildingDef = z.infer<typeof buildingSchema>;
export type EquipmentDef = z.output<typeof equipmentSchema>;
export type ResourceDef = z.infer<typeof resourceSchema>;
export type Defines = z.infer<typeof definesSchema>;

/** Wraps a Zod schema in the loader's dependency-free Validator interface. */
export function zodValidator(schema: z.ZodTypeAny): Validator {
  return (value) => {
    const result = schema.safeParse(value);
    if (result.success) return { ok: true, value: result.data };
    return {
      ok: false,
      issues: result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    };
  };
}

export const CORE_SCHEMAS: ContentSchemas = {
  collections: {
    countries: zodValidator(countrySchema),
    provinces: zodValidator(provinceSchema),
    states: zodValidator(stateSchema),
    terrain: zodValidator(terrainSchema),
    setups: zodValidator(setupSchema),
    battalions: zodValidator(battalionSchema),
    templates: zodValidator(templateSchema),
    resources: zodValidator(resourceSchema),
    buildings: zodValidator(buildingSchema),
    equipment: zodValidator(equipmentSchema),
    ideologies: zodValidator(ideologySchema),
    spirits: zodValidator(spiritSchema),
    technologies: zodValidator(technologySchema),
    focuses: zodValidator(focusSchema),
    events: zodValidator(eventSchema),
    decisions: zodValidator(decisionSchema),
    game_rules: zodValidator(gameRuleSchema),
  },
  defines: zodValidator(definesSchema),
};
