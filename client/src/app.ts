/**
 * The map screen: wires the renderer, label layer, camera controls and UI panels to the
 * MapWorld. Rendering happens only when something changed (camera, hover, selection, mode).
 */
import { makeProjection } from '../../engine/src/map/projection.ts';
import type { MapDefines } from '../../engine/src/content/schemas.ts';
import { KIND_LAND } from '../../engine/src/map/model.ts';
import { describeProvince, describeState, formatLongDate } from './game/describe.ts';
import { applyEngineOwners, setStateOwner, type MapWorld } from './game/world.ts';
import { screenToMap, type Camera, type Viewport } from './map/camera.ts';
import { createCameraControls, isTyping } from './map/camera-controls.ts';
import { coastField } from './map/coast.ts';
import { createLabelLayer, type VpMarker } from './map/label-layer.ts';
import { createUnitLayer } from './map/unit-layer.ts';
import { groupUnits, hitCounter, type PlacedCounter, type UnitStack } from './map/units.ts';
import type { UnitView } from './sim/protocol.ts';
import { countryLabels, makeLabelGrid, stateLabels } from './map/labels.ts';
import { buildInfoLut, buildOccupationLut, makeColorLut, updateInfoOwners } from './map/lookup.ts';
import { MAP_MODES, type MapMode } from './map/map-modes.ts';
import { createMapRenderer, type Highlight } from './map/renderer.ts';
import { el } from './ui/dom.ts';
import { createStatePanel } from './ui/state-panel.ts';
import { createStatusBar } from './ui/statusbar.ts';
import { createTooltip } from './ui/tooltip.ts';
import { createTopBar } from './ui/topbar.ts';

export interface AppOptions {
  world: MapWorld;
  map: MapDefines;
  notice?: string;
}

/** Debug and test hooks, exposed as `window.__warroom` (used by tools/dev-harness.ts). */
export interface AppHandle {
  setMode(id: string): void;
  setCamera(cam: Partial<Camera>): void;
  getCamera(): Camera;
  /** Moves the hover to a map point (as if the mouse were there). */
  hoverMap(x: number, y: number): void;
  selectState(state: number): void;
  /**
   * Applies an engine owner array (as sent by the simulation worker) and repaints only if
   * something changed. Returns the repaint time in ms (0 if nothing changed).
   */
  applyOwners(owner: Uint16Array, engineTags: readonly string[]): number;
  /** Engine owner and controller arrays: occupied provinces get the occupier's stripes. */
  applyControl(owner: Uint16Array, controller: Uint16Array, engineTags: readonly string[]): void;
  /** Changes a state's owner and repaints; returns the repaint time in ms. */
  transferState(state: number, tag: string): number;
  stats(): { renderMs: number; uploadMs: number; repaintMs: number; labelMs: number };
  /** Resolves after the next rendered frame. */
  frame(): Promise<void>;
  setDate(text: string): void;
  /** Division positions from the worker. */
  setUnits(view: UnitView): void;
  /** Engine country index the player controls (0 = observing) and the engine's tag list. */
  setPlayer(index: number, engineTags: readonly string[]): void;
  /** Called on right-click with the selected division ids and the target province. */
  onMoveOrder(handler: (ids: number[], province: number) => void): void;
  selectedUnits(): number[];
  /** Map pixel → page coordinates. */
  mapToPage(x: number, y: number): [number, number];
  /** Top-bar slots for the game controls. */
  readonly slots: { time: HTMLElement; player: HTMLElement };
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function startApp(root: HTMLElement, options: AppOptions): AppHandle {
  const { world, map } = options;
  const { model } = world;
  const projection = makeProjection(map);

  // --- DOM ---
  const mapCanvas = el('canvas', { className: 'map-canvas' });
  const labelCanvas = el('canvas', { className: 'label-canvas' });
  const unitCanvas = el('canvas', { className: 'label-canvas unit-canvas' });
  const mapArea = el('div', { className: 'map-area' }, [mapCanvas, labelCanvas, unitCanvas]);
  root.append(mapArea);

  // --- Static derived data ---
  let landPixels = 0;
  let landProvinces = 0;
  for (let p = 0; p < model.provinceCount; p++) {
    if (model.kind[p] === KIND_LAND) {
      landPixels += model.pixelCount[p]!;
      landProvinces++;
    }
  }
  const provinceSize = Math.sqrt(landPixels / Math.max(1, landProvinces));
  const stateSize = Math.sqrt(landPixels / Math.max(1, model.stateIds.length));

  const coast = coastField(model, Math.max(14, model.width / 96));
  const renderer = createMapRenderer(mapCanvas, model, coast);
  renderer.setGraticule({
    pxPerLon: projection.scaleX,
    pxPerLat: projection.scale,
    lon0: map.lon_min,
    lat0: map.lat_max,
  });

  const grid = makeLabelGrid(model);
  const vps: VpMarker[] = [];
  for (let p = 0; p < model.provinceCount; p++) {
    if (world.provinceVp[p]! > 0)
      vps.push({ x: model.centroidX[p]!, y: model.centroidY[p]!, points: world.provinceVp[p]! });
  }
  vps.sort((a, b) => b.points - a.points);

  // The label layer measures text with real fonts, so it is created before placement.
  const labels = createLabelLayer(labelCanvas, { vps, provinceSize });
  labels.setStateLabels(
    stateLabels(
      model,
      grid,
      world.states.map((s) => s.name),
      labels.measureStateEm,
    ),
  );
  let labelMs = 0;
  const relabelCountries = () => {
    const t0 = performance.now();
    labels.setCountryLabels(
      countryLabels(
        model,
        grid,
        world.provinceOwner,
        world.countries.map((c) => c.name),
        labels.measureCountryEm,
      ),
    );
    labelMs = performance.now() - t0;
  };
  relabelCountries();

  // --- Units ---
  let engineTags: readonly string[] = [];
  let playerIndex = 0;
  let stacks: UnitStack[] = [];
  let battles: Int32Array = new Int32Array(0);
  let pulseTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let placed: PlacedCounter[] = [];
  const selected = new Set<number>();
  let moveHandler: ((ids: number[], province: number) => void) | null = null;
  let shiftDown = false;
  window.addEventListener('keydown', (e) => (shiftDown = e.shiftKey));
  window.addEventListener('keyup', (e) => (shiftDown = e.shiftKey));
  const units = createUnitLayer(unitCanvas, {
    model,
    provinceSize,
    colorOf: (owner) => {
      const c = world.countryIndex.get(engineTags[owner] ?? '');
      return c === undefined ? [128, 128, 128] : world.countries[c]!.color;
    },
    isPlayer: (owner) => owner === playerIndex && playerIndex > 0,
  });

  // --- Lookup tables ---
  const colors = makeColorLut(model.provinceCount);
  const info = buildInfoLut(model, world.provinceOwner);
  renderer.setInfo(info);
  let mode: MapMode = MAP_MODES[0]!;
  let repaintMs = 0;
  const repaint = () => {
    const t0 = performance.now();
    mode.paint(world, colors);
    renderer.setColors(colors);
    repaintMs = performance.now() - t0;
  };

  // --- UI ---
  const setup = world.setup;
  const topbar = createTopBar(root, {
    date: formatLongDate(setup?.start_date ?? ''),
    scenario: setup?.name ?? '',
    modes: MAP_MODES,
    onMode: (id) => setMode(id),
    edgeScroll: localStorage.getItem('warroom.edgeScroll') !== 'off',
    onEdgeScroll: (on) => {
      controls.edgeScroll = on;
      localStorage.setItem('warroom.edgeScroll', on ? 'on' : 'off');
    },
    ...(options.notice ? { notice: options.notice } : {}),
  });
  const tooltip = createTooltip(root);
  const statusbar = createStatusBar(root);
  const highlight: Highlight = { hoverProvince: -1, hoverState: -1, selectedState: -1 };
  const panel = createStatePanel(mapArea, () => selectState(-1));

  const viewOf = (): Viewport => ({
    width: mapArea.clientWidth || 1,
    height: mapArea.clientHeight || 1,
  });

  // --- Render loop: only when dirty ---
  let scheduled = false;
  let lastTime = 0;
  let frameWaiters: (() => void)[] = [];
  const requestFrame = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(frame);
  };
  const frame = (now: number) => {
    scheduled = false;
    const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 1 / 60;
    lastTime = now;
    const moving = controls.update(dt);
    const cam = controls.camera;
    renderer.setBorders(
      mode.borders,
      smoothstep(16, 34, provinceSize * cam.zoom),
      0.35 + 0.65 * smoothstep(24, 70, stateSize * cam.zoom),
    );
    renderer.setHighlight(highlight);
    renderer.render(cam);
    labels.draw(cam);
    placed = units.draw(cam, stacks, selected, battles, performance.now());
    // Keep the battle markers pulsing while any are on the map.
    if (battles.length > 0 && !pulseTimer)
      pulseTimer = setTimeout(() => {
        pulseTimer = 0;
        requestFrame();
      }, 80);
    if (controls.pointer) updateHover(controls.pointer);
    statusbar.setZoom(`×${cam.zoom.toFixed(2)}`);
    statusbar.setPerf(
      `frame ${renderer.stats.renderMs.toFixed(1)} ms · repaint ${repaintMs.toFixed(1)} ms`,
    );
    if (moving) requestFrame();
    else lastTime = 0;
    const waiters = frameWaiters;
    frameWaiters = [];
    for (const w of waiters) w();
  };

  // --- Hover and selection ---
  let lastPointer: { x: number; y: number } | null = null;
  const updateHover = (pos: { x: number; y: number } | null) => {
    lastPointer = pos;
    if (!pos) {
      tooltip.hide();
      statusbar.setCursor('');
      if (highlight.hoverProvince !== -1) {
        highlight.hoverProvince = -1;
        highlight.hoverState = -1;
        requestFrame();
      }
      return;
    }
    const [mx, my] = screenToMap(controls.camera, controls.view, pos.x, pos.y);
    const xi = Math.floor(mx);
    const yi = Math.floor(my);
    const p =
      xi >= 0 && yi >= 0 && xi < model.width && yi < model.height
        ? model.pixelProvince[yi * model.width + xi]!
        : -1;
    if (p < 0) {
      updateHover(null);
      return;
    }
    const [lon, lat] = projection.toLonLat(mx, my);
    statusbar.setCursor(
      `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`,
    );
    const state = model.state[p]!;
    const hoverState = mode.hoverScope === 'state' ? state : -1;
    if (p !== highlight.hoverProvince || hoverState !== highlight.hoverState) {
      highlight.hoverProvince = p;
      highlight.hoverState = hoverState;
      requestFrame();
    }
    const rect = mapArea.getBoundingClientRect();
    tooltip.show(describeProvince(world, p), pos.x + rect.left, pos.y + rect.top);
  };

  const selectState = (state: number) => {
    highlight.selectedState = state;
    if (state >= 0) panel.show(describeState(world, state));
    else panel.hide();
    requestFrame();
  };

  const controls = createCameraControls(mapArea, model.width, model.height, viewOf(), {
    requestFrame,
    onHover: (pos) => updateHover(pos),
    onClick: (pos, button) => {
      const [mx, my] = screenToMap(controls.camera, controls.view, pos.x, pos.y);
      const xi = Math.floor(mx);
      const yi = Math.floor(my);
      const inside = xi >= 0 && yi >= 0 && xi < model.width && yi < model.height;
      if (button === 2 && selected.size > 0) {
        // Move order for the selected divisions.
        if (inside && moveHandler) {
          const p = model.pixelProvince[yi * model.width + xi]!;
          if (p >= 0 && model.kind[p] === KIND_LAND) moveHandler([...selected], p);
        }
        return;
      }
      if (button !== 0) {
        selectState(-1);
        return;
      }
      const hit = hitCounter(placed, pos.x, pos.y);
      if (hit && hit.stack.owner === playerIndex && playerIndex > 0) {
        if (!shiftDown) selected.clear();
        for (const id of hit.stack.ids) selected.add(id);
        selectState(-1);
        return;
      }
      if (selected.size > 0) {
        selected.clear();
        requestFrame();
      }
      if (xi < 0 || yi < 0 || xi >= model.width || yi >= model.height) return selectState(-1);
      const s = model.state[model.pixelProvince[yi * model.width + xi]!]!;
      selectState(s === highlight.selectedState ? -1 : s);
    },
  });
  controls.edgeScroll = localStorage.getItem('warroom.edgeScroll') !== 'off';

  // Occupation stripes (political mode only).
  const occupation = makeColorLut(model.provinceCount);
  let control: { owner: Uint16Array; controller: Uint16Array; tags: readonly string[] } | null =
    null;
  const paintOccupation = () => {
    if (!control || mode.id !== 'political') occupation.fill(0);
    else {
      const { tags } = control;
      buildOccupationLut(
        control.owner,
        control.controller,
        (c) => {
          const i = world.countryIndex.get(tags[c] ?? '');
          return i === undefined ? undefined : world.countries[i]!.color;
        },
        occupation,
      );
    }
    renderer.setOccupation(occupation);
  };

  const setMode = (id: string) => {
    const next = MAP_MODES.find((m) => m.id === id);
    if (!next) return;
    mode = next;
    paintOccupation();
    topbar.setMode(id);
    repaint();
    if (lastPointer) updateHover(lastPointer);
    requestFrame();
  };

  window.addEventListener('keydown', (e) => {
    if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      selectState(-1);
      selected.clear();
      requestFrame();
    }
    const m = MAP_MODES.find((mm) => mm.hotkey === e.key);
    if (m) setMode(m.id);
  });

  const resize = () => {
    const view = viewOf();
    const dpr = window.devicePixelRatio || 1;
    controls.setView(view);
    renderer.resize(view, dpr);
    labels.resize(view, dpr);
    units.resize(view, dpr);
    requestFrame();
  };
  new ResizeObserver(resize).observe(mapArea);
  resize();
  setMode(mode.id);

  /** Repaints after an ownership change; returns the repaint time (labels excluded). */
  const ownershipChanged = (t0: number) => {
    updateInfoOwners(info, world.provinceOwner);
    renderer.setInfo(info);
    repaint();
    const ms = performance.now() - t0;
    relabelCountries();
    if (highlight.selectedState >= 0) panel.show(describeState(world, highlight.selectedState));
    requestFrame();
    return ms;
  };

  return {
    setMode,
    setCamera(cam) {
      controls.camera = { ...controls.camera, ...cam };
      requestFrame();
    },
    getCamera: () => controls.camera,
    hoverMap(x, y) {
      const view = controls.view;
      const cam = controls.camera;
      updateHover({
        x: (x - cam.x) * cam.zoom + view.width / 2,
        y: (y - cam.y) * cam.zoom + view.height / 2,
      });
    },
    selectState,
    applyOwners(owner, engineTags) {
      const t0 = performance.now();
      if (!applyEngineOwners(world, owner, engineTags)) return 0;
      return ownershipChanged(t0);
    },
    applyControl(owner, controller, tags) {
      control = { owner, controller, tags };
      paintOccupation();
      requestFrame();
    },
    transferState(state, tag) {
      const country = world.countryIndex.get(tag);
      if (country === undefined) return -1;
      const t0 = performance.now();
      setStateOwner(world, state, country);
      return ownershipChanged(t0);
    },
    stats: () => ({ ...renderer.stats, repaintMs, labelMs }),
    setDate: (text) => topbar.setDate(text),
    setUnits(view) {
      stacks = groupUnits(view);
      battles = view.battles;
      // Drop selected divisions that no longer exist.
      const alive = new Set(view.id);
      for (const id of [...selected]) if (!alive.has(id)) selected.delete(id);
      requestFrame();
    },
    setPlayer(index, tags) {
      playerIndex = index;
      engineTags = tags;
      selected.clear();
      requestFrame();
    },
    onMoveOrder(handler) {
      moveHandler = handler;
    },
    selectedUnits: () => [...selected],
    mapToPage(x, y) {
      const cam = controls.camera;
      const view = controls.view;
      const rect = mapArea.getBoundingClientRect();
      return [
        (x - cam.x) * cam.zoom + view.width / 2 + rect.left,
        (y - cam.y) * cam.zoom + view.height / 2 + rect.top,
      ];
    },
    slots: { time: topbar.timeSlot, player: topbar.playerSlot },
    frame: () =>
      new Promise((resolve) => {
        frameWaiters.push(resolve);
        requestFrame();
      }),
  };
}
