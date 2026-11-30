/**
 * Mouse and keyboard input for the map camera: drag to pan, wheel to zoom toward the cursor
 * (smoothly animated), WASD/arrow keys, +/- keys and optional edge scrolling. It only changes
 * the camera; whoever owns the render loop calls `update(dt)` each frame while `active`.
 */
import {
  clampCamera,
  edgeScrollVelocity,
  makeLimits,
  zoomAt,
  panBy,
  type Camera,
  type CameraLimits,
  type Viewport,
} from './camera.ts';

export interface CameraControls {
  camera: Camera;
  readonly view: Viewport;
  edgeScroll: boolean;
  /** Pointer position in screen px, or null when outside the map. */
  readonly pointer: { x: number; y: number } | null;
  setView(view: Viewport): void;
  /** Advances keyboard, edge and zoom motion. Returns true while still moving. */
  update(dtSeconds: number): boolean;
  dispose(): void;
}

export interface ControlCallbacks {
  /** Something changed; schedule a frame. */
  requestFrame(): void;
  /** Pointer moved (screen px) or left the map (null). */
  onHover(pos: { x: number; y: number } | null): void;
  /** A click that was not a drag. */
  onClick(pos: { x: number; y: number }, button: number): void;
}

const KEY_PAN_SPEED = 800; // CSS px per second
const DRAG_THRESHOLD = 4;
const ZOOM_SMOOTHING = 16; // per second; higher = snappier

export function createCameraControls(
  element: HTMLElement,
  mapWidth: number,
  mapHeight: number,
  initialView: Viewport,
  callbacks: ControlCallbacks,
): CameraControls {
  let view = initialView;
  let limits: CameraLimits = makeLimits(mapWidth, mapHeight, view);
  let camera: Camera = clampCamera(
    { x: mapWidth / 2, y: mapHeight / 2, zoom: limits.minZoom / 0.9 },
    view,
    limits,
  );
  let pointer: { x: number; y: number } | null = null;
  let drag: { x: number; y: number; moved: number; button: number } | null = null;
  let targetZoom = camera.zoom;
  let zoomAnchor: [number, number] = [view.width / 2, view.height / 2];
  const keys = new Set<string>();
  let edgeScroll = true;

  const local = (e: MouseEvent) => {
    const r = element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    const p = local(e);
    drag = { ...p, moved: 0, button: e.button };
    element.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    pointer = p;
    if (drag) {
      const dx = p.x - drag.x;
      const dy = p.y - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved >= DRAG_THRESHOLD) {
        camera = panBy(camera, view, limits, dx, dy);
        element.classList.add('dragging');
      }
      drag.x = p.x;
      drag.y = p.y;
    }
    callbacks.onHover(p);
    callbacks.requestFrame();
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!drag) return;
    const wasClick = drag.moved < DRAG_THRESHOLD;
    const button = drag.button;
    drag = null;
    element.classList.remove('dragging');
    if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId);
    if (wasClick) callbacks.onClick(local(e), button);
  };
  const onPointerLeave = () => {
    if (drag) return;
    pointer = null;
    callbacks.onHover(null);
    callbacks.requestFrame();
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    targetZoom = Math.min(
      limits.maxZoom,
      Math.max(limits.minZoom, targetZoom * Math.exp(-delta * 0.0018)),
    );
    const p = local(e);
    zoomAnchor = [p.x, p.y];
    callbacks.requestFrame();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      keys.add(k);
      e.preventDefault();
      callbacks.requestFrame();
    } else if (k === '+' || k === '=' || k === '-' || k === '_') {
      targetZoom = Math.min(
        limits.maxZoom,
        Math.max(limits.minZoom, targetZoom * (k === '-' || k === '_' ? 1 / 1.5 : 1.5)),
      );
      zoomAnchor = [view.width / 2, view.height / 2];
      callbacks.requestFrame();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.key.toLowerCase());
  };
  const onBlur = () => keys.clear();
  const onContextMenu = (e: Event) => e.preventDefault();

  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerUp);
  element.addEventListener('pointercancel', onPointerUp);
  element.addEventListener('pointerleave', onPointerLeave);
  element.addEventListener('wheel', onWheel, { passive: false });
  element.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return {
    get camera() {
      return camera;
    },
    set camera(c: Camera) {
      camera = clampCamera(c, view, limits);
      targetZoom = camera.zoom;
    },
    get view() {
      return view;
    },
    get pointer() {
      return pointer;
    },
    get edgeScroll() {
      return edgeScroll;
    },
    set edgeScroll(on: boolean) {
      edgeScroll = on;
    },
    setView(v) {
      const keepZoom = camera.zoom;
      view = v;
      limits = makeLimits(mapWidth, mapHeight, view);
      camera = clampCamera({ ...camera, zoom: keepZoom }, view, limits);
      targetZoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, targetZoom));
    },
    update(dt) {
      let moving = false;
      // Keyboard panning.
      let vx = 0;
      let vy = 0;
      if (keys.has('a') || keys.has('arrowleft')) vx -= 1;
      if (keys.has('d') || keys.has('arrowright')) vx += 1;
      if (keys.has('w') || keys.has('arrowup')) vy -= 1;
      if (keys.has('s') || keys.has('arrowdown')) vy += 1;
      vx *= KEY_PAN_SPEED;
      vy *= KEY_PAN_SPEED;
      // Edge scrolling.
      if (edgeScroll && pointer && !drag && document.hasFocus()) {
        const [ex, ey] = edgeScrollVelocity(view, pointer.x, pointer.y);
        vx += ex;
        vy += ey;
      }
      if (vx !== 0 || vy !== 0) {
        camera = panBy(camera, view, limits, -vx * dt, -vy * dt);
        moving = true;
      }
      // Smooth zoom toward the target, anchored at the cursor.
      if (Math.abs(Math.log(targetZoom / camera.zoom)) > 0.002) {
        const k = 1 - Math.exp(-ZOOM_SMOOTHING * dt);
        const factor = Math.pow(targetZoom / camera.zoom, k);
        camera = zoomAt(camera, view, limits, zoomAnchor[0], zoomAnchor[1], factor);
        moving = true;
      } else if (targetZoom !== camera.zoom) {
        camera = zoomAt(
          camera,
          view,
          limits,
          zoomAnchor[0],
          zoomAnchor[1],
          targetZoom / camera.zoom,
        );
      }
      return moving;
    },
    dispose() {
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', onPointerUp);
      element.removeEventListener('pointercancel', onPointerUp);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}

/** True while the keyboard focus is in a text field, so map hotkeys stay out of the way. */
export function isTyping(): boolean {
  const a = document.activeElement;
  return (
    a instanceof HTMLInputElement ||
    a instanceof HTMLTextAreaElement ||
    a instanceof HTMLSelectElement
  );
}
