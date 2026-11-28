/**
 * GLSL ES 3.00 shaders for the map. One full-screen triangle; the fragment shader turns each
 * screen pixel into a map position, looks up the province and draws fill, water and borders.
 * See docs/design/map-rendering.md for the border logic.
 */

export const MAP_VERTEX_SHADER = /* glsl */ `#version 300 es
// Full-screen triangle from gl_VertexID; no vertex buffers needed.
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const MAP_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;

uniform usampler2D uProvince;  // R16UI: province index per map pixel
uniform sampler2D uColor;      // RGBA8: color per province (256 wide)
uniform usampler2D uInfo;      // RGBA16UI: owner+1, state+1, kind, terrain per province
uniform sampler2D uCoast;      // RG8 linear: distance to coast (r: water, g: land)
uniform sampler2D uOccupy;     // RGBA8: occupier color per province; a = 1 when occupied

uniform vec2 uMapSize;         // map size in pixels
uniform vec2 uViewport;        // drawing buffer size in device pixels
uniform vec2 uCenter;          // map point at the view center
uniform float uZoom;           // device pixels per map pixel
uniform float uDpr;            // device pixel ratio (line widths are in CSS px)

uniform int uHoverProvince;    // -1 for none
uniform int uHoverState;       // -1 for none
uniform int uSelectedState;    // -1 for none

// Half-widths in CSS px: country, state, province, coast.
uniform vec4 uWidths;
// Opacities: country, state, province (already faded by zoom), selection pulse.
uniform vec4 uAlphas;
// Graticule: pixels per degree (x, y), and the longitude/latitude of map pixel (0, 0).
uniform vec4 uGrid;

out vec4 outColor;

const vec3 BACKGROUND = vec3(0.043, 0.051, 0.059);
const vec3 COUNTRY_LINE = vec3(0.07, 0.07, 0.075);
const vec3 COAST_LINE = vec3(0.09, 0.12, 0.15);
const vec3 SELECT_LINE = vec3(0.98, 0.84, 0.45);

uint provinceAt(ivec2 t) {
  t = clamp(t, ivec2(0), ivec2(uMapSize) - 1);
  return texelFetch(uProvince, t, 0).r;
}
ivec2 lut(uint i) { return ivec2(int(i & 255u), int(i >> 8u)); }
uvec4 infoOf(uint i) { return texelFetch(uInfo, lut(i), 0); }
vec3 colorOf(uint i) { return texelFetch(uColor, lut(i), 0).rgb; }

// Distance from point p to the unit box of texel t, in map pixels.
float boxDistance(vec2 p, ivec2 t) {
  vec2 lo = vec2(t);
  vec2 d = max(lo - p, p - (lo + 1.0));
  return length(max(d, 0.0));
}

// Nearest distances (device px) to each border class around the current pixel.
float dCountry = 1e6;
float dState = 1e6;
float dProvince = 1e6;
float dSea = 1e6;
float dCoast = 1e6;
float dSelect = 1e6;

void consider(vec2 p, ivec2 t, uint c, uvec4 ci) {
  if (t.x < 0 || t.y < 0 || t.x >= int(uMapSize.x) || t.y >= int(uMapSize.y)) return;
  uint s = provinceAt(t);
  if (s == c) return;
  float d = boxDistance(p, t) * uZoom;
  uvec4 si = infoOf(s);
  bool cWater = ci.b != 0u;
  bool sWater = si.b != 0u;
  if (cWater != sWater) {
    dCoast = min(dCoast, d);
  } else if (cWater) {
    dSea = min(dSea, d);
  } else if (ci.r != si.r) {
    dCountry = min(dCountry, d);
  } else if (ci.g != si.g) {
    dState = min(dState, d);
  } else {
    dProvince = min(dProvince, d);
  }
  if (uSelectedState >= 0) {
    bool cSel = int(ci.g) - 1 == uSelectedState;
    bool sSel = int(si.g) - 1 == uSelectedState;
    if (cSel != sSel) dSelect = min(dSelect, d);
  }
}

// Coverage of a line of half-width w (device px) at distance d, anti-aliased over 1 px.
float line(float d, float w) {
  return 1.0 - smoothstep(w - 0.5, w + 0.5, d);
}

float gridLine(float coord, float spacing, float pxPerUnit) {
  float f = abs(fract(coord / spacing + 0.5) - 0.5) * spacing * pxPerUnit;
  return 1.0 - smoothstep(0.0, 1.0, f);
}

// --- Smooth borders when zoomed in -------------------------------------------------------
// Up close, pixel staircases would be obvious. Instead we treat each border class as a
// bilinear field over the four nearest texel centers (1 = same as the dominant province,
// 0 = different) and draw the line where the field crosses 0.5. Distance to that level set is
// (f - 0.5) / |grad f|. The fill follows the same rule (dominant province by bilinear weight),
// so fill and lines agree and corners are cut diagonally like marching squares.
uint sDominant;
float sCountry = 1e6;
float sState = 1e6;
float sProvince = 1e6;
float sCoast = 1e6;
float sSelect = 1e6;

float levelDistance(vec4 v, vec2 f) {
  if (all(greaterThan(v, vec4(0.5)))) return 1e6;
  float value = mix(mix(v.x, v.y, f.x), mix(v.z, v.w, f.x), f.y);
  vec2 grad = vec2(mix(v.y - v.x, v.w - v.z, f.y), mix(v.z - v.x, v.w - v.y, f.x));
  return max(0.0, value - 0.5) / max(length(grad), 1e-3) * uZoom;
}

void smoothBorders(vec2 p) {
  vec2 g = p - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 f = g - vec2(i0);
  uint P[4] = uint[4](provinceAt(i0), provinceAt(i0 + ivec2(1, 0)),
                      provinceAt(i0 + ivec2(0, 1)), provinceAt(i0 + ivec2(1, 1)));
  float W[4] = float[4]((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y),
                        (1.0 - f.x) * f.y, f.x * f.y);
  uint dom = P[0];
  float best = -1.0;
  for (int i = 0; i < 4; i++) {
    float s = 0.0;
    for (int j = 0; j < 4; j++) if (P[j] == P[i]) s += W[j];
    if (s > best + 1e-5) { best = s; dom = P[i]; }
  }
  sDominant = dom;
  uvec4 di = infoOf(dom);
  bool dWater = di.b != 0u;
  bool dSel = int(di.g) - 1 == uSelectedState;
  vec4 vProv, vState, vCountry, vCoast, vSel;
  for (int j = 0; j < 4; j++) {
    uvec4 qi = infoOf(P[j]);
    bool qWater = qi.b != 0u;
    bool sameKind = qWater == dWater;
    vCoast[j] = sameKind ? 1.0 : 0.0;
    vProv[j] = (P[j] == dom || !sameKind) ? 1.0 : 0.0;
    vState[j] = (dWater || !sameKind || qi.g == di.g) ? 1.0 : 0.0;
    vCountry[j] = (dWater || !sameKind || qi.r == di.r) ? 1.0 : 0.0;
    vSel[j] = ((int(qi.g) - 1 == uSelectedState) == dSel) ? 1.0 : 0.0;
  }
  sProvince = levelDistance(vProv, f);
  sState = levelDistance(vState, f);
  sCountry = levelDistance(vCountry, f);
  sCoast = levelDistance(vCoast, f);
  if (uSelectedState >= 0) sSelect = levelDistance(vSel, f);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 p = uCenter + vec2(frag.x - 0.5 * uViewport.x, 0.5 * uViewport.y - frag.y) / uZoom;

  if (p.x < 0.0 || p.y < 0.0 || p.x >= uMapSize.x || p.y >= uMapSize.y) {
    // Outside the map: dark table with a soft shadow around the map edge.
    vec2 outside = max(max(-p, p - uMapSize), 0.0) * uZoom;
    float shadow = exp(-length(outside) / (18.0 * uDpr));
    outColor = vec4(BACKGROUND * (1.0 - 0.5 * shadow), 1.0);
    return;
  }

  ivec2 t = ivec2(floor(p));
  uint c = provinceAt(t);
  uvec4 ci = infoOf(c);
  vec3 base = colorOf(c);
  bool water = ci.b != 0u;

  // Border search: the 3x3 neighborhood is exact when zoomed in; rings of samples cover
  // lines wider than one map pixel when zoomed out.
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      if (dx != 0 || dy != 0) consider(p, t + ivec2(dx, dy), c, ci);
    }
  }
  float reach = (max(uWidths.x, 2.0) * uDpr + 1.0) / uZoom; // map pixels
  if (reach > 0.9) {
    const float R2 = 0.70710678;
    vec2 dirs[8] = vec2[8](vec2(1, 0), vec2(-1, 0), vec2(0, 1), vec2(0, -1),
                           vec2(R2, R2), vec2(-R2, R2), vec2(R2, -R2), vec2(-R2, -R2));
    for (int k = 0; k < 8; k++) {
      for (int r = 1; r <= 3; r++) {
        vec2 q = p + dirs[k] * reach * float(r) / 3.0;
        consider(p, ivec2(floor(q)), c, ci);
      }
    }
  }

  // Switch to smooth borders once every line fits within half a texel.
  float wMax = uWidths.x * uDpr + 1.0;
  float smoothness = smoothstep(2.0 * wMax, 2.6 * wMax, uZoom);
  if (smoothness > 0.0) {
    smoothBorders(p);
    dCountry = mix(dCountry, sCountry, smoothness);
    dState = mix(dState, sState, smoothness);
    float sp = sProvince;
    if (water) dSea = mix(dSea, sp, smoothness); else dProvince = mix(dProvince, sp, smoothness);
    dCoast = mix(dCoast, sCoast, smoothness);
    dSelect = mix(dSelect, sSelect, smoothness);
    if (smoothness > 0.5 && sDominant != c) {
      c = sDominant;
      ci = infoOf(c);
      base = colorOf(c);
      water = ci.b != 0u;
    }
  }

  // Occupied land: diagonal stripes of the occupier's color, fixed in screen space.
  vec4 occ = texelFetch(uOccupy, lut(c), 0);
  if (occ.a > 0.5 && !water) {
    float stripe = step(0.5, fract((gl_FragCoord.x - gl_FragCoord.y) / (9.0 * uDpr)));
    base = mix(base, occ.rgb, stripe * 0.9);
  }

  vec3 col;
  vec2 coast = texture(uCoast, p / uMapSize).rg;
  if (water) {
    // Depth gradient away from the coast, a slightly lighter shelf near the shore.
    float depth = smoothstep(0.0, 0.85, coast.r);
    vec3 shallow = base * 1.22 + vec3(0.0, 0.025, 0.035);
    vec3 deep = base * 0.8;
    col = mix(shallow, deep, depth);
    float shore = 1.0 - smoothstep(0.0, 0.06, coast.r);
    col = mix(col, shallow * 1.1, shore * 0.35);
    // Faint graticule every 5 degrees.
    if (uGrid.x > 0.0) {
      float lon = uGrid.z + p.x / uGrid.x;
      float lat = uGrid.w - p.y / uGrid.y;
      float g = max(gridLine(lon, 5.0, uGrid.x * uZoom / uDpr),
                    gridLine(lat, 5.0, uGrid.y * uZoom / uDpr));
      col = mix(col, col * 1.35 + 0.02, g * 0.35);
    }
  } else {
    col = base;
  }

  // Hover and selection tint.
  int state = int(ci.g) - 1;
  if (!water && state >= 0 && state == uSelectedState) col = mix(col, vec3(1.0, 0.95, 0.8), 0.22);
  if (int(c) == uHoverProvince) col = mix(col, vec3(1.0), water ? 0.12 : 0.28);
  else if (!water && state >= 0 && state == uHoverState) col = mix(col, vec3(1.0), 0.12);

  float dpr = uDpr;
  // Faint lines first, strong lines on top.
  col = mix(col, water ? col * 1.35 + 0.03 : col * 0.55, line(dSea < dProvince ? dSea : dProvince, uWidths.z * dpr) * uAlphas.z);
  col = mix(col, col * 0.4, line(dState, uWidths.y * dpr) * uAlphas.y);
  col = mix(col, COAST_LINE, line(dCoast, uWidths.w * dpr) * 0.85);
  col = mix(col, COUNTRY_LINE, line(dCountry, uWidths.x * dpr) * uAlphas.x);
  col = mix(col, SELECT_LINE, line(dSelect, 1.6 * dpr) * uAlphas.w);

  outColor = vec4(col, 1.0);
}
`;
