import THREE from "/assets/three.js";
import { createClassicBayWorld } from "/assets/stage3d-classic.js";

// ============================================================================
// Masterpiece Dual-World 3D Climate Engine + Physical GPU Liquid Glass Pass
//   World A ("bay"):   1:1 faithful port of the coastal bay masterpiece —
//                      sculpted bay terrain + baked sun shadow & AO + 64^3 3D
//                      volumetric clouds + planar-reflected ocean bay + 5-level
//                      recursive fractal hero tree + 4,300 forest trees +
//                      terraced coastal village + 3 bridges + 4 waterfalls &
//                      rising mist + 84,000 wind-bent grass blades & wildflowers
//                      + 66 sailing boats (yachts, origami boats, 3-masted ships)
//                      + 64 strolling villagers + kites + 7 paper airplanes +
//                      74 flapping seabirds + 170 fluttering petals — dynamically
//                      driven by AC mode, temperature, wind speed, swing & theme.
//   World B ("ocean"): 1:1 faithful port of the raymarched ocean & origami boat
//                      masterpiece — live GPU 28+34 Gerstner spectra + Worley
//                      foam + dramatic sunlit cloud deck + raymarched water
//                      refraction/reflection/SSS/caustics + 14-face wet-paper
//                      origami sailboat + bow spray particles.
//   Liquid Glass Pass: Real-time WebGL2 optical lens shader ported directly
//                      from the BK7 physical refraction study (n=1.5168 Snell's
//                      law, Fresnel reflectance, superellipse p=3.4 bevel,
//                      RGB chromatic dispersion, gentle interior magnification
//                      & directional specular rim) rendered behind every DOM
//                      HUD panel so mobile & desktop users see the living 3D
//                      world refracting cleanly right through the glass UI.
// ============================================================================

const TAU = Math.PI * 2;
const PI = Math.PI;

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (cur, tgt, lambda, dt) => cur + (tgt - cur) * (1 - Math.exp(-lambda * dt));
const smooth = (x) => {
  const c = clamp(x, 0, 1);
  return c * c * (3 - 2 * c);
};
const sstep = (a, b, x) => smooth((x - a) / (b - a));

function mulberry32(seed = 1) {
  let t = seed >>> 0;
  return () => {
    t = (t + 1831565813) | 0;
    let e = Math.imul(t ^ (t >>> 15), 1 | t);
    e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
    return ((e ^ (e >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// Common GLSL Snippets (Noise, Color, Post-Processing, Liquid Glass)
// ============================================================================
const HASH_GLSL = `
float hash11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float hash13(vec3 p3){ p3=fract(p3*.1031); p3+=dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
`;

const COLOR_GLSL = `
vec3 toSrgb(vec3 c){ c=max(c,0.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
float luma(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
`;

const FS_VERT = `
precision highp float;
in vec3 position;
out vec2 vUv;
void main(){
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FS_FRAG_HEAD = `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
in vec2 vUv;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
`;

const BLOOM_DOWN_FRAG = `
uniform sampler2D tA;
uniform vec2 uPx;
uniform float uThr, uFirst;
vec3 s(vec2 d){
  vec3 c = texture(tA, vUv + d * uPx).rgb;
  c = min(max(c, 0.0), vec3(400.0));
  if(uFirst > 0.5){
    float l = max(c.r, max(c.g, c.b));
    float k = max(0.0, l - uThr) / max(l, 1e-4);
    c *= k;
    c /= 1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 0.12;
  }
  return c;
}
void main(){
  vec3 c = s(vec2(0.0)) * 0.125;
  c += (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * 0.125;
  c += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,-2)) + s(vec2(0,2))) * 0.0625;
  c += (s(vec2(-2,-2)) + s(vec2(2,-2)) + s(vec2(-2,2)) + s(vec2(2,2))) * 0.03125;
  o = vec4(c, 1.0);
}
`;

const BLOOM_UP_FRAG = `
uniform sampler2D tA, tB;
uniform vec2 uPx;
uniform float uR;
void main(){
  vec3 c = vec3(0.0);
  for(int y=-1; y<=1; y++)
    for(int x=-1; x<=1; x++){
      float w = (x==0 ? 2.0 : 1.0) * (y==0 ? 2.0 : 1.0);
      c += w * texture(tA, vUv + vec2(float(x), float(y)) * uPx).rgb;
    }
  o = vec4(texture(tB, vUv).rgb + c / 16.0 * uR, 1.0);
}
`;

const POST_FRAG = COLOR_GLSL + HASH_GLSL + `
uniform sampler2D tA, tB;
uniform float uExp, uBloom, uTone, uCon, uSat, uVig, uGrain, uCA, uHal;
uniform vec3 uLift, uGain;
vec3 agx(vec3 v){
  const mat3 M = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  v = M * v;
  v = clamp(log2(max(v, 1e-10)), -12.47393, 4.026069);
  v = (v + 12.47393) / (4.026069 + 12.47393);
  vec3 x2 = v * v, x4 = x2 * x2;
  v = 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
  const mat3 I = mat3(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );
  return pow(max(I * v, 0.0), vec3(2.2));
}
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
void main(){
  vec2 d = vUv - 0.5;
  vec3 c;
  if(uCA > 0.0){
    vec2 k = d * dot(d, d) * uCA;
    c = vec3(texture(tA, vUv - k).r, texture(tA, vUv).g, texture(tA, vUv + k).b);
  } else {
    c = texture(tA, vUv).rgb;
  }
  c = max(c, 0.0);
  vec3 b = texture(tB, vUv).rgb;
  c += b * uBloom * vec3(1.0 + uHal * 0.35, 1.0, 1.0 - uHal * 0.35);
  c *= uExp;
  if(uTone > 1.5) c = aces(c);
  else if(uTone > 0.5) c = agx(c);
  c = toSrgb(c);
  c = (c - 0.5) * uCon + 0.5;
  c = mix(vec3(luma(c)), c, uSat);
  c = c * uGain + uLift * (1.0 - c);
  c *= 1.0 - uVig * smoothstep(0.28, 1.08, length(d * vec2(uRes.x / max(1.0, uRes.y), 1.0) * 1.08));
  if(uGrain > 0.0){
    float n = hash13(vec3(gl_FragCoord.xy, fract(uTime * 7.3) * 97.0));
    c += (n - 0.5) * uGrain * (1.0 - abs(luma(c) - 0.5));
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

// ============================================================================
// Real-Time Physical BK7 GPU Liquid Glass Composite Pass
// Directly ported from the user's liquid-glass-demos/demos/002-gpu-lens study:
//   - Superellipse p=3.4 optical edge profile
//   - Snell's law refraction through n=1.5168 BK7 glass + Fresnel (rs, rp)
//   - Smooth interior magnification lens + RGB chromatic edge dispersion
//   - Multi-tap crystal softening + adaptive dark/light contrast scrim + rim light
// ============================================================================
const MAX_GLASS_PANELS = 6;
const LIQUID_GLASS_FRAG = HASH_GLSL + `
uniform sampler2D tA;
uniform vec4 uRects[${MAX_GLASS_PANELS}];  // xy = center px (bottom-up), zw = size px
uniform vec4 uRadiiX[${MAX_GLASS_PANELS}]; // TL, TR, BR, BL, in render pixels
uniform vec4 uRadiiY[${MAX_GLASS_PANELS}];
uniform vec3 uParams[${MAX_GLASS_PANELS}]; // opacity, blur px, bend px
uniform float uProfilePeak, uIsLight, uDpr;
uniform vec3 uAccentTint;

vec3 glassSoft(vec2 uv, float blurPx){
  vec2 q = vec2(blurPx) / max(uRes, vec2(1.0));
  vec3 c = texture(tA, clamp(uv, 0.001, 0.999)).rgb * 0.24;
  c += texture(tA, clamp(uv + q * vec2( 1.0,  0.0), 0.001, 0.999)).rgb * 0.11;
  c += texture(tA, clamp(uv + q * vec2(-1.0,  0.0), 0.001, 0.999)).rgb * 0.11;
  c += texture(tA, clamp(uv + q * vec2( 0.0,  1.0), 0.001, 0.999)).rgb * 0.11;
  c += texture(tA, clamp(uv + q * vec2( 0.0, -1.0), 0.001, 0.999)).rgb * 0.11;
  c += texture(tA, clamp(uv + q * vec2( 1.25,  1.25), 0.001, 0.999)).rgb * 0.055;
  c += texture(tA, clamp(uv + q * vec2(-1.25,  1.25), 0.001, 0.999)).rgb * 0.055;
  c += texture(tA, clamp(uv + q * vec2( 1.25, -1.25), 0.001, 0.999)).rgb * 0.055;
  c += texture(tA, clamp(uv + q * vec2(-1.25, -1.25), 0.001, 0.999)).rgb * 0.055;
  c += texture(tA, clamp(uv + q * vec2( 2.2,  0.0), 0.001, 0.999)).rgb * 0.025;
  c += texture(tA, clamp(uv + q * vec2(-2.2,  0.0), 0.001, 0.999)).rgb * 0.025;
  c += texture(tA, clamp(uv + q * vec2( 0.0,  2.2), 0.001, 0.999)).rgb * 0.025;
  c += texture(tA, clamp(uv + q * vec2( 0.0, -2.2), 0.001, 0.999)).rgb * 0.025;
  return c;
}

void main(){
  vec3 col = texture(tA, vUv).rgb;
  vec2 fragPx = vUv * uRes;

  for(int i = 0; i < ${MAX_GLASS_PANELS}; i++){
    vec4 rect = uRects[i];
    vec3 par = uParams[i];
    if(par.x < 0.01 || rect.z < 4.0 || rect.w < 4.0) continue;

    vec2 p = fragPx - rect.xy;
    vec2 halfSz = rect.zw * 0.5;
    vec2 side = abs(p) - halfSz;
    float dist = max(side.x, side.y);
    if(dist >= 24.0 * uDpr) continue;
    vec2 normal = side.x > side.y ? vec2(sign(p.x), 0.0) : vec2(0.0, sign(p.y));

    // CSS permits a corner to pass the midpoint if its neighbor is smaller.
    // Test actual corner boxes instead of assigning the radius by quadrant.
    for(int corner = 0; corner < 4; corner++){
      vec2 radius = vec2(uRadiiX[i][corner], uRadiiY[i][corner]);
      vec2 direction = vec2(corner == 0 || corner == 3 ? -1.0 : 1.0, corner < 2 ? 1.0 : -1.0);
      vec2 arc = p * direction - halfSz + radius;
      if(min(radius.x, radius.y) > 0.0 && min(arc.x, arc.y) > 0.0){
        vec2 ellipse = arc / radius;
        float radial = length(ellipse);
        vec2 gradient = ellipse / (radial * radius);
        dist = (radial - 1.0) / length(gradient);
        normal = normalize(gradient) * direction;
        break;
      }
    }

    // Soft outer contact shadow right beneath the floating liquid lens
    if(dist > 0.0 && dist < 24.0 * uDpr){
      float contact = smoothstep(0.0, 1.5 * uDpr, dist);
      float sh = contact * exp(-dist / (9.0 * uDpr)) * mix(0.24, 0.11, uIsLight) * par.x;
      col *= (1.0 - sh);
    }

    if(dist > 1.5) continue;

    float depth = -dist;
    float bezel = clamp(min(rect.z, rect.w) * 0.22, 16.0 * uDpr, 40.0 * uDpr);
    // Exact BK7 n=1.5168 physical refraction profile (superellipse p=3.4)
    float t = clamp(depth / bezel, 0.0, 1.0);
    float wave = 0.0;
    if(depth > 0.0 && depth < bezel){
      float x = clamp(t, 0.0001, 0.9999);
      float s = 1.0 - x;
      float f = max(1.0 - pow(s, 3.4), 0.00001);
      float surface = pow(f, 1.0 / 3.4);
      float slope = pow(s, 2.4) * pow(f, 1.0 / 3.4 - 1.0);
      float theta = atan(slope);
      float refracted = asin(clamp(sin(theta) / 1.5168, -0.99, 0.99));
      float ci = cos(theta), ct = cos(refracted);
      float rs = (ci - 1.5168 * ct) / max(ci + 1.5168 * ct, 1e-4);
      float rp = (1.5168 * ci - ct) / max(1.5168 * ci + ct, 1e-4);
      wave = (0.35 + surface) * tan(theta - refracted) * (1.0 - 0.5 * (rs * rs + rp * rp)) / max(uProfilePeak, 1e-4);
    }

    // Lush convex water-droplet interior magnification
    float zoomWeight = smoothstep(0.0, bezel * 1.15, max(depth, 0.0));
    float magnify = 1.0 + 0.044 * zoomWeight;
    vec2 centerUv = rect.xy / uRes;
    vec2 lensUv = centerUv + (vUv - centerUv) / magnify;

    // Delicate crystal prismatic dispersion along curved liquid edges
    vec2 offset = -normal * wave * par.z / uRes;
    float chroma = 0.88;
    float blurPx = par.y * (0.58 + 0.42 * zoomWeight);
    vec3 bent = vec3(
      glassSoft(lensUv + offset * (1.0 - chroma * 0.16), blurPx).r,
      glassSoft(lensUv + offset, blurPx).g,
      glassSoft(lensUv + offset * (1.0 + chroma * 0.16), blurPx).b
    );

    // Dewy optical vibrancy — boosts clarity & water-like richness instead of washing out with paint!
    float l = dot(bent, vec3(0.2126, 0.7152, 0.0722));
    bent = mix(vec3(l), bent, mix(1.26, 1.22, uIsLight));

    // Ultra-sheer crystal clarity: minimal self-tint so 3D bay, tree, sea & airflow feel wet and alive!
    vec3 darkGlass = mix(vec3(0.02, 0.04, 0.07), uAccentTint * 0.18, 0.16);
    vec3 lightGlass = mix(vec3(0.96, 0.985, 1.0), uAccentTint * 0.14 + vec3(0.86), 0.10);
    float darkScrim = mix(0.07, 0.24, smoothstep(0.42, 0.92, l));
    float lightScrim = mix(0.10, 0.26, 1.0 - smoothstep(0.08, 0.58, l));
    bent = mix(bent, mix(darkGlass, lightGlass, uIsLight), mix(darkScrim, lightScrim, uIsLight));

    // Subtle internal caustic depth (no harsh white rim — purely dewy wet lens physics!)
    float lightDir = dot(normal, normalize(vec2(-0.55, 0.83)));
    float caustic = exp(-depth / max(bezel * 0.48, 1.0)) * wave * mix(0.09, 0.07, uIsLight) * (0.5 + 0.5 * max(lightDir, 0.0));
    bent += bent * caustic + vec3(caustic * 0.18);

    float mask = (1.0 - smoothstep(-0.65, 0.65, dist)) * par.x;
    col = mix(col, clamp(bent, 0.0, 1.0), mask);
  }

  // Subtle triangular dithering against 8-bit sky banding
  float dither = hash13(vec3(gl_FragCoord.xy, fract(uTime) * 61.0)) + hash13(vec3(gl_FragCoord.xy, fract(uTime) * 61.0 + 7.0)) - 1.0;
  o = vec4(clamp(col + dither / 255.0, 0.0, 1.0), 1.0);
}
`;

// ============================================================================
// Procedural Mesh Builder (Ported 1:1 from Reference `Rn`)
// ============================================================================
class MeshBuilder {
  constructor() {
    this.p = [];
    this.n = [];
    this.g = [];
  }
  tri(a, b, c, g = [0, 0, 0, 0], ns = null) {
    let norms = ns;
    if (!norms) {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const len = Math.hypot(...n) || 1;
      n = [n[0] / len, n[1] / len, n[2] / len];
      norms = [n, n, n];
    }
    this.p.push(...a, ...b, ...c);
    this.n.push(...norms[0], ...norms[1], ...norms[2]);
    for (let i = 0; i < 3; i++) {
      this.g.push(...(Array.isArray(g[0]) ? g[i] : g));
    }
    return this;
  }
  quad(a, b, c, d, g) {
    const perV = Array.isArray(g && g[0]);
    this.tri(a, b, c, perV ? [g[0], g[1], g[2]] : g);
    this.tri(a, c, d, perV ? [g[0], g[2], g[3]] : g);
    return this;
  }
  box(x0, y0, z0, x1, y1, z1, g, bottom = false) {
    const q = (...pts) => this.quad(...pts, g);
    q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    if (bottom) q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    return this;
  }
  tube(a, b, r0, r1, segs = 6, g = [0, 0, 0, 0]) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...d) || 1;
    const axis = [d[0] / len, d[1] / len, d[2] / len];
    const up = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let f = [axis[1] * up[2] - axis[2] * up[1], axis[2] * up[0] - axis[0] * up[2], axis[0] * up[1] - axis[1] * up[0]];
    const fl = Math.hypot(...f) || 1;
    f = [f[0] / fl, f[1] / fl, f[2] / fl];
    const s = [axis[1] * f[2] - axis[2] * f[1], axis[2] * f[0] - axis[0] * f[2], axis[0] * f[1] - axis[1] * f[0]];
    const ringPt = (c, r, k) => {
      const ang = (k / segs) * TAU;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const n = [f[0] * ca + s[0] * sa, f[1] * ca + s[1] * sa, f[2] * ca + s[2] * sa];
      return [[c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r], n];
    };
    for (let k = 0; k < segs; k++) {
      const [p0, n0] = ringPt(a, r0, k);
      const [p1, n1] = ringPt(a, r0, k + 1);
      const [p2, n2] = ringPt(b, r1, k);
      const [p3, n3] = ringPt(b, r1, k + 1);
      this.tri(p0, p1, p3, g, [n0, n1, n3]);
      this.tri(p0, p3, p2, g, [n0, n3, n2]);
    }
    return this;
  }
  blob(cx, cy, cz, sx, sy, sz, detail, g, jitter = 0, seed = 1) {
    const ico = new THREE.IcosahedronGeometry(1, detail);
    const arr = ico.attributes.position.array;
    const h3 = (x, y, z) => {
      const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 4.1) * 43758.5453;
      return (v - Math.floor(v)) * 2 - 1;
    };
    const evalV = (idx) => {
      const vx = arr[idx * 3], vy = arr[idx * 3 + 1], vz = arr[idx * 3 + 2];
      const sc = 1 + jitter * h3(Math.round(vx * 90), Math.round(vy * 90), Math.round(vz * 90));
      const n = [vx / sx, vy / sy, vz / sz];
      const nl = Math.hypot(...n) || 1;
      return [[cx + vx * sx * sc, cy + vy * sy * sc, cz + vz * sz * sc], [n[0] / nl, n[1] / nl, n[2] / nl]];
    };
    for (let i = 0; i < arr.length / 3; i += 3) {
      const [p0, n0] = evalV(i);
      const [p1, n1] = evalV(i + 1);
      const [p2, n2] = evalV(i + 2);
      this.tri(p0, p1, p2, g, [n0, n1, n2]);
    }
    ico.dispose();
    return this;
  }
  weld() {
    const map = new Map();
    const p = [], n = [], g = [], idx = [];
    for (let i = 0; i < this.p.length / 3; i++) {
      const key =
        ((this.p[i * 3] * 4000) | 0) + "," + ((this.p[i * 3 + 1] * 4000) | 0) + "," + ((this.p[i * 3 + 2] * 4000) | 0) +
        "," + ((this.n[i * 3] * 60) | 0) + "," + ((this.n[i * 3 + 1] * 60) | 0) + "," + ((this.n[i * 3 + 2] * 60) | 0);
      let id = map.get(key);
      if (id === undefined) {
        id = p.length / 3;
        map.set(key, id);
        p.push(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]);
        n.push(this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]);
        g.push(this.g[i * 4], this.g[i * 4 + 1], this.g[i * 4 + 2], this.g[i * 4 + 3]);
      }
      idx.push(id);
    }
    this.p = p;
    this.n = n;
    this.g = g;
    const geo = this.build();
    geo.setIndex(idx);
    return geo;
  }
  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.p), 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.n), 3));
    geo.setAttribute("aG", new THREE.BufferAttribute(new Float32Array(this.g), 4));
    return geo;
  }
}

function makeInstanced(baseGeo, count, attrs) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseGeo.index;
  for (const k in baseGeo.attributes) geo.setAttribute(k, baseGeo.attributes[k]);
  for (const k in attrs) {
    const [arr, size, dyn] = attrs[k];
    const attr = new THREE.InstancedBufferAttribute(arr, size);
    if (dyn) attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(k, attr);
  }
  geo.instanceCount = count;
  return geo;
}

// ============================================================================
// Shared WebGL2 Graphics Context & 6-Level HDR Bloom + AgX/ACES Post Pipeline
// ============================================================================
function createGfx(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: false,
  });
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.debug.checkShaderErrors = true;

  const gl = renderer.getContext();
  const hasFloat = Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  gl.getExtension("OES_texture_float_linear");

  let isSoftware = false;
  try {
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const ren = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
    isSoftware = /swiftshader|llvmpipe|software/i.test(ren);
  } catch {
    isSoftware = false;
  }

  const defaultType = hasFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const fsGeo = new THREE.BufferGeometry();
  fsGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const targets = new Set();
  const gfx = {
    r: renderer,
    gl,
    isSoftware,
    W: 2,
    H: 2,
    aspect: 1,
    dpr: 1,
    target({
      scale = 1,
      w = 0,
      h = 0,
      samples = 0,
      depth = false,
      type = defaultType,
      filter = THREE.LinearFilter,
      wrap = THREE.ClampToEdgeWrapping,
      mips = false,
      count = 1,
    } = {}) {
      const rt = new THREE.WebGLRenderTarget(
        w || Math.max(2, Math.round(gfx.W * scale)),
        h || Math.max(2, Math.round(gfx.H * scale)),
        {
          samples,
          depthBuffer: depth,
          stencilBuffer: false,
          type,
          minFilter: mips ? THREE.LinearMipmapLinearFilter : filter,
          magFilter: filter,
          wrapS: wrap,
          wrapT: wrap,
          generateMipmaps: mips,
          count,
        }
      );
      rt._scale = scale;
      rt._fixed = Boolean(w);
      targets.add(rt);
      return rt;
    },
    free(rt) {
      targets.delete(rt);
      rt.dispose();
    },
    resize(w, h, dpr = 1) {
      gfx.W = w;
      gfx.H = h;
      gfx.aspect = w / Math.max(1, h);
      gfx.dpr = dpr;
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      for (const rt of targets) {
        if (!rt._fixed) {
          rt.setSize(Math.max(2, Math.round(w * rt._scale)), Math.max(2, Math.round(h * rt._scale)));
        }
      }
    },
    pass(frag, uniforms = {}, opts = {}) {
      const u = { uRes: { value: new THREE.Vector2(2, 2) }, uTime: { value: 0 } };
      for (const k in uniforms) {
        u[k] = uniforms[k] && typeof uniforms[k] === "object" && "value" in uniforms[k] ? uniforms[k] : { value: uniforms[k] };
      }
      const mat = new THREE.RawShaderMaterial({
        vertexShader: FS_VERT,
        fragmentShader: FS_FRAG_HEAD + frag,
        uniforms: u,
        glslVersion: THREE.GLSL3,
        depthTest: false,
        depthWrite: false,
        blending: opts.blending ?? THREE.NoBlending,
        transparent: Boolean(opts.transparent),
      });
      const mesh = new THREE.Mesh(fsGeo, mat);
      mesh.frustumCulled = false;
      const sc = new THREE.Scene();
      sc.add(mesh);
      sc.matrixWorldAutoUpdate = false;
      return {
        u,
        material: mat,
        render(target, clear = false) {
          u.uRes.value.set(target ? target.width : gfx.W, target ? target.height : gfx.H);
          renderer.setRenderTarget(target);
          if (clear) renderer.clear();
          renderer.render(sc, fsCam);
        },
        dispose() {
          mat.dispose();
        },
      };
    },
    draw(scene, cam, target, { clear = true, clearDepth = false, color = null, alpha = 1 } = {}) {
      renderer.setRenderTarget(target);
      if (clear) {
        if (color !== null) renderer.setClearColor(color, alpha);
        else renderer.setClearColor(0, 1);
        renderer.clear(true, true, false);
      } else if (clearDepth) {
        renderer.clear(false, true, false);
      }
      renderer.render(scene, cam);
    },
  };

  // 5-level HDR Bloom Pyramid + AgX/ACES Post Pass
  const BLOOM_LEVELS = isSoftware ? 4 : 6;
  const rtDown = [];
  const rtUp = [];
  for (let i = 0; i < BLOOM_LEVELS; i++) {
    const sc = 1 / (2 << i);
    rtDown.push(gfx.target({ scale: sc }));
    rtUp.push(gfx.target({ scale: sc }));
  }
  const pDown = gfx.pass(BLOOM_DOWN_FRAG, { tA: null, uPx: new THREE.Vector2(), uThr: 1.0, uFirst: 0 });
  const pUp = gfx.pass(BLOOM_UP_FRAG, { tA: null, tB: null, uPx: new THREE.Vector2(), uR: 0.85 });
  const pPost = gfx.pass(POST_FRAG, {
    tA: null,
    tB: null,
    uExp: 1.0,
    uBloom: 0.25,
    uTone: 1.0,
    uCon: 1.08,
    uSat: 1.08,
    uVig: 0.16,
    uGrain: 0.018,
    uCA: 0.002,
    uHal: 0.45,
    uLift: new THREE.Vector3(),
    uGain: new THREE.Vector3(1, 1, 1),
  });

  gfx.post = (src, dst, opts = {}) => {
    const {
      exposure = 1,
      bloom = 0.25,
      threshold = 1.2,
      radius = 0.85,
      tone = "aces",
      contrast = 1.08,
      saturation = 1.08,
      vignette = 0.16,
      grain = 0.016,
      ca = 0.002,
      halation = 0.45,
      lift = [0, 0, 0],
      gain = [1, 1, 1],
      time = 0,
    } = opts;
    if (bloom > 0) {
      let cur = src;
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        pDown.u.tA.value = cur.texture;
        pDown.u.uPx.value.set(1 / cur.width, 1 / cur.height);
        pDown.u.uFirst.value = i === 0 ? 1 : 0;
        pDown.u.uThr.value = threshold;
        pDown.render(rtDown[i]);
        cur = rtDown[i];
      }
      let up = rtDown[BLOOM_LEVELS - 1];
      for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
        pUp.u.tA.value = up.texture;
        pUp.u.tB.value = rtDown[i].texture;
        pUp.u.uPx.value.set(1 / up.width, 1 / up.height);
        pUp.u.uR.value = radius;
        pUp.render(rtUp[i]);
        up = rtUp[i];
      }
    }
    const u = pPost.u;
    u.tA.value = src.texture;
    u.tB.value = rtUp[0].texture;
    u.uExp.value = exposure;
    u.uBloom.value = (bloom / BLOOM_LEVELS) * 1.55;
    u.uTone.value = tone === "aces" ? 2 : tone === "agx" ? 1 : 0;
    u.uCon.value = contrast;
    u.uSat.value = saturation;
    u.uVig.value = vignette;
    u.uGrain.value = grain;
    u.uCA.value = ca;
    u.uHal.value = halation;
    u.uLift.value.set(...lift);
    u.uGain.value.set(...gain);
    u.uTime.value = time;
    pPost.render(dst);
  };

  // Precompute exact BK7 profile peak (from user's 002-gpu-lens/main.mjs)
  let profilePeak = 0;
  for (let i = 0; i <= 256; i++) {
    const x = clamp(i / 256, 0.0001, 0.9999);
    const s = 1 - x;
    const f = 1 - Math.pow(s, 3.4);
    const surf = Math.pow(f, 1 / 3.4);
    const theta = Math.atan(Math.pow(s, 2.4) * Math.pow(f, 1 / 3.4 - 1));
    const refr = Math.asin(Math.sin(theta) / 1.5168);
    const ci = Math.cos(theta), ct = Math.cos(refr);
    const rs = (ci - 1.5168 * ct) / (ci + 1.5168 * ct);
    const rp = (1.5168 * ci - ct) / (1.5168 * ci + ct);
    profilePeak = Math.max(profilePeak, (0.35 + surf) * Math.tan(theta - refr) * (1 - 0.5 * (rs * rs + rp * rp)));
  }

  const pGlass = gfx.pass(LIQUID_GLASS_FRAG, {
    tA: null,
    uRects: Array.from({ length: MAX_GLASS_PANELS }, () => new THREE.Vector4()),
    uRadiiX: Array.from({ length: MAX_GLASS_PANELS }, () => new THREE.Vector4()),
    uRadiiY: Array.from({ length: MAX_GLASS_PANELS }, () => new THREE.Vector4()),
    uParams: Array.from({ length: MAX_GLASS_PANELS }, () => new THREE.Vector3()),
    uProfilePeak: profilePeak,
    uIsLight: 0,
    uDpr: 1,
    uAccentTint: new THREE.Vector3(0.25, 0.72, 0.96),
  });

  gfx.presentWithLiquidGlass = (src, time, isLight, accentVec, glassSlots) => {
    const u = pGlass.u;
    u.tA.value = src.texture;
    u.uTime.value = time;
    u.uIsLight.value = isLight;
    u.uDpr.value = gfx.dpr;
    u.uAccentTint.value.copy(accentVec);
    for (let i = 0; i < MAX_GLASS_PANELS; i++) {
      const slot = glassSlots[i];
      if (slot && slot.active > 0.01) {
        u.uRects.value[i].set(slot.cx, slot.cy, slot.w, slot.h);
        u.uRadiiX.value[i].fromArray(slot.rx);
        u.uRadiiY.value[i].fromArray(slot.ry);
        u.uParams.value[i].set(slot.active, slot.blur, slot.bend);
      } else {
        u.uParams.value[i].set(0, 0, 0);
      }
    }
    pGlass.render(null);
  };

  gfx.disposeAll = () => {
    for (const rt of targets) rt.dispose();
    targets.clear();
    pDown.dispose();
    pUp.dispose();
    pPost.dispose();
    pGlass.dispose();
    fsGeo.dispose();
    renderer.dispose();
  };

  return gfx;
}

// ============================================================================
// WORLD A: 1:1 Faithful Port of Reference `futures` Living Coastal Bay World
//   + AC Climate Modulation (Season / Sunset / Breeze / Night Lantern Moods)
// ============================================================================
function createBayWorld(gfx) {
  const BAY_COMMON = `
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
uniform float uTime, uT, uWind, uWarmth, uNight, uOpen, uSea, uClip, uMode;
uniform vec3 uSunL, uSunV, uCamP, uFoliageTint, uSkyTint;
uniform vec4 uDF, uDN;
uniform sampler2D tBF, tBN, tNo;
#define PI 3.14159265
float sat(float x){ return clamp(x, 0.0, 1.0); }
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
vec3 sunC(){
  vec3 daySun = vec3(3.15, 2.38, 1.58) * (1.0 + 0.22 * uOpen);
  vec3 warmSun = vec3(3.85, 1.92, 0.88) * (1.0 + 0.28 * uOpen);
  vec3 moonSun = vec3(0.56, 0.72, 1.05);
  vec3 c = mix(daySun, warmSun, uWarmth);
  return mix(c, moonSun, uNight);
}
vec3 skyBase(vec3 d){
  float y = max(d.y, 0.0);
  float m = max(dot(d, uSunV), 0.0);
  vec3 dayHi = mix(vec3(0.15, 0.36, 0.68), vec3(0.028, 0.11, 0.31), smoothstep(0.02, 0.25, y));
  vec3 dayHz = mix(vec3(0.48, 0.62, 0.72), vec3(1.02, 0.72, 0.42), pow(m, 7.0));
  vec3 cDay = mix(dayHi, dayHz, exp(-y * 16.0) * 0.90) * uSkyTint;
  cDay += vec3(0.92, 0.76, 0.46) * pow(m, 22.0) * 0.08 + vec3(1.0, 0.72, 0.40) * (pow(m, 80.0) * 0.26 + pow(m, 520.0) * 0.95) * (1.0 + 0.3 * uOpen);

  vec3 warmHi = mix(vec3(0.38, 0.26, 0.36), vec3(0.06, 0.09, 0.22), smoothstep(0.02, 0.30, y));
  vec3 warmHz = mix(vec3(0.76, 0.46, 0.30), vec3(1.58, 0.72, 0.26), pow(m, 4.5));
  vec3 cWarm = mix(warmHi, warmHz, exp(-y * 12.0) * 0.94);
  cWarm += vec3(1.45, 0.72, 0.28) * pow(m, 16.0) * 0.24 + vec3(2.2, 1.05, 0.38) * (pow(m, 80.0) * 0.45 + pow(m, 420.0) * 1.2);

  vec3 nightHi = mix(vec3(0.045, 0.088, 0.165), vec3(0.010, 0.022, 0.056), smoothstep(0.02, 0.30, y));
  vec3 nightHz = mix(vec3(0.09, 0.15, 0.24), vec3(0.24, 0.34, 0.50), pow(m, 5.0));
  vec3 cNight = mix(nightHi, nightHz, exp(-y * 14.0) * 0.92);
  cNight += vec3(0.65, 0.80, 1.15) * (pow(m, 40.0) * 0.16 + pow(m, 380.0) * 0.9);

  return mix(mix(cDay, cWarm, uWarmth), cNight, uNight);
}
vec3 ambient(vec3 n){
  float u = n.y * 0.5 + 0.5;
  vec3 aDay = mix(vec3(0.13, 0.13, 0.10), vec3(0.26, 0.38, 0.58), u) + vec3(0.19, 0.145, 0.085) * sat(n.z * 0.6 + 0.4);
  vec3 aWarm = mix(vec3(0.15, 0.09, 0.06), vec3(0.36, 0.24, 0.22), u) + vec3(0.28, 0.14, 0.06) * sat(n.z * 0.6 + 0.4);
  vec3 aNight = mix(vec3(0.022, 0.032, 0.050), vec3(0.065, 0.095, 0.145), u);
  return mix(mix(aDay, aWarm, uWarmth), aNight, uNight);
}
vec4 baked(vec2 p){
  vec2 n = (p - uDN.xy) * uDN.zw;
  vec2 f = (p - uDF.xy) * uDF.zw;
  vec2 e = abs(n - 0.5);
  if(max(e.x, e.y) < 0.492) return textureLod(tBN, n, 0.0);
  return textureLod(tBF, f, 0.0);
}
float shadow(vec3 w, float soft){
  vec4 b = baked(w.xz);
  float s = smoothstep(b.r - soft, b.r + soft, w.y + soft * 0.3);
  s *= mix(0.38, 1.0, smoothstep(0.28, 0.52, texture(tNo, w.xz * 0.0105 + vec2(uT * 0.0022, uT * 0.0006) + 0.13).r + 0.14 * uOpen));
  return s;
}
vec3 air(vec3 c, vec3 w){
  vec3 v = w - uCamP;
  float d = length(v);
  v /= max(d, 1e-4);
  float hh = exp(-max(w.y, 0.0) * 0.045);
  float t = 1.0 - exp(-max(d - 12.0, 0.0) * 0.0036 * hh * (1.0 + d * 0.0040));
  vec3 a = skyBase(normalize(vec3(v.x, max(v.y, 0.0) * 0.5 + 0.035, v.z)));
  return mix(c, a * mix(vec3(0.86, 0.93, 1.04), vec3(1.04, 0.92, 0.84), uWarmth), t);
}
float gust(vec2 p){
  vec2 q = p * 0.035 + vec2(-0.06, 0.022) * uT;
  float g = texture(tNo, q).r;
  return g * g * 1.9 + 0.25 * texture(tNo, p * 0.16 + vec2(-0.2, 0.05) * uT).g;
}
`;

  const BAY_FIN = `
out vec4 o;
void fin(vec3 c, vec3 w){
  if(uMode > 0.5){ o = vec4(w.y, 0.0, 0.0, 1.0); return; }
  if(uClip > 0.5 && w.y < uSea - 0.02) discard;
  o = vec4(min(air(c, w), vec3(60.0)), 1.0);
}
void finS(vec3 c){ o = vec4(min(c, vec3(60.0)), 1.0); }
`;

  const FOLIAGE_GLSL = `
vec3 foliage(vec3 alb, vec3 N, vec3 W, float sh, float ao){
  vec3 V = normalize(uCamP - W);
  float nl = dot(N, uSunL);
  float wrap = pow(sat(nl * 0.6 + 0.4), 1.6);
  float tr = pow(sat(dot(-V, normalize(uSunL + uSunV * 0.6)) * 0.5 + 0.5), 4.0);
  vec3 c = alb * (sunC() * (wrap * 1.05 * sh) + ambient(N) * ao);
  c += alb * vec3(1.12, 1.05, 0.52) * sunC() * tr * 0.52 * sh * (0.4 + 0.6 * ao);
  return c;
}
`;

  // 1. Pre-bake 2D periodic noise + 3D 64^3 volumetric cloud noise (exact reference `Lb`)
  const noiseRT = gfx.target({ w: 256, h: 256, mips: true, wrap: THREE.RepeatWrapping });
  const bakeNoisePass = gfx.pass(HASH_GLSL + `
    float n(vec2 p, float per){
      vec2 i=floor(p), f=fract(p);
      f=f*f*f*(f*(f*6.-15.)+10.);
      vec2 a=mod(i,per), b=mod(i+1.,per);
      return mix(mix(hash12(a),hash12(vec2(b.x,a.y)),f.x),mix(hash12(vec2(a.x,b.y)),hash12(b),f.x),f.y);
    }
    float F(vec2 u, float per, float s){
      float a=.5, v=0.;
      for(int i=0;i<5;i++){ v+=a*n(u*per+s*17.,per); per*=2.; a*=.5; }
      return v/.97;
    }
    float W(vec2 u, float per){
      vec2 p=u*per, i=floor(p);
      float m=9.;
      for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
        vec2 c=i+vec2(x,y);
        vec2 q=c+hash22(mod(c,per))-p;
        m=min(m,dot(q,q));
      }
      return sqrt(m);
    }
    void main(){ o=vec4(smoothstep(.12,.88,F(vUv,4.,0.)),smoothstep(.1,.9,F(vUv,8.,3.)),W(vUv,16.),hash12(gl_FragCoord.xy)); }
  `);
  bakeNoisePass.render(noiseRT);
  bakeNoisePass.dispose();

  const volTex = (() => {
    const N = gfx.isSoftware ? 40 : 64;
    const out = new Uint8Array(N * N * N * 2);
    const tbl = new Float32Array(1024 * 32 * 4);
    let seed = 12345;
    const rnd = () => {
      seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 1831565813) | 0;
      let d = seed;
      d = Math.imul(d ^ (d >>> 14), 61 | d);
      return ((d ^ (d >>> 11)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < tbl.length; i++) tbl[i] = rnd();
    const idx = (x, y, z, per) => (((x % per) + per) % per + (((y % per) + per) % per) * 32 + (((z % per) + per) % per) * 1024) * 4;
    const wor3 = (x, y, z, per) => {
      const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      let m = 9;
      for (let dz = -1; dz <= 1; dz++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const k = idx(ix + dx, iy + dy, iz + dz, per);
            const rx = ix + dx + tbl[k] - x, ry = iy + dy + tbl[k + 1] - y, rz = iz + dz + tbl[k + 2] - z;
            const d2 = rx * rx + ry * ry + rz * rz;
            if (d2 < m) m = d2;
          }
      return Math.sqrt(m);
    };
    const sm = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const vn3 = (x, y, z, per) => {
      const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const fx = sm(x - ix), fy = sm(y - iy), fz = sm(z - iz);
      const at = (dx, dy, dz) => tbl[idx(ix + dx, iy + dy, iz + dz, per) + 3];
      return lerp(
        lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy),
        lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy),
        fz
      );
    };
    for (let z = 0, ptr = 0; z < N; z++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++, ptr += 2) {
          const ux = x / N, uy = y / N, uz = z / N;
          const p = (vn3(ux * 4, uy * 4, uz * 4, 4) * 0.5 + vn3(ux * 8, uy * 8, uz * 8, 8) * 0.28 + vn3(ux * 16, uy * 16, uz * 16, 16) * 0.16) / 0.94;
          const w1 = 1 - wor3(ux * 4, uy * 4, uz * 4, 4);
          const w2 = 1 - wor3(ux * 9, uy * 9, uz * 9, 9);
          const s = (w1 * 0.62 + w2 * 0.38) * 0.55 + p * 0.6;
          out[ptr] = clamp(Math.round(((s - 0.22) / 0.72) * 255), 0, 255);
          out[ptr + 1] = clamp(Math.round((w2 * 0.7 + p * 0.3) * 255), 0, 255);
        }
    const tex = new THREE.Data3DTexture(out, N, N, N);
    tex.format = THREE.RGFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    return tex;
  })();

  // 2. Shared Uniforms for Bay World
  const U = {
    uTime: { value: 0 },
    uT: { value: 30 },
    uWind: { value: 1.0 },
    uWarmth: { value: 0.0 },
    uNight: { value: 0.0 },
    uOpen: { value: 0.7 },
    uSea: { value: 0.0 },
    uClip: { value: 0.0 },
    uMode: { value: 0.0 },
    uSunL: { value: new THREE.Vector3(0.78, 0.52, -0.34).normalize() },
    uSunV: { value: new THREE.Vector3(-0.022, 0.097, -1).normalize() },
    uCamP: { value: new THREE.Vector3() },
    uFoliageTint: { value: new THREE.Vector3(1, 1, 1) },
    uSkyTint: { value: new THREE.Vector3(1, 1, 1) },
    uDF: { value: new THREE.Vector4(-112, -176, 1 / 224, 1 / 216) },
    uDN: { value: new THREE.Vector4(-13, 11, 1 / 26, 1 / 18) },
    tBF: { value: null },
    tBN: { value: null },
    tNo: { value: noiseRT.texture },
  };

  function matBay(vs, fs, opts = {}) {
    const uniforms = { ...U };
    if (opts.uniforms) {
      for (const k in opts.uniforms) {
        const val = opts.uniforms[k];
        uniforms[k] = val && typeof val === "object" && "value" in val ? val : { value: val };
      }
    }
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      vertexShader: BAY_COMMON + "uniform mat4 projectionMatrix, viewMatrix; in vec3 position;\n" + vs,
      fragmentShader: BAY_COMMON + BAY_FIN + fs,
      transparent: Boolean(opts.transparent),
      side: opts.side ?? THREE.FrontSide,
      depthWrite: opts.depthWrite ?? true,
      depthTest: opts.depthTest ?? true,
    });
  }

  function addStatic(scene, geo, mat, order = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  }

  // 3. Reference Terrain Heightfield `En(x, z)` + Path + Terraces + Hero Tree Location
  const camHome = { x: 0, y: 7.2, z: 34 };
  const heroTreePos = { x: -1.72, z: 19.6 };
  const perm = new Uint8Array(512);
  {
    const rnd = mulberry32(77);
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = (rnd() * (i + 1)) | 0;
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  }
  const n2d = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = ix & 255, b = iy & 255;
    const v00 = perm[perm[a] + b], v10 = perm[perm[a + 1] + b], v01 = perm[perm[a] + b + 1], v11 = perm[perm[a + 1] + b + 1];
    return (v00 + (v10 - v00) * ux + (v01 - v00) * uy + (v00 - v10 - v01 + v11) * ux * uy) / 127.5 - 1;
  };
  const fbm2 = (x, y, oct = 4) => {
    let s = 0, a = 0.5;
    for (let i = 0; i < oct; i++) {
      s += a * n2d(x, y);
      const nx = x * 1.6 - y * 1.2;
      y = x * 1.2 + y * 1.6 + 7.3;
      x = nx + 3.1;
      a *= 0.5;
    }
    return s;
  };
  const smax = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.max(a, b) + h * h * k * 0.25;
  };
  function ridgeChain(x, z, pts) {
    let m = -9;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz));
      const rx = a[0] + dx * t - x, rz = a[1] + dz * t - z;
      const w = lerp(a[3], b[3], t), h = lerp(a[2], b[2], t);
      m = Math.max(m, (h + 3.4) * Math.exp(-(rx * rx + rz * rz) / (w * w)) - 3.4);
    }
    return m;
  }
  const RIDGE_L = [[-52, 16, 9, 15], [-40, -10, 12, 15], [-33, -32, 11, 13], [-42, -70, 16, 18], [-60, -95, 18, 22]];
  const RIDGE_M = [[60, -22, 15, 15], [42, -28, 12.5, 12], [27, -35, 9.5, 9.5], [15, -40, 6.2, 7], [8, -42, 4.4, 5], [4, -42.6, 2.2, 4]];
  const RIDGE_R = [[40, 14, 8, 12], [32, -2, 9.5, 11], [30, -12, 6, 8]];
  const PATH_PTS = [[4.6, 28], [3.4, 25.6], [1.6, 23.6], [0.1, 21.8], [-0.55, 20.4], [0.2, 19], [2.2, 18.2], [4.6, 17.6], [7, 16.4], [9, 14.8], [10.4, 13]];
  function evalPath(u) {
    const n = PATH_PTS.length - 1;
    const f = clamp(u) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const t = f - i;
    const g = (k) => PATH_PTS[clamp(k, 0, n)];
    const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2);
    const c = (idx) => 0.5 * (2 * p1[idx] + (-p0[idx] + p2[idx]) * t + (2 * p0[idx] - 5 * p1[idx] + 4 * p2[idx] - p3[idx]) * t * t + (-p0[idx] + 3 * p1[idx] - 3 * p2[idx] + p3[idx]) * t * t * t);
    return [c(0), c(1)];
  }
  const pathSamples = Array.from({ length: 90 }, (_, i) => evalPath(i / 89));
  const pathDist = (x, z) => {
    if (z < 11 || z > 31 || x < -3 || x > 13) return 9;
    let best = 81;
    for (let i = 0; i < pathSamples.length; i++) {
      const dx = pathSamples[i][0] - x, dz = pathSamples[i][1] - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };
  const terraceMaskL = (x, z) => sstep(0, 1, 1 - Math.hypot((x + 22) / 11, (z + 16) / 17)) + sstep(0, 0.9, 1 - Math.hypot((x - 21) / 5, (z - 1) / 9));
  const terraceMaskR = (x, z) => sstep(0, 0.5, 1 - Math.hypot((x - 17.5) / 15, (z + 35) / 8.5));

  function baseHeight(x, z) {
    const wx = fbm2(x * 0.045 + 4, z * 0.045, 3) * 5;
    const wz = fbm2(x * 0.045 - 9, z * 0.045 + 5, 3) * 5;
    let h = -3.6;
    h = smax(h, ridgeChain(x + wx, z + wz, RIDGE_L), 2);
    h = smax(h, ridgeChain(x + wx * 0.35, z + wz * 0.35, RIDGE_M), 1.6);
    h = smax(h, ridgeChain(x + wx, z + wz, RIDGE_R), 2);
    h = smax(h, (1.9 + 3.4) * Math.exp(-(((x + wx * 0.3 - 9.3) / 4.4) ** 2 + ((z + wz * 0.3 + 10) / 3.4) ** 2)) - 3.4, 1);
    h = smax(h, (1.1 + 3.4) * Math.exp(-(((x + wx * 0.3 + 9) / 2.2) ** 2 + ((z + wz * 0.3 + 27) / 2) ** 2)) - 3.4, 1);
    if (z < -60) {
      const side = sstep(8, 34, Math.abs(x + 5 + wx * 0.6));
      const p = 1 - Math.abs(fbm2(x * 0.022 + 11, z * 0.03, 5)) * 1.9;
      const fm = sstep(-72, -118, z) * side;
      h = smax(h, fm * (7 + 17 * Math.max(0, p) * sstep(0, 60, Math.abs(x))) * (0.55 + 0.45 * sstep(0, 1, p)) - 3.4 * (1 - fm), 2);
    }
    h += fbm2(x * 0.16, z * 0.16, 4) * 0.17 * clamp(h + 2.4, 0, 7);
    const cliff = sstep(0, 1, 1 - Math.hypot((x + 17) / 9, (z + 27) / 10));
    if (cliff > 0 && h > -1 && h < 6) {
      h = lerp(h, -1 + 7 * sstep(0.16, 0.6, (h + 1) / 7), cliff * 0.85);
    }
    const fgTop = (x < -1.7 ? 4.4 - 0.085 * (x + 1.7) : 4.4 - 0.02 * (x + 1.7) - 0.19 * Math.max(0, x - 0.2) - 0.012 * Math.max(0, x - 2) ** 2) + (z > 20 ? 0.03 * (z - 20) : 0);
    const edgeZ = 16.6 + fbm2(x * 0.2, 3, 3) * 1.6 - 0.1 * Math.max(0, x);
    const fg = lerp(-3.6, fgTop, sstep(edgeZ - 7.5, edgeZ + 1.4, z)) + fbm2(x * 0.33, z * 0.33, 3) * 0.22;
    h = lerp(h, smax(h, fg, 0.8), sstep(6, 12, z));
    const td = Math.hypot(x - heroTreePos.x, z - heroTreePos.z);
    h = lerp(h, Math.max(h, 4.46), sstep(1.6, 0.3, td) * 0.8);
    return h;
  }

  function bayHeight(x, z) {
    let h = baseHeight(x, z);
    const mL = Math.min(1, terraceMaskL(x, z));
    if (mL > 0.01 && h > 0.35 && h < 7.5) {
      const a = h / 0.42, r = Math.floor(a);
      h = lerp(h, (r + sstep(0.62, 0.98, a - r)) * 0.42, mL * 0.9);
    }
    const mR = terraceMaskR(x, z);
    if (mR > 0.01 && h > 0.3) {
      const a = h / 0.42, r = Math.floor(a);
      h = lerp(h, (r + sstep(0.62, 0.96, a - r)) * 0.42, mR * 0.9);
    }
    return h;
  }

  function forestMask(x, z, h) {
    if (h < 0.55 || z > 13) return 0;
    const n = fbm2(x * 0.09 + 20, z * 0.09 - 8, 3);
    let o = sstep(-0.22, 0.12, n + 0.04 * Math.max(0, h - 3));
    o *= 1 - Math.min(1, terraceMaskL(x, z) * 1.15);
    o *= 1 - sstep(0.22, 0.55, terraceMaskR(x, z));
    o *= sstep(0.5, 0.9, h);
    o *= 1 - sstep(13, 19, h + n * 4);
    return o;
  }

  function buildTerrainGeo(rings, segs) {
    // Keep terrain under the steepest portrait rays, including during orbit.
    const frontRings = 12;
    const rows = rings + frontRings;
    const count = (rows + 1) * (segs + 1);
    const pos = new Float32Array(count * 3);
    const norm = new Float32Array(count * 3);
    const meta = new Float32Array(count * 4);
    const hs = new Float32Array(count);
    let ptr = 0;
    for (let v = 0; v <= rows; v++) {
      const dist = v < frontRings ? lerp(-6, 4, v / frontRings) : 4 * Math.pow(235 / 4, (v - frontRings) / rings);
      const z = camHome.z - dist;
      const halfWidth = Math.max(8, dist * 0.95);
      for (let u = 0; u <= segs; u++, ptr++) {
        const x = halfWidth * ((2 * u) / segs - 1);
        const y = bayHeight(x, z);
        hs[ptr] = y;
        pos[ptr * 3] = x;
        pos[ptr * 3 + 1] = y;
        pos[ptr * 3 + 2] = z;
        meta[ptr * 4] = pathDist(x, z);
        meta[ptr * 4 + 1] = Math.min(1, terraceMaskL(x, z));
        meta[ptr * 4 + 2] = forestMask(x, z, y);
        meta[ptr * 4 + 3] = terraceMaskR(x, z);
      }
    }
    const at = (v, u) => clamp(v, 0, rows) * (segs + 1) + clamp(u, 0, segs);
    for (let v = 0, p = 0; v <= rows; v++)
      for (let u = 0; u <= segs; u++, p++) {
        const iL = at(v, u - 1), iR = at(v, u + 1), iD = at(v - 1, u), iU = at(v + 1, u);
        const dx = pos[iR * 3] - pos[iL * 3] || 1;
        const dhx = (hs[iR] - hs[iL]) / dx;
        const dz = pos[iU * 3 + 2] - pos[iD * 3 + 2] || 1;
        const dhz = (hs[iU] - hs[iD] - dhx * (pos[iU * 3] - pos[iD * 3])) / dz;
        const inv = 1 / Math.hypot(dhx, 1, dhz);
        norm[p * 3] = -dhx * inv;
        norm[p * 3 + 1] = inv;
        norm[p * 3 + 2] = -dhz * inv;
      }
    const idx = new Uint32Array(rows * segs * 6);
    let ip = 0;
    for (let v = 0; v < rows; v++)
      for (let u = 0; u < segs; u++) {
        const a = v * (segs + 1) + u, b = a + 1, c = a + segs + 1, d = c + 1;
        idx[ip++] = a; idx[ip++] = b; idx[ip++] = c;
        idx[ip++] = b; idx[ip++] = d; idx[ip++] = c;
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
    geo.setAttribute("aM", new THREE.BufferAttribute(meta, 4));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
  }

  // 4. Exact Reference 5-Level Recursive Fractal Hero Tree `kb()`
  function buildHeroTree() {
    const rnd = mulberry32(5);
    const mb = new MeshBuilder();
    const leaves = [];
    const norm3 = (v) => {
      const l = Math.hypot(...v) || 1;
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const grow = (origin, dir, len, rad, depth) => {
      const steps = depth > 4 ? 4 : 3;
      let p = origin, d = dir, r = rad;
      const stepLen = len / steps;
      for (let s = 0; s < steps; s++) {
        d = norm3([d[0] + (rnd() - 0.5) * 0.42, d[1] + (rnd() - 0.5) * 0.3 + (depth < 3 ? -0.05 : 0.03), d[2] + (rnd() - 0.5) * 0.42]);
        const nxt = [p[0] + d[0] * stepLen, p[1] + d[1] * stepLen, p[2] + d[2] * stepLen];
        const nr = r * (depth === 0 ? 0.7 : 0.88);
        mb.tube(p, nxt, Math.max(r, 0.0075), Math.max(nr, 0.0055), depth > 4 ? 12 : depth > 2 ? 7 : 4, [p[1], depth, 0, 0]);
        p = nxt;
        r = nr;
        if (depth <= 1) {
          const cnt = depth === 0 ? (gfx.isSoftware ? 11 : 17) : (gfx.isSoftware ? 5 : 8);
          for (let k = 0; k < cnt; k++) {
            const ang = rnd() * TAU;
            const z = rnd() * 2 - 1;
            const xy = Math.sqrt(1 - z * z);
            const rr = 0.27 * Math.cbrt(rnd());
            const ly = p[1] + z * rr * 0.8;
            if (ly > 1.05 + rnd() * 0.25) {
              leaves.push([p[0] + Math.cos(ang) * xy * rr, ly, p[2] + Math.sin(ang) * xy * rr]);
            }
          }
        }
      }
      if (depth === 0) return;
      const branches = depth >= 5 ? 6 : depth >= 3 || rnd() < 0.6 ? 3 : 2;
      const baseA = rnd() * TAU;
      const ax1 = norm3(cross3(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const ax2 = cross3(ax1, d);
      for (let i = 0; i < branches; i++) {
        const ang = baseA + (i / branches) * TAU + (rnd() - 0.5) * 0.7;
        const spread = (depth >= 5 ? 0.95 : 0.62) + (rnd() - 0.5) * 0.3;
        const sx = Math.cos(ang) * Math.sin(spread), sy = Math.sin(ang) * Math.sin(spread), cz = Math.cos(spread);
        let nd = [d[0] * cz + ax1[0] * sx + ax2[0] * sy, d[1] * cz + ax1[1] * sx + ax2[1] * sy, d[2] * cz + ax1[2] * sx + ax2[2] * sy];
        nd[1] += depth >= 5 ? 0.1 : depth >= 3 ? 0.16 : 0.06;
        if (nd[1] < -0.05 && p[1] < 2.2) nd[1] = -0.05 + rnd() * 0.2;
        grow(p, norm3(nd), len * (depth >= 5 ? 0.94 : 0.8) * (0.85 + rnd() * 0.3), r * (depth >= 5 ? 0.6 : 0.66), depth - 1);
      }
      if (depth >= 4) {
        grow(p, norm3([d[0] * 0.5 + (rnd() - 0.5) * 0.5, 1, d[2] * 0.5 + (rnd() - 0.5) * 0.5]), len * 0.8, r * 0.6, depth - 1);
      }
    };
    grow([0, -0.12, 0], [0.1, 1, 0.04], 0.88, 0.235, 5);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + rnd() * 0.5;
      const rr = 0.34 + rnd() * 0.2;
      mb.tube([Math.cos(a) * 0.13, 0.13, Math.sin(a) * 0.13], [Math.cos(a) * rr, -0.04, Math.sin(a) * rr], 0.085, 0.02, 7, [0, 5, 0, 0]);
    }
    return { wood: mb.weld(), leaves };
  }

  // 5. Build Complete Scene Contents (Terrain, 4,300 Trees, Village, 3 Bridges, 4 Waterfalls, 84k Grass, 66 Boats, People, Kites, Planes, Birds, Petals, Hero Tree, Clouds, Reflected Sea)
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;
  const rnd = mulberry32(41);
  const VP_PROJ = "gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);";

  // 5a. Terrain (High-res + low-res for planar reflection)
  const landMat = matBay(
    `in vec3 normal; in vec4 aM; out vec3 vW, vN; out vec4 vM;
     void main(){ vW = position; vN = normal; vM = aM; ${VP_PROJ} }`,
    FOLIAGE_GLSL + `in vec3 vW, vN; in vec4 vM;
     void main(){
       float d = length(vW - uCamP);
       vec3 N = normalize(vN);
       float n1 = texture(tNo, vW.xz * 0.031).r;
       float n2 = texture(tNo, vW.xz * 0.17).g;
       float n3 = texture(tNo, vW.xz * 0.93).g;
       float n4 = texture(tNo, vec2(vW.x + vW.z, vW.y * 2.4) * 0.12).r;
       float slope = 1.0 - N.y;
       vec2 e = vec2(0.011, 0.0);
       vec2 gx = vec2(texture(tNo, vW.xz * 0.23 + e.xy).g - texture(tNo, vW.xz * 0.23 - e.xy).g, texture(tNo, vW.xz * 0.23 + e.yx).g - texture(tNo, vW.xz * 0.23 - e.yx).g);
       N = normalize(N + vec3(-gx.x, 0.0, -gx.y) * (0.5 + 1.6 * smoothstep(0.15, 0.5, slope)));
       float g = gust(vW.xz);
       vec3 grass = mix(vec3(0.030, 0.058, 0.016), vec3(0.082, 0.105, 0.030), n1 * 0.6 + n2 * 0.4);
       grass = mix(grass, vec3(0.165, 0.142, 0.062), smoothstep(0.5, 0.9, n2 * 0.5 + n1 * 0.6) * 0.5);
       grass *= uFoliageTint;
       grass *= mix(1.0, 0.62, smoothstep(26.0, 17.0, d)) * (0.75 + 0.5 * n3) * (1.0 + (0.55 * g - 0.2));
       vec3 fl = mix(vec3(0.018, 0.042, 0.012), vec3(0.055, 0.095, 0.022), smoothstep(0.3, 0.8, texture(tNo, vW.xz * 0.42).b)) * uFoliageTint;
       vec3 c = mix(grass, fl, smoothstep(0.25, 0.75, vM.z) * 0.9);
       float gm = max(vM.y, vM.w * 0.9);
       if(gm > 0.02){
         float lv = floor(vW.y / 0.42 + 0.02);
         float row = sin((vW.x * 0.8 + vW.z * 1.3) * 9.0 + lv * 2.0) * 0.5 + 0.5;
         float k = h11(lv * 3.1 + floor(vW.x * 0.32 + vW.z * 0.21) * 7.7);
         vec3 crop = k < 0.22 ? vec3(0.36, 0.30, 0.07) : k < 0.42 ? vec3(0.10, 0.22, 0.035) : k < 0.60 ? vec3(0.21, 0.27, 0.05) : k < 0.72 ? vec3(0.28, 0.12, 0.22) : k < 0.84 ? vec3(0.42, 0.26, 0.10) : vec3(0.07, 0.15, 0.05);
         crop *= mix(0.75, 1.15, row * smoothstep(60.0, 25.0, d) + 0.5 * smoothstep(25.0, 60.0, d));
         vec3 wall = vec3(0.52, 0.47, 0.38) * (0.7 + 0.5 * n3);
         crop = mix(crop, wall, smoothstep(0.26, 0.44, slope));
         c = mix(c, crop, smoothstep(0.1, 0.5, gm) * step(0.34, vW.y));
       }
       vec3 rock = mix(vec3(0.20, 0.18, 0.16), vec3(0.40, 0.36, 0.30), n4 * 0.6 + n2 * 0.4);
       rock *= 0.75 + 0.4 * smoothstep(0.2, 0.8, texture(tNo, vec2(vW.x * 0.2 + vW.z * 0.2, vW.y * 1.1)).g);
       c = mix(c, rock, smoothstep(0.34 + 0.14 * smoothstep(90.0, 70.0, d), 0.56 + 0.12 * smoothstep(90.0, 70.0, d), slope + (n2 - 0.5) * 0.22) * (1.0 - vM.y * 0.8) * (1.0 - vM.w * 0.85));
       float far = smoothstep(60.0, 85.0, d);
       vec3 fr2 = mix(vec3(0.030, 0.060, 0.030), vec3(0.075, 0.10, 0.045), n2) * uFoliageTint;
       c = mix(c, fr2, far * smoothstep(13.0, 6.0, vW.y + (n1 - 0.5) * 7.0 + slope * 7.0) * 0.9);
       c = mix(c, rock * 1.15, smoothstep(12.0, 19.0, vW.y + (n1 - 0.5) * 8.0) * 0.75);
       c = mix(c, vec3(0.78, 0.82, 0.88), smoothstep(14.0, 19.0, vW.y + (n2 - 0.5) * 9.0 - slope * 8.0) * far);
       float shore = vW.y + (n2 - 0.5) * 0.22;
       vec3 sand = vec3(0.60, 0.49, 0.33) * (0.8 + 0.3 * n3);
       c = mix(sand, c, smoothstep(0.16, 0.42, shore));
       c = mix(c * 0.55, c, smoothstep(-0.03, 0.14, shore));
       c = mix(c, vec3(0.55, 0.45, 0.31) * (0.75 + 0.4 * n3), smoothstep(0.19, 0.10, vM.x + (n3 - 0.5) * 0.06) * smoothstep(45.0, 30.0, d));
       vec4 b = baked(vW.xz);
       float sh = shadow(vW, 0.10);
       float ao = mix(1.0, b.g, 0.9);
       vec3 V = normalize(uCamP - vW);
       float gr = 1.0 - smoothstep(0.3, 0.5, slope);
       vec3 col = c * (sunC() * max(dot(N, uSunL), 0.0) * 1.1 * sh + ambient(N) * ao);
       col += c * vec3(1.2, 1.1, 0.4) * sunC() * pow(sat(dot(-V, uSunL) * 0.5 + 0.5), 5.0) * 0.35 * sh * gr;
       fin(col, vW);
     }`
  );
  const landHi = addStatic(scene, buildTerrainGeo(gfx.isSoftware ? 220 : 380, gfx.isSoftware ? 260 : 440), landMat, 10);
  const landLo = addStatic(scene, buildTerrainGeo(140, 170), landMat, 10);
  landLo.visible = false;

  // 5b. Forest Trees (Broadleaf + Cypress — up to 4,300 trees!)
  const forestMeshes = [];
  {
    const broad = new MeshBuilder();
    broad.tube([0, -0.1, 0], [0, 0.4, 0], 0.07, 0.045, 4, [0, 0, 1, 0]);
    broad.blob(0, 0.62, 0, 0.4, 0.36, 0.4, 1, [0, 0, 0, 0], 0.12, 1);
    broad.blob(0.22, 0.5, 0.1, 0.28, 0.25, 0.28, 1, [0, 0, 0, 0.3], 0.14, 2);
    broad.blob(-0.2, 0.54, -0.06, 0.3, 0.27, 0.3, 1, [0, 0, 0, 0.6], 0.14, 3);
    broad.blob(0.02, 0.86, 0.02, 0.25, 0.22, 0.25, 1, [0, 0, 0, 0.9], 0.14, 4);
    const cypress = new MeshBuilder();
    cypress.tube([0, -0.1, 0], [0, 0.2, 0], 0.04, 0.035, 4, [0, 0, 1, 0]);
    cypress.blob(0, 0.78, 0, 0.17, 0.68, 0.17, 1, [0, 0, 0, 0], 0.1, 5);
    cypress.blob(0, 0.5, 0, 0.2, 0.42, 0.2, 1, [0, 0, 0, 0.5], 0.12, 6);

    const lists = [[], []];
    const pushTree = (x, z, sc, kind) => {
      lists[kind].push(x, bayHeight(x, z), z, sc, rnd(), rnd());
    };
    const maxForest = gfx.isSoftware ? 2200 : 4100;
    for (let i = 0, cnt = 0; i < 50000 && cnt < maxForest; i++) {
      const dist = 24 + 100 * Math.pow(rnd(), 0.8);
      const x = (rnd() * 2 - 1) * dist * 0.72;
      const z = camHome.z - dist;
      if (Math.hypot(x - 9.3, z + 10) < 1) continue;
      const y = bayHeight(x, z);
      if (rnd() > forestMask(x, z, y) || Math.abs(bayHeight(x + 0.4, z) - y) + Math.abs(bayHeight(x, z + 0.4) - y) > 1.15) continue;
      pushTree(x, z, (0.75 + rnd() * 0.75) * (1 + dist * 0.003), rnd() < 0.13 ? 1 : 0);
      cnt++;
    }
    for (let i = 0; i < 420; i++) {
      const x = lerp(3, 32, rnd()), z = lerp(-44, -27, rnd());
      if (bayHeight(x, z) > 0.5 && terraceMaskR(x, z) > 0.2) pushTree(x, z, 0.35 + rnd() * 0.45, rnd() < 0.45 ? 1 : 0);
    }
    for (let i = 0; i < 180; i++) {
      const x = lerp(-34, -10, rnd()), z = lerp(-34, 2, rnd());
      if (bayHeight(x, z) > 0.5 && terraceMaskL(x, z) > 0.35) pushTree(x, z, 0.3 + rnd() * 0.3, rnd() < 0.3 ? 1 : 0);
    }
    for (let i = 0; i < 36; i++) {
      const a = rnd() * TAU, r = 3.6 * Math.sqrt(rnd());
      const x = 9.3 + Math.cos(a) * r, z = -10 + Math.sin(a) * r * 0.75;
      if (bayHeight(x, z) > 0.5) pushTree(x, z, 0.45 + rnd() * 0.5, rnd() < 0.4 ? 1 : 0);
    }
    const forestMat = matBay(
      `in vec3 normal; in vec4 aG; in vec4 iP; in vec2 iA; out vec3 vW, vN, vL, vA;
       void main(){
         float a = iA.x * 6.283; float c = cos(a), s = sin(a);
         vec3 p = position * vec3(1.0 + 0.25 * (iA.y - 0.5), 1.0, 1.0 + 0.25 * (0.5 - iA.y));
         vec3 q = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c) * iP.w;
         vec3 n = vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c);
         vW = iP.xyz + q;
         float g = gust(iP.xz);
         float sw = (g * 0.16 + 0.05 * sin(uT * 1.7 + iA.x * 20.0)) * uWind * q.y;
         vW += vec3(-0.95, 0.0, 0.3) * sw + n * 0.02 * sin(uT * 4.0 + dot(vW, vec3(9.0))) * uWind * (1.0 - aG.z);
         vN = n; vL = position; vA = vec3(iA, aG.z); ${VP_PROJ}
       }`,
      FOLIAGE_GLSL + `in vec3 vW, vN, vL, vA;
       void main(){
         vec3 N = normalize(vN);
         if(vA.z > 0.5){ fin(vec3(0.10, 0.075, 0.05) * (ambient(N) + sunC() * 0.3 * sat(dot(N, uSunL))), vW); return; }
         vec3 aN = abs(N);
         vec2 tu = aN.y > 0.75 ? vW.xz : aN.x > aN.z ? vW.zy : vW.xy;
         float n = texture(tNo, tu * 0.58 + vA.xy).b;
         float n2 = texture(tNo, tu * 0.35 + vA.yx).g;
         vec3 V = normalize(uCamP - vW);
         float rim = sat(dot(N, V));
         if(uMode < 0.5 && rim < 0.34 && n > 0.35 + rim * 1.4) discard;
         N = normalize(N + (vec3(n, n2, n) - 0.5) * 0.9);
         vec3 alb = mix(vec3(0.026, 0.056, 0.020), vec3(0.098, 0.122, 0.036), vA.x * vA.x);
         alb = mix(alb, vec3(0.085, 0.105, 0.066), smoothstep(0.45, 0.6, vA.y) * 0.65);
         alb = mix(alb, vec3(0.15, 0.125, 0.045), smoothstep(0.84, 0.95, vA.y) * 0.7);
         alb = mix(alb, vec3(0.15, 0.085, 0.035), smoothstep(0.962, 0.97, vA.x) * 0.7);
         alb *= uFoliageTint * (0.55 + 0.8 * n2) * mix(1.35, 0.55, smoothstep(0.1, 0.62, n));
         float ao = mix(0.35, 1.0, smoothstep(0.15, 0.95, vL.y)) * mix(1.0, 0.6, smoothstep(0.2, 0.6, n));
         float sh = shadow(vW + vec3(0.0, 0.12, 0.0), 0.35);
         fin(foliage(alb, N, vW, mix(0.12, 1.0, sh), ao), vW);
       }`,
      { side: THREE.DoubleSide }
    );
    lists.forEach((arr, k) => {
      const cnt = arr.length / 6;
      const iP = new Float32Array(cnt * 4), iA = new Float32Array(cnt * 2);
      for (let i = 0; i < cnt; i++) {
        iP.set(arr.slice(i * 6, i * 6 + 4), i * 4);
        iA.set(arr.slice(i * 6 + 4, i * 6 + 6), i * 2);
      }
      const mesh = addStatic(scene, makeInstanced((k ? cypress : broad).weld(), cnt, { iP: [iP, 4], iA: [iA, 2] }), forestMat, 6);
      mesh._fullCount = cnt;
      forestMeshes.push(mesh);
    });
  }

  // 5c. Mediterranean Terraced Coastal Village (with warm glowing windows at night / heat!)
  {
    const flat = new MeshBuilder();
    flat.box(-0.5, -1.2, -0.5, 0.5, 1, 0.5, [0, 0, 0, 0]);
    flat.box(-0.53, 0.94, -0.53, 0.53, 1.03, 0.53, [1, 0, 0, 0], true);
    const pitched = new MeshBuilder();
    pitched.box(-0.5, -1.2, -0.5, 0.5, 1, 0.5, [0, 0, 0, 0]);
    pitched.tri([-0.56, 0.98, 0.56], [0.56, 0.98, 0.56], [0.18, 1.42, 0], [1, 0, 0, 0]);
    pitched.tri([-0.56, 0.98, 0.56], [0.18, 1.42, 0], [-0.18, 1.42, 0], [1, 0, 0, 0]);
    pitched.tri([0.56, 0.98, 0.56], [0.56, 0.98, -0.56], [0.18, 1.42, 0], [1, 0, 0, 0]);
    pitched.tri([0.56, 0.98, -0.56], [-0.56, 0.98, -0.56], [-0.18, 1.42, 0], [1, 0, 0, 0]);
    pitched.tri([0.56, 0.98, -0.56], [-0.18, 1.42, 0], [0.18, 1.42, 0], [1, 0, 0, 0]);
    pitched.tri([-0.56, 0.98, -0.56], [-0.56, 0.98, 0.56], [-0.18, 1.42, 0], [1, 0, 0, 0]);
    const dome = new MeshBuilder();
    dome.box(-0.5, -1.2, -0.5, 0.5, 0.8, 0.5, [0, 0, 0, 0]);
    dome.blob(0, 0.8, 0, 0.5, 0.55, 0.5, 2, [1, 0, 0, 0]);

    const buckets = [[], [], []];
    const addHouse = (x, z, sc, kind, rot) => {
      buckets[kind].push(x, bayHeight(x, z), z, rot, sc[0], sc[1], sc[2], rnd());
    };
    const step = 0.64;
    for (let i = 0; i < 60; i++)
      for (let j = 0; j < 34; j++) {
        const x = 1.5 + i * step + (rnd() - 0.5) * 0.18;
        const z = -46 + j * step + (rnd() - 0.5) * 0.18;
        const y = bayHeight(x, z);
        if (y < 0.42 || rnd() > terraceMaskR(x, z) * 1.05 - 0.12 || fbm2(x * 0.35, z * 0.35 + 30, 2) > 0.24) continue;
        const gx = bayHeight(x + 0.5, z) - bayHeight(x - 0.5, z);
        if (bayHeight(x, z + 0.5) - bayHeight(x, z - 0.5) > 0.5) continue;
        const rot = Math.atan2(-gx, 1.5) * 0.6 + (rnd() - 0.5) * 0.12;
        const kind = rnd() < 0.34 ? 1 : rnd() < 0.045 ? 2 : 0;
        const w = 0.36 + rnd() * 0.26, h = 0.2 + rnd() * rnd() * 0.3 + (rnd() < 0.03 ? 0.5 : 0);
        addHouse(x, z, [w, h, 0.34 + rnd() * 0.18], kind, rot);
      }
    for (const [cx, cz, rad, cnt] of [[24, 4, 7, 42], [9.3, -10, 2.6, 20], [-18, -6, 5, 30], [-26, -18, 8, 36], [31, -14, 7, 36]]) {
      for (let k = 0; k < cnt; k++) {
        const a = rnd() * TAU, r = rad * Math.sqrt(rnd());
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r * 0.8;
        const y = bayHeight(x, z);
        if (y >= 0.4 && y <= 6) addHouse(x, z, [0.34 + rnd() * 0.2, 0.26 + rnd() * 0.25, 0.34], rnd() < 0.55 ? 1 : 0, (rnd() - 0.5) * 0.6);
      }
    }
    const houseMat = matBay(
      `in vec3 normal; in vec4 aG; in vec4 iP, iS; out vec3 vW, vN, vL, vS; out vec2 vA;
       void main(){
         float c = cos(iP.w), s = sin(iP.w);
         vec3 p = position * iS.xyz;
         vec3 n = normalize(normal / iS.xyz);
         vW = iP.xyz + vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
         vN = vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
         vL = p; vS = normal; vA = vec2(aG.x, iS.w); ${VP_PROJ}
       }`,
      `in vec3 vW, vN, vL, vS; in vec2 vA;
       void main(){
         vec3 N = normalize(vN);
         vec3 alb = vA.y < 0.55 ? vec3(0.80, 0.77, 0.70) : vA.y < 0.72 ? vec3(0.78, 0.64, 0.46) : vA.y < 0.86 ? vec3(0.74, 0.55, 0.47) : vec3(0.66, 0.70, 0.70);
         float winGlow = 0.0;
         if(vA.x > 0.5 || N.y > 0.6){
           alb = vec3(0.90, 0.89, 0.86);
         } else {
           float u = abs(vS.x) > 0.5 ? vL.z : vL.x;
           vec2 w = vec2(u * 8.0 + vA.y * 3.0, vL.y * 6.6);
           vec2 f = abs(fract(w) - 0.5);
           float win = smoothstep(0.26, 0.18, f.x) * smoothstep(0.36, 0.28, f.y) * step(0.06, vL.y);
           float aw = clamp(length(fwidth(w)) * 1.2, 0.0, 1.0);
           win = mix(win, 0.22, smoothstep(0.4, 1.0, aw));
           vec3 gl = mix(vec3(0.10, 0.13, 0.16), vec3(0.16, 0.30, 0.36), step(0.5, h11(floor(w.x) + vA.y * 31.0)));
           alb = mix(alb, gl, win * 0.8);
           winGlow = win * step(0.42, h11(floor(w.x) * 3.7 + vA.y * 19.0)) * clamp(uNight * 1.4 + uWarmth * 0.65, 0.0, 1.4);
         }
         float sh = shadow(vW + N * 0.05, 0.12);
         float gnd = smoothstep(-0.1, 0.35, vL.y);
         vec3 c = alb * (sunC() * max(dot(N, uSunL), 0.0) * sh + ambient(N) * mix(0.55, 1.0, gnd) + vec3(0.30, 0.23, 0.14) * (1.0 - sat(N.y)) * 0.95);
         c += vec3(2.8, 1.65, 0.68) * winGlow;
         fin(c, vW);
       }`
    );
    [flat, pitched, dome].forEach((mb, k) => {
      const arr = buckets[k], cnt = arr.length / 8;
      if (!cnt) return;
      const iP = new Float32Array(cnt * 4), iS = new Float32Array(cnt * 4);
      for (let i = 0; i < cnt; i++) {
        iP.set(arr.slice(i * 8, i * 8 + 4), i * 4);
        iS.set(arr.slice(i * 8 + 4, i * 8 + 8), i * 4);
      }
      addStatic(scene, makeInstanced(mb.build(), cnt, { iP: [iP, 4], iS: [iS, 4] }), houseMat, 5);
    });
  }

  // 5d. Three Coastal Bridges (Arch Bridge + Two Suspension Bridges)
  {
    const br = new MeshBuilder();
    const addBridge = (x0, z0, x1, z1, archH, towerH) => {
      const findShore = (ax, az, bx, bz) => {
        for (let i = 0; i <= 200; i++) {
          const t = i / 200;
          const x = lerp(ax, bx, t), z = lerp(az, bz, t);
          if (bayHeight(x, z) < 0.55) return [x, z];
        }
        return [bx, bz];
      };
      const [sx, sz] = findShore(x0, z0, x1, z1);
      const [ex, ez] = findShore(x1, z1, x0, z0);
      const len = Math.hypot(ex - sx, ez - sz);
      if (len < 1) return;
      const nx = (-(ez - sz) / len) * 0.16, nz = ((ex - sx) / len) * 0.16;
      const segs = 40;
      const deckY = (u) => 0.62 + archH * 4 * u * (1 - u);
      const pt = (u, s, dy = 0) => [lerp(sx, ex, u) + nx * s, deckY(u) + dy, lerp(sz, ez, u) + nz * s];
      for (let i = 0; i < segs; i++) {
        const u0 = i / segs, u1 = (i + 1) / segs;
        br.quad(pt(u0, -1), pt(u0, 1), pt(u1, 1), pt(u1, -1), [0, 0, 0, 0]);
        br.quad(pt(u0, 1), pt(u0, -1), pt(u1, -1), pt(u1, 1), [0, 0, 0, 0]);
        for (const s of [-1, 1]) {
          br.quad(pt(u0, s, -0.07), pt(u1, s, -0.07), pt(u1, s, 0.1), pt(u0, s, 0.1), [0, 0, 0, 0]);
          br.quad(pt(u1, s, -0.07), pt(u0, s, -0.07), pt(u0, s, 0.1), pt(u1, s, 0.1), [0, 0, 0, 0]);
        }
      }
      if (towerH) {
        const cableY = (u) => {
          if (u < 0.24) return lerp(deckY(u) + 0.1, deckY(0.24) + towerH, Math.pow(u / 0.24, 1.5));
          if (u > 0.76) return lerp(deckY(u) + 0.1, deckY(0.76) + towerH, Math.pow((1 - u) / 0.24, 1.5));
          const v = (u - 0.5) / 0.26;
          return lerp(deckY(0.5) + 0.25, deckY(0.24) + towerH, v * v);
        };
        for (const tu of [0.24, 0.76])
          for (const s of [-1, 1]) {
            const p = pt(tu, s * 1.15);
            br.tube([p[0], -2, p[2]], [p[0] - nx * s * 0.6, deckY(tu) + towerH, p[2] - nz * s * 0.6], 0.1, 0.05, 5, [0, 0, 0, 0]);
          }
        for (let i = 0; i < 48; i++) {
          const u0 = i / 48, u1 = (i + 1) / 48;
          for (const s of [-1, 1]) {
            const a = pt(u0, s), b = pt(u1, s);
            br.tube([a[0], cableY(u0), a[2]], [b[0], cableY(u1), b[2]], 0.024, 0.024, 3, [0, 0, 0, 0]);
            if (i % 2 === 0) br.tube([a[0], cableY(u0), a[2]], [a[0], deckY(u0), a[2]], 0.011, 0.011, 3, [0, 0, 0, 0]);
          }
        }
      }
    };
    addBridge(9.3, -10, 22, -6, 0.55, 0);
    addBridge(5, -42, -9, -27, 1, 3.2);
    addBridge(-9, -27, -20, -22, 0.8, 2.4);
    addStatic(
      scene,
      br.build(),
      matBay(
        `in vec3 normal; out vec3 vW, vN; void main(){ vW = position; vN = normal; ${VP_PROJ} }`,
        `in vec3 vW, vN; void main(){
          vec3 N = normalize(vN);
          vec3 c = vec3(0.84, 0.82, 0.78) * (sunC() * max(dot(N, uSunL), 0.0) * shadow(vW + vec3(0.0, 0.1, 0.0), 0.2) + ambient(N) + vec3(0.12, 0.1, 0.06));
          fin(c, vW);
        }`,
        { side: THREE.DoubleSide }
      ),
      5
    );
  }

  // 5e. Four Coastal Waterfalls + Rising Mist Plumes
  {
    const wf = new MeshBuilder();
    const bases = [];
    const addFall = (px, pz, dx, dz, w0, w1, len) => {
      const l = Math.hypot(dx, dz);
      dx /= l; dz /= l;
      let prev = null, minH = 99;
      for (let i = 0; i <= 42; i++) {
        const u = i / 42;
        const x = px + dx * u * len, z = pz + dz * u * len;
        let y = Math.min(minH, bayHeight(x, z) + 0.1);
        minH = y;
        y = Math.max(y, 0);
        const hw = lerp(w0, w1, u);
        const pL = [x - dz * hw, y, z + dx * hw];
        const pR = [x + dz * hw, y, z - dx * hw];
        if (prev) wf.quad(prev[0], prev[1], pR, pL, [[0, prev[2], 0, 0], [1, prev[2], 0, 0], [1, u, 0, 0], [0, u, 0, 0]]);
        prev = [pL, pR, u];
      }
      bases.push(prev[0], prev[1], w1);
    };
    const traceFall = (px, pz, dx, dz, w0, w1, startH) => {
      for (let i = 0; i < 160 && bayHeight(px, pz) >= startH; i++) { px += dx * 0.2; pz += dz * 0.2; }
      const l = Math.hypot(dx, dz);
      let len = 0, ex = px, ez = pz;
      for (; len < 16 && bayHeight(ex, ez) >= -0.05; len += 0.2) { ex += (dx / l) * 0.2; ez += (dz / l) * 0.2; }
      addFall(px - (dx / l) * 0.8, pz - (dz / l) * 0.8, dx, dz, w0, w1, len + 1);
    };
    traceFall(-30, -27, 1, 0.12, 0.34, 0.75, 5.6);
    traceFall(-28, -21.5, 1, 0.15, 0.2, 0.5, 5);
    traceFall(-36, -33, 1, -0.05, 0.4, 0.9, 6.5);
    traceFall(23.5, -37, -0.05, 1, 0.2, 0.46, 5.8);
    addStatic(
      scene,
      wf.build(),
      matBay(
        `in vec4 aG; out vec3 vW; out vec2 vU; void main(){ vW = position + vec3(0.0, 0.02, 0.0); vU = aG.xy; ${VP_PROJ} }`,
        `in vec3 vW; in vec2 vU; void main(){
          float n = texture(tNo, vec2(vU.x * 0.75 + vU.y * 0.05, vW.y * 0.07 + uT * 0.11)).g * 0.55 + texture(tNo, vec2(vU.x * 2.1 + 0.3, vW.y * 0.14 + uT * 0.2)).g * 0.55;
          float ed = 0.32 + 0.2 * texture(tNo, vec2(vU.y * 1.7, uT * 0.05)).g;
          float e = smoothstep(0.0, ed, vU.x) * smoothstep(1.0, 1.0 - ed, vU.x);
          float a = sat(e * (smoothstep(0.30, 0.72, n) * 1.05 + 0.12)) * 0.92;
          vec3 c = vec3(0.80, 0.90, 0.95) * (ambient(vec3(0.0, 0.6, 0.8)) * 1.1 + sunC() * 0.34 * (0.5 + n));
          if(uMode > 0.5) discard;
          if(uClip > 0.5 && vW.y < uSea - 0.02) discard;
          o = vec4(air(c, vW), a);
        }`,
        { transparent: true, depthWrite: false, side: THREE.DoubleSide }
      ),
      70
    );
    const nFalls = bases.length / 3;
    const mistArr = new Float32Array(nFalls * 5 * 4);
    for (let i = 0; i < nFalls; i++) {
      const a = bases[i * 3], b = bases[i * 3 + 1], w = bases[i * 3 + 2];
      for (let k = 0; k < 5; k++) {
        mistArr.set([(a[0] + b[0]) / 2 + (rnd() - 0.5) * w, Math.max(a[1], 0), (a[2] + b[2]) / 2 + (rnd() - 0.5) * w, w * (1.6 + 1.6 * rnd()) + rnd() * 0.1], (i * 5 + k) * 4);
      }
    }
    const qMb = new MeshBuilder();
    qMb.quad([-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0], [0, 0, 0, 0]);
    addStatic(
      scene,
      makeInstanced(qMb.build(), nFalls * 5, { iA: [mistArr, 4] }),
      matBay(
        `in vec4 iA; out vec3 vW; out vec2 vU; out float vK;
         void main(){
           float k = fract(uT * 0.07 + fract(iA.w * 91.7));
           vec3 c = iA.xyz + vec3(-k * 0.5, k * 1.3 * iA.w * 0.4 + 0.1, k * 0.2);
           vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
           vec3 u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
           float s = iA.w * (0.5 + 0.8 * k);
           vW = c + (r * position.x * 1.4 + u * position.y) * s;
           vU = position.xy * 2.0; vK = sin(k * 3.1416); ${VP_PROJ}
         }`,
        `in vec3 vW; in vec2 vU; in float vK; void main(){
          if(uMode > 0.5 || uClip > 0.5) discard;
          float a = smoothstep(1.0, 0.0, length(vU)) * vK * 0.30 * (0.5 + texture(tNo, vW.xy * 0.2 + vW.z).r);
          o = vec4(air(vec3(0.78, 0.84, 0.88) * (sunC() * 0.16 + ambient(vec3(0.0, 1.0, 0.0))), vW), sat(a));
        }`,
        { transparent: true, depthWrite: false }
      ),
      72
    );
  }

  // 5f. 84,000 Wind-Bent Grass Blades & 4-Color Wildflower Meadow (Exact Reference Craft!)
  let grassMesh;
  {
    const targetGrass = gfx.isSoftware ? 34000 : 84000;
    const blade = new THREE.BufferGeometry();
    blade.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.36, 0.45, 0, 0.36, 0.45, 0, 0, 1, 0]), 3));
    blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    const iP = new Float32Array(targetGrass * 4);
    const iA = new Float32Array(targetGrass * 4);
    let placed = 0;
    for (let i = 0; i < targetGrass * 6 && placed < targetGrass; i++) {
      const dist = 6 + 14.5 * Math.sqrt(rnd());
      const x = (rnd() * 2 - 1) * dist * 0.74;
      const z = camHome.z - dist;
      const pd = pathDist(x, z);
      if (pd < 0.15 + rnd() * 0.06) continue;
      const y = bayHeight(x, z);
      if (y < 0.55) continue;
      const h = (0.075 + 0.1 * rnd()) * (0.55 + 0.95 * clamp(fbm2(x * 0.5, z * 0.5, 2) + 0.5)) * (pd < 0.5 ? 0.6 : 1);
      iP.set([x, y - 0.01, z, h], placed * 4);
      const flower = rnd() < 0.036 * clamp(fbm2(x * 0.4 + 9, z * 0.4, 2) * 5 + 0.3 + (x < -2.5 && z > 21 ? 1.6 + 4 * fbm2(x * 0.9, z * 0.9, 2) : 0), 0, 3) ? 1 + Math.floor(rnd() * 3.99) : 0;
      iA.set([rnd() * TAU, rnd(), flower, 0.007 + 0.007 * rnd() + dist * 0.0005], placed * 4);
      placed++;
    }
    grassMesh = addStatic(
      scene,
      makeInstanced(blade, placed, { iP: [iP, 4], iA: [iA, 4] }),
      matBay(
        `in vec4 iP, iA; out vec3 vW, vC; out float vH;
         void main(){
           float c = cos(iA.x), s = sin(iA.x);
           float g = gust(iP.xz);
           float h = iP.w * (iA.z > 0.5 ? 1.2 : 1.0);
           float y = position.y;
           if(iA.z > 0.5 && y > 0.4 && y < 0.9) y = 0.84;
           vec2 bend = (vec2(-1.0, 0.35) * (g * 0.9 + 0.18 * sin(uT * 3.0 + iP.x * 7.0 + iA.y * 9.0) * 0.5) * uWind + vec2(c, s) * 0.25) * y * y * h;
           float w = iA.w * (iA.z > 0.5 && y > 0.4 ? 2.6 : 1.0);
           vec3 p = vec3(position.x * w * c, y * h, position.x * w * s);
           p.xz += bend; p.y -= dot(bend, bend) * 2.0;
           vW = iP.xyz + p; vH = y; vC = vec3(iA.yz, g); ${VP_PROJ}
         }`,
        FOLIAGE_GLSL + `in vec3 vW, vC; in float vH;
         void main(){
           float pn = texture(tNo, vW.xz * 0.11).g;
           vec3 alb = mix(vec3(0.020, 0.050, 0.010), mix(mix(vec3(0.060, 0.108, 0.028), vec3(0.115, 0.145, 0.042), pn), vec3(0.25, 0.215, 0.09), smoothstep(0.4, 1.0, vC.x) * smoothstep(0.35, 0.75, pn) * 0.8), vH);
           alb *= uFoliageTint * (0.8 + vC.z * 0.7 * vH);
           if(vC.y > 0.5 && vH > 0.80) alb = vC.y < 1.5 ? vec3(0.62, 0.50, 0.16) : vC.y < 2.9 ? vec3(0.74, 0.72, 0.66) : vC.y < 3.3 ? vec3(0.50, 0.13, 0.08) : vec3(0.34, 0.28, 0.50);
           vec4 b = baked(vW.xz);
           float sh = shadow(vW, 0.06);
           vec3 V = normalize(uCamP - vW);
           float tr = pow(sat(dot(-V, uSunL) * 0.5 + 0.5), 4.0);
           vec3 c = alb * (sunC() * (0.30 + 0.4 * vH) * sh + ambient(vec3(0.0, 1.0, 0.0)) * mix(0.7, 1.7, vH) * mix(0.5, 1.0, b.g));
           c += alb * vec3(1.2, 1.1, 0.4) * sunC() * tr * 0.7 * sh * vH;
           fin(c, vW);
         }`,
        { side: THREE.DoubleSide }
      ),
      4
    );
  }

  // 5g. 66 Sailing Vessels Across the Bay (40 Colorful Yachts + 18 Origami Boats + 8 Three-Masted Ships!)
  {
    const yacht = new MeshBuilder();
    const bow = [-0.5, 0.12, 0], stern = [0.55, 0.16, 0];
    for (const s of [1, -1]) {
      const gun = [0, 0.13, 0.16 * s], keel = [0, -0.06, 0.05 * s];
      const add = s > 0 ? (a, b, c) => yacht.tri(a, b, c, [0, 0, 0, 0]) : (a, b, c) => yacht.tri(a, c, b, [0, 0, 0, 0]);
      add(bow, keel, gun);
      add(gun, keel, stern);
    }
    yacht.tri(bow, [0, 0.13, 0.16], stern, [0, 1, 0, 0]);
    yacht.tri(bow, stern, [0, 0.13, -0.16], [0, 1, 0, 0]);
    const sailTri = (a, b, c, g) => {
      const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, 0.09];
      yacht.tri(a, b, m, g).tri(b, c, m, g).tri(c, a, m, g).tri(b, a, m, g).tri(c, b, m, g).tri(a, c, m, g);
    };
    sailTri([0.06, 0.2, 0], [-0.46, 0.24, 0.06], [0.04, 1.25, 0], [1, 0, 0, 0]);
    sailTri([0.1, 0.2, 0], [0.5, 0.22, 0.05], [0.07, 1.02, 0], [1, 1, 0, 0]);
    yacht.tube([0.06, 0.1, 0], [0.05, 1.3, 0], 0.012, 0.008, 3, [0, 2, 0, 0]);

    const origami = new MeshBuilder();
    for (const s of [1, -1]) {
      const a = [-0.62, 0.3, 0], b = [0.62, 0.3, 0], c = [-0.3, 0, 0], d = [0.3, 0, 0], e = [0, 0.15, 0.2 * s];
      const dbl = (p0, p1, p2) => origami.tri(p0, p1, p2, [2, 0, 0, 0]).tri(p0, p2, p1, [2, 0, 0, 0]);
      dbl(a, c, e); dbl(c, d, e); dbl(d, b, e);
      dbl([-0.3, 0.12, 0.02 * s], [0.3, 0.12, 0.02 * s], [0, 0.55, 0]);
    }

    const ship = new MeshBuilder();
    const hullPts = [[-1.15, 0.3, 0.04], [-0.9, 0.24, 0.17], [-0.2, 0.18, 0.22], [0.6, 0.2, 0.18], [1.25, 0.34, 0.02]];
    for (let i = 0; i < hullPts.length - 1; i++)
      for (const s of [1, -1]) {
        const [x0, y0, z0] = hullPts[i], [x1, y1, z1] = hullPts[i + 1];
        const p0 = [x0, y0, z0 * s], p1 = [x1, y1, z1 * s], b1 = [x1 * 0.9, -0.1, z1 * 0.3 * s], b0 = [x0 * 0.9, -0.1, z0 * 0.3 * s];
        if (s > 0) ship.quad(b0, b1, p1, p0, [0, 0, 0, 0]);
        else ship.quad(p0, p1, b1, b0, [0, 0, 0, 0]);
        ship.quad([x0, y0 - 0.03, 0], p0, p1, [x1, y1 - 0.03, 0], [0, 1, 0, 0]);
      }
    for (const [mx, ms] of [[-0.62, 0.86], [0.02, 1], [0.62, 0.9]]) {
      ship.tube([mx, 0.1, 0], [mx, 1.75 * ms, 0], 0.02, 0.012, 4, [0, 2, 0, 0]);
      for (let g = 0; g < 3; g++) {
        const by = 0.34 + g * 0.46 * ms, h = 0.42 * ms, hw = (h * 16) / 9 * (1 - g * 0.1) * 0.5;
        for (let k = 0; k < 6; k++) {
          const u0 = k / 6, u1 = (k + 1) / 6;
          const pt = (u, s) => [mx + s * hw * 0.82, by + h * u, 0.03 + 0.16 * ms * Math.sin(u * PI) * 0.7 + s * 0.06];
          ship.quad(pt(u0, -1), pt(u0, 1), pt(u1, 1), pt(u1, -1), [1, 0, 0, 0]);
          ship.quad(pt(u1, -1), pt(u1, 1), pt(u0, 1), pt(u0, -1), [1, 0, 0, 0]);
        }
      }
    }

    const boatMat = matBay(
      `in vec3 normal; in vec4 aG, iC, iA; out vec3 vW, vN; out vec4 vG;
       void main(){
         float t = uT * iA.x * 0.35 + iA.y;
         vec2 p = iC.xy + vec2(cos(t), sin(t)) * iC.zw;
         vec2 dv = normalize(vec2(-sin(t), cos(t)) * iC.zw * sign(iA.x));
         float heel = (0.13 + 0.10 * gust(p)) * uWind * sign(dv.y + 0.2) + 0.04 * sin(uT * 1.3 + iA.y * 9.0);
         float pit = 0.05 * sin(uT * 1.7 + iA.y * 5.0);
         vec3 q = position * iA.z;
         float c = cos(heel), s = sin(heel); q = vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c);
         c = cos(pit); s = sin(pit); q = vec3(q.x * c - q.y * s, q.x * s + q.y * c, q.z);
         vW = vec3(p.x + q.x * dv.x - q.z * dv.y, uSea + 0.02 + 0.03 * sin(uT * 1.5 + iA.y * 7.0) + q.y, p.y + q.x * dv.y + q.z * dv.x);
         vN = vec3(normal.x * dv.x - normal.z * dv.y, normal.y, normal.x * dv.y + normal.z * dv.x);
         vG = vec4(aG.xy, iA.w, 0.0); ${VP_PROJ}
       }`,
      `in vec3 vW, vN; in vec4 vG;
       void main(){
         vec3 N = normalize(vN);
         float k = vG.z;
         vec3 alb = vG.x > 1.5 ? vec3(0.93, 0.93, 0.92) : vG.x > 0.5 ? (k < 0.5 ? vec3(0.92, 0.89, 0.82) : k < 0.64 ? vec3(0.80, 0.30, 0.16) : k < 0.78 ? vec3(0.86, 0.60, 0.16) : k < 0.9 ? vec3(0.16, 0.42, 0.50) : vec3(0.90, 0.78, 0.60)) : vG.y > 1.5 ? vec3(0.3, 0.22, 0.15) : k < 0.4 ? vec3(0.85, 0.83, 0.8) : k < 0.7 ? vec3(0.12, 0.24, 0.36) : vec3(0.45, 0.17, 0.1);
         float nl = dot(N, uSunL);
         float tr = vG.x > 0.5 ? 0.55 * sat(-nl) + 0.25 : 0.0;
         vec3 c = alb * (sunC() * (sat(nl) + tr) * 0.8 * shadow(vW + vec3(0.0, 0.2, 0.0), 0.4) + ambient(N) * 0.9);
         fin(c, vW);
       }`,
      { side: THREE.DoubleSide }
    );
    const spawnFleet = (geo, cnt, scale, rMin = 2, rMax = 5.6, dMin = 22, dMax = 92) => {
      const iC = new Float32Array(cnt * 4), iA = new Float32Array(cnt * 4);
      let placed = 0;
      for (let i = 0; i < 4000 && placed < cnt; i++) {
        const dist = lerp(dMin, dMax, rnd());
        const x = (rnd() * 2 - 1) * dist * 0.5;
        const z = camHome.z - dist;
        const rad = lerp(rMin, rMax, rnd()), asp = 0.5 + 0.6 * rnd();
        let ok = bayHeight(x, z) < -0.8;
        for (let k = 0; k < 8 && ok; k++) {
          if (bayHeight(x + Math.cos(k * 0.785) * rad * 1.15, z + Math.sin(k * 0.785) * rad * asp * 1.15) > -0.5) ok = false;
        }
        if (ok) {
          iC.set([x, z, rad, rad * asp], placed * 4);
          iA.set([((0.045 + 0.04 * rnd()) / rad) * (rnd() < 0.5 ? 1 : -1) * 3, rnd() * TAU, scale * (0.8 + 0.5 * rnd()) * (1 + dist * 0.004), rnd()], placed * 4);
          placed++;
        }
      }
      return addStatic(scene, makeInstanced(geo, placed, { iC: [iC, 4], iA: [iA, 4] }), boatMat, 5);
    };
    spawnFleet(yacht.build(), 40, 0.78);
    spawnFleet(origami.build(), 18, 0.65);
    const ships = spawnFleet(ship.build(), 8, 0.95, 3.5, 7, 46, 104);
    for (let i = 0; i < ships.geometry.attributes.iA.array.length; i += 4) {
      ships.geometry.attributes.iA.array[i] *= 0.55;
      ships.geometry.attributes.iA.array[i + 3] = 0.2;
    }
  }

  // 5h. 64 Strolling Villagers + 2 Flying Kites + 7 Paper Airplanes + 74 Seabirds + 170 Petals
  let updatePeople;
  {
    const fig = new MeshBuilder();
    fig.tube([0.011, 0, 0], [0.01, 0.062, 0], 0.009, 0.013, 5, [0, 1, 0, 0.6]);
    fig.tube([-0.011, 0, 0], [-0.01, 0.062, 0], 0.009, 0.013, 5, [0, 1, 0, -0.6]);
    fig.tube([0, 0.055, 0], [0, 0.108, 0], 0.021, 0.025, 6, [0, 0, 0, 0]);
    fig.blob(0, 0.138, 0, 0.0145, 0.0175, 0.0145, 1, [1, 0, 0, 0]);
    const iP = new Float32Array(64 * 4), iA = new Float32Array(64 * 4);
    for (let i = 0; i < 64; i++) iA.set([rnd(), rnd(), 0.78 + 0.4 * rnd(), rnd()], i * 4);
    const geo = makeInstanced(fig.build(), 64, { iP: [iP, 4, true], iA: [iA, 4] });
    const specs = Array.from({ length: 64 }, (_, idx) => {
      const mode = idx < 34 ? 0 : 1;
      let sx = 0, sz = 0;
      if (mode) {
        for (let t = 0; t < 300; t++) {
          if (rnd() < 0.45) {
            sx = lerp(-6.5, 1.8, rnd()); sz = lerp(17.6, 23, rnd());
            if (Math.hypot(sx - heroTreePos.x, sz - heroTreePos.z) > 0.6 && bayHeight(sx, sz) > 3.5) break;
          } else {
            sx = lerp(4, 10.5, rnd()); sz = lerp(8, 19, rnd());
            const h = bayHeight(sx, sz);
            if (h > 0.25 && h < 3.2) break;
          }
        }
      }
      return { mode, u: rnd(), v: (0.006 + 0.004 * rnd()) * (rnd() < 0.5 ? -1 : 1), off: (rnd() - 0.5) * 0.16, sx, sz, ph: rnd() * TAU, run: rnd() < 0.35 };
    });
    const attrP = geo.attributes.iP;
    updatePeople = (t) => {
      for (let i = 0; i < 64; i++) {
        const s = specs[i];
        let x, z, rot;
        if (s.mode) {
          const sp = s.run ? 0.55 : 0.12, r = s.run ? 0.42 : 0.2;
          x = s.sx + Math.cos(t * sp + s.ph) * r;
          z = s.sz + Math.sin(t * sp * 1.3 + s.ph) * r;
          rot = t * sp + s.ph;
        } else {
          let u = (s.u + s.v * t) % 1;
          if (u < 0) u += 1;
          const [px, pz] = evalPath(u), [nx, nz] = evalPath(Math.min(1, u + 0.01)), [bx, bz] = evalPath(Math.max(0, u - 0.01));
          const dx = nx - bx, dz = nz - bz, l = Math.hypot(dx, dz) || 1;
          x = px - (dz / l) * s.off;
          z = pz + (dx / l) * s.off;
          rot = Math.atan2(dx * Math.sign(s.v), dz * Math.sign(s.v));
        }
        const hop = Math.abs(Math.sin(t * (s.run ? 7 : 4) + s.ph)) * (s.run ? 0.016 : 0.006);
        attrP.array[i * 4] = x;
        attrP.array[i * 4 + 1] = bayHeight(x, z) + hop;
        attrP.array[i * 4 + 2] = z;
        attrP.array[i * 4 + 3] = rot;
      }
      attrP.needsUpdate = true;
    };
    addStatic(
      scene,
      geo,
      matBay(
        `in vec3 normal; in vec4 aG, iP, iA; out vec3 vW, vN, vG;
         void main(){
           float c = cos(iP.w), s = sin(iP.w);
           vec3 p = position * iA.z * 0.95;
           p.z += aG.w * 0.018 * sin(uT * 5.0 + iA.x * 20.0) * p.y * 8.0;
           vW = iP.xyz + vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
           vN = vec3(normal.x * c + normal.z * s, normal.y, -normal.x * s + normal.z * c);
           vG = vec3(aG.x, iA.y, iA.x); ${VP_PROJ}
         }`,
        `in vec3 vW, vN, vG; void main(){
          vec3 N = normalize(vN); float k = vG.y;
          vec3 alb = vG.x > 0.5 ? mix(vec3(0.22, 0.12, 0.07), vec3(0.55, 0.36, 0.25), vG.z) : k < 0.2 ? vec3(0.85, 0.83, 0.78) : k < 0.36 ? vec3(0.78, 0.22, 0.13) : k < 0.52 ? vec3(0.88, 0.62, 0.12) : k < 0.68 ? vec3(0.10, 0.36, 0.46) : k < 0.84 ? vec3(0.16, 0.24, 0.52) : vec3(0.80, 0.42, 0.42);
          fin(alb * (sunC() * (sat(dot(N, uSunL)) + 0.16) * shadow(vW, 0.08) + ambient(N)), vW);
        }`
      ),
      5
    );

    // Kites
    const km = new MeshBuilder();
    const kt = [0, 0.62, 0], kr = [0.46, 0.14, -0.1], kb = [0, -0.62, 0], kl = [-0.46, 0.14, -0.1], kc = [0, 0.14, 0.04];
    [[kt, kc, kr, 0], [kr, kc, kb, 1], [kb, kc, kl, 0], [kl, kc, kt, 1]].forEach(([a, b, c, t]) => km.tri(a, b, c, [0, t, 0, 0]));
    for (let i = 0; i < 18; i++) {
      const u0 = i / 18, u1 = (i + 1) / 18;
      km.quad([-1, u0, 0], [1, u0, 0], [1, u1, 0], [-1, u1, 0], [[1, u0, -1, 0], [1, u0, 1, 0], [1, u1, 1, 0], [1, u1, -1, 0]]);
    }
    const kiteSpecs = [[9.6, -9.6, 2, 4.4, 0.62, 4], [18, -32, 1, 6, 0.9, 0]];
    const kA = new Float32Array(kiteSpecs.length * 4), kB = new Float32Array(kiteSpecs.length * 4);
    kiteSpecs.forEach((k, i) => {
      kA.set([k[0], bayHeight(k[0], k[1]) + 0.15, k[1], k[5]], i * 4);
      kB.set([-k[2], k[3], k[4], i * 2.4], i * 4);
    });
    addStatic(
      scene,
      makeInstanced(km.build(), kiteSpecs.length, { iA: [kA, 4], iB: [kB, 4] }),
      matBay(
        `in vec4 aG, iA, iB; out vec3 vW, vG; out vec2 vU;
         void main(){
           float ph = iB.w;
           vec3 K = iA.xyz + vec3(iB.x * (1.0 + 0.12 * sin(uT * 0.4 + ph)), iB.y + 0.22 * sin(uT * 0.7 + ph * 2.0), -iB.y * 0.25 + 0.2 * sin(uT * 0.5 + ph * 1.3));
           float rl = 0.22 * sin(uT * 0.8 + ph) + 0.1 * sin(uT * 2.3 + ph);
           vec3 R = normalize(vec3(cos(rl), sin(rl), 0.25));
           vec3 Up = normalize(vec3(-sin(rl) * 0.9, cos(rl), -0.45));
           vec3 p; float sz = iB.z;
           if(aG.x < 0.5){ p = K + (R * position.x + Up * position.y + cross(R, Up) * position.z) * sz * 0.82; }
           else {
             float u = aG.y; float L = sz * 3.2 * u;
             vec3 q = K - Up * 0.50 * sz + vec3(-0.55, -0.42, 0.1) * L;
             float w = uT * 3.4 - u * 7.0 + ph;
             q += vec3(0.0, sin(w), cos(w * 0.8)) * 0.16 * sz * u;
             p = q + vec3(0.2, 0.9, 0.2) * aG.z * 0.045 * sz * (1.0 - 0.6 * u);
           }
           vW = p; vG = vec3(aG.x, aG.y, iA.w); vU = position.xy; ${VP_PROJ}
         }`,
        `in vec3 vW, vG; in vec2 vU; void main(){
          if(uMode > 0.5) discard;
          vec3 a = vG.z < 0.5 ? vec3(0.90, 0.89, 0.86) : vec3(0.92, 0.90, 0.86);
          vec3 b = vG.z < 0.5 ? vec3(0.86, 0.26, 0.14) : vec3(0.20, 0.36, 0.66);
          vec3 alb = vG.x < 0.5 ? (vG.y < 0.5 ? a : b) : mix(a, b, step(0.5, fract(vG.y * 6.0)));
          fin(alb * (sunC() * (0.42 + 0.10 * vU.x) + ambient(vec3(0.0, 0.4, 0.9)) * 0.9), vW);
        }`,
        { side: THREE.DoubleSide }
      ),
      5
    );

    // 7 Gliding Paper Airplanes
    const pm = new MeshBuilder();
    pm.tri([0.7, 0, 0], [-0.5, 0.05, 0.46], [-0.5, 0, 0.05], [0, 0, 0, 0]);
    pm.tri([0.7, 0, 0], [-0.5, 0, -0.05], [-0.5, 0.05, -0.46], [0, 0, 0, 0]);
    pm.tri([0.7, 0, 0], [-0.5, 0, 0.05], [-0.48, -0.2, 0], [1, 0, 0, 0]);
    pm.tri([0.7, 0, 0], [-0.48, -0.2, 0], [-0.5, 0, -0.05], [1, 0, 0, 0]);
    const planeSpecs = [[2, 6.6, 9, 9, 3.2, 0.16, 0.5, 0.75], [5, 8.4, -4, 12, 7, -0.1, 2.2, 0.95], [-7, 8.6, -6, 8, 6, 0.12, 4.1, 0.9], [14, 10, -22, 12, 7, 0.09, 1, 1.4], [-3, 11, -20, 14, 8, -0.085, 3, 1.5], [3, 7.2, 14, 5, 2, -0.2, 5.6, 0.5], [-14, 12, -24, 9, 8, 0.1, 0.2, 1.5]];
    const pA = new Float32Array(planeSpecs.length * 4), pB = new Float32Array(planeSpecs.length * 4);
    planeSpecs.forEach((s, i) => { pA.set(s.slice(0, 4), i * 4); pB.set(s.slice(4), i * 4); });
    addStatic(
      scene,
      makeInstanced(pm.build(), planeSpecs.length, { iA: [pA, 4], iB: [pB, 4] }),
      matBay(
        `in vec3 normal; in vec4 aG, iA, iB; out vec3 vW, vN;
         void main(){
           float t = uT * iB.y * 1.4 + iB.z;
           vec3 p = iA.xyz + vec3(cos(t) * iA.w, sin(t * 2.3) * 0.5 + 0.3 * sin(uT * 0.5 + iB.z), sin(t) * iB.x);
           vec3 f = normalize(vec3(-sin(t) * iA.w, cos(t * 2.3) * 0.4, cos(t) * iB.x) * sign(iB.y));
           vec3 in_ = normalize(vec3(-cos(t), 0.0, -sin(t)));
           vec3 up = normalize(vec3(0.0, 1.0, 0.0) + in_ * 0.55 + vec3(0.0, 0.0, 0.15) * sin(uT * 1.1 + iB.z));
           vec3 rt = normalize(cross(f, up)); up = cross(rt, f);
           vec3 q = position * iB.w * 0.78;
           vW = p + f * q.x + up * q.y + rt * q.z;
           vN = f * normal.x + up * normal.y + rt * normal.z; ${VP_PROJ}
         }`,
        `in vec3 vW, vN; void main(){
          if(uMode > 0.5) discard;
          vec3 N = normalize(vN); if(dot(N, uCamP - vW) < 0.0) N = -N;
          float nl = dot(N, uSunL);
          fin(vec3(0.94, 0.93, 0.91) * (sunC() * (sat(nl) + sat(-nl) * 0.5) * 0.75 + ambient(N) * 0.95), vW);
        }`,
        { side: THREE.DoubleSide }
      ),
      5
    );

    // 74 Flapping Seabirds
    const bm = new MeshBuilder();
    bm.tri([0, 0, 0.1], [0, 0, -0.08], [0.5, 0, -0.03], [1, 0, 0, 0]);
    bm.tri([0, 0, 0.1], [-0.5, 0, -0.03], [0, 0, -0.08], [-1, 0, 0, 0]);
    bm.tri([0.03, 0, 0.12], [0, 0, -0.2], [-0.03, 0, 0.12], [0, 0, 0, 0]);
    const bA = new Float32Array(74 * 4);
    for (let i = 0; i < 74; i++) bA.set([rnd(), rnd(), rnd(), i < 40 ? 0 : 1 + Math.floor(rnd() * 2)], i * 4);
    addStatic(
      scene,
      makeInstanced(bm.build(), 74, { iA: [bA, 4] }),
      matBay(
        `in vec4 aG, iA; out vec3 vW;
         void main(){
           float f = iA.w;
           float t = uT * (0.13 + 0.02 * f) + f * 2.1;
           vec3 c = f < 0.5 ? vec3(-4.0 + sin(t) * 13.0, 10.5 + sin(t * 1.7) * 1.6, -14.0 + cos(t) * 12.0) : f < 1.5 ? vec3(9.0 + sin(t) * 8.0, 6.0 + sin(t * 2.0), 2.0 + cos(t) * 7.0) : vec3(-14.0 + sin(t * 0.8) * 8.0, 9.0 + sin(t) * 1.5, -22.0 + cos(t * 0.8) * 9.0);
           vec3 vel = vec3(cos(t), 0.0, -sin(t));
           float w = uT * 0.5 + iA.x * 9.0;
           vec3 off = (iA.xyz - 0.5) * vec3(7.0, 2.4, 5.0) + vec3(sin(w), cos(w * 1.3), sin(w * 0.7)) * 0.5;
           vec3 f3 = normalize(vel + vec3(0.0, 0.1 * sin(w), 0.0));
           vec3 up = vec3(0.0, 1.0, 0.0); vec3 r = normalize(cross(f3, up));
           float fl = sin(uT * (8.0 + 3.0 * iA.y) + iA.x * 30.0) * (0.35 + 0.65 * smoothstep(-0.2, 0.6, sin(uT * 0.9 + iA.z * 12.0)));
           float s = 0.34 + 0.12 * iA.y;
           vec3 q = position * s;
           q.y += abs(position.x) * fl * s * 0.9;
           q.x *= 1.0 - 0.25 * abs(fl) * abs(position.x);
           vW = c + off + r * q.x + up * q.y + f3 * q.z; ${VP_PROJ}
         }`,
        `in vec3 vW; void main(){ if(uMode > 0.5) discard; fin(vec3(0.12, 0.13, 0.15) * ambient(vec3(0.0, 0.2, 1.0)) + vec3(0.05, 0.04, 0.03), vW); }`,
        { side: THREE.DoubleSide }
      ),
      5
    );

    // 170 Drifting Blossom Petals / Breeze Leaves
    const ptMb = new MeshBuilder();
    ptMb.quad([-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0], [0, 0, 0, 0]);
    const ptA = new Float32Array(170 * 4);
    for (let i = 0; i < 170; i++) ptA.set([rnd(), rnd(), rnd(), rnd()], i * 4);
    addStatic(
      scene,
      makeInstanced(ptMb.build(), 170, { iA: [ptA, 4] }),
      matBay(
        `in vec4 iA; out vec3 vW; out float vK;
         void main(){
           vec3 p = vec3(7.5 - mod(iA.x * 15.0 + uT * (0.55 + 0.5 * iA.w) * (0.6 + 0.4 * uWind), 15.0), 4.2 + iA.y * 3.4 + 0.35 * sin(uT * 0.9 + iA.x * 30.0), 17.0 + iA.z * 8.0 + 0.4 * sin(uT * 0.7 + iA.y * 20.0));
           float a = uT * (2.0 + 3.0 * iA.w) + iA.x * 40.0, b = uT * 1.7 + iA.z * 30.0;
           vec3 u = vec3(cos(a), sin(a) * 0.6, sin(b));
           vec3 v = normalize(cross(u, vec3(sin(b), cos(a), 0.4)));
           float s = 0.022 + 0.018 * iA.w;
           vW = p + (normalize(u) * position.x + v * position.y * 0.7) * s;
           vK = iA.w; ${VP_PROJ}
         }`,
        `in vec3 vW; in float vK; void main(){
          if(uMode > 0.5) discard;
          vec3 col = vK < 0.5 ? vec3(0.95, 0.90, 0.86) : vK < 0.8 ? vec3(0.92, 0.66, 0.62) : vec3(0.55, 0.68, 0.22);
          fin(col * (sunC() * 0.52 + ambient(vec3(0.0, 1.0, 0.0)) * 0.78), vW);
        }`,
        { side: THREE.DoubleSide }
      ),
      5
    );
  }

  // 5i. Hero 5-Level Recursive Fractal Tree + Thousands of Fluttering Backlit Leaves!
  const treeY = bayHeight(heroTreePos.x, heroTreePos.z) - 0.02;
  const treeOrigin = new THREE.Vector3(heroTreePos.x, treeY, heroTreePos.z);
  let heroWood, heroLeaves;
  {
    const { wood, leaves } = buildHeroTree();
    heroWood = addStatic(
      scene,
      wood,
      matBay(
        `in vec3 normal; in vec4 aG; uniform vec3 uO; out vec3 vW, vN, vL;
         void main(){
           vec3 p = position;
           float g = gust(uO.xz + p.xz * 0.6);
           float sw = (g * 0.07 + 0.02 * sin(uT * 1.3 + p.y)) * uWind * p.y * p.y * 0.18;
           p += vec3(-0.95, 0.0, 0.3) * sw;
           vW = uO + p; vN = normal; vL = position; ${VP_PROJ}
         }`,
        `in vec3 vW, vN, vL; void main(){
          vec3 N = normalize(vN);
          float a = atan(N.x, N.z);
          float n = texture(tNo, vec2(a * 0.6, vL.y * 0.35)).g * 0.6 + texture(tNo, vec2(a * 1.9 + vL.x, vL.y * 1.1)).g * 0.4;
          vec3 alb = mix(vec3(0.055, 0.042, 0.032), vec3(0.20, 0.16, 0.125), n);
          alb = mix(alb, vec3(0.10, 0.14, 0.045) * uFoliageTint, smoothstep(0.5, 0.8, n) * sat(N.y + 0.3) * 0.6);
          float sh = mix(0.35, 1.0, shadow(vW + N * 0.05, 0.4));
          fin(alb * (sunC() * sat(dot(N, uSunL) * 0.8 + 0.2) * sh + ambient(N) * 0.85), vW);
        }`,
        { uniforms: { uO: treeOrigin } }
      ),
      2
    );

    const cnt = leaves.length;
    const iP = new Float32Array(cnt * 4), iA = new Float32Array(cnt * 4);
    const lRnd = mulberry32(9);
    let cx = 0, cy = 0, cz = 0;
    for (const p of leaves) { cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= cnt; cy /= cnt; cz /= cnt;
    let maxR = 0;
    for (const p of leaves) maxR = Math.max(maxR, Math.hypot(p[0] - cx, (p[1] - cy) * 1.2, p[2] - cz));
    leaves.forEach((p, i) => {
      iP.set([p[0], p[1], p[2], Math.hypot(p[0] - cx, (p[1] - cy) * 1.2, p[2] - cz) / maxR], i * 4);
      iA.set([lRnd(), lRnd(), lRnd(), lRnd()], i * 4);
    });
    const leafGeo = new THREE.BufferGeometry();
    leafGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, -0.12, 0.42, 0.1, -0.12, -0.42, 0.1, 0.5, 0, 0]), 3));
    leafGeo.setIndex([0, 2, 1, 1, 2, 3]);
    heroLeaves = addStatic(
      scene,
      makeInstanced(leafGeo, cnt, { iP: [iP, 4], iA: [iA, 4] }),
      matBay(
        `in vec4 iP, iA; uniform vec3 uO, uC; out vec3 vW, vN; out vec4 vA;
         void main(){
           vec3 b = iP.xyz;
           float g = gust(uO.xz + b.xz * 0.6);
           float sw = (g * 0.07 + 0.02 * sin(uT * 1.3 + b.y)) * uWind * b.y * b.y * 0.18;
           vec3 p = b + vec3(-0.95, 0.0, 0.3) * sw;
           float f = uWind * (0.4 + 0.9 * g);
           p += vec3(sin(uT * 2.1 + iA.x * 30.0), sin(uT * 2.7 + iA.y * 30.0), sin(uT * 1.9 + iA.z * 30.0)) * 0.012 * f;
           float a = iA.x * 6.283 + 0.5 * f * sin(uT * 5.0 + iA.w * 40.0);
           float e = (iA.y - 0.5) * 2.2 + 0.4 * f * sin(uT * 6.3 + iA.x * 50.0);
           vec3 x = vec3(cos(a) * cos(e), sin(e), sin(a) * cos(e));
           vec3 y = normalize(cross(x, vec3(iA.z - 0.5, 1.0, iA.w - 0.5)));
           vec3 nn = cross(x, y);
           float s = 0.064 * (0.7 + 0.6 * iA.z);
           vW = uO + p + (x * position.x + y * position.y * 0.8 + nn * position.z) * s;
           vN = normalize(mix(nn * sign(dot(nn, normalize(b - uC)) + 0.001), normalize(b - uC), 0.62));
           vA = vec4(iA.xz, iP.w, b.y); ${VP_PROJ}
         }`,
        FOLIAGE_GLSL + `in vec3 vW, vN; in vec4 vA;
         void main(){
           vec3 N = normalize(vN);
           vec3 alb = mix(vec3(0.045, 0.085, 0.022), vec3(0.135, 0.165, 0.048), vA.x);
           alb = mix(alb, vec3(0.09, 0.125, 0.070), step(0.62, vA.y) * 0.6);
           alb = mix(alb, vec3(0.24, 0.20, 0.07), smoothstep(0.88, 1.0, vA.y) * 0.5);
           alb *= uFoliageTint;
           float in_ = smoothstep(0.25, 0.95, vA.z);
           float sh = mix(0.30, 1.0, smoothstep(-0.35, 0.55, dot(N, uSunL))) * mix(0.35, 1.0, in_);
           fin(foliage(alb, N, vW, sh, mix(0.35, 1.0, in_)), vW);
         }`,
        { side: THREE.DoubleSide, uniforms: { uO: treeOrigin, uC: new THREE.Vector3(cx, cy - 0.3, cz) } }
      ),
      3
    );
  }

  // 5j. 3D Volumetric Cloud Pass (`Fb`) + Sky Backdrop (`r2`) + Planar-Reflected Ocean Bay (`l2`)
  const cloudRT0 = gfx.target({ scale: gfx.isSoftware ? 0.32 : 0.42 });
  const cloudRT1 = gfx.target({ scale: gfx.isSoftware ? 0.32 : 0.42 });
  let cA = cloudRT0, cB = cloudRT1, cloudWarmed = false, cloudFrame = 0;
  const cPrevVP = new THREE.Matrix4(), cVP = new THREE.Matrix4(), cIVP = new THREE.Matrix4();
  const cloudPass = gfx.pass(
    BAY_COMMON.replace("uniform float uTime, uT,", "uniform float uT,").replace("precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;", "") + `
    uniform sampler3D tV; uniform sampler2D tPrev; uniform mat4 uIVP, uPVP; uniform float uFr, uBl, uSt; uniform vec3 uLc;
    const float Y0 = 15.0, Y1 = 54.0;
    const vec4 BL[13] = vec4[13](
      vec4(-118.,-225.,42.,.50), vec4(-62.,-255.,34.,.56), vec4(-190.,-190.,56.,1.),
      vec4(62.,-236.,32.,.66), vec4(118.,-200.,46.,.66), vec4(186.,-172.,52.,.72),
      vec4(22.,-285.,32.,.50), vec4(-22.,-310.,26.,.40), vec4(250.,-200.,60.,1.),
      vec4(-262.,-210.,60.,.95), vec4(150.,-250.,50.,.82), vec4(-92.,-172.,15.,.36), vec4(88.,-168.,15.,.34)
    );
    float cover(vec2 p){
      float n = texture(tNo, (p + vec2(uT * 0.2, 0.0)) * 0.0105 + vec2(0.7, 0.2)).r;
      float m = 0.0;
      for(int i = 0; i < 13; i++){
        vec2 c = BL[i].xy;
        c.x = mod(c.x - uT * 0.2 + 300.0, 600.0) - 300.0;
        vec2 q = (p - c) / BL[i].z; q.y *= 1.1;
        m = max(m, (1.0 - dot(q, q)) * BL[i].w * smoothstep(300.0, 255.0, abs(c.x)));
      }
      return clamp(m * (0.45 + 1.1 * n), 0.0, 1.0);
    }
    float dens(vec3 p, bool fine, out float h){
      h = (p.y - Y0) / (Y1 - Y0);
      if(h < 0.0 || h > 1.0) return 0.0;
      float c = cover(p.xz);
      if(c < 0.03) return 0.0;
      float top = min(c * 1.15, 1.0);
      float pr = smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(top * 0.45, top + 0.03, h));
      if(pr <= 0.01) return 0.0;
      vec3 w = p + vec3(uT * 0.22, 0.0, uT * 0.05);
      float b = smoothstep(0.16, 0.80, texture(tV, w * vec3(0.0125, 0.0165, 0.0125)).r);
      float d = b - (1.0 - pr * (0.44 + 0.34 * sqrt(c)));
      if(d <= 0.0) return 0.0;
      if(fine){
        float e = texture(tV, w * 0.052 + vec3(0.0, -uT * 0.004, 0.0)).g;
        float e2 = texture(tV, w * 0.085 + 0.3).g;
        d -= (e * 0.62 + e2 * 0.38) * 0.36 * (1.0 - smoothstep(0.05, 0.42, d));
      }
      return clamp(d * 3.6, 0.0, 1.0);
    }
    void main(){
      vec4 f = uIVP * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
      vec3 rd = normalize(f.xyz / f.w - uCamP);
      vec4 res = vec4(0.0);
      if(rd.y > 0.012){
        float t0 = (Y0 - uCamP.y) / rd.y, t1 = min((Y1 - uCamP.y) / rd.y, 360.0);
        if(t0 < t1){
          float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFr * 0.61803);
          float n = uSt;
          float gr = pow(t1 / t0, 1.0 / n) - 1.0;
          float T = 1.0; vec3 C = vec3(0.0);
          float t = t0 * (1.0 + gr * jit);
          float ph = 0.72 + 0.5 * pow(sat(dot(rd, uSunV)), 10.0);
          float wd = 0.0, ws = 0.0;
          for(int i = 0; i < 64; i++){
            if(float(i) >= n || T < 0.02 || t > t1) break;
            vec3 p = uCamP + rd * t; float h; float dt = t * gr;
            float d = dens(p, true, h);
            if(d > 0.005){
              float od = 0.0, ls = 1.3; vec3 q = p;
              for(int k = 0; k < 5; k++){ q += uLc * ls; float hh; od += dens(q, k < 2, hh) * ls; ls *= 1.55; }
              float sh = exp(-od * 0.30) * 0.72 + exp(-od * 0.06) * 0.28;
              float pw = 1.0 - exp(-d * 3.2);
              vec3 ambC = mix(vec3(0.34, 0.40, 0.50), vec3(0.66, 0.74, 0.88), smoothstep(0.0, 0.6, h)) * 0.70;
              vec3 sunCl = mix(vec3(2.35, 1.98, 1.56), vec3(2.95, 1.48, 0.66), uWarmth);
              sunCl = mix(sunCl, vec3(0.32, 0.44, 0.68), uNight);
              ambC = mix(ambC, vec3(0.10, 0.14, 0.22), uNight);
              vec3 L = sunCl * (1.0 + 0.2 * uOpen) * sh * ph * (0.6 + 0.4 * pw) + ambC;
              float a = 1.0 - exp(-d * dt * 0.55);
              C += T * a * L; wd += T * a * t; ws += T * a; T *= 1.0 - a;
            }
            t += dt;
          }
          float al = 1.0 - T;
          if(ws > 0.0){
            float dd = wd / ws;
            float fg = 1.0 - exp(-max(dd - 90.0, 0.0) * 0.0034);
            vec3 hz = skyBase(normalize(vec3(rd.x, 0.03 + rd.y * 0.35, rd.z)));
            C = mix(C, hz * al, fg * 0.62);
          }
          res = vec4(C, al);
        }
      }
      vec4 pc = uPVP * vec4(uCamP + rd * 100.0, 1.0);
      vec2 pu = pc.xy / pc.w * 0.5 + 0.5;
      if(uBl < 1.0 && all(greaterThan(pu, vec2(0.0))) && all(lessThan(pu, vec2(1.0)))) res = mix(texture(tPrev, pu), res, uBl);
      o = res;
    }`,
    { ...U, tV: volTex, tPrev: null, uIVP: cIVP, uPVP: cPrevVP, uFr: 0, uBl: 1, uSt: gfx.isSoftware ? 28 : 44, uLc: new THREE.Vector3(0.8, 0.52, 0.1).normalize() }
  );

  const skyTri = new THREE.BufferGeometry();
  skyTri.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const skyMesh = addStatic(
    scene,
    skyTri,
    matBay(
      "out vec2 vN; void main(){ vN = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }",
      HASH_GLSL + `in vec2 vN; uniform mat4 uIV, uCVP; uniform sampler2D tCl;
       void main(){
         vec4 f = uIV * vec4(vN, 1.0, 1.0);
         vec3 d = normalize(f.xyz / f.w - uCamP);
         if(uMode > 0.5) discard;
         vec3 c = skyBase(d);
         float m = dot(d, uSunV);
         float ang = acos(clamp(m, -1.0, 1.0));
         vec2 q = d.xz / (max(d.y, 0.0) + 0.16);
         float ci = texture(tNo, q * vec2(0.10, 0.22) + vec2(uT * 0.0016, 0.0)).r * texture(tNo, q * vec2(0.5, 0.16) + 7.0).g;
         c = mix(c, mix(vec3(0.98, 0.92, 0.86), vec3(1.15, 0.72, 0.45), uWarmth), smoothstep(0.22, 0.62, ci) * 0.12 * smoothstep(-0.25, 0.15, d.x) * smoothstep(0.05, 0.2, d.y) * (1.0 - uNight * 0.6));
         vec3 discCol = mix(mix(vec3(1.0, 0.74, 0.40), vec3(1.6, 0.76, 0.30), uWarmth), vec3(0.82, 0.90, 1.12), uNight);
         c += discCol * (3.2 * smoothstep(0.0205, 0.0150, ang) + 0.9 * exp(-ang * 38.0));
         if(uNight > 0.05 && d.y > 0.06){
           vec2 sp = floor(vec2(atan(d.x, -d.z) * 180.0, d.y * 260.0));
           float st = hash12(sp);
           float tw = 0.55 + 0.45 * sin(uT * 2.2 + st * 90.0);
           c += vec3(0.85, 0.92, 1.0) * step(0.996, st) * tw * uNight * smoothstep(0.06, 0.25, d.y);
         }
         vec4 pc = uCVP * vec4(uCamP + d * 100.0, 1.0);
         vec2 pu = clamp(pc.xy / pc.w * 0.5 + 0.5, 0.002, 0.998);
         vec2 tx = 1.0 / vec2(textureSize(tCl, 0));
         vec4 cl = texture(tCl, pu) * 0.36;
         cl += texture(tCl, pu + vec2(1.1, 0.4) * tx) * 0.16;
         cl += texture(tCl, pu + vec2(-0.4, 1.1) * tx) * 0.16;
         cl += texture(tCl, pu + vec2(-1.1, -0.4) * tx) * 0.16;
         cl += texture(tCl, pu + vec2(0.4, -1.1) * tx) * 0.16;
         c = c * (1.0 - cl.a) + cl.rgb;
         finS(c);
       }`,
      { uniforms: { uIV: new THREE.Matrix4(), uCVP: new THREE.Matrix4(), tCl: null }, depthWrite: false }
    ),
    60
  );

  // Planar-Reflected Ocean Bay Surface (`l2`)
  const seaMesh = (() => {
    const pos = [], idx = [];
    for (let r = 0; r <= 140; r++) {
      const dist = 8 * Math.pow(60, r / 140);
      for (let c = 0; c <= 8; c++) pos.push(dist * 1.1 * ((2 * c) / 8 - 1), 0, 34 - dist);
    }
    for (let r = 0; r < 140; r++)
      for (let c = 0; c < 8; c++) {
        const a = r * 9 + c;
        idx.push(a, a + 1, a + 9, a + 1, a + 10, a + 9);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    return addStatic(
      scene,
      g,
      matBay(
        `out vec3 vW; void main(){ vW = vec3(position.x, uSea, position.z); ${VP_PROJ} }`,
        `in vec3 vW; uniform sampler2D tR; uniform mat4 uRM;
         float wh(vec2 p, float t){
           return texture(tNo, p * 0.055 + vec2(-t * 0.010, t * 0.004)).r * 1.5
                + texture(tNo, vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) * 0.14 + vec2(t * 0.014, -t * 0.012)).g * 0.75
                + texture(tNo, p * 0.40 + vec2(-t * 0.034, t * 0.02)).g * 0.34;
         }
         vec2 wv(vec2 p, float t){
           float e = 0.10 + 0.0015 * length(p - uCamP.xz);
           float h = wh(p, t);
           return vec2(wh(p + vec2(e, 0.0), t) - h, wh(p + vec2(0.0, e), t) - h) / e;
         }
         vec3 refl(vec3 w, vec2 off){
           vec4 q = uRM * vec4(w, 1.0);
           return texture(tR, clamp(q.xy / q.w + off, 0.002, 0.998)).rgb;
         }
         void main(){
           vec3 V = uCamP - vW; float d = length(V); V /= max(d, 1e-4);
           vec4 b = baked(vW.xz);
           vec2 fe = abs((vW.xz - uDF.xy) * uDF.zw - 0.5);
           float dep = max(fe.x, fe.y) > 0.49 ? 6.0 : uSea - b.b;
           float g = gust(vW.xz);
           vec2 n2 = wv(vW.xz, uT);
           float amp = (0.085 + 0.13 * g * uWind) * smoothstep(0.0, 1.2, dep);
           vec3 N = normalize(vec3(n2.x * amp, 1.0, n2.y * amp));
           float fr = min(0.03 + 0.97 * pow(1.0 - max(dot(V, normalize(mix(vec3(0.0, 1.0, 0.0), N, 0.8))), 0.0), 5.0), 0.82);
           float ds = 1.0 / (1.0 + d * 0.02);
           vec3 rc = refl(vW, vec2(n2.x, n2.y * 1.7) * amp * 0.15 * ds);
           vec3 shal = mix(vec3(0.055, 0.34, 0.33), vec3(0.14, 0.24, 0.20), uWarmth);
           vec3 deep = mix(vec3(0.008, 0.085, 0.135), vec3(0.028, 0.042, 0.068), uWarmth);
           shal = mix(shal, vec3(0.014, 0.055, 0.095), uNight);
           deep = mix(deep, vec3(0.004, 0.015, 0.032), uNight);
           vec3 wc = mix(shal, deep, smoothstep(0.1, 2.6, dep));
           wc = mix(vec3(0.46, 0.42, 0.30) * (1.0 - uNight * 0.72), wc, smoothstep(0.0, 0.45, dep));
           float sh = shadow(vW, 0.5);
           wc *= 0.35 + 0.75 * sh;
           wc += vec3(0.0, 0.05, 0.045) * g * (1.0 - uNight * 0.7);
           vec3 c = mix(wc, rc, fr);
           vec3 H = normalize(V + uSunV);
           float nd = max(dot(normalize(vec3(n2.x * amp * 1.35, 1.0, n2.y * amp * 1.3)), H), 0.0);
           float sp = pow(nd, 420.0) * 5.0 + pow(nd, 70.0) * 0.22;
           vec3 glCol = mix(mix(vec3(1.0, 0.72, 0.40), vec3(1.45, 0.65, 0.24), uWarmth), vec3(0.75, 0.88, 1.15), uNight);
           c += glCol * sp * 1.35 * (1.0 + 0.35 * uOpen);
           vec3 H2 = normalize(V + uSunL);
           c += sunC() * pow(max(dot(N, H2), 0.0), 260.0) * 0.25;
           float fo = texture(tNo, vW.xz * 0.22 + vec2(uT * 0.012, 0.0)).g;
           float ph = dep * 3.4 - uT * 0.55 + fo * 2.6;
           float line = smoothstep(0.72, 0.98, sin(ph) * 0.5 + 0.5) * smoothstep(0.95, 0.1, dep);
           float foam = max(smoothstep(0.22, 0.02, dep + (fo - 0.5) * 0.35), line * 0.75 * smoothstep(0.35, 0.6, fo));
           float cap = smoothstep(0.70, 0.80, texture(tNo, vW.xz * vec2(0.5, 0.9) + vec2(-uT * 0.05, uT * 0.01)).g * 0.75 + texture(tNo, vW.xz * 2.1).g * 0.25) * smoothstep(0.35, 0.8, g) * 0.35 * smoothstep(80.0, 20.0, d);
           c = mix(c, vec3(0.86, 0.90, 0.90) * (0.55 + 0.5 * sh) * (1.0 - uNight * 0.52), clamp(foam + cap, 0.0, 0.9));
           fin(c, vW);
         }`,
        { uniforms: { tR: null, uRM: new THREE.Matrix4() } }
      ),
      30
    );
  })();

  // 6. Pre-bake Far & Near Terrain Shadow + Ambient Occlusion Maps (Exact Reference `e2`)
  function bakeShadowAO(boundsKey, size) {
    const r = U[boundsKey].value;
    const x0 = r.x, z0 = r.y, w = 1 / r.z, h = 1 / r.w;
    const hRT = gfx.target({ w: size, h: size, depth: true, type: THREE.FloatType });
    const outRT = gfx.target({ w: size, h: size });
    const oCam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 1, 200);
    oCam.position.set(x0 + w / 2, 120, z0 + h / 2);
    oCam.up.set(0, 0, 1);
    oCam.rotation.set(-PI / 2, 0, 0);
    oCam.updateMatrixWorld(true);
    skyMesh.visible = false;
    seaMesh.visible = false;
    U.uMode.value = 1;
    gfx.r.setRenderTarget(hRT);
    gfx.r.setClearColor(0, 1);
    gfx.r.clear(true, true, false);
    gfx.r.render(scene, oCam);
    U.uMode.value = 0;
    skyMesh.visible = true;
    seaMesh.visible = true;
    const bakePass = gfx.pass(
      `uniform sampler2D tA; uniform vec3 uL; uniform vec2 uWD; uniform float uStep;
       float H(vec2 u){ return texture(tA, vec2(u.x, 1.0 - u.y)).r; }
       void main(){
         vec2 u = vUv; float h0 = H(u);
         vec2 dir = normalize(uL.xz); float tn = uL.y / length(uL.xz);
         float S = -20.0, t = uStep * 1.2;
         for(int i = 0; i < 90; i++){
           vec2 q = u + dir * t / uWD;
           if(any(greaterThan(abs(q - 0.5), vec2(0.5)))) break;
           S = max(S, H(q) - t * tn);
           t = t * 1.05 + uStep * 0.35;
         }
         float ao = 0.0, wS = 0.0;
         for(int k = 0; k < 28; k++){
           float a = float(k) * 2.399963, rr = uStep * (1.0 + float(k) * float(k) * 0.06);
           vec2 q = u + vec2(cos(a), sin(a)) * rr / uWD;
           ao += atan(max(0.0, H(q) - h0 - 0.01) / rr) / 1.5708; wS += 1.0;
         }
         o = vec4(S, clamp(1.0 - ao / wS * 1.35, 0.0, 1.0), h0, 1.0);
       }`,
      { tA: hRT.texture, uL: U.uSunL.value, uWD: new THREE.Vector2(w, h), uStep: w / size }
    );
    bakePass.render(outRT);
    bakePass.dispose();
    gfx.free(hRT);
    return outRT;
  }

  updatePeople(0);
  const bakeRes = gfx.isSoftware ? 512 : 1024;
  const rtBF = bakeShadowAO("uDF", bakeRes);
  const rtBN = bakeShadowAO("uDN", bakeRes);
  U.tBF.value = rtBF.texture;
  U.tBN.value = rtBN.texture;

  const rtScene = gfx.target({ samples: gfx.isSoftware ? 0 : 4, depth: true });
  const rtRefl = gfx.target({ scale: gfx.isSoftware ? 0.32 : 0.42, depth: true });
  const cam = new THREE.PerspectiveCamera(34, 1.78, 0.4, 520);
  const reflCam = new THREE.PerspectiveCamera(34, 1.78, 0.4, 520);
  const lookAt = new THREE.Vector3();
  const matVP = new THREE.Matrix4(), matRefl = new THREE.Matrix4();
  const matBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  return {
    resetClouds() { cloudWarmed = false; },
    render(dstRT, params) {
      const { elapsed, tBay, wind, warmth, night, open, foliageTint, skyTint, isDesktop, mobileFov, zenMode, drawerOpen, pointerX, pointerY, dragYaw, dragPitch, isLight } = params;
      U.uTime.value = elapsed;
      U.uT.value = tBay;
      U.uWind.value = wind;
      U.uWarmth.value = warmth;
      U.uNight.value = night;
      U.uOpen.value = open;
      U.uFoliageTint.value.copy(foliageTint);
      U.uSkyTint.value.copy(skyTint);
      updatePeople(tBay);

      // Frame the hero fractal tree, terraced village, waterfalls, bridges & sailboats cleanly!
      cam.aspect = gfx.aspect;
      const baseShiftX = isDesktop ? (zenMode ? 0.0 : drawerOpen ? -0.35 : -1.15) : -0.4;
      const orbitX = Math.sin(dragYaw) * 3.6 + pointerX * 0.55;
      const orbitY = dragPitch * 1.4 - pointerY * 0.22;
      cam.position.set(
        camHome.x + baseShiftX + orbitX + Math.sin(elapsed * 0.11) * 0.12,
        Math.max(4.9, camHome.y + orbitY + Math.sin(elapsed * 0.083) * 0.06),
        camHome.z + (isDesktop ? (zenMode ? -0.8 : 0.0) : 1.8)
      );
      lookAt.set(
        (isDesktop ? (zenMode ? 0.1 : -0.65) : -0.85) + orbitX * 0.38,
        (isDesktop ? 6.55 : zenMode ? 5.45 : 0.65) + orbitY * 0.35,
        12.0
      );
      cam.fov = isDesktop ? 34 : mobileFov;
      cam.lookAt(lookAt);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();

      // 1. Update 3D Volumetric Clouds
      U.uCamP.value.copy(cam.position);
      cVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      cIVP.copy(cVP).invert();
      const passes = cloudWarmed ? 1 : (gfx.isSoftware ? 4 : 6);
      for (let i = 0; i < passes; i++) {
        const tmp = cA; cA = cB; cB = tmp;
        cloudPass.u.tPrev.value = cB.texture;
        cloudPass.u.uFr.value = cloudFrame++ % 64;
        cloudPass.u.uBl.value = cloudWarmed ? 0.14 : 1 / (i + 1);
        cloudPass.u.uPVP.value.copy(cloudWarmed ? cPrevVP : cVP);
        cloudPass.render(cA);
      }
      cloudWarmed = true;
      cPrevVP.copy(cVP);
      skyMesh.material.uniforms.tCl.value = cA.texture;

      // 2. Planar Reflection Pass for Ocean Bay
      matVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      reflCam.position.set(cam.position.x, -cam.position.y, cam.position.z);
      reflCam.up.set(0, -1, 0);
      reflCam.lookAt(lookAt.x, -lookAt.y, lookAt.z);
      reflCam.projectionMatrix.copy(cam.projectionMatrix);
      reflCam.updateMatrixWorld();

      U.uCamP.value.copy(reflCam.position);
      U.uClip.value = 1;
      seaMesh.visible = false;
      grassMesh.visible = false;
      heroWood.visible = false;
      heroLeaves.visible = false;
      landHi.visible = false;
      landLo.visible = true;
      forestMeshes.forEach((m) => { m.geometry.instanceCount = Math.floor(m._fullCount * 0.45); });
      skyMesh.material.uniforms.uIV.value.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse).invert();
      skyMesh.material.uniforms.uCVP.value.copy(matVP);
      gfx.draw(scene, reflCam, rtRefl);

      // Restore main scene visibility
      landHi.visible = true;
      landLo.visible = false;
      forestMeshes.forEach((m) => { m.geometry.instanceCount = m._fullCount; });
      seaMesh.visible = true;
      grassMesh.visible = true;
      heroWood.visible = true;
      heroLeaves.visible = true;
      U.uClip.value = 0;
      U.uCamP.value.copy(cam.position);
      matRefl.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse).premultiply(matBias);
      seaMesh.material.uniforms.uRM.value.copy(matRefl);
      seaMesh.material.uniforms.tR.value = rtRefl.texture;
      skyMesh.material.uniforms.uIV.value.copy(matVP).invert();
      skyMesh.material.uniforms.uCVP.value.copy(matVP);

      // 3. Render Main Bay Scene, Optional 3D Aircon+Wind Overlay & Filmic Post
      gfx.draw(scene, cam, rtScene);
      if (params.onBeforePost) params.onBeforePost(rtScene, params);
      gfx.post(rtScene, dstRT, {
        exposure: isLight ? 0.94 : lerp(0.92, 1.04, warmth),
        bloom: lerp(0.24, 0.46, Math.max(warmth, night)),
        threshold: isLight ? 1.35 : 1.08,
        radius: 0.85,
        tone: "aces",
        contrast: 1.07,
        saturation: lerp(1.08, 1.15, warmth),
        vignette: isLight ? 0.12 : 0.22,
        grain: 0.015,
        ca: 0.0022,
        halation: lerp(0.32, 0.58, warmth),
        time: elapsed,
      });
    },
  };
}

// ============================================================================
// WORLD B: 1:1 Faithful Port of Reference `boat` Raymarched Ocean & Origami Ship
// ============================================================================
function createOceanBoatWorld(gfx) {
  const RA = 46, HO = 5.7, NA = 28, NB = 34, CHOP = 0.85, GRAV = 9.81;
  const f5 = (x) => x.toFixed(5);

  function mkWaves(seed, cnt, dom, k0, k1, dir, spr, amp, fall) {
    const r = mulberry32(seed), list = [];
    for (let i = 0; i < cnt; i++) {
      const h = (i + 0.5) / cnt, mag = k0 * Math.pow(k1 / k0, h);
      const a = dir + (r() + r() + r() - 1.5) * spr * lerp(0.7, 1.6, h);
      let ix = Math.round(Math.cos(a) * mag), iz = Math.round(Math.sin(a) * mag);
      if (!ix && !iz) ix = 1;
      const k = (TAU * Math.hypot(ix, iz)) / dom;
      list.push({ kx: (TAU * ix) / dom, kz: (TAU * iz) / dom, k, a: ((amp * Math.pow(mag / k0, fall)) / k) * (0.7 + 0.6 * r()), w: Math.sqrt(GRAV * k), ph: r() * TAU });
    }
    return list;
  }

  const wavesA = mkWaves(5, NA, RA, 1, 17, 1.95, 0.95, 0.052, 0.04);
  const wavesB = mkWaves(11, NB, HO, 2, 38, 1.8, 1.5, 0.05, 0.05);
  const swells = [
    [Math.cos(1.12) * TAU / 122, Math.sin(1.12) * TAU / 122, 1.0, 0.33, 2.5],
    [Math.cos(1.66) * TAU / 83, Math.sin(1.66) * TAU / 83, 0.34, 0.44, 1.1],
    [Math.cos(0.86) * TAU / 190, Math.sin(0.86) * TAU / 190, 0.6, 0.25, 0.5],
  ];
  const ua = Array.from({ length: NA }, () => new THREE.Vector4());
  const ub = Array.from({ length: NB }, () => new THREE.Vector4());
  const sw = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
  const seaLevel = 4.35;

  function evalSwell(x, z) {
    let h = 0;
    for (let i = 0; i < 3; i++) {
      const s = sw[i];
      const a = s.x * x + s.y * z + s.w;
      h += s.z * (Math.cos(a) + 0.16 * Math.cos(2 * a));
    }
    return h;
  }
  function evalH(x, z) {
    let ox = x, oz = z, h = 0;
    for (let it = 0; it < 2; it++) {
      let dx = 0, dz = 0; h = 0;
      for (let i = 0; i < NA; i++) {
        const w = ua[i], ph = w.x * ox + w.y * oz + w.w, s = Math.sin(ph), k = wavesA[i].k;
        h += w.z * Math.cos(ph);
        dx -= ((CHOP * w.x) / k) * w.z * s;
        dz -= ((CHOP * w.y) / k) * w.z * s;
      }
      if (it === 0) { ox = x - dx; oz = z - dz; }
    }
    return seaLevel + evalSwell(x, z) + h;
  }

  // Exact 14-face origami boat geometry (`Dy`)
  const MC = { B: [1.04, 0.47, 0], S: [-1.04, 0.47, 0], K1: [0.5, -0.26, 0], K2: [-0.5, -0.26, 0], Mp: [0, -0.29, 0.17], Mn: [0, -0.29, -0.17], Rp: [0, 0.27, 0.42], Rn: [0, 0.27, -0.42], A: [0, 1.02, 0], E1: [0.52, 0.2, 0], E2: [-0.52, 0.2, 0], Gp: [0, 0.02, 0.2], Gn: [0, 0.02, -0.2] };
  const FACES = [
    ["B", "K1", "Rp", 0], ["K1", "Mp", "Rp", 0], ["Mp", "K2", "Rp", 0], ["K2", "S", "Rp", 0],
    ["B", "Rn", "K1", 0], ["K1", "Rn", "Mn", 0], ["Mn", "Rn", "K2", 0], ["K2", "Rn", "S", 0],
    ["K1", "Mn", "Mp", 2], ["K2", "Mp", "Mn", 2],
    ["A", "E1", "Gp", 1], ["A", "Gp", "E2", 1], ["A", "Gn", "E1", 1], ["A", "E2", "Gn", 1],
  ];
  const boatTris = FACES.map((f) => [MC[f[0]], MC[f[1]], MC[f[2]]]);
  const boatGeo = (() => {
    const sub = 8, pos = [], norm = [], uv = [], bary = [], kind = [];
    const fn = new THREE.Vector3();
    FACES.forEach((f, fi) => {
      const p0 = new THREE.Vector3(...MC[f[0]]), p1 = new THREE.Vector3(...MC[f[1]]), p2 = new THREE.Vector3(...MC[f[2]]);
      fn.copy(p1).sub(p0).cross(new THREE.Vector3().copy(p2).sub(p0)).normalize();
      const part = f[3], camb = part === 1 ? 0.1 : part === 0 ? -0.06 : 0, ph = fi * 1.7;
      const ev = (a, b, c) => {
        const p = new THREE.Vector3().addScaledVector(p0, a).addScaledVector(p1, b).addScaledVector(p2, c);
        const belly = a * b * c * 27;
        const cr = Math.sin(a * 5 + ph) * Math.cos(b * 7 - ph) * 0.012 * Math.min(1, belly * 2);
        return p.addScaledVector(fn, camb * belly * 0.55 + cr);
      };
      const emit = (a, b, c) => {
        const p = ev(a, b, c), pu = ev(a + 0.004, b - 0.004, c), pv = ev(a, b + 0.004, c - 0.004);
        const n = pu.sub(p).cross(pv.sub(p)).normalize();
        if (n.dot(fn) < 0) n.negate();
        pos.push(p.x, p.y, p.z); norm.push(n.x, n.y, n.z);
        const side = p.z < 0 ? -1 : 1;
        if (part === 1) uv.push(0.5 + p.x * 0.62 * side, 0.02 + p.y * 0.9);
        else uv.push(0.5 - p.x * 0.46 * side, 0.62 - p.y * 0.95);
        bary.push(a, b, c); kind.push(part, fi);
      };
      for (let i = 0; i < sub; i++)
        for (let j = 0; j < sub - i; j++) {
          const u0 = i / sub, v0 = j / sub, w0 = 1 - u0 - v0;
          const u1 = (i + 1) / sub, v1 = j / sub, w1 = 1 - u1 - v1;
          const u2 = i / sub, v2 = (j + 1) / sub, w2 = 1 - u2 - v2;
          emit(u0, v0, w0); emit(u1, v1, w1); emit(u2, v2, w2);
          if (i + j < sub - 1) {
            const u3 = (i + 1) / sub, v3 = (j + 1) / sub, w3 = 1 - u3 - v3;
            emit(u1, v1, w1); emit(u3, v3, w3); emit(u2, v2, w2);
          }
        }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("aB", new THREE.Float32BufferAttribute(bary, 3));
    g.setAttribute("aK", new THREE.Float32BufferAttribute(kind, 2));
    return g;
  })();

  const rtA = gfx.target({ w: 256, h: 256, wrap: THREE.RepeatWrapping, mips: true });
  const rtB = gfx.target({ w: 384, h: 384, wrap: THREE.RepeatWrapping, mips: true });
  const rtSky = gfx.target({ w: 768, h: 256, wrap: THREE.RepeatWrapping, mips: true });
  rtSky.texture.wrapT = THREE.ClampToEdgeWrapping;
  const rtN = gfx.target({ w: 512, h: 512, wrap: THREE.RepeatWrapping, mips: true, type: THREE.UnsignedByteType });
  const rtObj = gfx.target({ samples: gfx.isSoftware ? 0 : 4, depth: true, count: 2 });
  rtObj.textures[1].format = THREE.RedFormat;
  const rtOut = gfx.target({ depth: true });

  const bakeN = gfx.pass(HASH_GLSL + `
    float tn(vec2 p,float n){ vec2 i=floor(p),q=fract(p); q=q*q*q*(q*(q*6.-15.)+10.); vec2 a=mod(i,n),b=mod(i+1.,n); return mix(mix(hash12(a),hash12(vec2(b.x,a.y)),q.x),mix(hash12(vec2(a.x,b.y)),hash12(b),q.x),q.y); }
    float tf(vec2 p,float n){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*tn(p,n); p*=2.; n*=2.; a*=.5; } return s; }
    float wor(vec2 p,float n){ vec2 i=floor(p),q=fract(p); float a=9.,b=9.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 r=g+hash22(mod(i+g,n))-q; float d=dot(r,r); if(d<a){ b=a; a=d; } else b=min(b,d); } return sqrt(b)-sqrt(a); }
    void main(){ vec2 p=vUv; vec2 w=vec2(tf(p*6.,6.),tf(p*6.+3.,6.))-.5; float c1=1.-smoothstep(.02,.30,wor((p+w*.06)*11.,11.)), c2=1.-smoothstep(.02,.34,wor((p+w*.05)*26.,26.)), c3=1.-smoothstep(.0,.4,wor(p*60.,60.));
     o=vec4(tf(p*8.,8.), clamp(c1*.75+c2*.5+c3*.3,0.,1.2)/1.2, tf(p*64.,64.), tf(p*3.,3.)); }
  `);
  bakeN.render(rtN);
  bakeN.dispose();

  const pWaveA = gfx.pass(`uniform vec4 uW[${NA}]; void main(){ vec2 x=vUv*${f5(RA)}; vec2 x0=x; float h; vec2 d,g; float j11,j12,j22;
    for(int it=0;it<3;it++){ h=0.; d=vec2(0); g=vec2(0); j11=0.; j12=0.; j22=0.;
      for(int i=0;i<${NA};i++){ vec4 w=uW[i]; float k=length(w.xy), th=dot(w.xy,x0)+w.w, s=sin(th), c=cos(th); vec2 n=w.xy/k; h+=w.z*c; d-=${f5(CHOP)}*n*w.z*s; g-=w.xy*w.z*s; float q=-${f5(CHOP)}*w.z*c/k; j11+=q*w.x*w.x; j12+=q*w.x*w.y; j22+=q*w.y*w.y; }
      if(it<2) x0=x-d; }
    float a=1.+j11, b=j12, e=1.+j22, det=a*e-b*b; vec2 sl=vec2(e*g.x-b*g.y, a*g.y-b*g.x)/max(det,.2); o=vec4(h,sl,det); }`, { uW: ua });

  const pWaveB = gfx.pass(`uniform vec4 uW[${NB}]; void main(){ vec2 x=vUv*${f5(HO)}; vec2 x0=x; float h; vec2 d,g;
    for(int it=0;it<2;it++){ h=0.; d=vec2(0); g=vec2(0); for(int i=0;i<${NB};i++){ vec4 w=uW[i]; float k=length(w.xy), th=dot(w.xy,x0)+w.w, s=sin(th); h+=w.z*cos(th); d-=.7*w.xy/k*w.z*s; g-=w.xy*w.z*s; } if(it<1) x0=x-d; }
    o=vec4(h,g,1.); }`, { uW: ub });

  const OCEAN_SHARED = HASH_GLSL + COLOR_GLSL + `
    uniform sampler2D tA, tB, tSky, tN;
    uniform vec4 uSw0, uSw1, uSw2;
    uniform float uSL, uTop, uOpen, uT, uBamp, uFoam, uLow, uWarm, uCool;
    uniform vec3 uSun, uSunC;
    float swell(vec2 p){ vec4 w=uSw0; float a=dot(w.xy,p)+w.w, h=w.z*(cos(a)+.16*cos(2.*a)); w=uSw1; a=dot(w.xy,p)+w.w; h+=w.z*(cos(a)+.16*cos(2.*a)); w=uSw2; a=dot(w.xy,p)+w.w; return h+w.z*(cos(a)+.16*cos(2.*a)); }
    vec2 swellS(vec2 p){ vec4 w=uSw0; float a=dot(w.xy,p)+w.w; vec2 s=-w.xy*w.z*(sin(a)+.32*sin(2.*a)); w=uSw1; a=dot(w.xy,p)+w.w; s-=w.xy*w.z*(sin(a)+.32*sin(2.*a)); w=uSw2; a=dot(w.xy,p)+w.w; return s-w.xy*w.z*(sin(a)+.32*sin(2.*a)); }
    float H(vec2 p){ return uSL + swell(p) + textureLod(tA, p/${f5(RA)}, 0.).x; }
    vec3 skyMap(vec3 d, float lod){ float y=max(d.y,0.); return textureLod(tSky, vec2(atan(d.x,-d.z)/6.2831853+.5, sqrt(y)), lod).rgb; }
    float cloudF(vec2 q){ float s=0.,a=.5; mat2 m=mat2(.8,.6,-.6,.8); vec2 w=vec2(textureLod(tN,q*.021+uT*.0006,1.).x,textureLod(tN,q*.021+.5,1.).x)-.5; q+=w*9.; for(int i=0;i<4;i++){ s+=a*textureLod(tN,q*.0165,0.).x; q=m*q*2.1+uT*.05; a*=.48; } return s; }
    vec3 sky(vec3 d){
      float y=max(d.y,0.); vec3 hs=normalize(vec3(uSun.x,0.,uSun.z)); float az=max(dot(normalize(vec3(d.x,1e-4,d.z)),hs),0.); float s=max(dot(d,uSun),0.); float far=pow(az,mix(5.,2.5,uOpen));
      vec3 loBase = mix(vec3(.95,.70,.36), vec3(1.55,.64,.18), uOpen);
      vec3 loCool = mix(vec3(.32,.66,.92), vec3(.58,.86,1.08), uOpen);
      vec3 lo = mix(loBase, loCool, uCool);
      vec3 hi = mix(mix(vec3(.46,.48,.44), vec3(.52,.50,.42), uOpen), vec3(.28,.54,.80), uCool);
      vec3 c = mix(mix(vec3(.14,.19,.24), lo, far), mix(vec3(.13,.19,.26), hi, far), smoothstep(0., mix(.10,.20,uOpen), y));
      c = mix(c, mix(vec3(.10,.18,.28), vec3(.13,.24,.38), uOpen), smoothstep(.10,.62,y));
      vec3 sunGlow = mix(mix(vec3(.50,.36,.18), vec3(1.0,.46,.13), uOpen), vec3(.42,.74,1.05), uCool);
      c += sunGlow*pow(s,40.) + uSunC*pow(s,500.) + uSunC*45.*smoothstep(.99968,.99982,s)*mix(.15,1.,uOpen);
      vec2 ap = vec2(atan(d.x,-d.z), y);
      float edge = mix(.060,.145,uOpen) - .062*uOpen*smoothstep(-.22,-.62,ap.x);
      vec2 q = d.xz/max(y+.045,.02)*2.7 + vec2(.4,-.3)*uT*.45;
      float n = cloudF(q);
      float rag = textureLod(tN, vec2(ap.x*.5+uT*.0008, y*.8), 0.).x*.7 + textureLod(tN, vec2(ap.x*1.7-uT*.001, y*2.3), 0.).x*.3;
      float cover = smoothstep(-.02,.035, y - edge - (rag-.5)*mix(.10,.34,uOpen) - (1.-far)*mix(-.03,-.04,uOpen));
      float dens = cover * smoothstep(mix(.02,.22,uOpen), mix(.30,.50,uOpen), n + mix(.16,.06,uOpen));
      vec2 L2 = normalize(uSun.xz); float nl = cloudF(q + L2*1.6); float lit = clamp((n-nl)*4.2+.40, 0., 1.);
      float under = exp(-max(y-edge,0.)*mix(13.,10.,uOpen));
      vec3 dark = mix(vec3(.018,.025,.036), vec3(.074,.092,.112), lit*.75+.25*n)*(.45+1.1*n);
      vec3 glWarm = mix(vec3(.12,.09,.085), vec3(1.55,.58,.18), far);
      vec3 glCool = mix(vec3(.08,.16,.24), vec3(.52,.84,1.12), far);
      vec3 gl = mix(glWarm, glCool, uCool) * under * (.08 + lit*lit*1.15);
      c = mix(c, dark + gl, dens * 0.97);
      c += mix(vec3(1.3,.62,.2), vec3(.45,.82,1.15), uCool) * uOpen * far * pow(1.-abs(dens*2.-1.),3.)*.22*step(.02,dens);
      return max(c, 0.);
    }
  `;

  const boatU = {
    tA: { value: rtA.texture }, tB: { value: rtB.texture }, tSky: { value: rtSky.texture }, tN: { value: rtN.texture },
    uSw0: { value: sw[0] }, uSw1: { value: sw[1] }, uSw2: { value: sw[2] },
    uSL: { value: seaLevel }, uTop: { value: 1.5 }, uOpen: { value: 0.72 }, uT: { value: 0 },
    uSun: { value: new THREE.Vector3(-0.15, 0.085, -1).normalize() },
    uSunC: { value: new THREE.Vector3(2.8, 1.55, 0.72) },
    uBamp: { value: 0.95 }, uFoam: { value: 0.52 }, uLow: { value: -0.2 }, uWarm: { value: 0.5 }, uCool: { value: 0.0 },
    uTri: { value: Array.from({ length: 42 }, () => new THREE.Vector3()) },
    uBoatS: { value: new THREE.Vector4(0, seaLevel, 0, 2.5) },
    uCam: { value: new THREE.Vector3() }, uF: { value: new THREE.Vector3() }, uR: { value: new THREE.Vector3() }, uU: { value: new THREE.Vector3() },
    tO: { value: rtObj.textures[0] }, tD: { value: rtObj.textures[1] },
    uBoatInv: { value: new THREE.Matrix4() }, uSpray: { value: 0.8 }, uQ: { value: gfx.isSoftware ? 0.62 : 1.0 }, uFlut: { value: 1.2 },
  };

  const pSky = gfx.pass(OCEAN_SHARED + `void main(){ float a=(vUv.x-.5)*6.2831853; float y=vUv.y*vUv.y; float c=sqrt(max(1.-y*y,0.)); vec3 d=vec3(sin(a)*c,y,-cos(a)*c); o=vec4(min(sky(d),vec3(40.)),1.); }`, boatU);

  const pOcean = gfx.pass(OCEAN_SHARED + `
    uniform vec3 uTri[42]; uniform vec4 uBoatS; uniform vec3 uCam, uF, uR, uU;
    uniform sampler2D tO, tD; uniform mat4 uBoatInv; uniform float uSpray, uQ;
    bool boatRay(vec3 ro, vec3 rd, out float tb, out vec3 n){
      tb=1e9; vec3 oc=ro-uBoatS.xyz; float b=dot(oc,rd), c=dot(oc,oc)-uBoatS.w*uBoatS.w; if(b*b-c<0.) return false; bool hit=false;
      for(int i=0;i<14;i++){ vec3 a=uTri[i*3], e1=uTri[i*3+1]-a, e2=uTri[i*3+2]-a, p=cross(rd,e2); float det=dot(e1,p); if(abs(det)<1e-6) continue; float inv=1./det; vec3 tv=ro-a; float u=dot(tv,p)*inv; if(u<0.||u>1.) continue; vec3 q=cross(tv,e1); float v=dot(rd,q)*inv; if(v<0.||u+v>1.) continue; float t=dot(e2,q)*inv; if(t>.005&&t<tb){ tb=t; n=normalize(cross(e1,e2)); hit=true; } }
      return hit;
    }
    vec3 boatShade(vec3 n, vec3 rd){ if(dot(n,rd)>0.) n=-n; float l=max(dot(n,uSun),0.), tr=max(-dot(n,uSun),0.); return vec3(.8)*(uSunC*(l*.8+tr*.42*vec3(1.,.8,.55))+mix(vec3(.10,.13,.14),vec3(.34,.40,.46),n.y*.5+.5)); }
    float traceAir(vec3 ro, vec3 rd, float tmax){
      float top=uSL+uTop, t=0.; if(ro.y>top){ if(rd.y>=-1e-4) return -1.; t=(top-ro.y)/rd.y; }
      float lh=length(rd.xz), sl=mix(.42,.62,clamp(uTop*.2,0.,1.)), pt=t; int N=int(86.*uQ);
      for(int i=0;i<N;i++){ vec3 p=ro+rd*t; if(rd.y>0.&&p.y>top) return -1.; float d=p.y-H(p.xz);
        if(d<.0007*t){ float a=pt,b=t; for(int k=0;k<6;k++){ float m=(a+b)*.5; vec3 pm=ro+rd*m; if(pm.y<H(pm.xz)) b=m; else a=m; } return b; }
        pt=t; t+=max(d/(sl*lh-rd.y+.02)*.95, .014+.024*t); if(t>tmax) break; }
      if(rd.y<-1e-5){ float tp=(uSL-ro.y)/rd.y; if(tp>0.) return max(tp, t*.98); } return -1.;
    }
    vec3 waterN(vec3 p, float t, out float rough, out float foam){
      float px=t*.0011; float la=log2(max(px*256./${f5(RA)},1e-3)), lb=log2(max(px*384./${f5(HO)}*2.2,1e-3));
      vec4 a=textureLod(tA, p.xz/${f5(RA)}, max(la,0.)); vec4 b=textureLod(tB, p.xz/${f5(HO)}, max(lb,0.));
      vec4 b2=textureLod(tB, mat2(.8,.6,-.6,.8)*p.xz/${f5(HO*2.63)}+uT*.01, max(lb-1.3,0.));
      float gust=mix(mix(.45,.8,uOpen), 1.35, smoothstep(.35,.65, textureLod(tN, p.xz*.0075+uT*.004, 1.).x));
      vec2 s=a.yz + (b.yz+b2.yz*.7)*uBamp*gust + swellS(p.xz);
      foam=smoothstep(uFoam, uFoam-.22, a.w);
      rough=clamp(.03+.055*log2(1.+t*.25)*(.5+uBamp*.6), .03, .36);
      return normalize(vec3(-s.x, 1., -s.y));
    }
    float foamTex(vec2 p, float k, float l){
      float a=textureLod(tN, p*.31+uT*vec2(.006,-.004), l).y, b=textureLod(tN, p*.83-uT*vec2(.01,.006), l+1.4).y, c=textureLod(tN, p*.055, 0.).x;
      return smoothstep(1.-k, 1.25-k*.75, (a*.62+b*.5)*(.6+.8*c)+k*.15);
    }
    float hull(vec3 p, out vec3 l){ l=(uBoatInv*vec4(p,1.)).xyz; float g=clamp((l.y+.29)/.55,0.,1.2); float a=mix(.48,1.0,g), b=mix(.15,.42,g); return l.y>.6?9.:(abs(l.x)/a+abs(l.z)/b-1.)*b*1.1*1.75; }
    void main(){
      vec2 n=vUv*2.-1.; vec3 rd=normalize(uF+n.x*uR+n.y*uU);
      vec4 ob=texture(tO, vUv); float tO_=ob.a>.004 ? texture(tD, vUv).x/ob.a : 1e6;
      float tW=traceAir(uCam, rd, 380.); vec3 hl3; float hd=9.; vec3 p;
      if(tW>=0.){ p=uCam+rd*tW; hd=tW<60. ? hull(p, hl3) : 9.; if(hd<-.02 && ob.a>.5 && hl3.y>-.35 && tO_>tW) tW=-1.; }
      vec3 col;
      if(tW<0.){ col=sky(rd); }
      else {
        float rough, foam; vec3 N=waterN(p, tW, rough, foam);
        vec3 V=-rd; float nv=max(dot(N,V),.02); nv=mix(nv, max(nv,.12), clamp(tW/200.,0.,1.));
        float F=.02+.98*pow(1.-nv,5.)*(1.-rough*.9);
        vec3 R=reflect(rd,N); R.y=abs(R.y)+.01; R=normalize(R);
        vec3 refl=skyMap(R, clamp(log2(1.+rough*28.), 0., 6.));
        float tb; vec3 bn;
        if(tW<40. && boatRay(p+N*.01, R, tb, bn)) refl=boatShade(bn, R);
        else { float sl=max(dot(R,uSun),0.); float pw=mix(2600.,90.,smoothstep(.03,.36,rough)); refl+=uSunC*(pw*.011)*pow(sl,pw)*mix(1.,1.6,uOpen); }
        float crest=smoothstep(-.05,.9, (p.y-uSL-uLow)*mix(1.8,.28,clamp(uTop*.14,0.,1.)));
        vec3 hs=normalize(vec3(uSun.x,0.,uSun.z));
        float sss=pow(max(dot(rd,hs),0.),3.)*clamp(1.-N.y+.15,0.,1.)*(.2+crest)*pow(max(1.-F,0.),2.);
        vec3 body=mix(vec3(.0035,.014,.020), vec3(.004,.022,.034), uCool) + sss*mix(vec3(.14,.20,.085), vec3(.04,.26,.34), uCool) + vec3(.005,.014,.016)*(1.+crest)*uOpen;
        col=mix(body, refl, F);
        float fa=foam*.9; float lace=textureLod(tN, p.xz*.02+uT*.003, 1.).x;
        float hf=hd<1.6 ? exp(-max(hd,0.)*3.8)*(.65+.55*uSpray) : 0.;
        float tr=0.; { float lx=-hl3.x; if(hd<9.&&uSpray>0.){ float w=.16+.16*max(lx,0.); tr=smoothstep(w,w*.35,abs(abs(hl3.z)-.08*max(lx,0.)))*smoothstep(-.2,.4,lx)*exp(-max(lx,0.)*.28)*uSpray; } }
        float k=clamp(fa*.75+hf+tr*.55+smoothstep(.56,.74,lace)*.20, 0., 1.);
        float ft=k>.01 ? foamTex(p.xz*2.6, k, clamp(log2(tW*.0011*860.),0.,6.))*smoothstep(.0,.25,k) : 0.;
        ft*=mix(1.,.6,smoothstep(20.,160.,tW));
        vec3 fl=uSunC*(.16+.5*max(dot(N,uSun),0.))+vec3(.30,.36,.40);
        col=mix(col, fl*.74, ft*.86);
        float hz=1.-exp(-max(tW-18.,0.)*.0042);
        vec3 hc=skyMap(normalize(vec3(rd.x,.016,rd.z)), 2.5);
        col=mix(col, hc, hz*hz*.92);
      }
      float tb2=tW<0. ? 1e7 : tW;
      if(ob.a>.004 && tO_<tb2+.02) col=mix(col, ob.rgb/ob.a, ob.a);
      o=vec4(min(max(col,0.),vec3(80.)), 1.);
    }
  `, boatU);

  const boatMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: boatU,
    side: THREE.DoubleSide,
    vertexShader: `precision highp float; in vec3 position, normal, aB; in vec2 uv, aK; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform float uT, uFlut; out vec3 vP, vN, vB, vL; flat out vec2 vK; out vec2 vUv;
      void main(){ vec3 p=position; float up=smoothstep(.2,1.04,p.y); p.z+=up*up*(sin(uT*2.3+p.x*2.)*.018+sin(uT*5.1+p.y*6.)*.008)*uFlut; vB=aB; vK=aK; vL=position; vUv=uv; vec4 w=modelMatrix*vec4(p,1.); vP=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `precision highp float; precision highp int; precision highp sampler2D; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; in vec3 vP, vN, vB, vL; flat in vec2 vK; in vec2 vUv; uniform vec3 uCam, uTri[42]; ${OCEAN_SHARED}
      float sheets(vec3 ro, vec3 rd){ float c=0.; for(int i=0;i<14;i++){ vec3 a=uTri[i*3], e1=uTri[i*3+1]-a, e2=uTri[i*3+2]-a, p=cross(rd,e2); float det=dot(e1,p); if(abs(det)<1e-6) continue; float inv=1./det; vec3 tv=ro-a; float u=dot(tv,p)*inv; if(u<0.||u>1.) continue; vec3 q=cross(tv,e1); float v=dot(rd,q)*inv; if(v<0.||u+v>1.) continue; float t=dot(e2,q)*inv; if(t>.06) c+=smoothstep(.06,.16,t); } return c; }
      void main(){
        vec3 V=normalize(uCam-vP), N=normalize(vN); bool face=dot(N,V)>0.; if(!face) N=-N;
        float sea=H(vP.xz), dep=sea-vP.y;
        float fib=textureLod(tN,vUv*vec2(3.1,2.3),0.).z*.5+textureLod(tN,vUv*9.,0.).z*.5;
        vec3 paper=vec3(.90,.89,.87)*(.95+.08*fib);
        vec3 db=fwidth(vB); vec3 e3=vB/max(db,1e-5); float e=min(vB.x,min(vB.y,vB.z)); float eo=min(e3.x,min(e3.y,e3.z));
        paper*=1.-.11*(1.-smoothstep(0.,.030,e)); float line=1.-smoothstep(.6,1.7,eo);
        float wl=dep+.14*(.55+.9*textureLod(tN,vP.xz*.21+vP.y*.17,0.).x)+(textureLod(tN,vUv*2.3,0.).x-.5)*.14;
        float wet=smoothstep(-.12,.03,wl); if(vK.x<.5?face:vK.x<1.5) wet*=.35;
        paper=mix(paper, paper*vec3(.56,.60,.62), wet*.82);
        float sh=sheets(vP, uSun); if(vK.x<.5) sh=min(sh,1.); float through=pow(.70, sh);
        float nl=dot(N, uSun); vec3 sunA=uSunC*through;
        vec3 ambA=mix(vec3(.075,.095,.11), vec3(.22,.28,.36), N.y*.5+.5);
        float cav=vK.x>.5&&vK.x<1.5 ? smoothstep(-.05,.42,vL.y) : mix(.62,1.,smoothstep(-.3,.25,vL.y));
        vec3 col=paper*(sunA*max(nl,0.)*.85 + sunA*max(-nl,0.)*mix(.34,.50,wet)*mix(vec3(1.06,.85,.62), vec3(.78,.92,1.06), uCool)*1.25 + ambA*cav);
        col+=paper*vec3(.33,.37,.42)*pow(max(dot(N,normalize(vec3(-.55,.55,.62)))*.6+.4,0.),2.2)*cav*.6;
        col+=line*vec3(.10)*dot(col,vec3(.33))*2. + wet*pow(max(dot(reflect(-V,N),normalize(vec3(0.,.8,0.)+uSun*.6)),0.),10.)*.12*vec3(.8,.85,.9);
        o0=vec4(min(max(col,0.),vec3(60.)), 1.); o1=vec4(length(uCam-vP), 0., 0., 1.);
      }`,
  });
  const boatScene = new THREE.Scene();
  const boatMesh = new THREE.Mesh(boatGeo, boatMat);
  boatMesh.matrixAutoUpdate = false;
  boatMesh.frustumCulled = false;
  boatScene.add(boatMesh);

  // Bow spray particle system (exact reference `th`/`eh` simplified for continuous sailing!)
  const sprayScene = new THREE.Scene();
  const sprayU = { uCam: boatU.uCam, tN: boatU.tN, uT: boatU.uT, uP: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3(1.6, 0.1, 1.5) }, uSea: { value: seaLevel }, uPow: { value: 0.65 }, uGain: { value: 0.7 }, uCol: { value: new THREE.Vector3(0.45, 0.52, 0.58) }, uGold: { value: new THREE.Vector3(1.7, 1.05, 0.52) } };
  {
    const sCnt = 700, r = mulberry32(5);
    const aA = new Float32Array(sCnt * 4), aC = new Float32Array(sCnt * 4);
    for (let i = 0; i < sCnt * 4; i++) { aA[i] = r(); aC[i] = r(); }
    const q = new THREE.PlaneGeometry(1, 1);
    const geo = makeInstanced(q, sCnt, { aA: [aA, 4], aC: [aC, 4] });
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: sprayU, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `precision highp float; in vec3 position; in vec4 aA, aC; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uP, uDir; uniform float uSea, uPow, uT; out vec2 vQ; out float vA, vK; out vec2 vS;
        void main(){
          float kind=step(aC.w,.07); float T=1.15+aC.x*.9; float tau=mod(uT*(.7+.3*aC.y)+aA.w*T, T);
          float jet=floor(aA.x*23.), jh=fract(sin(jet*91.7+3.)*437.5); float an=(jet+(aC.y-.5)*(.9+kind))/23.*6.2831853, up=.22+.78*sqrt(aA.y), js=.45+.75*jh;
          vec3 v=vec3(cos(an)*(.45+.95*jh)*.9, 1.0+3.2*js*(.5+.5*aA.z), sin(an)*(.45+.95*jh)*.7)*uPow*up + uDir*(.35+aC.z*.7);
          float dr=1.1+kind*1.6; vec3 p0=uP+vec3(cos(an),0.,sin(an)*.5)*(.15+.45*aC.y);
          float ex=(1.-exp(-dr*tau))/dr; vec3 p=p0+v*ex+vec3(0.,-3.6*(1.-kind*.75),0.)*tau*tau;
          vec3 vel=v*exp(-dr*tau)-vec3(0.,7.2*(1.-kind*.75),0.)*tau;
          vec4 c=viewMatrix*vec4(p,1.); vec3 vv=mat3(viewMatrix)*vel; float sp=length(vv.xy); vec2 d=sp>1e-3?vv.xy/sp:vec2(0,1);
          float r=kind>.5?(.10+.36*aC.z)*(1.+tau*1.4):(.003+.013*aC.z*aC.z*aC.z)*(1.+uPow*.18);
          float len=kind>.5?r:r+min(sp*.010,.10); vec2 q2=position.xy*2.; c.xy+=d*q2.y*len+vec2(d.y,-d.x)*q2.x*r;
          vQ=q2; vK=kind; vS=aC.xy; float f=tau/T;
          vA=smoothstep(0.,.05,tau)*smoothstep(1.2,.45,f)*(kind>.5?smoothstep(uSea-.1,uSea+.7,p.y):smoothstep(uSea-.12,uSea+.03,p.y))*(kind>.5?.028:1.);
          gl_Position=projectionMatrix*c;
        }`,
      fragmentShader: `precision highp float; in vec2 vQ; in float vA, vK; in vec2 vS; out vec4 o; uniform sampler2D tN; uniform vec3 uCol, uGold; uniform float uGain;
        void main(){ float r=length(vQ); if(r>1.) discard; float a=vK>.5?pow(1.-r,1.4)*smoothstep(.40,.72,texture(tN,vQ*.05+vS*7.).x)*2.2:smoothstep(1.,.35,r); vec3 c=mix(uCol,uGold,vK>.5?.45:.35+.5*smoothstep(.2,-.8,vQ.y+vQ.x)); a*=vA*uGain*(vK>.5?1.:.75); o=vec4(c*a,a*.7); }`,
    });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    sprayScene.add(m);
  }

  const cam = new THREE.PerspectiveCamera(42, 1.78, 0.12, 120);
  const boatPos = new THREE.Vector3(), boatQuat = new THREE.Quaternion(), qYaw = new THREE.Quaternion(), eul = new THREE.Euler();
  const boatMat4 = new THREE.Matrix4(), bowPt = new THREE.Vector3(), scVec = new THREE.Vector3(1.75, 1.75, 1.75);
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), upAxis = new THREE.Vector3(0, 1, 0);
  let sailDist = 0;

  return {
    render(dstRT, params) {
      const { elapsed, dt, wind, warmth, coolMood, open, isDesktop, mobileFov, zenMode, pointerX, pointerY, dragYaw, dragPitch } = params;
      sailDist += dt * (1.2 + wind * 2.2);
      const ampA = 0.58 + wind * 0.36;
      const ampB = 0.72 + wind * 0.28;
      const swAmp = 1.65 + wind * 1.1;
      for (let i = 0; i < NA; i++) { const w = wavesA[i]; ua[i].set(w.kx, w.kz, w.a * ampA, (w.ph - w.w * elapsed) % TAU); }
      for (let i = 0; i < NB; i++) { const w = wavesB[i]; ub[i].set(w.kx, w.kz, w.a * ampB, (w.ph - w.w * elapsed) % TAU); }
      for (let i = 0; i < 3; i++) { const s = swells[i]; sw[i].set(s[0], s[1], s[2] * swAmp, (s[4] - s[3] * elapsed) % TAU); }

      boatU.uTop.value = 0.42 * ampA + swAmp * 1.4 + 0.16;
      boatU.uT.value = elapsed;
      boatU.uOpen.value = open;
      boatU.uWarm.value = warmth;
      boatU.uCool.value = coolMood;
      boatU.uBamp.value = 0.85 + wind * 0.42;
      boatU.uFoam.value = 0.42 + wind * 0.12;
      boatU.uFlut.value = 0.9 + wind * 0.9;
      boatU.uSpray.value = clamp(0.45 + wind * 0.45, 0.2, 1.2);
      boatU.uSunC.value.set(
        lerp(lerp(2.6, 3.2, open), 1.85, coolMood),
        lerp(lerp(1.45, 1.62, open), 2.15, coolMood),
        lerp(lerp(0.68, 0.58, open), 2.65, coolMood)
      );

      // Buoyant sailing origami boat
      const yaw = PI * 0.76 + Math.sin(elapsed * 0.23) * 0.08;
      const bx = -0.72 * sailDist * 0.35 + Math.sin(elapsed * 0.31) * 0.08;
      const bz = -0.69 * sailDist * 0.35 + Math.sin(elapsed * 0.27) * 0.08;
      const cY = Math.cos(yaw), sY = -Math.sin(yaw);
      const hF = evalH(bx + cY * 1.15, bz + sY * 1.15), hB = evalH(bx - cY * 1.15, bz - sY * 1.15);
      const hL = evalH(bx - sY * 0.55, bz + cY * 0.55), hR = evalH(bx + sY * 0.55, bz - cY * 0.55);
      boatPos.set(bx, (hF + hB) * 0.5 + 0.12, bz);
      boatQuat.setFromEuler(eul.set(-Math.atan2(hL - hR, 1.1) * 0.65, 0, Math.atan2(hF - hB, 2.3) * 0.8, "YZX"));
      qYaw.setFromAxisAngle(upAxis, yaw);
      boatQuat.premultiply(qYaw);
      boatMat4.compose(boatPos, boatQuat, scVec);
      boatMesh.matrix.copy(boatMat4);
      boatMesh.matrixWorld.copy(boatMat4);
      boatU.uBoatInv.value.copy(boatMat4).invert();
      boatU.uBoatS.value.set(boatPos.x, boatPos.y + 0.6, boatPos.z, 2.5);
      for (let i = 0; i < 14; i++)
        for (let k = 0; k < 3; k++) boatU.uTri.value[i * 3 + k].set(...boatTris[i][k]).applyMatrix4(boatMat4);

      bowPt.set(0.98, 0.05, 0).applyMatrix4(boatMat4);
      sprayU.uP.value.set(bowPt.x, Math.max(bowPt.y, seaLevel + evalSwell(bx, bz)) + 0.02, bowPt.z);
      sprayU.uSea.value = seaLevel + evalSwell(bx, bz);
      sprayU.uGain.value = clamp(0.38 + wind * 0.45, 0.15, 0.95);
      sprayU.uGold.value.copy(boatU.uSunC.value).multiplyScalar(0.58);

      // Camera frames sailboat majestically on right-center ocean with sweeping horizon
      const swC = evalSwell(bx, bz);
      const hudOffset = isDesktop ? -1.45 : -0.15;
      camPos.set(
        bx + hudOffset + Math.sin(elapsed * 0.13) * 0.45 + Math.sin(dragYaw) * 2.4 + pointerX * 0.5,
        Math.max(evalH(bx, bz + 7.2) + 1.05, seaLevel + swC + 2.05 + dragPitch * 1.5 - pointerY * 0.25),
        bz + (isDesktop ? 7.6 : 9.4)
      );
      camLook.set(bx + (isDesktop ? -1.1 : -0.1), seaLevel + swC + (isDesktop ? 1.55 : zenMode ? 0.7 : -2.75), bz);
      cam.aspect = gfx.aspect;
      cam.fov = isDesktop ? 42 : mobileFov;
      cam.position.copy(camPos);
      cam.up.set(Math.sin(elapsed * 0.31) * 0.015, 1, 0).normalize();
      cam.lookAt(camLook);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      const el = cam.matrixWorld.elements;
      const tanY = Math.tan((cam.fov * PI) / 360), tanX = tanY * gfx.aspect;
      boatU.uCam.value.copy(camPos);
      boatU.uR.value.set(el[0], el[1], el[2]).multiplyScalar(tanX);
      boatU.uU.value.set(el[4], el[5], el[6]).multiplyScalar(tanY);
      boatU.uF.value.set(-el[8], -el[9], -el[10]);

      pWaveA.render(rtA);
      pWaveB.render(rtB);
      pSky.render(rtSky);
      gfx.draw(boatScene, cam, rtObj, { color: 0, alpha: 0 });
      pOcean.render(rtOut);
      gfx.draw(sprayScene, cam, rtOut, { clear: false });
      if (params.onBeforePost) params.onBeforePost(rtOut, params);

      gfx.post(rtOut, dstRT, {
        exposure: 1.15,
        bloom: 0.34,
        threshold: 1.22,
        radius: 0.9,
        tone: "agx",
        contrast: 1.26,
        saturation: 1.20,
        vignette: 0.26,
        grain: 0.022,
        ca: 0.0035,
        halation: 0.48,
        lift: [0.004, 0.010, 0.016],
        gain: [1.02, 1.0, 0.985],
        time: elapsed,
      });
    },
  };
}

// ============================================================================
// SCULPTED 3D AIR CONDITIONER + VOLUMETRIC WIND & AIRFLOW OVERLAY
// Renders directly into the active world's HDR target before Bloom & Tone-Map
// ============================================================================
function createAirconWindOverlay(gfx) {
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(34, 1.78, 0.1, 45);
  cam.position.set(0, 0.35, 7.6);
  cam.lookAt(0, 0.12, 0);

  const sharedU = {
    uTime: { value: 0 },
    uCamPos: { value: cam.position.clone() },
    uIsLight: { value: 0 },
    uPower: { value: 0 },
    uWarmth: { value: 0 },
    uNight: { value: 0 },
    uStudio: { value: 0 },
    uOcean: { value: 0 },
    uWind: { value: 0.9 },
    uStrong: { value: 0 },
    uVaneAngle: { value: 0.0 },
    uAlpha: { value: 1.0 },
    uAmbientWindAlpha: { value: 0.65 },
    uAccent: { value: new THREE.Vector3(0.22, 0.74, 0.97) },
    uWindColA: { value: new THREE.Vector3(0.55, 0.88, 1.05) },
    uWindColB: { value: new THREE.Vector3(0.92, 0.98, 1.08) },
    uSink: { value: 0.42 }, // Cool air sinks gracefully; warm air lifts gently
  };

  // --- 1. Satin Enamel, Anodized Metal and Recessed Outlet Materials ---
  function mkBodyMat(metal = 0, tint = [1, 1, 1], dark = 0, intake = 0) {
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthTest: true,
      depthWrite: true,
      uniforms: {
        ...sharedU,
        uMetal: { value: metal },
        uTint: { value: new THREE.Vector3(...tint) },
        uDarkSlot: { value: dark },
        uIntake: { value: intake },
      },
      vertexShader: `precision highp float;
        in vec3 position, normal;
        uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
        out vec3 vW, vN, vL; out float vUp;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vN = normalize(mat3(modelMatrix) * normal);
          vL = position;
          vUp = normal.y;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `precision highp float;
        in vec3 vW, vN, vL; in float vUp;
        out vec4 o;
        uniform vec3 uCamPos, uAccent, uTint;
        uniform float uIsLight, uPower, uWarmth, uNight, uStudio, uOcean;
        uniform float uAlpha, uMetal, uDarkSlot, uIntake;
        void main(){
          if(uAlpha < 0.008) discard;
          vec3 N = normalize(vN);
          vec3 V = normalize(uCamPos - vW);
          float nv = max(dot(N, V), 0.0);
          vec3 base = mix(vec3(0.67, 0.65, 0.60), vec3(0.39, 0.42, 0.44), uMetal) * uTint;
          base = mix(base, vec3(0.019, 0.023, 0.028), uDarkSlot);

          // Intake grooves are inset into the top surface and filtered at screen resolution.
          float groovePhase = (vL.z + 0.19) / 0.044;
          float groove = 1.0 - smoothstep(0.09, 0.09 + max(fwidth(groovePhase), 0.01), abs(fract(groovePhase) - 0.5));
          float grille = smoothstep(0.57, 0.9, vUp) * (1.0 - smoothstep(0.96, 1.10, abs(vL.x)));
          grille *= smoothstep(-0.24, -0.19, vL.z) * (1.0 - smoothstep(0.082, 0.12, vL.z));
          base *= 1.0 - groove * grille * uIntake * 0.40;

          vec3 sky = mix(vec3(0.64, 0.73, 0.84), vec3(0.33, 0.42, 0.58), uNight);
          vec3 bounce = mix(vec3(0.30, 0.34, 0.26), vec3(0.20, 0.34, 0.41), uOcean);
          bounce = mix(bounce, vec3(0.20, 0.25, 0.32), uStudio);
          vec3 ambient = mix(bounce, sky, N.y * 0.5 + 0.5);
          vec3 key = mix(vec3(0.90, 0.96, 1.02), vec3(1.11, 0.89, 0.64), uWarmth * 0.68 + uOcean * 0.18);
          key = mix(key, vec3(0.80, 0.88, 1.02), uStudio * 0.65);
          key *= mix(0.92, 1.10, uIsLight) * mix(1.0, 0.72, uNight);
          vec3 L = normalize(mix(vec3(-0.51, 0.82, 0.47), vec3(-0.35, 0.51, 0.79), uStudio));
          vec3 H = normalize(L + V);
          float diffuse = clamp(dot(N, L) * 0.67 + 0.33, 0.0, 1.0);
          float specular = pow(max(dot(N, H), 0.0), mix(23.0, 68.0, uMetal));
          float finish = (1.0 - uDarkSlot * 0.72) * mix(0.14, 0.28, uMetal);
          float fresnel = pow(1.0 - nv, 4.0) * mix(0.045, 0.15, uMetal);
          float ventBounce = (1.0 - smoothstep(-0.46, -0.19, vL.y)) * max(-N.y, 0.0) * uPower * 0.085;

          vec3 col = base * (ambient * 0.83 + key * (diffuse * 0.53));
          col += key * specular * finish + sky * fresnel;
          col += uAccent * ventBounce;
          o = vec4(col, uAlpha);
        }`,
    });
  }

  // --- 2. Flush Status Lights and Outlet Bounce ---
  const ledMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    uniforms: sharedU,
    vertexShader: `precision highp float;
      in vec3 position; in vec2 uv;
      uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
      out vec2 vUv;
      void main(){
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `precision highp float;
      in vec2 vUv;
      out vec4 o;
      uniform float uPower, uAlpha;
      void main(){
        if(uAlpha < 0.008) discard;
        float dotMask = 1.0 - smoothstep(0.30, 0.49, length(vUv - vec2(0.5)));
        float col = mix(0.56, 1.12, uPower);
        o = vec4(col * vec3(0.94, 0.98, 1.0), uAlpha * dotMask * mix(0.26, 0.94, uPower));
      }`,
  });

  const ventGlowMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: sharedU,
    vertexShader: `precision highp float;
      in vec3 position; in vec2 uv;
      uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
      out vec2 vUv;
      void main(){
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `precision highp float;
      in vec2 vUv;
      out vec4 o;
      uniform vec3 uAccent;
      uniform float uTime, uPower, uWind, uStrong, uAlpha;
      void main(){
        if(uAlpha < 0.008 || uPower < 0.01) discard;
        float ex = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
        float ey = smoothstep(0.0, 0.45, vUv.y) * (1.0 - smoothstep(0.25, 1.0, vUv.y));
        float wave = 0.75 + 0.25 * sin(vUv.x * 16.0 - uTime * (2.2 + uWind * 1.8));
        vec3 col = uAccent * (0.19 + uStrong * 0.15) * ex * ey * wave * uPower * uAlpha;
        o = vec4(col, 1.0);
      }`,
  });

  // --- 3. Molded Housing and Articulated Outlet ---
  const acRoot = new THREE.Group();
  scene.add(acRoot);

  // Organic Architectural Window Header Bulkhead & Slim Mullion (mounts AC naturally into Bay/Ocean worlds!)
  const archMount = new THREE.Group();
  acRoot.add(archMount);

  // Ultra-refined floating architectural ceiling rail (minimalist anodized suspension bracket — zero bulky walls or poles!)
  const bracketMat = mkBodyMat(0.55, [0.64, 0.67, 0.69], 0.25);
  const railBar = new THREE.Mesh(new THREE.BoxGeometry(1.91, 0.034, 0.11), bracketMat);
  railBar.position.set(0.0, 0.304, -0.22);
  archMount.add(railBar);

  // Two slender anodized vertical ceiling suspension rods rising cleanly past top viewport edge
  const rodGeo = new THREE.CylinderGeometry(0.010, 0.010, 4.2, 12);
  const rodL = new THREE.Mesh(rodGeo, bracketMat);
  rodL.position.set(-0.85, 2.40, -0.22);
  const rodR = new THREE.Mesh(rodGeo, bracketMat);
  rodR.position.set(0.85, 2.40, -0.22);
  archMount.add(rodL, rodR);

  // Subtle architectural back shadow flange behind chassis
  const backFlange = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.41, 0.04), mkBodyMat(0.3, [0.29, 0.32, 0.35], 0.65));
  backFlange.position.set(0.0, 0.02, -0.32);
  archMount.add(backFlange);

  const bodyMat = mkBodyMat(0.08, [1.04, 1.025, 0.995], 0, 1);
  const cavityMat = mkBodyMat(0.10, [0.25, 0.28, 0.31], 0.86);
  const vaneMat = mkBodyMat(0.06, [0.76, 0.75, 0.71]);

  function roundedExtrusion(shape, depth, bevel, alongWidth = false, contouredEnds = false) {
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 5, curveSegments: 12,
    });
    geometry.translate(0, 0, -depth * 0.5);
    if (alongWidth) geometry.rotateY(-PI / 2);

    const { position, normal } = geometry.attributes;
    if (contouredEnds) {
      for (let i = 0; i < position.count; i++) {
        const nearEnd = clamp((Math.abs(position.getX(i)) - 1.04) / 0.17);
        const taper = nearEnd * nearEnd * (3 - 2 * nearEnd);
        position.setY(i, position.getY(i) * (1 - 0.14 * taper));
        position.setZ(i, position.getZ(i) - 0.035 * taper);
      }
      geometry.computeVertexNormals();
    }

    // ExtrudeGeometry duplicates vertices at triangle boundaries. Share their
    // normals so the broad enamel and small bevels shade as one molded piece.
    const sums = new Map();
    const groups = [];
    const sample = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      const key = [position.getX(i), position.getY(i), position.getZ(i)]
        .map(value => Math.round(value * 1e5)).join(',');
      if (!sums.has(key)) sums.set(key, new THREE.Vector3());
      const sum = sums.get(key);
      sum.add(sample.fromBufferAttribute(normal, i));
      groups.push(sum);
    }
    for (const sum of sums.values()) sum.normalize();
    for (let i = 0; i < groups.length; i++) {
      const n = groups[i];
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    return geometry;
  }

  function roundedFace(width, height, radius) {
    const x = width / 2, y = height / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-x + radius, -y);
    shape.lineTo(x - radius, -y);
    shape.quadraticCurveTo(x, -y, x, -y + radius);
    shape.lineTo(x, y - radius);
    shape.quadraticCurveTo(x, y, x - radius, y);
    shape.lineTo(-x + radius, y);
    shape.quadraticCurveTo(-x, y, -x, y - radius);
    shape.lineTo(-x, -y + radius);
    shape.quadraticCurveTo(-x, -y, -x + radius, -y);
    return shape;
  }

  // The front lip curves back into the underside, leaving a distinct outlet.
  const shell = new THREE.Shape();
  shell.moveTo(-0.265, -0.255);
  shell.lineTo(0.030, -0.255);
  shell.quadraticCurveTo(0.100, -0.202, 0.193, -0.195);
  shell.quadraticCurveTo(0.270, -0.186, 0.286, -0.109);
  shell.bezierCurveTo(0.310, -0.012, 0.307, 0.099, 0.285, 0.167);
  shell.quadraticCurveTo(0.252, 0.235, 0.118, 0.246);
  shell.quadraticCurveTo(-0.106, 0.265, -0.234, 0.231);
  shell.quadraticCurveTo(-0.278, 0.218, -0.278, 0.163);
  shell.lineTo(-0.278, -0.214);
  shell.quadraticCurveTo(-0.278, -0.248, -0.265, -0.255);
  acRoot.add(new THREE.Mesh(roundedExtrusion(shell, 2.30, 0.065, true, true), bodyMat));

  const ledGeometry = new THREE.PlaneGeometry(0.025, 0.025);
  for (const x of [0.78, 0.823, 0.866]) {
    const led = new THREE.Mesh(ledGeometry, ledMat);
    led.position.set(x, 0.048, 0.371);
    acRoot.add(led);
  }

  const cavityMesh = new THREE.Mesh(roundedExtrusion(roundedFace(2.17, 0.096, 0.042), 0.146, 0.012), cavityMat);
  cavityMesh.position.set(0, -0.275, 0.14);
  acRoot.add(cavityMesh);

  const ventGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.10, 0.095), ventGlowMat);
  ventGlowMesh.position.set(0, -0.281, 0.221);
  ventGlowMesh.rotation.x = 0.35;
  acRoot.add(ventGlowMesh);

  // Articulated Dual-Vane Swing Louver (opens smoothly on power, sweeps on swing!)
  const vanePivot = new THREE.Group();
  vanePivot.position.set(0, -0.305, 0.229);
  acRoot.add(vanePivot);

  const vane = new THREE.Shape();
  vane.moveTo(-0.19, -0.006);
  vane.quadraticCurveTo(-0.062, -0.040, 0.045, -0.014);
  vane.quadraticCurveTo(0.068, -0.007, 0.047, 0.004);
  vane.quadraticCurveTo(-0.057, -0.016, -0.19, 0.009);
  vane.quadraticCurveTo(-0.202, 0.001, -0.19, -0.006);
  vanePivot.add(new THREE.Mesh(roundedExtrusion(vane, 2.12, 0.006, true), vaneMat));

  const subVanePivot = new THREE.Group();
  subVanePivot.position.set(0, -0.276, 0.14);
  acRoot.add(subVanePivot);
  const subVane = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.018, 0.11), cavityMat);
  subVane.position.set(0, 0, -0.04);
  subVanePivot.add(subVane);

  // --- 4. Layer A: 12 Organic S-Curve Silky Wind Streams from AC Outlet ---
  const RIBBON_CNT = 12;
  const ribbonGeo = (() => {
    const segs = 48;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      pos.push(u, -0.5, 0, u, 0.5, 0);
      uv.push(u, 0, u, 1);
      if (i < segs) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const base = new THREE.BufferGeometry();
    base.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    base.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    base.setIndex(idx);

    const rnd = mulberry32(907);
    const iSeed = new Float32Array(RIBBON_CNT * 4);
    for (let i = 0; i < RIBBON_CNT; i++) {
      const frac = (i + 0.5) / RIBBON_CNT;
      iSeed[i * 4 + 0] = lerp(-0.92, 0.92, frac) + (rnd() - 0.5) * 0.12; // x outlet
      iSeed[i * 4 + 1] = (rnd() * 2.0 - 1.0); // organic lateral curl direction
      iSeed[i * 4 + 2] = rnd() * TAU;         // wave phase
      iSeed[i * 4 + 3] = 0.68 + rnd() * 0.66; // individual length & speed variety
    }
    return makeInstanced(base, RIBBON_CNT, { iSeed: [iSeed, 4] });
  })();

  const ribbonMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: sharedU,
    vertexShader: `precision highp float;
      in vec3 position; in vec2 uv; in vec4 iSeed;
      uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
      uniform float uTime, uWind, uStrong, uVaneAngle, uSink;
      out vec2 vUv; out float vPhase, vSpeed;
      vec3 flowCurve(float u, vec4 s){
        float len = (2.75 + uWind * 1.15 + uStrong * 0.72) * (0.72 + 0.42 * s.w);
        float pitch = -0.22 - (0.64 - uVaneAngle) * 0.52;
        float speed = 2.2 + uWind * 1.85 + uStrong * 1.25;
        // Graceful S-curve aerodynamic breeze with traveling vortices (never stiff straight bars!)
        float sCurve = sin(u * 4.4 + s.z * 0.7 - uTime * speed * 0.42) * (0.34 + 0.48 * u) * u;
        float ripple = sin(u * 9.2 - uTime * speed + s.z) * (0.08 + 0.16 * u) * (0.75 + uWind * 0.3);
        float liftWave = cos(u * 5.6 - uTime * speed * 0.78 + s.z * 1.4) * (0.12 + 0.24 * u) * u;
        vec3 p;
        p.x = s.x * (1.0 + u * 0.42) - pow(u, 1.45) * (2.25 + 0.45 * s.w) + s.y * u * 0.65 + sCurve * 1.05;
        p.y = -0.37 + u * len * pitch - u * u * (0.38 * uSink) + liftWave + ripple * 0.72;
        p.z = 0.16 + u * len * 0.85 + sin(u * 3.14159) * 0.42 + sCurve * 0.35;
        return p;
      }
      void main(){
        float u = position.x;
        float v = position.y;
        vec3 c0 = flowCurve(u, iSeed);
        vec3 c1 = flowCurve(min(u + 0.02, 1.0), iSeed);
        vec3 tanDir = normalize(c1 - c0 + vec3(0.0001));
        vec3 viewZ = vec3(0.0, 0.22, 1.0);
        vec3 side = normalize(cross(tanDir, viewZ));
        float width = (0.018 + 0.085 * sin(pow(u, 0.68) * 3.14159)) * (0.78 + 0.42 * iSeed.w) * (1.0 + uStrong * 0.22);
        vec3 localP = c0 + side * (v * width);
        vUv = uv;
        vPhase = iSeed.z;
        vSpeed = iSeed.w;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(localP, 1.0);
      }`,
    fragmentShader: `precision highp float;
      in vec2 vUv; in float vPhase, vSpeed;
      out vec4 o;
      uniform float uTime, uPower, uWind, uStrong, uAlpha, uIsLight;
      uniform vec3 uWindColA, uWindColB;
      void main(){
        float vis = uPower * uAlpha;
        if(vis < 0.01) discard;
        float u = vUv.x;
        float across = abs(vUv.y * 2.0 - 1.0);
        float softEdge = pow(max(1.0 - across, 0.0), 2.8);
        float alongEnv = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.28, u);
        float spd = (1.35 + uWind * 1.15 + uStrong * 0.95) * vSpeed;
        // Traveling gossamer air packets along each curve
        float packet = pow(0.5 + 0.5 * sin(u * 7.8 - uTime * spd * 2.6 + vPhase), 3.4);
        float wisp = pow(0.5 + 0.5 * sin(u * 13.5 - uTime * spd * 3.8 + vPhase * 1.9), 2.6);
        float shimmer = 0.08 + 0.62 * packet + 0.36 * wisp;
        vec3 col = mix(uWindColA, uWindColB, packet * 0.55 + (1.0 - across) * 0.45);
        float boost = mix(0.22, 0.15, uIsLight) * (0.72 + uWind * 0.24 + uStrong * 0.34);
        o = vec4(col * softEdge * alongEnv * shimmer * vis * boost, 1.0);
      }`,
  });
  const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
  ribbonMesh.frustumCulled = false;
  acRoot.add(ribbonMesh);

  // --- 5. Layer B: 280 Volumetric Cool-Mist / Warm-Mote Airflow Particles ---
  const PART_CNT = gfx.isSoftware ? 160 : 280;
  const partGeo = (() => {
    const q = new THREE.PlaneGeometry(1, 1);
    const rnd = mulberry32(1337);
    const iA = new Float32Array(PART_CNT * 4);
    const iB = new Float32Array(PART_CNT * 4);
    for (let i = 0; i < PART_CNT; i++) {
      iA[i * 4 + 0] = lerp(-1.02, 1.02, rnd()); // x outlet
      iA[i * 4 + 1] = rnd() * 2.0 - 1.0;        // spread lane
      iA[i * 4 + 2] = rnd();                    // cycle offset
      iA[i * 4 + 3] = 0.65 + rnd() * 0.8;       // speed multiplier
      iB[i * 4 + 0] = rnd() * TAU;              // swirl angle
      iB[i * 4 + 1] = rnd() < 0.34 ? 1.0 : 0.0; // 1 = soft mist puff, 0 = crisp sparkling wind mote
      iB[i * 4 + 2] = 0.55 + rnd() * 0.9;       // size variance
      iB[i * 4 + 3] = rnd();                    // color blend
    }
    return makeInstanced(q, PART_CNT, { iA: [iA, 4], iB: [iB, 4] });
  })();

  const partMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: sharedU,
    vertexShader: `precision highp float;
      in vec3 position; in vec2 uv; in vec4 iA, iB;
      uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
      uniform float uTime, uWind, uStrong, uVaneAngle, uSink;
      out vec2 vQ; out float vAge, vKind, vTone;
      void main(){
        float rate = (0.34 + uWind * 0.28 + uStrong * 0.22) * iA.w;
        float u = fract(uTime * rate + iA.z);
        float len = (3.1 + uWind * 1.4 + uStrong * 0.85);
        float pitch = -0.34 - (0.68 - uVaneAngle) * 0.65;
        float swirl = iB.x + u * (5.0 + uWind * 2.5);
        float swirlR = (0.04 + 0.34 * u) * (0.6 + 0.4 * iB.z);
        vec3 p;
        p.x = iA.x * (1.0 + u * 0.85) - u * u * 1.55 + iA.y * u * 0.65 + cos(swirl) * swirlR;
        p.y = -0.36 + u * len * pitch - u * u * (0.62 * uSink) + sin(swirl) * swirlR * 0.72;
        p.z = 0.16 + u * len * 0.96 + sin(u * 3.14159) * 0.3;

        vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
        float isMist = iB.y;
        float rad = isMist > 0.5
          ? (0.14 + 0.42 * u) * iB.z * (1.0 + uStrong * 0.22)
          : (0.016 + 0.022 * iB.z) * (1.0 - 0.35 * u);
        // Stretch crisp motes slightly along flow direction
        vec2 q = position.xy * 2.0;
        if(isMist > 0.5){
          mv.xy += q * rad;
        } else {
          vec2 dir = normalize(vec2(-0.55 - 0.35 * u, -0.78));
          vec2 perp = vec2(-dir.y, dir.x);
          mv.xy += dir * q.x * rad * (2.6 + uWind * 1.2) + perp * q.y * rad;
        }
        vQ = q;
        vAge = u;
        vKind = isMist;
        vTone = iB.w;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `precision highp float;
      in vec2 vQ; in float vAge, vKind, vTone;
      out vec4 o;
      uniform float uPower, uWind, uStrong, uAlpha, uIsLight;
      uniform vec3 uWindColA, uWindColB;
      void main(){
        float vis = uPower * uAlpha;
        if(vis < 0.01) discard;
        float r = length(vQ);
        if(r > 1.0) discard;
        float env = smoothstep(0.0, 0.12, vAge) * smoothstep(1.0, 0.22, vAge);
        vec3 col = mix(uWindColA, uWindColB, vTone);
        if(vKind > 0.5){
          float puff = pow(1.0 - r, 2.35) * env * mix(0.11, 0.075, uIsLight) * (0.75 + uWind * 0.25 + uStrong * 0.25);
          o = vec4(col * puff * vis, 1.0);
        } else {
          float spark = pow(1.0 - r, 1.9) * env * mix(0.68, 0.48, uIsLight) * (0.8 + uStrong * 0.45);
          o = vec4((col + vec3(0.32)) * spark * vis, 1.0);
        }
      }`,
  });
  const partMesh = new THREE.Mesh(partGeo, partMat);
  partMesh.frustumCulled = false;
  acRoot.add(partMesh);

  // --- 6. Layer C: 12 Ambient Panoramic Bay/Ocean Wind Streaks (Always Breathing!) ---
  const SKY_WIND_CNT = 12;
  const skyWindGeo = (() => {
    const segs = 32;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      pos.push(u, -0.5, 0, u, 0.5, 0);
      uv.push(u, 0, u, 1);
      if (i < segs) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const base = new THREE.BufferGeometry();
    base.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    base.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    base.setIndex(idx);
    const rnd = mulberry32(2049);
    const iW = new Float32Array(SKY_WIND_CNT * 4);
    for (let i = 0; i < SKY_WIND_CNT; i++) {
      iW[i * 4 + 0] = lerp(-3.6, 3.6, rnd()); // base X
      iW[i * 4 + 1] = lerp(-1.55, 1.85, rnd()); // base Y
      iW[i * 4 + 2] = rnd() * TAU;            // phase
      iW[i * 4 + 3] = 0.7 + rnd() * 0.7;      // speed/length
    }
    return makeInstanced(base, SKY_WIND_CNT, { iW: [iW, 4] });
  })();

  const skyWindMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: sharedU,
    vertexShader: `precision highp float;
      in vec3 position; in vec2 uv; in vec4 iW;
      uniform mat4 viewMatrix, projectionMatrix;
      uniform float uTime, uWind, uStrong;
      out vec2 vUv; out float vFade;
      void main(){
        float cycle = fract(uTime * (0.11 + uWind * 0.08 + uStrong * 0.06) * iW.w + iW.z * 0.159);
        float u = position.x;
        float span = (2.1 + uWind * 0.85) * iW.w;
        float x = mix(4.6, -4.6, cycle) - u * span;
        float y = iW.y + sin(x * 0.65 + iW.z + uTime * 0.8) * 0.28 + cos(u * 4.2 + iW.z) * 0.09;
        float z = -1.6 + sin(iW.z * 2.0) * 0.8;
        float thick = (0.011 + 0.018 * sin(u * 3.14159)) * (0.85 + uStrong * 0.3);
        vec3 p = vec3(x, y + position.y * thick, z);
        vUv = uv;
        vFade = sin(cycle * 3.14159) * smoothstep(0.0, 0.18, u) * smoothstep(1.0, 0.82, u);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `precision highp float;
      in vec2 vUv; in float vFade;
      out vec4 o;
      uniform float uWind, uStrong, uIsLight, uAmbientWindAlpha;
      uniform vec3 uWindColB;
      void main(){
        float across = pow(max(1.0 - abs(vUv.y * 2.0 - 1.0), 0.0), 2.2);
        float strength = mix(0.22, 0.15, uIsLight) * (0.42 + uWind * 0.34 + uStrong * 0.28) * uAmbientWindAlpha;
        o = vec4(uWindColB * across * vFade * strength, 1.0);
      }`,
  });
  const skyWindMesh = new THREE.Mesh(skyWindGeo, skyWindMat);
  skyWindMesh.frustumCulled = false;
  scene.add(skyWindMesh);

  let vaneSmooth = 0.0;
  let acAlphaSmooth = 0.0;
  let powerSmooth = 0.0;
  let strongSmooth = 0.0;
  let sinkSmooth = 0.45;
  let posXSmooth = 0;
  let posYSmooth = 0;
  let scaleSmooth = 0;
  const colASmooth = new THREE.Vector3(0.42, 0.86, 1.08);
  const colBSmooth = new THREE.Vector3(0.88, 0.97, 1.10);
  const tmpC = new THREE.Vector3();

  return {
    render(targetRT, params) {
      const {
        elapsed, dt, isDesktop, mobileFov, zenMode, drawerOpen, signedIn, activeWorld,
        power, mode, wind, strong, swing,
        isLight, warmth, night, accent, pointerX, pointerY, dragYaw, dragPitch,
      } = params;

      const isStudio = activeWorld === "studio";
      const showAC = signedIn && (!zenMode || isStudio);
      const lr = 1 - Math.exp(-4.5 * dt);
      if (!showAC) {
        // Instantly & cleanly clear AC in Zen scenic view so unobstructed bay vista shines!
        acAlphaSmooth = 0.0;
      } else {
        acAlphaSmooth = damp(acAlphaSmooth, 1.0, 7.0, dt);
      }
      powerSmooth = damp(powerSmooth, power ? 1.0 : 0.0, 3.8, dt);
      strongSmooth = damp(strongSmooth, power && strong ? 1.0 : 0.0, 3.8, dt);

      // Articulated louver angle: closed (-0.06) when off, open (0.48) when on, sweeping (0.14..0.92) when swing=true
      const tgtVane = !power
        ? -0.06
        : swing
          ? 0.52 + Math.sin(elapsed * 1.45) * 0.38
          : 0.46;
      vaneSmooth = damp(vaneSmooth, tgtVane, 5.2, dt);

      // Mode-driven airflow color & buoyancy
      let ca = [0.34, 0.84, 1.12], cb = [0.82, 0.96, 1.12], tgtSink = 0.48;
      if (mode === "heat") { ca = [1.18, 0.68, 0.30]; cb = [1.22, 0.94, 0.68]; tgtSink = -0.18; }
      else if (mode === "dry") { ca = [0.28, 0.96, 0.84]; cb = [0.82, 1.02, 0.98]; tgtSink = 0.28; }
      else if (mode === "fan") { ca = [0.68, 0.92, 1.06]; cb = [0.98, 1.02, 1.06]; tgtSink = 0.12; }
      else if (mode === "auto") { ca = [0.32, 0.94, 0.72]; cb = [0.76, 0.98, 1.06]; tgtSink = 0.24; }
      colASmooth.lerp(tmpC.set(...ca), lr);
      colBSmooth.lerp(tmpC.set(...cb), lr);
      sinkSmooth = damp(sinkSmooth, tgtSink, 3.2, dt);

      // Sleek Gallery Framing:
      //  - Bay/Ocean Desktop: suspended cleanly from slim architectural ceiling rods at upper right sky
      //  - Bay/Ocean Mobile: centered in the open upper coastal window, leaving full sky & hero tree unobstructed!
      //  - Studio Mode: heroic centerpiece mounted directly on the dark obsidian architectural wall!
      const tgtX = isStudio
        ? (isDesktop ? (zenMode ? 0.0 : drawerOpen ? 0.05 : 0.98) : 0.0)
        : (isDesktop ? (drawerOpen ? 0.50 : 2.15) : 0.0);
      const tgtY = isStudio
        ? (isDesktop ? 0.85 : zenMode ? 1.05 : 2.64)
        : (isDesktop ? 1.78 : activeWorld === "ocean" ? 3.36 : 2.83);
      const tgtScale = isStudio
        ? (isDesktop ? (drawerOpen ? 0.76 : 0.92) : 0.56)
        : (isDesktop ? (drawerOpen ? 0.46 : 0.50) : 0.42);

      if (scaleSmooth === 0) {
        posXSmooth = tgtX;
        posYSmooth = tgtY;
        scaleSmooth = tgtScale;
      } else {
        posXSmooth = damp(posXSmooth, tgtX, 5.2, dt);
        posYSmooth = damp(posYSmooth, tgtY, 5.2, dt);
        scaleSmooth = damp(scaleSmooth, tgtScale, 5.2, dt);
      }

      // Show sleek suspension rods in Bay/Ocean; hide in Studio (mounted directly on Studio wall)
      archMount.visible = !isStudio && acAlphaSmooth > 0.01;

      cam.aspect = gfx.aspect;
      cam.fov = isDesktop ? 34 : Math.min(mobileFov, 54);
      cam.updateProjectionMatrix();

      // Solid architectural mounting in Bay/Ocean (zero unnatural floating!), gentle parallax in Studio
      const liftHide = (1.0 - acAlphaSmooth) * 0.65;
      acRoot.visible = acAlphaSmooth > 0.01;
      acRoot.position.set(
        posXSmooth + pointerX * (isStudio ? 0.10 : 0.025),
        posYSmooth + liftHide + (isStudio ? Math.sin(elapsed * 1.1) * 0.018 : 0.0) - pointerY * (isStudio ? 0.04 : 0.015),
        isStudio ? 0.25 : -0.35
      );
      acRoot.scale.setScalar(scaleSmooth);
      acRoot.rotation.set(
        (isStudio ? 0.09 : 0.07) - pointerY * (isStudio ? 0.04 : 0.015) + (isStudio && !isDesktop ? dragPitch * 0.38 : 0),
        (isDesktop ? (isStudio ? -0.22 : -0.18) : -0.02) + pointerX * (isStudio ? 0.08 : 0.025) + (isStudio ? dragYaw * 0.35 : 0.0),
        0.0
      );
      vanePivot.rotation.x = vaneSmooth;
      subVanePivot.rotation.x = vaneSmooth * 0.72;

      sharedU.uTime.value = elapsed;
      sharedU.uIsLight.value = isLight ? 1.0 : 0.0;
      sharedU.uPower.value = powerSmooth;
      sharedU.uWarmth.value = warmth;
      sharedU.uNight.value = night;
      sharedU.uStudio.value = isStudio ? 1 : 0;
      sharedU.uOcean.value = activeWorld === "ocean" ? 1 : 0;
      sharedU.uWind.value = wind;
      sharedU.uStrong.value = strongSmooth;
      sharedU.uVaneAngle.value = vaneSmooth;
      sharedU.uAlpha.value = acAlphaSmooth;
      sharedU.uAmbientWindAlpha.value = signedIn ? 0.92 : 0.72;
      sharedU.uAccent.value.copy(accent);
      sharedU.uWindColA.value.copy(colASmooth);
      sharedU.uWindColB.value.copy(colBSmooth);
      sharedU.uSink.value = sinkSmooth;

      gfx.draw(scene, cam, targetRT, { clear: false, clearDepth: true });
    },
  };
}

// ============================================================================
// WORLD C: Architectural Thermodynamic Studio (Hero AC Digital Twin Sanctuary)
// ============================================================================
function createStudioWorld(gfx) {
  const rtOut = gfx.target({ depth: true });
  const studioU = {
    uTime: { value: 0 },
    uIsLight: { value: 0 },
    uPower: { value: 0 },
    uWind: { value: 0.9 },
    uStrong: { value: 0 },
    uAccent: { value: new THREE.Vector3(0.22, 0.74, 0.97) },
    uFocusX: { value: 0.63 },
    uFocusY: { value: 0.56 },
    uRingScale: { value: 1 },
    uPointer: { value: new THREE.Vector2(0, 0) },
  };

  const pBackdrop = gfx.pass(
    HASH_GLSL + `
    uniform float uIsLight, uPower, uWind, uStrong;
    uniform vec3 uAccent;
    uniform float uFocusX, uFocusY, uRingScale;
    uniform vec2 uPointer;

    float snoise(vec2 p){
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
        mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    float fbm(vec2 p){
      float v = 0.0, a = 0.5;
      mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
      for(int i = 0; i < 4; i++){ v += a * snoise(p); p = m * p * 2.02; a *= 0.5; }
      return v;
    }

    void main(){
      vec2 uv = vUv;
      float asp = uRes.x / max(uRes.y, 1.0);
      vec2 p = (uv - vec2(uFocusX, uFocusY)) * vec2(asp, 1.0);
      vec2 pFloor = (uv - vec2(uFocusX, 0.14)) * vec2(asp, 1.0);

      // Deep obsidian architectural sanctuary vs serene morning ceramic plaster
      vec3 darkTop = vec3(0.012, 0.022, 0.044);
      vec3 darkBot = vec3(0.004, 0.009, 0.020);
      vec3 lightTop = vec3(0.82, 0.87, 0.93);
      vec3 lightBot = vec3(0.68, 0.74, 0.82);
      vec3 wall = mix(mix(darkBot, darkTop, smoothstep(0.0, 1.0, uv.y)), mix(lightBot, lightTop, smoothstep(0.0, 1.0, uv.y)), uIsLight);

      // Subtle vertical architectural fluted wood/stone wall ribs behind the AC
      float rib = sin((uv.x * asp * 44.0) + uPointer.x * 0.4) * 0.5 + 0.5;
      float ribMask = smoothstep(0.18, 0.34, uv.y);
      wall *= 1.0 + (rib - 0.5) * mix(0.14, 0.06, uIsLight) * ribMask;

      // Focused sculptural thermodynamic aurora & cove wash radiating behind the mounted AC
      float n1 = fbm(p * 2.1 + vec2(uTime * 0.08 * (0.6 + uWind * 0.4), -uTime * 0.05));
      float n2 = fbm(p * 3.8 - vec2(uTime * 0.12, uTime * 0.07));
      float halo = exp(-dot(p * vec2(1.15, 1.65), p * vec2(1.15, 1.65)) * 3.1);
      float aurora = exp(-abs(p.y + (n1 - 0.5) * 0.45 + 0.08) * 4.2) * exp(-abs(p.x) * 1.45) * (0.45 + 0.75 * n2);

      // Delicate concentric thermal rings pulsing gently in the studio space
      float r = length(p * vec2(0.92, 1.22)) / uRingScale;
      float ring = exp(-pow(abs(r - 0.50 - 0.03 * sin(uTime * 0.9)), 2.0) * 760.0) * (0.35 + 0.65 * uPower);
      float ring2 = exp(-pow(abs(r - 0.72 + 0.02 * cos(uTime * 0.7)), 2.0) * 520.0) * (0.22 + 0.45 * uPower);

      float glowGain = mix(0.68, 0.42, uIsLight) * (0.32 + 0.72 * uPower + 0.32 * uStrong);
      vec3 col = wall;
      col += uAccent * halo * 0.52 * glowGain;
      col += mix(uAccent, vec3(0.72, 0.88, 1.0), 0.30) * aurora * 0.32 * glowGain;
      col += (uAccent + vec3(0.25)) * (ring * 0.48 + ring2 * 0.26) * mix(1.0, 0.5, uIsLight);

      // Reflective architectural studio plinth / floor plane at bottom 22%
      float floorLine = smoothstep(0.24, 0.225, uv.y);
      if(floorLine > 0.001){
        vec3 floorBase = mix(vec3(0.006, 0.012, 0.024), vec3(0.62, 0.69, 0.78), uIsLight);
        float refl = exp(-dot(pFloor * vec2(0.75, 3.0), pFloor * vec2(0.75, 3.0)) * 3.8) * (0.55 + 0.45 * n1);
        float horizonSheen = exp(-abs(uv.y - 0.232) * 110.0) * (0.35 + 0.65 * uPower);
        vec3 flCol = floorBase + uAccent * refl * 0.55 * glowGain + (uAccent + vec3(0.35)) * horizonSheen * 0.34;
        col = mix(col, flCol, floorLine);
      }

      // Subtle architectural micro-grain against banding
      float gr = (hash12(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) * 0.014;
      o = vec4(max(col + gr, 0.0), 1.0);
    }`,
    studioU
  );

  return {
    render(dstRT, params) {
      const { elapsed, isLight, power, wind, strong, accent, isDesktop, zenMode, drawerOpen, pointerX, pointerY } = params;
      studioU.uTime.value = elapsed;
      studioU.uIsLight.value = isLight ? 1.0 : 0.0;
      studioU.uPower.value = power ? 1.0 : 0.0;
      studioU.uWind.value = wind;
      studioU.uStrong.value = power && strong ? 1.0 : 0.0;
      studioU.uAccent.value.copy(accent);
      studioU.uFocusX.value = isDesktop ? (zenMode ? 0.5 : drawerOpen ? 0.51 : 0.63) : 0.5;
      studioU.uFocusY.value = isDesktop ? 0.56 : zenMode ? 0.63 : 0.80;
      studioU.uRingScale.value = isDesktop ? 1 : Math.min(1, gfx.aspect * 0.58);
      studioU.uPointer.value.set(pointerX, pointerY);

      pBackdrop.render(rtOut);
      if (params.onBeforePost) params.onBeforePost(rtOut, params);
      gfx.post(rtOut, dstRT, {
        exposure: isLight ? 1.02 : 1.08,
        bloom: isLight ? 0.24 : 0.46,
        threshold: isLight ? 1.18 : 0.92,
        radius: 0.88,
        tone: "agx",
        contrast: 1.08,
        saturation: 1.14,
        vignette: isLight ? 0.14 : 0.26,
        grain: 0.016,
        ca: 0.0024,
        halation: 0.36,
        time: elapsed,
      });
    },
  };
}

// ============================================================================
// Graceful Canvas 2D Fallback (Zero-WebGL environments)
// ============================================================================
class Fallback2DStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = { theme: "dark" };
    window.addEventListener("resize", () => this.resize());
    this.resize();
  }
  resize() {
    const r = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(window.innerWidth * r);
    this.canvas.height = Math.round(window.innerHeight * r);
    this.ctx.setTransform(r, 0, 0, r, 0, 0);
    const g = this.ctx.createLinearGradient(0, 0, 0, window.innerHeight);
    g.addColorStop(0, this.state.theme === "light" ? "#7fb2e5" : "#071324");
    g.addColorStop(1, this.state.theme === "light" ? "#214f72" : "#040a14");
    this.ctx.fillStyle = g;
    this.ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
  }
  update(patch) { Object.assign(this.state, patch); this.resize(); }
  resetCamera() {}
  dispose() {}
}

// ============================================================================
// Main Public Controller: Dual-World Orchestrator + Live DOM Liquid Glass Sync
// ============================================================================
const SPEED_WIND = { silent: 0.45, low: 0.72, auto: 1.0, medium: 1.38, high: 1.88 };
const MODE_ACCENTS = {
  cool: [0.22, 0.74, 0.97],
  heat: [0.98, 0.56, 0.24],
  dry: [0.18, 0.83, 0.75],
  fan: [0.49, 0.82, 0.99],
  auto: [0.20, 0.83, 0.60],
  off: [0.58, 0.68, 0.82],
};

export function createAirconStage(canvas, initialScene = "ocean") {
  let gfx;
  try {
    gfx = createGfx(canvas);
  } catch {
    return new Fallback2DStage(canvas);
  }

  // Mark body so CSS enables crystal-clear GPU liquid glass mode
  document.body.dataset.liquidGlass = "gpu";

  const rtComposite = gfx.target({ type: THREE.UnsignedByteType });
  let bayWorld;
  let oceanWorld;
  let studioWorld;
  let classicWorld;
  let airconOverlay;

  const state = {
    signedIn: false,
    theme: "dark",
    power: false,
    mode: "cool",
    speed: "auto",
    temperature: 24,
    indoor: 23,
    swing: false,
    strong: false,
    heating: false,
    freshness: "unknown",
    drawerOpen: false,
    zenMode: false,
    scenePreset: initialScene,
  };

  const smoothState = {
    wind: 0.9,
    warmth: 0.0,
    coolMood: 0.0,
    night: 0.0,
    open: 0.75,
    isLight: 0.0,
    foliageTint: new THREE.Vector3(1, 1, 1),
    skyTint: new THREE.Vector3(1, 1, 1),
    accent: new THREE.Vector3(0.22, 0.74, 0.97),
  };
  const tmpV = new THREE.Vector3();

  // Interactive camera orbit
  let pointerX = 0, pointerY = 0, dragYaw = 0, dragPitch = 0, dragging = false, startX = 0, startY = 0;
  window.addEventListener("pointermove", (e) => {
    if (!e.isPrimary) return;
    pointerX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    pointerY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    if (dragging) {
      const isTouch = e.pointerType === "touch";
      const maxYaw = isTouch ? 0.72 : 0.45;
      dragYaw = clamp(dragYaw - (e.clientX - startX) * (isTouch ? 0.005 : 0.004), -maxYaw, maxYaw);
      dragPitch = clamp(dragPitch + (e.clientY - startY) * 0.003, isTouch ? -0.30 : -0.18, isTouch ? 0.36 : 0.24);
      startX = e.clientX;
      startY = e.clientY;
    }
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });
  window.addEventListener("pointerup", () => { dragging = false; });
  canvas.addEventListener("lostpointercapture", () => { dragging = false; });
  canvas.addEventListener("dblclick", () => { dragYaw = 0; dragPitch = 0; });

  // Track DOM border boxes and their used corner radii in the render buffer.
  const glassSlots = Array.from({ length: MAX_GLASS_PANELS }, () => ({
    cx: 0, cy: 0, w: 0, h: 0, rx: [0, 0, 0, 0], ry: [0, 0, 0, 0], active: 0, blur: 0, bend: 0,
  }));
  const glassCorners = ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius"];
  function resolveRadius(length, size) {
    const value = parseFloat(length) || 0;
    return length.endsWith("%") ? value * size / 100 : value;
  }

  function syncLiquidGlassRects() {
    const nodes = document.querySelectorAll("[data-glass-lens]");
    const viewW = Math.max(1, window.innerWidth);
    const viewH = Math.max(1, window.innerHeight);
    const sx = gfx.W / viewW;
    const sy = gfx.H / viewH;
    let slotIdx = 0;
    for (const node of nodes) {
      if (slotIdx >= MAX_GLASS_PANELS) break;
      if (node.hidden || node.closest("[hidden]")) continue;
      const cs = getComputedStyle(node);
      const opacity = parseFloat(cs.opacity || "1");
      if (cs.display === "none" || cs.visibility === "hidden" || opacity < 0.03) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) continue;
      const kind = node.dataset.glassLens;
      const slot = glassSlots[slotIdx++];
      slot.cx = (rect.left + rect.width * 0.5) * sx;
      slot.cy = (viewH - (rect.top + rect.height * 0.5)) * sy;
      slot.w = rect.width * sx;
      slot.h = rect.height * sy;
      const width = parseFloat(cs.width) || rect.width;
      const height = parseFloat(cs.height) || rect.height;
      const { rx, ry } = slot;
      for (let corner = 0; corner < glassCorners.length; corner++) {
        const [x, y = x] = cs[glassCorners[corner]].split(" ");
        rx[corner] = resolveRadius(x, width);
        ry[corner] = resolveRadius(y, height);
      }
      // CSS scales all radii together when any two adjacent corners overlap.
      const overlap = Math.max(1, (rx[0] + rx[1]) / width, (rx[2] + rx[3]) / width,
        (ry[0] + ry[3]) / height, (ry[1] + ry[2]) / height);
      const scaleX = slot.w / (width * overlap);
      const scaleY = slot.h / (height * overlap);
      for (let corner = 0; corner < glassCorners.length; corner++) {
        rx[corner] *= scaleX;
        ry[corner] *= scaleY;
      }
      slot.active = opacity;
      slot.blur = (kind === "drawer" ? 3.8 : kind === "pill" ? 1.35 : 1.85) * gfx.dpr;
      slot.bend = (kind === "pill" ? 26 : 36) * gfx.dpr;
    }
    for (let i = slotIdx; i < MAX_GLASS_PANELS; i++) {
      glassSlots[i].active = 0;
    }
  }

  function onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    const maxPr = gfx.isSoftware ? 0.82 : 1.5;
    const pr = Math.min(window.devicePixelRatio || 1, maxPr);
    gfx.resize(Math.max(2, Math.round(w * pr)), Math.max(2, Math.round(h * pr)), pr);
    bayWorld?.resetClouds();
  }
  window.addEventListener("resize", onResize);
  onResize();

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let lastTime = performance.now();
  let elapsed = 4.2;
  let tBay = 32.0;

  function renderFrame(now) {
    const rawDt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    const dt = reducedMotion ? 0.016 : rawDt;
    if (!reducedMotion) {
      elapsed += dt;
      tBay += dt * (0.85 + smoothState.wind * 0.55);
    }

    const isLight = state.theme === "light";
    const isDesktop = window.innerWidth >= 980;
    // Keep roughly 36° of horizontal view on portrait screens.
    const mobileFov = clamp(2 * Math.atan(Math.tan(PI / 10) / gfx.aspect) * 180 / PI, 46, 88);
    const activePower = state.signedIn && state.power && state.freshness !== "stale";
    const mode = activePower ? state.mode : "off";

    const tgtWind = activePower ? (SPEED_WIND[state.speed] || 1.0) * (state.strong ? 1.45 : 1.0) : 0.48;
    const tgtWarmth = mode === "heat" ? (isLight ? 0.65 : 1.0) : 0.0;
    const tgtCool = mode === "cool" || mode === "dry" || mode === "fan" ? 1.0 : 0.0;
    const tgtNight = !isLight && mode === "off" ? 0.88 : 0.0;
    const tgtOpen = mode === "heat" || isLight ? 0.92 : mode === "off" ? 0.42 : 0.78;

    const tgtFol =
      mode === "heat" ? [1.75, 0.92, 0.42]
      : mode === "cool" ? [0.78, 1.18, 1.12]
      : mode === "dry" ? [0.82, 1.18, 0.95]
      : mode === "fan" ? [0.96, 1.18, 0.88]
      : [1.0, 1.05, 0.98];
    const tgtSky =
      mode === "cool" ? [0.92, 1.06, 1.18]
      : mode === "dry" ? [0.92, 1.12, 1.06]
      : [1.0, 1.0, 1.0];

    const lr = 1 - Math.exp(-3.5 * dt);
    smoothState.wind = damp(smoothState.wind, tgtWind, 3.2, dt);
    smoothState.warmth = damp(smoothState.warmth, tgtWarmth, 3.0, dt);
    smoothState.coolMood = damp(smoothState.coolMood, tgtCool, 3.0, dt);
    smoothState.night = damp(smoothState.night, tgtNight, 3.0, dt);
    smoothState.open = damp(smoothState.open, tgtOpen, 3.0, dt);
    smoothState.isLight = damp(smoothState.isLight, isLight ? 1 : 0, 4.0, dt);
    smoothState.foliageTint.lerp(tmpV.set(...tgtFol), lr);
    smoothState.skyTint.lerp(tmpV.set(...tgtSky), lr);
    smoothState.accent.lerp(tmpV.set(...(MODE_ACCENTS[state.signedIn ? mode : "cool"] || MODE_ACCENTS.cool)), lr);

    const activeWorld = state.scenePreset;

    const frameParams = {
      elapsed, dt, tBay,
      activeWorld,
      wind: smoothState.wind,
      warmth: smoothState.warmth,
      coolMood: smoothState.coolMood,
      night: smoothState.night,
      open: smoothState.open,
      foliageTint: smoothState.foliageTint,
      skyTint: smoothState.skyTint,
      accent: smoothState.accent,
      isDesktop,
      mobileFov,
      signedIn: state.signedIn,
      power: activePower,
      mode,
      strong: state.strong,
      swing: state.swing,
      temperature: state.temperature,
      zenMode: state.zenMode,
      drawerOpen: state.drawerOpen,
      pointerX, pointerY, dragYaw, dragPitch,
      isLight,
      onBeforePost(hdrRT, p) {
        airconOverlay ??= createAirconWindOverlay(gfx);
        airconOverlay.render(hdrRT, p);
      },
    };

    if (activeWorld === "classic") {
      classicWorld ??= createClassicBayWorld(gfx);
      classicWorld.render(rtComposite, frameParams, state);
    } else if (activeWorld === "ocean") {
      oceanWorld ??= createOceanBoatWorld(gfx);
      oceanWorld.render(rtComposite, frameParams);
    } else if (activeWorld === "studio") {
      studioWorld ??= createStudioWorld(gfx);
      studioWorld.render(rtComposite, frameParams);
    } else {
      bayWorld ??= createBayWorld(gfx);
      bayWorld.render(rtComposite, frameParams);
    }

    // Final Pass: Render real physical BK7 GPU Liquid Glass behind all live HUD surfaces!
    syncLiquidGlassRects();
    gfx.presentWithLiquidGlass(rtComposite, elapsed, smoothState.isLight, smoothState.accent, glassSlots);
  }

  let rafId = null;
  function tick(now) {
    if (!document.hidden) renderFrame(now);
    else lastTime = now;
    rafId = requestAnimationFrame(tick);
  }
  renderFrame(performance.now());
  rafId = requestAnimationFrame(tick);

  return {
    update(patch) { Object.assign(state, patch); },
    resetCamera() { dragYaw = 0; dragPitch = 0; },
    dispose() {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      classicWorld?.dispose();
      gfx.disposeAll();
    },
  };
}
