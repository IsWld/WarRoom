/**
 * The simulation worker. Owns the GameSession and advances it in real time according to the
 * current speed. The engine itself is pure; all timing lives here.
 */
import { GameSession } from '../../../engine/src/session.ts';
import { fromSnapshot } from '../../../engine/src/snapshot.ts';
import { atWar } from '../../../engine/src/state.ts';
import { countryView, type CountryView } from '../../../engine/src/view.ts';
import type { FromWorker, ToWorker, UnitView } from './protocol.ts';

const FRAME_MS = 50;
/** Upper bound on ticks per frame so a slow machine degrades gracefully instead of freezing. */
const MAX_TICKS_PER_FRAME = 240;

let session: GameSession | null = null;
let speeds: number[] = [2, 6, 24, 72, 240];
let speed = 0;
let carry = 0;
let lastTime = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let watched: string | null = null;
let lastViewDay = -1;

/** The watched country's view if a new day started (or `force`), else undefined. */
function maybeView(s: GameSession, force: boolean): CountryView | undefined {
  if (!watched) return undefined;
  const day = Math.floor(s.state.tick / 24);
  if (!force && day === lastViewDay) return undefined;
  const c = s.state.countryTags.indexOf(watched);
  if (c <= 0) return undefined;
  lastViewDay = day;
  return countryView(s.state, s.world, c);
}

function post(message: FromWorker, transfer: Transferable[] = []): void {
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(
    message,
    transfer,
  );
}

function provinceArrays(s: GameSession): { owner: Uint16Array; controller: Uint16Array } {
  return {
    owner: s.state.provinces.owner.slice(),
    controller: s.state.provinces.controller.slice(),
  };
}

function unitView(s: GameSession): UnitView {
  const d = s.state.divisions;
  const n = d.count;
  const templates = s.world.templates;
  /** Current value as a share (0–1000) of the template's full value. */
  const ratios = (values: Int32Array, max: (template: number) => number) => {
    const out = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const m = max(d.template[i]!);
      out[i] = m > 0 ? Math.max(0, Math.min(1000, Math.round((values[i]! * 1000) / m))) : 0;
    }
    return out;
  };
  const target = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const path = d.paths[i]!;
    target[i] = path.length > 0 ? path[path.length - 1]! : -1;
  }
  return {
    id: Int32Array.from(d.id.subarray(0, n)),
    owner: Uint16Array.from(d.owner.subarray(0, n)),
    location: Int32Array.from(d.location.subarray(0, n)),
    target,
    battles: battleProvinces(s),
    strength: ratios(d.strength, (t) => templates[t]?.hp ?? 0),
    organization: ratios(d.organization, (t) => templates[t]?.organization ?? 0),
  };
}

function battleProvinces(s: GameSession): Int32Array {
  const d = s.state.divisions;
  const owners = new Map<number, number[]>();
  for (let i = 0; i < d.count; i++) {
    const list = owners.get(d.location[i]!);
    if (list) {
      if (!list.includes(d.owner[i]!)) list.push(d.owner[i]!);
    } else owners.set(d.location[i]!, [d.owner[i]!]);
  }
  const out: number[] = [];
  for (const [p, list] of owners) {
    if (list.length < 2) continue;
    let war = false;
    for (let a = 0; a < list.length && !war; a++)
      for (let b = a + 1; b < list.length && !war; b++) war = atWar(s.state, list[a]!, list[b]!);
    if (war) out.push(p);
  }
  return Int32Array.from(out.sort((a, b) => a - b));
}

function unitBuffers(u: UnitView): Transferable[] {
  return [
    u.id.buffer,
    u.owner.buffer,
    u.location.buffer,
    u.target.buffer,
    u.strength.buffer,
    u.organization.buffer,
    u.battles.buffer,
  ];
}

function frame(): void {
  timer = null;
  if (!session || speed === 0) return;
  const now = performance.now();
  const elapsed = Math.min(now - lastTime, 500) / 1000;
  lastTime = now;
  carry += elapsed * speeds[speed - 1]!;
  const ticks = Math.min(Math.floor(carry), MAX_TICKS_PER_FRAME);
  carry = Math.min(carry - ticks, MAX_TICKS_PER_FRAME);
  if (ticks > 0) {
    const start = performance.now();
    const result = session.advance(ticks);
    const simMs = performance.now() - start;
    const units = unitView(session);
    const view = maybeView(session, false);
    if (result.provincesChanged) {
      const arrays = provinceArrays(session);
      post({ type: 'update', tick: result.tick, ...arrays, simMs, ticksRun: ticks, units, view }, [
        arrays.owner.buffer,
        arrays.controller.buffer,
        ...unitBuffers(units),
      ]);
    } else {
      post(
        { type: 'update', tick: result.tick, simMs, ticksRun: ticks, units },
        unitBuffers(units),
      );
    }
  }
  timer = setTimeout(frame, FRAME_MS);
}

function setSpeed(next: number): void {
  speed = Math.max(0, Math.min(5, Math.floor(next)));
  carry = 0;
  lastTime = performance.now();
  if (speed > 0 && timer === null) timer = setTimeout(frame, FRAME_MS);
}

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    switch (message.type) {
      case 'init': {
        session = new GameSession(fromSnapshot(message.snapshot), message.seed, {
          ...(message.log ? { log: message.log } : {}),
          world: message.world,
        });
        speeds = message.speeds;
        setSpeed(0);
        const arrays = provinceArrays(session);
        const units = unitView(session);
        post({ type: 'ready', tick: session.state.tick, ...arrays, units }, [
          ...unitBuffers(units),
          arrays.owner.buffer,
          arrays.controller.buffer,
        ]);
        break;
      }
      case 'execute': {
        if (!session) throw new Error('Game not started');
        const result = session.execute(message.commands);
        post({ type: 'executed', id: message.id, rejected: result.rejected });
        // Always refresh: commands can move or create divisions without changing provinces.
        const units = unitView(session);
        const arrays = result.provincesChanged ? provinceArrays(session) : null;
        const view = maybeView(session, true);
        post(
          {
            type: 'update',
            tick: session.state.tick,
            ...arrays,
            simMs: 0,
            ticksRun: 0,
            units,
            view,
          },
          [
            ...unitBuffers(units),
            ...(arrays ? [arrays.owner.buffer, arrays.controller.buffer] : []),
          ],
        );
        break;
      }
      case 'speed':
        setSpeed(message.speed);
        break;
      case 'view': {
        watched = message.country;
        if (!session) break;
        const units = unitView(session);
        post(
          {
            type: 'update',
            tick: session.state.tick,
            simMs: 0,
            ticksRun: 0,
            units,
            view: maybeView(session, true),
          },
          unitBuffers(units),
        );
        break;
      }
      case 'save': {
        if (!session) throw new Error('Game not started');
        post({ type: 'saved', id: message.id, text: JSON.stringify(session.save(message.meta)) });
        break;
      }
    }
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
