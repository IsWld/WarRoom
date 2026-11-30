/**
 * Draws division counters and move arrows on a 2D canvas above the labels. Counters only
 * appear once provinces are big enough on screen, so the far view stays clean.
 */
import type { MapModel } from '../../../engine/src/map/model.ts';
import { mapToScreen, type Camera, type Viewport } from './camera.ts';
import { placeCounters, type PlacedCounter, type UnitStack } from './units.ts';

export interface UnitLayer {
  resize(view: Viewport, dpr: number): void;
  /** Draws and returns the placed counters (for hit-testing). */
  /**
   * Draws and returns the placed counters (for hit-testing). `battles` are province indices
   * drawn with a pulsing ring (UI rule R3); `time` (ms) drives the pulse.
   */
  draw(
    cam: Camera,
    stacks: readonly UnitStack[],
    selected: ReadonlySet<number>,
    battles?: ArrayLike<number>,
    time?: number,
  ): PlacedCounter[];
}

export interface UnitLayerOptions {
  model: MapModel;
  provinceSize: number;
  colorOf(owner: number): readonly [number, number, number];
  isPlayer(owner: number): boolean;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function createUnitLayer(canvas: HTMLCanvasElement, options: UnitLayerOptions): UnitLayer {
  const ctx = canvas.getContext('2d')!;
  const { model } = options;
  let view: Viewport = { width: 1, height: 1 };
  let dpr = 1;

  const arrow = (x0: number, y0: number, x1: number, y1: number, color: string) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 8) return;
    const ux = (x1 - x0) / len;
    const uy = (y1 - y0) / len;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(x0 + ux * 14, y0 + uy * 14);
    ctx.lineTo(x1 - ux * 6, y1 - uy * 6);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - ux * 11 - uy * 6, y1 - uy * 11 + ux * 6);
    ctx.lineTo(x1 - ux * 11 + uy * 6, y1 - uy * 11 - ux * 6);
    ctx.closePath();
    ctx.fill();
  };

  return {
    resize(v, ratio) {
      view = v;
      dpr = ratio;
      canvas.width = Math.max(1, Math.round(v.width * ratio));
      canvas.height = Math.max(1, Math.round(v.height * ratio));
    },
    draw(cam, stacks, selected, battles = [], time = 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const alpha = smoothstep(14, 24, options.provinceSize * cam.zoom);
      if (alpha <= 0.01) return [];
      ctx.globalAlpha = alpha;
      const placed = placeCounters(stacks, model.centroidX, model.centroidY, cam, view);

      // Battles: the one pulsing marker on the map (R3), under the counters.
      const pulse = 0.55 + 0.45 * Math.sin(time / 220);
      for (let b = 0; b < battles.length; b++) {
        const p = battles[b]!;
        const [x, y] = mapToScreen(cam, view, model.centroidX[p]!, model.centroidY[p]!);
        if (x < -60 || y < -60 || x > view.width + 60 || y > view.height + 60) continue;
        ctx.strokeStyle = `rgba(232, 92, 70, ${0.35 + 0.55 * pulse})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, 26 + 6 * pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Move arrows for the player's moving stacks (selected ones brighter).
      for (const c of placed) {
        const s = c.stack;
        if (!s.moving || s.target < 0 || !options.isPlayer(s.owner)) continue;
        const [tx, ty] = mapToScreen(
          cam,
          view,
          model.centroidX[s.target]!,
          model.centroidY[s.target]!,
        );
        const isSel = s.ids.some((id) => selected.has(id));
        arrow(
          c.x + c.w / 2,
          c.y + c.h / 2,
          tx,
          ty,
          isSel ? 'rgba(236,200,110,0.95)' : 'rgba(236,200,110,0.5)',
        );
      }

      ctx.font = '600 11px ui-monospace, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const c of placed) {
        const s = c.stack;
        const [r, g, b] = options.colorOf(s.owner);
        const isSel = s.ids.some((id) => selected.has(id));
        // Shadow, body, owner color stripe.
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(c.x + 1.5, c.y + 2, c.w, c.h);
        ctx.fillStyle = '#16191c';
        ctx.fillRect(c.x, c.y, c.w, c.h);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(c.x, c.y, 7, c.h);
        // Strength (green) and organization (gold) bars along the bottom.
        const barW = c.w - 9;
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(c.x + 8, c.y + c.h - 5, barW, 2);
        ctx.fillRect(c.x + 8, c.y + c.h - 2.5, barW, 2);
        ctx.fillStyle = '#7fc46a';
        ctx.fillRect(c.x + 8, c.y + c.h - 5, (barW * s.strength) / 1000, 2);
        ctx.fillStyle = '#d8b45e';
        ctx.fillRect(c.x + 8, c.y + c.h - 2.5, (barW * s.organization) / 1000, 2);
        // Division count.
        ctx.fillStyle = options.isPlayer(s.owner) ? '#f2ecdc' : '#c9c3b4';
        ctx.fillText(String(s.ids.length), c.x + 8 + barW / 2, c.y + 9.5);
        ctx.strokeStyle = isSel ? '#ecc86e' : options.isPlayer(s.owner) ? '#5d666e' : '#3a4046';
        ctx.lineWidth = isSel ? 2 : 1;
        ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
      }
      ctx.globalAlpha = 1;
      return placed;
    },
  };
}
