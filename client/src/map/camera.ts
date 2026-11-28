/**
 * Camera math for the 2D map: pure functions, no DOM. Coordinates:
 *   - map space: province-bitmap pixels, origin top-left, y down;
 *   - screen space: CSS pixels of the map canvas, origin top-left, y down.
 * `zoom` is screen pixels per map pixel. The map does not wrap horizontally.
 */
export interface Camera {
  /** Map point shown at the center of the view. */
  x: number;
  y: number;
  zoom: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface CameraLimits {
  mapWidth: number;
  mapHeight: number;
  minZoom: number;
  maxZoom: number;
  /** Screen pixels the map edge may move inside the view. */
  margin: number;
}

/** Zoom at which the whole map fits the view. */
export function fitZoom(mapWidth: number, mapHeight: number, view: Viewport): number {
  return Math.min(view.width / mapWidth, view.height / mapHeight);
}

/** Limits for a map shown in a view: zoom out to slightly beyond fit, in to `maxZoom`. */
export function makeLimits(
  mapWidth: number,
  mapHeight: number,
  view: Viewport,
  maxZoom = 32,
): CameraLimits {
  const fit = fitZoom(mapWidth, mapHeight, view);
  return {
    mapWidth,
    mapHeight,
    minZoom: fit * 0.9,
    maxZoom: Math.max(maxZoom, fit * 2),
    margin: 48,
  };
}

export function screenToMap(cam: Camera, view: Viewport, sx: number, sy: number): [number, number] {
  return [cam.x + (sx - view.width / 2) / cam.zoom, cam.y + (sy - view.height / 2) / cam.zoom];
}

export function mapToScreen(cam: Camera, view: Viewport, mx: number, my: number): [number, number] {
  return [(mx - cam.x) * cam.zoom + view.width / 2, (my - cam.y) * cam.zoom + view.height / 2];
}

/** Clamps zoom to the limits and keeps the map on screen (centered if smaller than the view). */
export function clampCamera(cam: Camera, view: Viewport, limits: CameraLimits): Camera {
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, cam.zoom));
  const axis = (center: number, mapSize: number, viewSize: number) => {
    const half = viewSize / 2 / zoom;
    const margin = limits.margin / zoom;
    if (mapSize * zoom + 2 * limits.margin <= viewSize) return mapSize / 2;
    return Math.min(mapSize + margin - half, Math.max(half - margin, center));
  };
  return {
    zoom,
    x: axis(cam.x, limits.mapWidth, view.width),
    y: axis(cam.y, limits.mapHeight, view.height),
  };
}

/** Zooms by `factor` keeping the map point under screen point (sx, sy) fixed. */
export function zoomAt(
  cam: Camera,
  view: Viewport,
  limits: CameraLimits,
  sx: number,
  sy: number,
  factor: number,
): Camera {
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, cam.zoom * factor));
  const [mx, my] = screenToMap(cam, view, sx, sy);
  const next: Camera = {
    zoom,
    x: mx - (sx - view.width / 2) / zoom,
    y: my - (sy - view.height / 2) / zoom,
  };
  return clampCamera(next, view, limits);
}

/** Moves the view by a screen-space delta (dragging right moves the map right). */
export function panBy(
  cam: Camera,
  view: Viewport,
  limits: CameraLimits,
  dx: number,
  dy: number,
): Camera {
  return clampCamera({ ...cam, x: cam.x - dx / cam.zoom, y: cam.y - dy / cam.zoom }, view, limits);
}

/** Visible map rectangle [x0, y0, x1, y1]. */
export function visibleRect(cam: Camera, view: Viewport): [number, number, number, number] {
  const [x0, y0] = screenToMap(cam, view, 0, 0);
  const [x1, y1] = screenToMap(cam, view, view.width, view.height);
  return [x0, y0, x1, y1];
}

/**
 * Edge-scroll velocity in screen px per second for a pointer at (sx, sy): non-zero within
 * `band` pixels of a view edge, faster closer to the edge.
 */
export function edgeScrollVelocity(
  view: Viewport,
  sx: number,
  sy: number,
  band = 14,
  speed = 900,
): [number, number] {
  const axis = (p: number, size: number) => {
    if (p < band) return -speed * (1 - Math.max(0, p) / band);
    if (p > size - band) return speed * (1 - Math.max(0, size - p) / band);
    return 0;
  };
  return [axis(sx, view.width), axis(sy, view.height)];
}
