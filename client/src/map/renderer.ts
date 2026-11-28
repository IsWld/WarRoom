/**
 * WebGL2 map renderer. It knows nothing about countries or game rules: it takes the map
 * model's province bitmap once, and per-province color and info tables whenever they change.
 * Repainting the map after an ownership change is a texSubImage2D of the small lookup
 * tables, never a re-upload of the bitmap.
 */
import type { MapModel } from '../../../engine/src/map/model.ts';
import type { Camera, Viewport } from './camera.ts';
import { LUT_WIDTH, lutRows } from './lookup.ts';
import type { BorderStyle } from './map-modes.ts';
import { MAP_FRAGMENT_SHADER, MAP_VERTEX_SHADER } from './shaders.ts';

export interface Highlight {
  hoverProvince: number;
  hoverState: number;
  selectedState: number;
}

export interface Graticule {
  /** Pixels per degree of longitude and latitude, and lon/lat of the map's top-left corner. */
  pxPerLon: number;
  pxPerLat: number;
  lon0: number;
  lat0: number;
}

export interface RenderStats {
  /** CPU time of the last render call (GPU work is asynchronous). */
  renderMs: number;
  /** CPU time of the last lookup-table upload. */
  uploadMs: number;
}

export interface MapRenderer {
  readonly gl: WebGL2RenderingContext;
  readonly stats: RenderStats;
  setColors(rgba: Uint8Array): void;
  /** RGBA8 occupier table (same layout as the color table); alpha 255 marks occupied. */
  setOccupation(rgba: Uint8Array): void;
  setInfo(info: Uint16Array): void;
  setHighlight(h: Highlight): void;
  setBorders(style: BorderStyle, provinceFade: number, stateFade: number): void;
  setGraticule(g: Graticule | null): void;
  /** Sizes the drawing buffer to the canvas's CSS size × devicePixelRatio. */
  resize(view: Viewport, dpr: number): void;
  render(cam: Camera): void;
  dispose(): void;
}

export class RendererError extends Error {}

/** Checks WebGL2 support and texture size limits before any loading work is done. */
export function checkWebGl(
  canvas: HTMLCanvasElement,
  mapWidth: number,
  mapHeight: number,
): string | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) return 'This browser does not support WebGL2, which WarRoom needs to draw the map.';
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  if (max < mapWidth || max < mapHeight) {
    return (
      `Your graphics driver allows textures up to ${max}×${max} pixels, but the map is ` +
      `${mapWidth}×${mapHeight}. Try another browser or enable hardware acceleration.`
    );
  }
  return null;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new RendererError(`Shader compile failed: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram()!;
  const vs = compile(gl, gl.VERTEX_SHADER, MAP_VERTEX_SHADER);
  const fs = compile(gl, gl.FRAGMENT_SHADER, MAP_FRAGMENT_SHADER);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new RendererError(`Shader link failed: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

function texture(gl: WebGL2RenderingContext, unit: number, filter: number): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

export function createMapRenderer(
  canvas: HTMLCanvasElement,
  model: Pick<MapModel, 'width' | 'height' | 'pixelProvince' | 'provinceCount'>,
  coast: Uint8Array,
): MapRenderer {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false });
  if (!gl) throw new RendererError('WebGL2 is not available.');
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  if (maxSize < model.width || maxSize < model.height)
    throw new RendererError(`MAX_TEXTURE_SIZE ${maxSize} is smaller than the map.`);

  const program = link(gl);
  gl.useProgram(program);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const { width, height } = model;
  const rows = lutRows(model.provinceCount);

  const provinceTex = texture(gl, 0, gl.NEAREST);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.R16UI,
    width,
    height,
    0,
    gl.RED_INTEGER,
    gl.UNSIGNED_SHORT,
    model.pixelProvince,
  );
  const colorTex = texture(gl, 1, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, LUT_WIDTH, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const infoTex = texture(gl, 2, gl.NEAREST);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA16UI,
    LUT_WIDTH,
    rows,
    0,
    gl.RGBA_INTEGER,
    gl.UNSIGNED_SHORT,
    null,
  );
  const coastTex = texture(gl, 3, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, width, height, 0, gl.RG, gl.UNSIGNED_BYTE, coast);

  const occupyTex = texture(gl, 4, gl.NEAREST);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    LUT_WIDTH,
    rows,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array(LUT_WIDTH * rows * 4),
  );

  const u = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1i(u('uProvince'), 0);
  gl.uniform1i(u('uColor'), 1);
  gl.uniform1i(u('uInfo'), 2);
  gl.uniform1i(u('uCoast'), 3);
  gl.uniform1i(u('uOccupy'), 4);
  gl.uniform2f(u('uMapSize'), width, height);
  const loc = {
    viewport: u('uViewport'),
    center: u('uCenter'),
    zoom: u('uZoom'),
    dpr: u('uDpr'),
    hoverProvince: u('uHoverProvince'),
    hoverState: u('uHoverState'),
    selectedState: u('uSelectedState'),
    widths: u('uWidths'),
    alphas: u('uAlphas'),
    grid: u('uGrid'),
  };
  gl.uniform1i(loc.hoverProvince, -1);
  gl.uniform1i(loc.hoverState, -1);
  gl.uniform1i(loc.selectedState, -1);
  gl.uniform4f(loc.grid, 0, 0, 0, 0);

  let dpr = 1;
  const stats: RenderStats = { renderMs: 0, uploadMs: 0 };
  let style: BorderStyle | null = null;
  let fades = [1, 1];

  return {
    gl,
    stats,
    setColors(rgba) {
      const t0 = performance.now();
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LUT_WIDTH, rows, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      stats.uploadMs = performance.now() - t0;
    },
    setOccupation(rgba) {
      gl.activeTexture(gl.TEXTURE4);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LUT_WIDTH, rows, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    },
    setInfo(info) {
      gl.activeTexture(gl.TEXTURE2);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        LUT_WIDTH,
        rows,
        gl.RGBA_INTEGER,
        gl.UNSIGNED_SHORT,
        info,
      );
    },
    setHighlight(h) {
      gl.uniform1i(loc.hoverProvince, h.hoverProvince);
      gl.uniform1i(loc.hoverState, h.hoverState);
      gl.uniform1i(loc.selectedState, h.selectedState);
    },
    setBorders(s, provinceFade, stateFade) {
      style = s;
      fades = [provinceFade, stateFade];
    },
    setGraticule(g) {
      if (g) gl.uniform4f(loc.grid, g.pxPerLon, g.pxPerLat, g.lon0, g.lat0);
      else gl.uniform4f(loc.grid, 0, 0, 0, 0);
    },
    resize(v, ratio) {
      dpr = ratio;
      const w = Math.max(1, Math.round(v.width * ratio));
      const h = Math.max(1, Math.round(v.height * ratio));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    },
    render(cam) {
      const t0 = performance.now();
      gl.viewport(0, 0, canvas.width, canvas.height);
      // Snap the center to device pixels so lines do not shimmer while panning.
      const z = cam.zoom * dpr;
      const cx = Math.round(cam.x * z) / z;
      const cy = Math.round(cam.y * z) / z;
      gl.uniform2f(loc.viewport, canvas.width, canvas.height);
      gl.uniform2f(loc.center, cx, cy);
      gl.uniform1f(loc.zoom, z);
      gl.uniform1f(loc.dpr, dpr);
      if (style) {
        // Lines grow a little when zoomed far in so they stay proportionate.
        const grow = Math.min(1.6, Math.max(1, Math.log2(Math.max(1, cam.zoom)) * 0.25 + 0.85));
        gl.uniform4f(
          loc.widths,
          style.country * grow,
          style.state * grow,
          style.province,
          style.coast * grow,
        );
        gl.uniform4f(
          loc.alphas,
          style.countryAlpha,
          style.stateAlpha * fades[1]!,
          style.provinceAlpha * fades[0]!,
          1,
        );
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      stats.renderMs = performance.now() - t0;
    },
    dispose() {
      for (const t of [provinceTex, colorTex, infoTex, coastTex, occupyTex]) gl.deleteTexture(t);
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
    },
  };
}
