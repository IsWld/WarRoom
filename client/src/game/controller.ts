/**
 * Runs a game: builds the engine World and starting state from the loaded content, starts
 * the simulation worker and connects it to the map screen and the game controls.
 * The UI only sends commands; the worker owns the state.
 */
import { tickToDate } from '../../../engine/src/calendar.ts';
import type { Command } from '../../../engine/src/commands.ts';
import { parseConsoleLine, type ConsoleResult } from '../../../engine/src/console.ts';
import type { LoadedContent } from '../../../engine/src/content/types.ts';
import type { MapModel } from '../../../engine/src/map/model.ts';
import type { RejectedCommand } from '../../../engine/src/sim.ts';
import { createGameFromContent } from '../../../engine/src/scenario.ts';
import { toSnapshot } from '../../../engine/src/snapshot.ts';
import type { CountryView } from '../../../engine/src/view.ts';
import { buildWorld } from '../../../engine/src/world.ts';
import type { AppHandle } from '../app.ts';
import { SimClient } from '../sim/sim-client.ts';
import { formatLongDate } from './describe.ts';

export interface GameOptions {
  content: LoadedContent;
  model: MapModel;
  setupId: string;
  seed: number;
  speeds: number[];
  /** Chosen option per game rule id (defaults apply to rules not listed). */
  rules?: Record<string, string>;
  playerTag?: string | null;
  app: AppHandle;
  onError(message: string): void;
}

export interface GameController {
  readonly tags: readonly string[];
  readonly playerTag: string | null;
  readonly speed: number;
  readonly paused: boolean;
  /** Speed 1–5; keeps the paused state. */
  setSpeed(speed: number): void;
  togglePause(): void;
  setPaused(paused: boolean): void;
  setPlayer(tag: string | null): Promise<void>;
  execute(commands: Command[]): Promise<RejectedCommand[]>;
  /** Runs a debug console line; returns the message to show. */
  console(line: string): Promise<string>;
  onChange(listener: () => void): void;
  /** Called with the player's country view (daily and after commands), or null. */
  onView(listener: (view: CountryView | null) => void): void;
  /** Province where the player's new divisions deploy: their highest-value province, or -1. */
  deployProvince(): number;
  /** Tags of countries that own land. */
  liveCountries(): string[];
  /** Debug/test helper: province ids (from provinces.csv) owned by a country. */
  provinceIdsOf(tag: string): number[];
  /** Debug/test helper: centers the map on a province id. */
  focusProvince(id: number, zoom: number): void;
  /** Debug/test helper: page coordinates of a province's centroid. */
  screenPointOf(id: number): [number, number];
}

export async function startGame(options: GameOptions): Promise<GameController> {
  const { content, model, app } = options;
  const world = buildWorld(content, model);
  const state = createGameFromContent(content, model, {
    setupId: options.setupId,
    seed: options.seed,
    world,
    ...(options.rules ? { rules: options.rules } : {}),
  });
  const tags = state.countryTags;
  const startDay = state.startDay;
  const listeners: (() => void)[] = [];
  const viewListeners: ((view: CountryView | null) => void)[] = [];
  let lastView: CountryView | null = null;
  const changed = () => listeners.forEach((l) => l());

  const showDate = (tick: number) => {
    const d = tickToDate(tick, startDay);
    const iso = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    app.setDate(`${String(d.hour).padStart(2, '0')}:00, ${formatLongDate(iso)}`);
  };

  const sim = new SimClient({
    onUpdate(update) {
      showDate(update.tick);
      if (update.owner) {
        owner = update.owner;
        app.applyOwners(update.owner, tags);
      }
      app.setUnits(update.units);
      if (update.view && update.view.tag === playerTag) {
        lastView = update.view;
        for (const l of viewListeners) l(update.view);
      }
    },
    onError: options.onError,
  });
  let owner = state.provinces.owner;
  // Victory points by province index (for choosing where new divisions deploy).
  const vpByProvince = new Map<number, number>();
  for (const s of (content.collections.states ?? []) as {
    victory_points?: Record<string, number>;
  }[]) {
    for (const [id, vp] of Object.entries(s.victory_points ?? {})) {
      const i = world.indexById.get(Number(id));
      if (i !== undefined) vpByProvince.set(i, vp);
    }
  }
  const provinceVp = (i: number) => vpByProvince.get(i) ?? 0;
  const ready = await sim.start(toSnapshot(state), options.seed, options.speeds, world);
  showDate(ready.tick);
  app.applyOwners(ready.owner, tags);
  app.setPlayer(0, tags);
  app.setUnits(ready.units);
  app.onMoveOrder((ids, province) => {
    void sim.execute(ids.map((division) => ({ type: 'MoveDivision', division, target: province })));
  });

  let speed = 3;
  let paused = true;
  let playerTag: string | null = null;
  const push = () => {
    sim.setSpeed(paused ? 0 : speed);
    changed();
  };

  const controller: GameController = {
    tags,
    get playerTag() {
      return playerTag;
    },
    get speed() {
      return speed;
    },
    get paused() {
      return paused;
    },
    setSpeed(next) {
      speed = Math.max(1, Math.min(5, Math.round(next)));
      push();
    },
    togglePause() {
      paused = !paused;
      push();
    },
    setPaused(next) {
      paused = next;
      push();
    },
    async setPlayer(tag) {
      const commands: Command[] = [];
      if (playerTag) commands.push({ type: 'SetHuman', country: playerTag, human: false });
      if (tag) commands.push({ type: 'SetHuman', country: tag, human: true });
      playerTag = tag;
      app.setPlayer(tag ? tags.indexOf(tag) : 0, tags);
      lastView = null;
      if (!tag) for (const l of viewListeners) l(null);
      sim.watch(tag);
      await sim.execute(commands);
      changed();
    },
    execute: (commands) => sim.execute(commands),
    async console(line) {
      const result: ConsoleResult = parseConsoleLine(line, {
        playerTag,
        isCountry: (t) => tags.indexOf(t) > 0,
        provinceIndex: (id) => world.indexById.get(id),
      });
      switch (result.kind) {
        case 'commands': {
          const rejected = await sim.execute(result.commands);
          return rejected.length > 0 ? `Rejected: ${rejected[0]!.reason}` : result.message;
        }
        case 'tag':
          await controller.setPlayer(result.tag);
          return result.message;
        case 'speed':
          if (result.speed === 0) controller.setPaused(true);
          else {
            speed = result.speed;
            controller.setPaused(false);
          }
          return result.message;
        default:
          return result.message;
      }
    },
    onChange(listener) {
      listeners.push(listener);
    },
    onView(listener) {
      viewListeners.push(listener);
      if (lastView) listener(lastView);
    },
    deployProvince() {
      const c = playerTag ? tags.indexOf(playerTag) : -1;
      let best = -1;
      let bestVp = -1;
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] !== c || !world.isLand[i]) continue;
        const vp = provinceVp(i);
        if (vp > bestVp) {
          best = i;
          bestVp = vp;
        }
      }
      return best;
    },
    liveCountries() {
      const seen = new Set<number>(owner);
      return tags.filter((_, i) => i > 0 && seen.has(i));
    },
    focusProvince(id, zoom) {
      const i = world.indexById.get(id);
      if (i !== undefined) app.setCamera({ x: model.centroidX[i]!, y: model.centroidY[i]!, zoom });
    },
    screenPointOf(id) {
      const i = world.indexById.get(id) ?? 0;
      return app.mapToPage(model.centroidX[i]!, model.centroidY[i]!);
    },
    provinceIdsOf(tag) {
      const c = tags.indexOf(tag);
      const out: number[] = [];
      for (const [id, i] of world.indexById) if (owner[i] === c && world.isLand[i]) out.push(id);
      return out.sort((a, b) => a - b);
    },
  };
  if (options.playerTag) await controller.setPlayer(options.playerTag);
  return controller;
}
