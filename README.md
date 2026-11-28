# WarRoom

A free, moddable grand strategy game that runs in the browser. Pick a nation in a historical
world crisis (1936 first, modern day later), manage its economy, politics, research and
armies, and fight a world war in real time with pause.

> Status: **early playable.** The 1936 scenario runs on a generated map of Europe and the
> Middle East (2,041 provinces) with land warfare, economy, research, focuses, events,
> diplomacy and an AI. No navy or air force yet. See [docs/ROADMAP.md](docs/ROADMAP.md).

![The 1936 map](docs/screenshots/occupation.png)

## Play

Every merge to `main` is published to GitHub Pages:
**https://iswld.github.io/WarRoom/** (desktop browsers only).

### How to play

1. Choose a country on the start screen (or observe), set the game rules, and press Start.
2. Press **Space** to unpause; **[** and **]** change speed. Press **H** at any time for the
   controls.
3. Open the country panel (**C**): pick a national focus and research, keep military factories
   on production lines, queue construction and train divisions.
4. Zoom in to see your divisions. Click a counter to select it, right-click land to move.
5. In the Diplomacy tab, justify a war goal against a neighbour, then declare war. A country
   capitulates when most of its land is occupied; your war goal decides what you get.
6. Save and load with **F10**. The debug console (**`**) has cheats such as `annex`, `war` and
   `spawn`; type `help`.

## Develop

Requires Node.js 22.18 or newer.

```sh
npm install
npm run dev               # local dev server
npm run check             # typecheck, lint, tests, content validation
npm test                  # engine and tools tests only
npm run validate:content  # check the core mod for errors
```

## Layout

| Folder          | What lives there                                                                        |
| --------------- | --------------------------------------------------------------------------------------- |
| `engine/`       | The deterministic simulation. Pure TypeScript, no DOM, no wall clock, no `Math.random`. |
| `client/`       | What runs in the browser: map rendering, UI, talking to the engine.                     |
| `tools/`        | Command-line tools: content validation, map generator, dev harness.                     |
| `content/core/` | The base game, packaged as a mod called `core`.                                         |
| `docs/`         | Architecture, roadmap, design specs, modding guide.                                     |

## Modding

The base game is itself a mod, so anything it does, a mod can do too. See
[docs/MODDING.md](docs/MODDING.md).

## Credits

Data sources and their licenses are listed in [docs/CREDITS.md](docs/CREDITS.md).
