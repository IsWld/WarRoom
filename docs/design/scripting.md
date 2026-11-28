# Scripting: triggers and effects (Phase 5)

**Status:** implemented in the engine (`engine/src/script.ts`). Focuses, events, decisions
and technologies are written in YAML using the same small language, so mods can add
historical paths and alternate histories without touching code.

Every script runs for a **country** (the _root_). Country arguments are tags (`GER`), or
`ROOT` for the root country.

## Triggers

A trigger is a mapping; all entries must be true (AND).

```yaml
trigger:
  has_war_with: POL
  controls_state: danzig
  date_after: '1938-03-01'
  not: { has_flag: anschluss_done }
  any: # at least one must be true
    - { ideology: fascism }
    - { stability_above: 0.6 }
```

| Trigger                                | Argument         | True when                                            |
| -------------------------------------- | ---------------- | ---------------------------------------------------- |
| `tag`                                  | TAG              | the root is that country                             |
| `country_exists`                       | TAG              | the country owns at least one province               |
| `has_war_with`                         | TAG              | the root is at war with it                           |
| `is_at_war`                            | bool             | the root is (or is not) at war with anyone           |
| `owns_state`, `controls_state`         | state id         | the root owns / controls every province of the state |
| `date_after`, `date_before`            | 'YYYY-MM-DD'     | the game date is after / before that day             |
| `has_flag`                             | name             | the root has the country flag                        |
| `has_global_flag`                      | name             | the global flag is set                               |
| `has_completed_focus`                  | focus id         | the root completed that focus                        |
| `has_tech`                             | tech id          | the root has researched it                           |
| `has_spirit`                           | spirit id        | the root has the national spirit                     |
| `ideology`                             | ideology id      | the root's government has that ideology              |
| `stability_above`, `war_support_above` | 0–1              | above the value                                      |
| `political_power_above`                | number           | above the value                                      |
| `num_divisions_above`                  | number           | the root has more divisions                          |
| `all`, `any`                           | list of triggers | every / at least one is true                         |
| `not`                                  | trigger          | the trigger is false                                 |

## Effects

An effect block is a mapping or a list of mappings, applied in order.

```yaml
effects:
  - add_stability: 0.05
  - add_political_power: 50
  - set_flag: rhineland_remilitarized
  - add_spirit: four_year_plan
  - add_building: { state: rhineland, building: military_factory, levels: 2 }
  - if:
      limit: { has_war_with: POL }
      then: [{ add_war_support: 0.1 }]
      else: [{ add_stability: -0.02 }]
```

| Effect                                                           | Argument                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------- |
| `add_stability`, `add_war_support`                               | number (clamped to 0–1)                               |
| `add_political_power`                                            | number                                                |
| `set_flag`, `clear_flag`, `set_global_flag`, `clear_global_flag` | name                                                  |
| `add_spirit`, `remove_spirit`                                    | spirit id                                             |
| `add_tech`                                                       | tech id                                               |
| `add_research_slot`                                              | number                                                |
| `set_ideology`                                                   | ideology id                                           |
| `add_manpower`                                                   | number                                                |
| `add_equipment`                                                  | `{ <equipment id>: amount }`                          |
| `add_building`                                                   | `{ state, building, levels }` (capped at the maximum) |
| `transfer_state`                                                 | `{ state, to: TAG }`: owner and controller change     |
| `annex_country`                                                  | TAG                                                   |
| `declare_war_on`                                                 | TAG                                                   |
| `white_peace`                                                    | TAG                                                   |
| `country_event`                                                  | event id: fires the event for the root                |
| `fire_event_for`                                                 | `{ event, country: TAG }`                             |
| `if`                                                             | `{ limit: trigger, then: effects, else: effects }`    |

Unknown triggers or effects, or wrong argument types, are reported as content errors when
mods load.

## Modifiers

National spirits, technologies and ideologies carry `modifiers`, summed per country:

| Modifier                              | Effect                                                    |
| ------------------------------------- | --------------------------------------------------------- |
| `production_output`                   | +x × factory output                                       |
| `construction_speed`                  | +x × construction points                                  |
| `consumer_goods`                      | +x to the consumer-goods share (negative frees factories) |
| `recruitable_population`              | +x to the recruitable share                               |
| `research_speed`                      | +x × research progress                                    |
| `political_power_gain`                | +x political power per day                                |
| `stability`, `war_support`            | +x to the daily drift target                              |
| `division_attack`, `division_defense` | +x × attacks / blocking in combat                         |

Diplomacy triggers and effects are listed in [diplomacy.md](diplomacy.md).

Focuses, event options and decisions also take `ai_factors` to steer the AI; see
[ai-paths.md](ai-paths.md).
