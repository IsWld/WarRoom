import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCamera,
  edgeScrollVelocity,
  fitZoom,
  makeLimits,
  mapToScreen,
  panBy,
  screenToMap,
  visibleRect,
  zoomAt,
} from '../src/map/camera.ts';

const view = { width: 1600, height: 900 };
const limits = makeLimits(3072, 3160, view);

test('screen and map coordinates round-trip', () => {
  const cam = { x: 1000, y: 1500, zoom: 2.5 };
  const [mx, my] = screenToMap(cam, view, 123, 456);
  const [sx, sy] = mapToScreen(cam, view, mx, my);
  assert.ok(Math.abs(sx - 123) < 1e-9 && Math.abs(sy - 456) < 1e-9);
  assert.deepEqual(screenToMap(cam, view, 800, 450), [1000, 1500]);
});

test('zoomAt keeps the map point under the cursor fixed', () => {
  const cam = { x: 1500, y: 1500, zoom: 1 };
  const before = screenToMap(cam, view, 300, 200);
  const next = zoomAt(cam, view, limits, 300, 200, 2);
  assert.equal(next.zoom, 2);
  const after = screenToMap(next, view, 300, 200);
  assert.ok(Math.abs(before[0] - after[0]) < 1e-9);
  assert.ok(Math.abs(before[1] - after[1]) < 1e-9);
});

test('zoom is limited and a small map stays centered', () => {
  const fit = fitZoom(3072, 3160, view);
  assert.ok(Math.abs(limits.minZoom - fit * 0.9) < 1e-12);
  const out = zoomAt({ x: 100, y: 100, zoom: 1 }, view, limits, 0, 0, 1e-6);
  assert.equal(out.zoom, limits.minZoom);
  assert.equal(out.x, 1536);
  assert.ok(out.y > 1500 && out.y < 1660, `y ${out.y}`); // within the margin of center
  const near = zoomAt({ x: 100, y: 100, zoom: 1 }, view, limits, 0, 0, 1e6);
  assert.equal(near.zoom, limits.maxZoom);
});

test('panning cannot push the map off screen (no horizontal wrap)', () => {
  const cam = { x: 1500, y: 1500, zoom: 2 };
  const far = panBy(cam, view, limits, 1e6, 0);
  const [x0] = visibleRect(far, view);
  assert.ok(x0 >= -limits.margin / 2 - 1e-9, `left edge ${x0}`);
  const other = panBy(cam, view, limits, -1e6, 0);
  const [, , x1] = visibleRect(other, view);
  assert.ok(x1 <= 3072 + limits.margin / 2 + 1e-9);
  // Dragging right by 100 px moves the view left by 50 map px at zoom 2.
  assert.equal(panBy(cam, view, limits, 100, 0).x, 1450);
  assert.deepEqual(clampCamera(cam, view, limits), cam);
});

test('edge scrolling only near the edges', () => {
  assert.deepEqual(edgeScrollVelocity(view, 800, 450), [0, 0]);
  const [vx, vy] = edgeScrollVelocity(view, 0, 450);
  assert.ok(vx < 0);
  assert.equal(vy, 0);
  assert.ok(edgeScrollVelocity(view, 1599, 899)[1] > 0);
});
