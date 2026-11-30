# UI rules

Status: binding for all client work. Source: [Laws of UX](https://lawsofux.com/) (Jon Yablonski),
applied in the build plan's "UI and UX rules" section.

Every UI change must keep these rules. A pull request that adds or changes UI says which rules
it touches and how it was checked. The dev harness (`node tools/dev-harness.ts shots <dir>`)
prints the automated checks marked **[auto]**.

## Rules

| #   | Rule                                                                                                                                                 | Law                                               | Check                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| R1  | Far zoom shows at most 3 kinds of marks: country fills, country borders, country names. Units, province borders and state names fade in when zoomed. | Selective Attention, Prägnanz                     | Screenshot at far zoom                                                 |
| R2  | Provinces group visibly into states; one counter per stack per owner; the player's counters look different from everyone else's.                     | Chunking, Common Region, Similarity               | Screenshot zoomed in                                                   |
| R3  | Occupation = stripes in the occupier's colour; orders = arrows from stack to target; battles = the only highlighted (pulsing) map marker.            | Uniform Connectedness, Von Restorff               | Screenshot of a war                                                    |
| R4  | Top bar shows at most 7 numbers. Date and time controls on the left, country and menus on the right; country numbers grouped together.               | Miller, Serial Position, Proximity                | **[auto]** count `.cs-item` ≤ 7                                        |
| R5  | Pause, speed changes and orders respond in under 400 ms. Events pause the game only when the player must answer.                                     | Doherty Threshold, Flow                           | **[auto]** Space → pause button change < 400 ms                        |
| R6  | Every clickable target is at least 24 × 24 CSS px. Keys follow strategy-game habits (Space, left-select, right-move, Esc, number keys for modes).    | Fitts, Jakob                                      | **[auto]** every visible `button`, `select`, `input` ≥ 24 px both ways |
| R7  | The country panel has at most 6 tabs; each tab leads with the next decision; only choices available now are shown, locked ones behind a toggle.      | Hick, Choice Overload                             | Screenshot of each tab                                                 |
| R8  | Unavoidable complexity is computed by the game and shown as one number, with a breakdown on hover.                                                   | Tesler                                            | Review                                                                 |
| R9  | The active focus shows progress and days left; unfinished paths stay highlighted; prerequisites are lines, "any of" groups dashed.                   | Goal-Gradient, Zeigarnik, Connectedness           | Screenshot of the focus tab                                            |
| R10 | One-click defaults: "Auto-assign" fills factories, research and construction the way the AI would; the player overrides what they care about.        | Pareto, Cognitive Load                            | Test: auto-assign leaves no idle factory or empty research slot        |
| R11 | At most 6 toasts on screen; three kinds (bad, good, neutral). War, peace and capitulation always toast; routine news goes to the log.                | Selective Attention, Von Restorff, Working Memory | **[auto]** `.toast` count ≤ 6                                          |
| R12 | Start screen: one click to play (a country pre-selected, historical rules); rules and seed are optional and folded away. Tips appear in context.     | Paradox of the Active User, Hick, Occam           | **[auto]** a Start button is enabled on load                           |
| R13 | Help explains terms by comparison with familiar things; H lists the controls; numbers explain themselves on hover.                                   | Mental Model                                      | Review                                                                 |
| R14 | Capitulations, victories and the end of the scenario get a full-screen summary (territory, armies, focuses), not just a toast.                       | Peak-End Rule                                     | Screenshot after a capitulation                                        |
| R15 | Accept slightly malformed mod files and old saves where the meaning is clear; always write strict, current formats; errors say how to fix.           | Postel                                            | Content validator and save migration tests                             |
| R16 | Consistent period typography and a restrained palette; no colour means both a country and a warning.                                                 | Aesthetic-Usability                               | Review                                                                 |
