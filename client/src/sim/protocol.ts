/**
 * Messages between the main thread and the simulation worker. Everything here must be
 * structured-cloneable. See docs/design/time-and-commands.md.
 */
import type { Command } from '../../../engine/src/commands.ts';
import type { CommandLog } from '../../../engine/src/replay.ts';
import type { SaveMeta } from '../../../engine/src/save.ts';
import type { RejectedCommand } from '../../../engine/src/sim.ts';
import type { Snapshot } from '../../../engine/src/snapshot.ts';
import type { CountryView } from '../../../engine/src/view.ts';
import type { World } from '../../../engine/src/world.ts';

/** Division positions and condition for the map, as parallel arrays (one entry per division). */
export interface UnitView {
  id: Int32Array;
  owner: Uint16Array;
  location: Int32Array;
  /** Final province of the current move order, or -1. */
  target: Int32Array;
  /** Share of the template's full strength / organization, 0–1000. */
  strength: Int32Array;
  organization: Int32Array;
  /** Provinces where divisions of countries at war with each other stand together. */
  battles: Int32Array;
}

export type ToWorker =
  | {
      type: 'init';
      snapshot: Snapshot;
      seed: number;
      log?: CommandLog;
      speeds: number[];
      /** Static game data (structured-cloned once). */
      world: World;
    }
  | { type: 'execute'; id: number; commands: Command[] }
  | { type: 'speed'; speed: number }
  /** Which country's view to send with updates (null: none). */
  | { type: 'view'; country: string | null }
  | { type: 'save'; id: number; meta: SaveMeta };

export type FromWorker =
  | {
      type: 'ready';
      tick: number;
      owner: Uint16Array;
      controller: Uint16Array;
      units: UnitView;
    }
  | {
      type: 'update';
      tick: number;
      /** Present only when province ownership or control changed. */
      owner?: Uint16Array;
      controller?: Uint16Array;
      /** Measured simulation time of this batch, for the performance overlay. */
      simMs: number;
      ticksRun: number;
      units: UnitView;
      /** The watched country's view: sent once per game day and after commands. */
      view?: CountryView;
    }
  | { type: 'executed'; id: number; rejected: RejectedCommand[] }
  | { type: 'saved'; id: number; text: string }
  | { type: 'error'; message: string };
