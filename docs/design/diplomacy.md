# Diplomacy and war goals (Phase 6)

Status: implemented in `engine/src/diplomacy.ts`. Balance numbers live in
`content/core/common/politics.yaml` under `defines.diplomacy`.

## State

`state.diplomacy` is plain JSON (saved and hashed):

| Field           | Meaning                                                     |
| --------------- | ----------------------------------------------------------- |
| `tension`       | World tension, fixed-point 0–1                              |
| `factions`      | `{ name, leader, members }`; the leader is the first member |
| `overlord`      | Per country: overlord index, or 0 if independent            |
| `guarantees`    | `[guarantor, target]` pairs                                 |
| `warGoals`      | `{ holder, target, kind }` with kind `conquest` or `puppet` |
| `justifying`    | War goals being justified, with days left                   |
| `invites`       | Faction invitations waiting for a human answer              |
| `capitulations` | Countries that have capitulated, in order                   |

## Rules

**War goals.** `JustifyWarGoal` costs `justify_cost` political power and takes `justify_days`.
A country justifies one goal at a time. An ideology may set `justify_tension`: its countries
can only justify once world tension reaches it (democracies: 0.6 in core). Subjects cannot
justify. Each finished goal adds `tension_justify`.

**Declaring war.** `DeclareWar` needs a war goal on the target. The console (`war`) and the
script effect `declare_war_on` pass `free: true` and skip that check. A declaration adds
`tension_declare` and calls both sides:

- the attacker's side: its overlord (if any) and that country's faction, plus every subject;
- the defender's side: the same, plus every guarantor of a country on that side and its allies;
- a country on both sides stays on the attacker's side.

Every country on one side goes to war with every country on the other.

**Factions.** `CreateFaction`, `InviteToFaction` (leader only), `AnswerInvite` (humans),
`LeaveFaction`. AI countries accept an invitation at once if they share the leader's ideology.
A new member joins its faction's wars. If the leader leaves, the next member leads.

**Guarantees.** `Guarantee` costs `guarantee_cost`; `RevokeGuarantee` is free.

**Capitulation.** Every day, a country at war whose land provinces are at least
`capitulation_share` occupied by enemies capitulates. The enemy with a war goal on it that
holds the most of its land settles the peace:

- **puppet**: it becomes that country's subject, gets all its land back and takes its
  overlord's side in every war;
- **conquest**: every enemy with a conquest goal on it keeps what it occupies; the rest goes
  back. If nothing is left, the country is annexed and its divisions disband;
- **no war goal**: it makes peace and gets its land back.

It makes peace with all its enemies (so do its subjects), and leaves its faction. Its allies
fight on. Its war goals and the goals against it are cleared.

**AI.** Once a day, an AI country holding a war goal declares war when its side's division count
is at least `ai_declare_ratio` times the target side's (including guarantors). Phase 7 adds
AI justification and paths.

**Tension** decays by `tension_decay` per day while nobody anywhere is at war.

## Content

Setups may start with:

```yaml
diplomacy:
  tension: 0.1
  factions: [{ name: Comintern, members: [SOV, MON] }]
  guarantees: [[ENG, BEL]]
  subjects: { MAN: JAP } # subject: overlord
  war_goals: [{ holder: ITA, target: ETH, type: conquest }]
  wars: [[ITA, ETH]]
```

## Script

Triggers: `is_in_faction`, `is_faction_leader`, `is_in_faction_with`, `is_subject`,
`is_subject_of`, `has_war_goal_on`, `has_capitulated`, `tension_above`.

Effects: `add_tension`, `create_war_goal: { target, type }`, `create_faction: <name>`,
`join_faction_of: <TAG>`, `add_to_faction: <TAG>`, `leave_faction: true`, `puppet: <TAG>`,
`release_subject: <TAG>`, `give_guarantee: <TAG>` (free), and `declare_war_on` (no war goal
needed).
