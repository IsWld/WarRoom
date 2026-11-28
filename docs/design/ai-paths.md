# AI paths and game rules (Phase 7)

Status: engine and content format implemented; per-country path rules arrive with the 1936
focus trees.

## Goal

The AI follows history by default. Before the game the player can switch that off, or set any
country onto a specific path (for example Germany on a restored-monarchy path), or let the
seed pick one at random. Everything is content: no country or path is named in the engine.

## Game rules

`game_rules` records (see `gameRuleSchema` in `engine/src/content/schemas.ts`):

```yaml
game_rules:
  - id: ai_path_GER
    name: Germany
    group: AI paths
    country: GER
    default: historical
    options:
      - { id: historical, name: Historical }
      - { id: kaiserreich, name: Restored monarchy, country_flags: { GER: [ai_path_kaiserreich] } }
      - { id: random, name: Random, random: true }
```

At game start (`applyGameRules` in `engine/src/scenario.ts`), each rule's chosen option, or its
default, sets:

- the global flag `rule_<rule>_<option>`, for example `rule_ai_path_GER_kaiserreich`;
- any `global_flags` and `country_flags` it lists.

A `random: true` option picks one of the rule's other options with the game's seeded RNG, so a
saved game and its replay make the same choice.

## Steering the AI

Focuses, event options and decisions take `ai_factors`: a list of `{ if: <trigger>, factor }`.
The AI's weight is `ai_weight` multiplied by the factor of every entry whose trigger holds:

```yaml
- id: GER_restore_the_kaiser
  ai_weight: 1
  ai_factors:
    - { if: { has_global_flag: rule_ai_path_GER_kaiserreich }, factor: 100 }
    - { if: { has_global_flag: rule_historical_ai_free }, factor: 10 }
```

- **Focuses:** the AI starts the highest-weight focus it can take.
- **Event options:** the AI picks at random in proportion to the weights.
- **Decisions:** `ai_weight` defaults to 0, meaning the AI never takes the decision. With a
  weight, the AI takes the highest-weight decision it can afford, at most one a day.

Historical paths get the highest base `ai_weight`. Alternative paths get factors keyed to their
rule flags and to `rule_historical_ai_free`.

## Pre-game screen

The client lists every rule by group: General first, then AI paths by country. Each rule is a
drop-down, and a "Randomise all AI paths" button sets every rule that has a random option to it.
The player also picks a country (or observes) and the seed.

## Testing

`engine/test/politics.test.ts` checks that factors flip a focus choice, that AI decisions are
taken, and that random rule options are deterministic and never pick themselves. Content checks
validate every `ai_factors` trigger and each rule's countries.
