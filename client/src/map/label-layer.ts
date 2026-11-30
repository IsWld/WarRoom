/**
 * Draws map text and markers on a 2D canvas laid over the WebGL map: country names (big,
 * letter-spaced serif), state names at closer zoom, and victory-point markers. Placement
 * comes from labels.ts; this file only decides visibility and draws.
 */
import { mapToScreen, visibleRect, type Camera, type Viewport } from './camera.ts';
import type { PlacedLabel } from './labels.ts';

export interface VpMarker {
  x: number;
  y: number;
  points: number;
}

export interface LabelLayer {
  /** Text width in em for a country label, measured with the real font. */
  measureCountryEm(text: string): number;
  measureStateEm(text: string): number;
  setCountryLabels(labels: PlacedLabel[]): void;
  setStateLabels(labels: PlacedLabel[]): void;
  resize(view: Viewport, dpr: number): void;
  draw(cam: Camera): void;
}

const COUNTRY_FONT = "Georgia, 'Times New Roman', serif";
const STATE_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const COUNTRY_SPACING = 0.16; // em
const STATE_SPACING = 0.08;

export interface LabelLayerOptions {
  vps: VpMarker[];
  /** Typical province size in map pixels, to decide when markers appear. */
  provinceSize: number;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function createLabelLayer(
  canvas: HTMLCanvasElement,
  options: LabelLayerOptions,
): LabelLayer {
  const ctx = canvas.getContext('2d')!;
  let view: Viewport = { width: 1, height: 1 };
  let dpr = 1;
  let countries: PlacedLabel[] = [];
  let states: PlacedLabel[] = [];
  let typicalState = 10;

  const measure = (font: string, spacing: number, text: string) => {
    ctx.save();
    ctx.font = `600 100px ${font}`;
    ctx.letterSpacing = `${spacing * 100}px`;
    const width = ctx.measureText(text).width / 100;
    ctx.restore();
    return width;
  };

  /** Draws text centered at the origin, letter-spaced, with a soft halo. */
  const drawText = (
    text: string,
    size: number,
    font: string,
    spacing: number,
    fill: string,
    halo: string,
  ) => {
    ctx.font = `600 ${size}px ${font}`;
    ctx.letterSpacing = `${spacing * size}px`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // letterSpacing adds space after the last glyph too; shift by half of it to stay centered.
    const dx = (spacing * size) / 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = halo;
    ctx.lineWidth = Math.max(2, size * 0.12);
    ctx.strokeText(text, dx, 0);
    ctx.fillStyle = fill;
    ctx.fillText(text, dx, 0);
  };

  const emCache = new Map<string, number>();
  const countryEm = (text: string) => {
    let v = emCache.get(text);
    if (v === undefined) emCache.set(text, (v = measure(COUNTRY_FONT, COUNTRY_SPACING, text)));
    return v;
  };

  return {
    measureCountryEm: (text) => measure(COUNTRY_FONT, COUNTRY_SPACING, text),
    measureStateEm: (text) => measure(STATE_FONT, STATE_SPACING, text.toUpperCase()),
    setCountryLabels(labels) {
      countries = labels;
    },
    setStateLabels(labels) {
      states = labels;
      // Median state label size: state names appear once a typical one is readable.
      const sizes = labels.map((l) => l.size).sort((a, b) => a - b);
      typicalState = sizes[Math.floor(sizes.length / 2)] ?? 10;
    },
    resize(v, ratio) {
      view = v;
      dpr = ratio;
      canvas.width = Math.max(1, Math.round(v.width * ratio));
      canvas.height = Math.max(1, Math.round(v.height * ratio));
    },
    draw(cam) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const [vx0, vy0, vx1, vy1] = visibleRect(cam, view);
      const onScreen = (l: { x: number; y: number }, padMap: number) =>
        l.x > vx0 - padMap && l.x < vx1 + padMap && l.y > vy0 - padMap && l.y < vy1 + padMap;

      const stateVisibility = smoothstep(20, 28, typicalState * cam.zoom);
      const vpVisibility = smoothstep(40, 55, options.provinceSize * cam.zoom);
      const taken: [number, number, number, number][] = [];
      const free = (x0: number, y0: number, x1: number, y1: number) =>
        !taken.some((r) => x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]);

      // Country names: decided first so state names can keep clear of the prominent ones,
      // drawn last so they sit on top. Faint once state names take over, gone up close.
      const countryAlpha =
        (1 - 0.5 * stateVisibility) * (1 - smoothstep(70, 140, options.provinceSize * cam.zoom));
      const countryDraws: { l: PlacedLabel; x: number; y: number; size: number; alpha: number }[] =
        [];
      for (const l of countries) {
        const fit = l.size * cam.zoom;
        if (fit < 9 || countryAlpha <= 0) continue;
        if (!onScreen(l, l.size * 10)) continue;
        const alpha = countryAlpha * smoothstep(9, 13, fit) * (1 - smoothstep(110, 190, fit));
        if (alpha <= 0) continue;
        const size = Math.min(fit, 110);
        const [x, y] = mapToScreen(cam, view, l.x, l.y);
        countryDraws.push({ l, x, y, size, alpha });
        if (alpha > 0.6) {
          // Axis-aligned box of the rotated text.
          const half = (countryEm(l.text) * size) / 2;
          const hx = Math.abs(Math.cos(l.angle)) * half + Math.abs(Math.sin(l.angle)) * size * 0.4;
          const hy = Math.abs(Math.sin(l.angle)) * half + Math.abs(Math.cos(l.angle)) * size * 0.4;
          if (l.angle === 0) taken.push([x - hx, y - hy, x + hx, y + hy]);
          else {
            // Rotated: reserve a band of small boxes along the baseline instead of one big box.
            const steps = Math.max(2, Math.ceil((half * 2) / size));
            for (let k = 0; k <= steps; k++) {
              const t = -half + (2 * half * k) / steps;
              const bx = x + Math.cos(l.angle) * t;
              const by = y + Math.sin(l.angle) * t;
              taken.push([bx - size * 0.45, by - size * 0.45, bx + size * 0.45, by + size * 0.45]);
            }
          }
        }
      }

      // Victory points.
      if (vpVisibility > 0) {
        ctx.globalAlpha = vpVisibility;
        for (const vp of options.vps) {
          if (!onScreen(vp, 10 / cam.zoom)) continue;
          const [x, y] = mapToScreen(cam, view, vp.x, vp.y);
          const capital = vp.points >= 20;
          const r = capital ? 4.5 : 2.2 + Math.min(1.6, vp.points * 0.3);
          ctx.beginPath();
          if (capital) ctx.rect(x - r, y - r, r * 2, r * 2);
          else ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = capital ? '#f3dfa2' : '#f4f1e8';
          ctx.strokeStyle = 'rgba(16, 14, 10, 0.9)';
          ctx.lineWidth = 1.5;
          ctx.fill();
          ctx.stroke();
          taken.push([x - r - 2, y - r - 2, x + r + 2, y + r + 2]);
          if (cam.zoom * options.provinceSize > 70) {
            ctx.font = `700 10px ${STATE_FONT}`;
            ctx.letterSpacing = '0px';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(16, 14, 10, 0.75)';
            ctx.strokeText(String(vp.points), x + r + 3, y);
            ctx.fillStyle = '#f4f1e8';
            ctx.fillText(String(vp.points), x + r + 3, y);
          }
        }
        ctx.globalAlpha = 1;
      }

      // State names, greedily skipping overlaps.
      if (stateVisibility > 0) {
        for (const l of states) {
          if (!onScreen(l, 60 / cam.zoom)) continue;
          const fit = l.size * cam.zoom;
          if (fit < 8) continue;
          const size = Math.min(15, Math.max(10, fit));
          const [x, y] = mapToScreen(cam, view, l.x, l.y);
          const text = l.text.toUpperCase();
          ctx.font = `600 ${size}px ${STATE_FONT}`;
          ctx.letterSpacing = `${STATE_SPACING * size}px`;
          const half = ctx.measureText(text).width / 2;
          const box: [number, number, number, number] = [
            x - half,
            y - size * 0.6,
            x + half,
            y + size * 0.6,
          ];
          if (!free(...box)) continue;
          taken.push(box);
          ctx.globalAlpha = stateVisibility * smoothstep(8, 11, fit);
          ctx.save();
          ctx.translate(x, y);
          drawText(
            text,
            size,
            STATE_FONT,
            STATE_SPACING,
            'rgba(28, 24, 18, 0.85)',
            'rgba(240, 232, 210, 0.35)',
          );
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }

      for (const d of countryDraws) {
        ctx.globalAlpha = d.alpha;
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(d.l.angle);
        drawText(
          d.l.text,
          d.size,
          COUNTRY_FONT,
          COUNTRY_SPACING,
          'rgba(22, 19, 14, 0.82)',
          'rgba(250, 244, 226, 0.22)',
        );
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
  };
}
