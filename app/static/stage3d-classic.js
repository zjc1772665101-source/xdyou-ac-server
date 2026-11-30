import THREE from "/assets/three.js";

// ============================================================================
// Living Climate Bay — Unified 3D World Powered by AC State
// Combines the finest real-time shader craftsmanship:
//   - Pre-baked periodic Worley foam & cloud noise texture (tN)
//   - Live GPU Gerstner wave spectrum textures (tA, tB) driving real 3D ocean
//     mesh displacement, shoreline surf, whitecaps, SSS crests & boat wake
//   - Sculpted coastal headland terrain with wet sand shore, 10,000 wind-bent
//     3D grass blades & wildflowers reacting to AC wind speed & swing gusts
//   - Hero procedural 3D tree with branching trunk & 1,400 backlit fluttering
//     leaves shifting seasonally with AC mode (cool jade, heat autumn gold,
//     dry fresh mint, fan sakura/spring, off moonlit silver)
//   - Warm coastal lantern + volumetric halo + orbiting fireflies (glows on
//     heat, aux heating, and moonlit standby)
//   - Sculpted 14-face 3D origami sailboat with wet-paper waterline, sunlit
//     translucent folds, bow spray particles & V-shaped sailing wake + distant
//     fleet of sailboats
//   - 3 gliding paper airplanes, 32 flapping seabirds, 160 mode-reactive air
//     petals / ice crystals / golden embers
//   - Dramatic backlit cloud-deck sky dome + 4-level HDR Bloom + AgX filmic
//     tonemapping + Halation + subtle optical chromatic aberration & grain
// ============================================================================

const TAU = Math.PI * 2;
const PATCH_A = 46.0;
const PATCH_B = 5.7;
const N_WAVES_A = 24;
const N_WAVES_B = 22;
const CHOP = 0.82;
const GRAVITY = 9.81;

const MOODS = {
  cool: {
    dark: {
      skyLow: [0.18, 0.56, 0.88],
      skyHigh: [0.04, 0.14, 0.30],
      skyZenith: [0.015, 0.055, 0.14],
      sunCol: [0.95, 1.38, 1.85],
      sunDir: [0.34, 0.17, -0.92],
      waterDeep: [0.006, 0.042, 0.082],
      waterSSS: [0.04, 0.34, 0.44],
      cloudGlow: [0.28, 0.72, 1.05],
      foliageA: [0.03, 0.12, 0.085],
      foliageB: [0.08, 0.24, 0.19],
      grassTip: [0.09, 0.22, 0.17],
      particleCol: [0.76, 0.94, 1.05],
      open: 0.68,
      lantern: 0.22,
      bloom: 0.48,
      halation: 0.08,
      exposure: 1.08,
    },
    light: {
      skyLow: [0.78, 0.94, 1.04],
      skyHigh: [0.34, 0.64, 0.94],
      skyZenith: [0.15, 0.40, 0.80],
      sunCol: [1.65, 1.72, 1.80],
      sunDir: [0.35, 0.27, -0.90],
      waterDeep: [0.022, 0.14, 0.25],
      waterSSS: [0.09, 0.46, 0.56],
      cloudGlow: [0.96, 1.02, 1.12],
      foliageA: [0.05, 0.15, 0.06],
      foliageB: [0.16, 0.29, 0.11],
      grassTip: [0.17, 0.28, 0.10],
      particleCol: [0.85, 0.97, 1.05],
      open: 0.90,
      lantern: 0.0,
      bloom: 0.34,
      halation: 0.06,
      exposure: 0.96,
    },
  },
  heat: {
    dark: {
      skyLow: [1.55, 0.62, 0.18],
      skyHigh: [0.38, 0.24, 0.24],
      skyZenith: [0.055, 0.08, 0.15],
      sunCol: [2.65, 1.15, 0.38],
      sunDir: [0.32, 0.10, -0.94],
      waterDeep: [0.020, 0.024, 0.036],
      waterSSS: [0.42, 0.20, 0.05],
      cloudGlow: [1.55, 0.58, 0.16],
      foliageA: [0.16, 0.065, 0.022],
      foliageB: [0.36, 0.17, 0.042],
      grassTip: [0.30, 0.19, 0.06],
      particleCol: [1.25, 0.82, 0.34],
      open: 0.94,
      lantern: 1.0,
      bloom: 0.56,
      halation: 0.52,
      exposure: 1.12,
    },
    light: {
      skyLow: [1.32, 0.86, 0.50],
      skyHigh: [0.54, 0.64, 0.82],
      skyZenith: [0.22, 0.40, 0.70],
      sunCol: [2.25, 1.48, 0.78],
      sunDir: [0.34, 0.18, -0.92],
      waterDeep: [0.045, 0.12, 0.20],
      waterSSS: [0.46, 0.30, 0.12],
      cloudGlow: [1.35, 0.84, 0.44],
      foliageA: [0.17, 0.085, 0.026],
      foliageB: [0.38, 0.22, 0.065],
      grassTip: [0.32, 0.23, 0.08],
      particleCol: [1.15, 0.78, 0.36],
      open: 0.96,
      lantern: 0.35,
      bloom: 0.38,
      halation: 0.32,
      exposure: 0.98,
    },
  },
  dry: {
    dark: {
      skyLow: [0.22, 0.64, 0.58],
      skyHigh: [0.07, 0.22, 0.29],
      skyZenith: [0.02, 0.08, 0.13],
      sunCol: [0.95, 1.48, 1.28],
      sunDir: [0.36, 0.15, -0.92],
      waterDeep: [0.007, 0.046, 0.056],
      waterSSS: [0.06, 0.36, 0.32],
      cloudGlow: [0.34, 0.82, 0.72],
      foliageA: [0.03, 0.13, 0.065],
      foliageB: [0.11, 0.26, 0.14],
      grassTip: [0.11, 0.24, 0.12],
      particleCol: [0.72, 1.0, 0.92],
      open: 0.76,
      lantern: 0.28,
      bloom: 0.46,
      halation: 0.10,
      exposure: 1.08,
    },
    light: {
      skyLow: [0.80, 0.96, 0.93],
      skyHigh: [0.34, 0.68, 0.78],
      skyZenith: [0.15, 0.44, 0.64],
      sunCol: [1.55, 1.72, 1.58],
      sunDir: [0.36, 0.25, -0.90],
      waterDeep: [0.026, 0.16, 0.21],
      waterSSS: [0.11, 0.48, 0.44],
      cloudGlow: [0.92, 1.02, 0.98],
      foliageA: [0.05, 0.16, 0.055],
      foliageB: [0.17, 0.31, 0.12],
      grassTip: [0.18, 0.30, 0.11],
      particleCol: [0.82, 1.0, 0.94],
      open: 0.92,
      lantern: 0.0,
      bloom: 0.32,
      halation: 0.06,
      exposure: 0.96,
    },
  },
  fan: {
    dark: {
      skyLow: [0.44, 0.68, 0.96],
      skyHigh: [0.13, 0.26, 0.46],
      skyZenith: [0.035, 0.09, 0.22],
      sunCol: [1.32, 1.46, 1.72],
      sunDir: [0.38, 0.19, -0.90],
      waterDeep: [0.012, 0.044, 0.082],
      waterSSS: [0.08, 0.28, 0.40],
      cloudGlow: [0.62, 0.84, 1.12],
      foliageA: [0.045, 0.13, 0.055],
      foliageB: [0.16, 0.27, 0.10],
      grassTip: [0.16, 0.26, 0.09],
      particleCol: [1.0, 0.86, 0.88], // Floating sakura / breeze petals
      open: 0.82,
      lantern: 0.2,
      bloom: 0.46,
      halation: 0.12,
      exposure: 1.08,
    },
    light: {
      skyLow: [0.86, 0.95, 1.04],
      skyHigh: [0.40, 0.68, 0.95],
      skyZenith: [0.20, 0.48, 0.84],
      sunCol: [1.72, 1.76, 1.84],
      sunDir: [0.38, 0.28, -0.88],
      waterDeep: [0.035, 0.15, 0.28],
      waterSSS: [0.14, 0.44, 0.56],
      cloudGlow: [1.0, 1.04, 1.12],
      foliageA: [0.06, 0.16, 0.05],
      foliageB: [0.20, 0.32, 0.10],
      grassTip: [0.20, 0.31, 0.10],
      particleCol: [1.0, 0.84, 0.88],
      open: 0.94,
      lantern: 0.0,
      bloom: 0.32,
      halation: 0.06,
      exposure: 0.96,
    },
  },
  auto: {
    dark: {
      skyLow: [0.32, 0.72, 0.72],
      skyHigh: [0.09, 0.22, 0.36],
      skyZenith: [0.025, 0.08, 0.18],
      sunCol: [1.18, 1.52, 1.42],
      sunDir: [0.34, 0.16, -0.92],
      waterDeep: [0.01, 0.044, 0.068],
      waterSSS: [0.08, 0.34, 0.36],
      cloudGlow: [0.44, 0.92, 0.86],
      foliageA: [0.04, 0.14, 0.07],
      foliageB: [0.14, 0.28, 0.14],
      grassTip: [0.14, 0.26, 0.12],
      particleCol: [0.76, 1.02, 0.92],
      open: 0.78,
      lantern: 0.35,
      bloom: 0.50,
      halation: 0.15,
      exposure: 1.08,
    },
    light: {
      skyLow: [0.80, 0.95, 0.95],
      skyHigh: [0.36, 0.66, 0.86],
      skyZenith: [0.16, 0.45, 0.74],
      sunCol: [1.62, 1.72, 1.62],
      sunDir: [0.35, 0.25, -0.90],
      waterDeep: [0.032, 0.16, 0.24],
      waterSSS: [0.13, 0.46, 0.44],
      cloudGlow: [0.92, 1.02, 0.98],
      foliageA: [0.055, 0.16, 0.055],
      foliageB: [0.18, 0.31, 0.11],
      grassTip: [0.18, 0.30, 0.10],
      particleCol: [0.86, 1.0, 0.92],
      open: 0.92,
      lantern: 0.0,
      bloom: 0.32,
      halation: 0.06,
      exposure: 0.96,
    },
  },
  off: {
    dark: {
      skyLow: [0.16, 0.26, 0.42],
      skyHigh: [0.045, 0.09, 0.18],
      skyZenith: [0.012, 0.025, 0.058],
      sunCol: [0.88, 1.04, 1.38],
      sunDir: [0.30, 0.18, -0.94],
      waterDeep: [0.005, 0.016, 0.034],
      waterSSS: [0.022, 0.088, 0.14],
      cloudGlow: [0.20, 0.34, 0.54],
      foliageA: [0.022, 0.052, 0.055],
      foliageB: [0.055, 0.11, 0.12],
      grassTip: [0.05, 0.095, 0.10],
      particleCol: [1.15, 0.82, 0.42], // Warm fireflies in moonlit night
      open: 0.36,
      lantern: 0.92,
      bloom: 0.48,
      halation: 0.22,
      exposure: 1.06,
    },
    light: {
      skyLow: [0.84, 0.90, 0.95],
      skyHigh: [0.50, 0.64, 0.80],
      skyZenith: [0.28, 0.44, 0.66],
      sunCol: [1.32, 1.38, 1.48],
      sunDir: [0.34, 0.24, -0.91],
      waterDeep: [0.06, 0.13, 0.21],
      waterSSS: [0.16, 0.30, 0.40],
      cloudGlow: [0.88, 0.94, 1.0],
      foliageA: [0.06, 0.13, 0.07],
      foliageB: [0.15, 0.24, 0.13],
      grassTip: [0.15, 0.24, 0.12],
      particleCol: [0.95, 0.96, 1.0],
      open: 0.72,
      lantern: 0.15,
      bloom: 0.28,
      halation: 0.04,
      exposure: 0.96,
    },
  },
};

const SPEED_FACTORS = {
  silent: 0.45,
  low: 0.74,
  auto: 1.0,
  medium: 1.38,
  high: 1.85,
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function mulberry32(seed = 1) {
  let t = seed >>> 0;
  return () => {
    t |= 0;
    t = (t + 1831565813) | 0;
    let e = Math.imul(t ^ (t >>> 15), 1 | t);
    e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
    return ((e ^ (e >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// Coastal Headland Terrain Heightfield (Gentle Rolling Cape + Distant Bay Hills)
// ============================================================================
const SEA_LEVEL = 0.0;
const TREE_POS = { x: 4.85, z: -2.45 };
const LANTERN_POS = { x: 3.18, z: 0.48 };

function terrainHeight(x, z) {
  // Gentle rolling grassy coastal headland (natural seaside meadow slope, not a steep dome)
  const dx = (x - 6.35) * 0.165;
  const dz = (z + 0.9) * 0.185;
  const cape = 3.26 * Math.exp(-(dx * dx + dz * dz) * 1.05);

  // Secondary gentle grassy headland ridge extending right-back
  const rx = (x - 11.4) * 0.12;
  const rz = (z + 5.6) * 0.13;
  const ridge = 3.75 * Math.exp(-(rx * rx + rz * rz));

  // Distant atmospheric bay islands with sculpted mountain ridgelines
  const ridgeNoise =
    1.15 * Math.sin(x * 0.17 + 0.6) * Math.cos(z * 0.15 - 0.3) +
    0.58 * Math.sin(x * 0.39 - z * 0.31) +
    0.26 * Math.cos(x * 0.78 + z * 0.62);

  const ix1 = (x + 26.0) * 0.052;
  const iz1 = (z + 44.0) * 0.065;
  const islLeftMask = Math.exp(-(ix1 * ix1 + iz1 * iz1));
  const islLeft = (6.6 + ridgeNoise * 1.1) * islLeftMask;

  const ix2 = (x - 24.0) * 0.048;
  const iz2 = (z + 48.0) * 0.062;
  const islRightMask = Math.exp(-(ix2 * ix2 + iz2 * iz2));
  const islRight = (7.4 + ridgeNoise * 1.3) * islRightMask;

  // Subtle organic meadow undulation on the foreground headland
  const undul =
    0.11 * Math.sin(x * 0.45 + 0.8) * Math.cos(z * 0.42 - 0.5) +
    0.05 * Math.sin(x * 1.15 - z * 0.95) +
    0.02 * Math.cos(x * 2.6 + z * 2.1);

  return cape + ridge + islLeft + islRight - 2.34 + undul * (cape > 0.5 ? 1.0 : 0.2);
}

// ============================================================================
// Reference-Faithful Gerstner Ocean Spectrum (CPU + GPU Synced)
// ============================================================================
function buildWaveSet(seed, count, domain, kMin, kMax, dirBase, dirSpread, ampScale, falloff) {
  const rnd = mulberry32(seed);
  const list = [];
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const mag = kMin * Math.pow(kMax / kMin, u);
    const ang = dirBase + (rnd() + rnd() + rnd() - 1.5) * dirSpread * (0.7 + 0.9 * u);
    let ix = Math.round(Math.cos(ang) * mag);
    let iz = Math.round(Math.sin(ang) * mag);
    if (!ix && !iz) ix = 1;
    const k = (TAU * Math.hypot(ix, iz)) / domain;
    list.push({
      kx: (TAU * ix) / domain,
      kz: (TAU * iz) / domain,
      k,
      a: ((ampScale * Math.pow(mag / kMin, falloff)) / k) * (0.7 + 0.6 * rnd()),
      w: Math.sqrt(GRAVITY * k),
      ph: rnd() * TAU,
    });
  }
  return list;
}

class OceanSpectrum {
  constructor() {
    this.wavesA = buildWaveSet(5, N_WAVES_A, PATCH_A, 1, 15, 1.95, 0.95, 0.056, 0.04);
    this.wavesB = buildWaveSet(11, N_WAVES_B, PATCH_B, 2, 34, 1.8, 1.45, 0.052, 0.05);
    this.uA = Array.from({ length: N_WAVES_A }, () => new THREE.Vector4());
    this.uB = Array.from({ length: N_WAVES_B }, () => new THREE.Vector4());
    const mk = (len, ang) => [Math.cos(ang) * (TAU / len), Math.sin(ang) * (TAU / len)];
    this.swells = [
      [...mk(84, 1.15), 0.42, 0.38, 2.5],
      [...mk(56, 1.72), 0.22, 0.50, 1.1],
      [...mk(132, 0.84), 0.34, 0.29, 0.5],
    ];
    this.uSw = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
  }

  update(t, ampA, ampB, swellAmp) {
    for (let i = 0; i < N_WAVES_A; i++) {
      const w = this.wavesA[i];
      this.uA[i].set(w.kx, w.kz, w.a * ampA, (w.ph - w.w * t) % TAU);
    }
    for (let i = 0; i < N_WAVES_B; i++) {
      const w = this.wavesB[i];
      this.uB[i].set(w.kx, w.kz, w.a * ampB, (w.ph - w.w * t) % TAU);
    }
    for (let i = 0; i < 3; i++) {
      const s = this.swells[i];
      this.uSw[i].set(s[0], s[1], s[2] * swellAmp, (s[4] - s[3] * t) % TAU);
    }
  }

  swell(x, z) {
    let h = 0;
    for (let i = 0; i < 3; i++) {
      const s = this.uSw[i];
      const a = s.x * x + s.y * z + s.w;
      h += s.z * (Math.cos(a) + 0.16 * Math.cos(2 * a));
    }
    return h;
  }

  heightAt(x, z) {
    let ox = x;
    let oz = z;
    let h = 0;
    for (let it = 0; it < 2; it++) {
      let dx = 0;
      let dz = 0;
      h = 0;
      for (let i = 0; i < N_WAVES_A; i++) {
        const w = this.uA[i];
        const ph = w.x * ox + w.y * oz + w.w;
        const s = Math.sin(ph);
        const k = this.wavesA[i].k;
        h += w.z * Math.cos(ph);
        dx -= ((CHOP * w.x) / k) * w.z * s;
        dz -= ((CHOP * w.y) / k) * w.z * s;
      }
      if (it === 0) {
        ox = x - dx;
        oz = z - dz;
      }
    }
    return SEA_LEVEL + this.swell(x, z) + h;
  }

  normalAt(x, z) {
    const e = 0.42;
    const hL = this.heightAt(x - e, z);
    const hR = this.heightAt(x + e, z);
    const hD = this.heightAt(x, z - e);
    const hU = this.heightAt(x, z + e);
    return new THREE.Vector3(hL - hR, 2 * e, hD - hU).normalize();
  }
}

// ============================================================================
// Geometry Builders: Origami Boat, Sculpted Branching Tree, Paper Plane, Birds
// ============================================================================
const BOAT_PTS = {
  B: [1.04, 0.47, 0], S: [-1.04, 0.47, 0], K1: [0.5, -0.26, 0], K2: [-0.5, -0.26, 0],
  Mp: [0, -0.29, 0.17], Mn: [0, -0.29, -0.17], Rp: [0, 0.27, 0.42], Rn: [0, 0.27, -0.42],
  A: [0, 1.02, 0], E1: [0.52, 0.2, 0], E2: [-0.52, 0.2, 0], Gp: [0, 0.02, 0.2], Gn: [0, 0.02, -0.2],
};
const BOAT_FACES = [
  ["B", "K1", "Rp", 0], ["K1", "Mp", "Rp", 0], ["Mp", "K2", "Rp", 0], ["K2", "S", "Rp", 0],
  ["B", "Rn", "K1", 0], ["K1", "Rn", "Mn", 0], ["Mn", "Rn", "K2", 0], ["K2", "Rn", "S", 0],
  ["K1", "Mn", "Mp", 2], ["K2", "Mp", "Mn", 2],
  ["A", "E1", "Gp", 1], ["A", "Gp", "E2", 1], ["A", "Gn", "E1", 1], ["A", "E2", "Gn", 1],
];

function createOrigamiBoatGeometry(subdiv = 7) {
  const pos = [];
  const norm = [];
  const bary = [];
  const kind = [];
  BOAT_FACES.forEach((face, fi) => {
    const p0 = new THREE.Vector3(...BOAT_PTS[face[0]]);
    const p1 = new THREE.Vector3(...BOAT_PTS[face[1]]);
    const p2 = new THREE.Vector3(...BOAT_PTS[face[2]]);
    const fn = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).normalize();
    const part = face[3];
    const camber = part === 1 ? 0.11 : part === 0 ? -0.055 : 0;
    const phase = fi * 1.7;
    const evalPt = (u, v, w) => {
      const p = new THREE.Vector3().addScaledVector(p0, u).addScaledVector(p1, v).addScaledVector(p2, w);
      const belly = u * v * w * 27;
      const crease = Math.sin(u * 5 + phase) * Math.cos(v * 7 - phase) * 0.01 * Math.min(1, belly * 2);
      return p.addScaledVector(fn, camber * belly * 0.52 + crease);
    };
    const emit = (u, v, w) => {
      const p = evalPt(u, v, w);
      const pu = evalPt(u + 0.004, v - 0.004, w);
      const pv = evalPt(u, v + 0.004, w - 0.004);
      const n = pu.sub(p).cross(pv.sub(p)).normalize();
      if (n.dot(fn) < 0) n.negate();
      pos.push(p.x, p.y, p.z);
      norm.push(n.x, n.y, n.z);
      bary.push(u, v, w);
      kind.push(part, fi);
    };
    for (let i = 0; i < subdiv; i++) {
      for (let j = 0; j < subdiv - i; j++) {
        const u0 = i / subdiv, v0 = j / subdiv, w0 = 1 - u0 - v0;
        const u1 = (i + 1) / subdiv, v1 = j / subdiv, w1 = 1 - u1 - v1;
        const u2 = i / subdiv, v2 = (j + 1) / subdiv, w2 = 1 - u2 - v2;
        emit(u0, v0, w0); emit(u1, v1, w1); emit(u2, v2, w2);
        if (i + j < subdiv - 1) {
          const u3 = (i + 1) / subdiv, v3 = (j + 1) / subdiv, w3 = 1 - u3 - v3;
          emit(u1, v1, w1); emit(u3, v3, w3); emit(u2, v2, w2);
        }
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute("aBary", new THREE.Float32BufferAttribute(bary, 3));
  geo.setAttribute("aKind", new THREE.Float32BufferAttribute(kind, 2));
  return geo;
}

// Sculpted Coastal Pine / Broadleaf Hero Tree (Organic curving branches + 1,400 backlit leaves)
function createHeroTreeData() {
  const rnd = mulberry32(2026);
  const pos = [];
  const norm = [];
  const leaves = [];

  function addBranchTube(pts, rStart, rEnd, radialSegs = 7) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const steps = Math.max(5, pts.length * 3);
    const frames = curve.computeFrenetFrames(steps, false);
    const rings = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = curve.getPointAt(t);
      const r = rStart * (1 - t) + rEnd * t;
      const N = frames.normals[i];
      const B = frames.binormals[i];
      const ring = [];
      for (let j = 0; j < radialSegs; j++) {
        const a = (j / radialSegs) * TAU;
        const ca = Math.cos(a), sa = Math.sin(a);
        const nx = N.x * ca + B.x * sa;
        const ny = N.y * ca + B.y * sa;
        const nz = N.z * ca + B.z * sa;
        ring.push([p.x + nx * r, p.y + ny * r, p.z + nz * r, nx, ny, nz]);
      }
      rings.push(ring);
    }
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const jn = (j + 1) % radialSegs;
        const a = rings[i][j], b = rings[i][jn], c = rings[i + 1][jn], d = rings[i + 1][j];
        for (const v of [a, b, c, a, c, d]) {
          pos.push(v[0], v[1], v[2]);
          norm.push(v[3], v[4], v[5]);
        }
      }
    }
  }

  // Graceful wind-swept trunk leaning organically out toward the sea (-X) — framed 100% inside viewport!
  const trunkPts = [
    new THREE.Vector3(0.14, -0.32, 0.0),
    new THREE.Vector3(0.02, 0.52, 0.05),
    new THREE.Vector3(-0.20, 1.15, -0.02),
    new THREE.Vector3(-0.46, 1.72, 0.03),
    new THREE.Vector3(-0.68, 2.22, -0.03),
  ];
  addBranchTube(trunkPts, 0.21, 0.058, 9);

  // Exposed surface roots anchoring tree into the headland slope
  addBranchTube([new THREE.Vector3(0.10, 0.12, 0.02), new THREE.Vector3(-0.32, -0.14, 0.28), new THREE.Vector3(-0.68, -0.35, 0.46)], 0.095, 0.022, 6);
  addBranchTube([new THREE.Vector3(0.12, 0.10, -0.04), new THREE.Vector3(0.48, -0.10, -0.28), new THREE.Vector3(0.84, -0.28, -0.44)], 0.088, 0.020, 6);

  // Sculpted wide Ghibli-style boughs + 3,000 painterly backlit canopy leaves
  const boughs = [
    { start: new THREE.Vector3(-0.18, 1.12, 0.0), dir: new THREE.Vector3(-1.55, 0.45, 0.48), r: 0.098, leaves: 410 },
    { start: new THREE.Vector3(-0.28, 1.38, -0.02), dir: new THREE.Vector3(1.12, 0.58, -0.52), r: 0.092, leaves: 370 },
    { start: new THREE.Vector3(-0.38, 1.60, 0.03), dir: new THREE.Vector3(-1.08, 0.64, -0.92), r: 0.084, leaves: 370 },
    { start: new THREE.Vector3(-0.46, 1.82, 0.02), dir: new THREE.Vector3(0.82, 0.68, 0.78), r: 0.078, leaves: 360 },
    { start: new THREE.Vector3(-0.55, 1.98, -0.02), dir: new THREE.Vector3(-1.22, 0.62, 0.16), r: 0.072, leaves: 390 },
    { start: new THREE.Vector3(-0.62, 2.10, 0.02), dir: new THREE.Vector3(0.42, 0.72, -0.68), r: 0.065, leaves: 350 },
    { start: new THREE.Vector3(-0.66, 2.16, -0.02), dir: new THREE.Vector3(-0.50, 0.74, 0.58), r: 0.060, leaves: 360 },
    { start: new THREE.Vector3(-0.68, 2.20, -0.03), dir: new THREE.Vector3(-0.16, 0.76, -0.10), r: 0.056, leaves: 390 },
  ];

  boughs.forEach((b) => {
    const mid = b.start.clone().addScaledVector(b.dir, 0.55);
    mid.y += 0.14;
    const tip = b.start.clone().add(b.dir);
    addBranchTube([b.start, mid, tip], b.r, 0.016, 6);

    const twigDir = new THREE.Vector3((rnd() - 0.5) * 0.95, 0.34 + rnd() * 0.28, (rnd() - 0.5) * 0.95);
    const twigTip = mid.clone().add(twigDir);
    addBranchTube([mid, twigTip], b.r * 0.54, 0.011, 5);

    for (let i = 0; i < b.leaves; i++) {
      const anchor = i % 3 === 0 ? twigTip : tip;
      const rad = Math.pow(rnd(), 0.52) * 0.98;
      const th = rnd() * TAU;
      const ph = Math.acos(2 * rnd() - 1);
      const lx = anchor.x + Math.sin(ph) * Math.cos(th) * rad * 1.25;
      const ly = anchor.y + Math.cos(ph) * rad * 0.56;
      const lz = anchor.z + Math.sin(ph) * Math.sin(th) * rad * 1.1;
      const crownDist = clamp(Math.hypot(lx + 0.52, (ly - 2.18) * 1.2, lz) / 2.25, 0, 1);
      leaves.push(lx, ly, lz, crownDist);
    }
  });

  const woodGeo = new THREE.BufferGeometry();
  woodGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  woodGeo.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  return { woodGeo, leaves };
}

// ============================================================================
// GLSL3 Shaders (Reference-Grade Noise Bake, Gerstner Wave Spectra, Sky Dome,
// Real-Depth 3D Ocean Surface, Bloom Pyramid & AgX Filmic Composite)
// ============================================================================
const FS_VERT = `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BAKE_NOISE_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float tn(vec2 p, float n) {
  vec2 i = floor(p), q = fract(p);
  q = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
  vec2 a = mod(i, n), b = mod(i + 1.0, n);
  return mix(
    mix(hash12(a), hash12(vec2(b.x, a.y)), q.x),
    mix(hash12(vec2(a.x, b.y)), hash12(b), q.x),
    q.y
  );
}
float tf(vec2 p, float n) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * tn(p, n); p *= 2.0; n *= 2.0; a *= 0.5; }
  return s;
}
float wor(vec2 p, float n) {
  vec2 i = floor(p), q = fract(p);
  float a = 9.0, b = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 r = g + hash22(mod(i + g, n)) - q;
    float d = dot(r, r);
    if (d < a) { b = a; a = d; } else b = min(b, d);
  }
  return sqrt(b) - sqrt(a);
}
void main() {
  vec2 p = vUv;
  vec2 w = vec2(tf(p * 6.0, 6.0), tf(p * 6.0 + 3.0, 6.0)) - 0.5;
  float c1 = 1.0 - smoothstep(0.02, 0.30, wor((p + w * 0.06) * 11.0, 11.0));
  float c2 = 1.0 - smoothstep(0.02, 0.34, wor((p + w * 0.05) * 26.0, 26.0));
  float c3 = 1.0 - smoothstep(0.0, 0.4, wor(p * 52.0, 52.0));
  o = vec4(
    tf(p * 8.0, 8.0),
    clamp(c1 * 0.75 + c2 * 0.5 + c3 * 0.3, 0.0, 1.2) / 1.2,
    tf(p * 48.0, 48.0),
    tf(p * 3.0, 3.0)
  );
}
`;

const WAVE_A_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
uniform vec4 uW[${N_WAVES_A}];
void main() {
  vec2 x = vUv * ${PATCH_A.toFixed(1)};
  vec2 x0 = x;
  float h; vec2 d, g; float j11, j12, j22;
  for (int it = 0; it < 2; it++) {
    h = 0.0; d = vec2(0.0); g = vec2(0.0); j11 = 0.0; j12 = 0.0; j22 = 0.0;
    for (int i = 0; i < ${N_WAVES_A}; i++) {
      vec4 w = uW[i];
      float k = length(w.xy);
      float th = dot(w.xy, x0) + w.w;
      float s = sin(th), c = cos(th);
      h += w.z * c;
      d -= ${CHOP.toFixed(2)} * (w.xy / k) * w.z * s;
      g -= w.xy * w.z * s;
      float q = -${CHOP.toFixed(2)} * w.z * c / k;
      j11 += q * w.x * w.x; j12 += q * w.x * w.y; j22 += q * w.y * w.y;
    }
    if (it == 0) x0 = x - d;
  }
  float a = 1.0 + j11, b = j12, e = 1.0 + j22, det = a * e - b * b;
  vec2 slope = vec2(e * g.x - b * g.y, a * g.y - b * g.x) / max(det, 0.22);
  o = vec4(h, slope, det);
}
`;

const WAVE_B_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
uniform vec4 uW[${N_WAVES_B}];
void main() {
  vec2 x = vUv * ${PATCH_B.toFixed(1)};
  float h = 0.0; vec2 g = vec2(0.0);
  for (int i = 0; i < ${N_WAVES_B}; i++) {
    vec4 w = uW[i];
    float th = dot(w.xy, x) + w.w;
    h += w.z * cos(th);
    g -= w.xy * w.z * sin(th);
  }
  o = vec4(h, g, 1.0);
}
`;

const SKY_SHARED_GLSL = `
float cloudF(vec2 q) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 w = vec2(textureLod(tN, q * 0.021 + uTime * 0.0006, 1.0).x, textureLod(tN, q * 0.021 + 0.5, 1.0).x) - 0.5;
  q += w * 7.5;
  for (int i = 0; i < 3; i++) {
    s += a * textureLod(tN, q * 0.017, 0.0).x;
    q = m * q * 2.1 + uTime * 0.032;
    a *= 0.48;
  }
  return s;
}

vec3 evalSky(vec3 d, float blur) {
  float y = max(d.y, 0.0);
  vec3 sunD = normalize(uSunDir);
  vec3 hs = normalize(vec3(sunD.x, 0.0, sunD.z));
  float az = max(dot(normalize(vec3(d.x, 1e-4, d.z)), hs), 0.0);
  float s = max(dot(d, sunD), 0.0);
  float far = pow(az, mix(4.0, 2.0, uOpen));

  vec3 c = mix(mix(uSkyHigh * 0.85, uSkyLow, far), uSkyHigh, smoothstep(0.0, mix(0.14, 0.24, uOpen), y));
  c = mix(c, uSkyZenith, smoothstep(0.12, 0.68, y));

  // Crisp glowing sun / moon disc + Mie scattering + soft god-ray shafts
  float rayA = atan(d.y - sunD.y, d.x - sunD.x);
  float rays = (0.5 + 0.5 * sin(rayA * 14.0 + uTime * 0.14)) * pow(s, 9.0) * (1.0 - blur) * 0.16;
  c += uSunCol * (0.20 * pow(s, 12.0) + 0.58 * pow(s, mix(140.0, 18.0, blur)) + 14.0 * smoothstep(0.99945 - blur * 0.008, 0.99982, s) * mix(0.32, 1.0, uOpen) + rays);

  // Subtle twilight / night starfield when dark
  if (blur < 0.2 && uIsLight < 0.5 && y > 0.06) {
    vec2 sp = floor(vec2(atan(d.x, -d.z) * 165.0, y * 240.0));
    float st = fract(sin(dot(sp, vec2(127.1, 311.7))) * 43758.5453);
    float tw = 0.55 + 0.45 * sin(uTime * 2.4 + st * 90.0);
    c += vec3(0.84, 0.92, 1.0) * step(0.9955, st) * tw * smoothstep(0.06, 0.30, y) * (1.0 - uOpen * 0.58) * (1.0 - uIsLight);
  }

  // Dramatic 2-layer volumetric cumulus + wispy high cirrus deck lit from underneath
  vec2 ap = vec2(atan(d.x, -d.z), y);
  float edge = mix(0.032, 0.072, uOpen) - 0.025 * uOpen * smoothstep(-0.2, -0.6, ap.x);
  vec2 q = d.xz / max(y + 0.095, 0.035) * 1.95 + vec2(0.28, -0.18) * uTime * 0.22;
  float n = cloudF(q);
  float rag = textureLod(tN, vec2(ap.x * 0.6 + uTime * 0.0007, y * 0.9), 0.0).x;
  float cover = smoothstep(-0.02, 0.05, y - edge - (rag - 0.5) * mix(0.08, 0.16, uOpen));
  float dens = cover * smoothstep(0.26, 0.58, n) * (1.0 - blur * 0.45);
  vec2 L2 = normalize(sunD.xz);
  float nl = cloudF(q + L2 * 1.25);
  float lit = clamp((n - nl) * 5.2 + 0.36, 0.0, 1.0);
  float under = exp(-max(y - edge, 0.0) * mix(7.5, 5.2, uOpen));
  vec3 cloudDark = mix(uSkyZenith * 0.45, uSkyHigh * 0.64, uIsLight * 0.68 + 0.12);
  vec3 cloudBright = mix(uSkyHigh * 1.32 + uCloudGlow * 0.42, vec3(1.16, 1.18, 1.22), uIsLight * 0.80);
  vec3 cloudCol = mix(cloudDark, cloudBright, lit * 0.82 + 0.18 * n);
  cloudCol += uCloudGlow * (under * (0.34 + lit * lit * 1.55) * (0.35 + 0.65 * far) + pow(s, 5.5) * (1.0 - dens * 0.35) * 0.72);
  c = mix(c, cloudCol, dens * mix(0.94, 0.88, uIsLight));

  // Delicate high-altitude wind-streaked cirrus wisps
  vec2 qc = d.xz / max(y + 0.16, 0.06) * vec2(1.4, 3.2) + vec2(uTime * 0.05, 0.0);
  float cir = smoothstep(0.56, 0.82, textureLod(tN, qc * 0.06, 0.0).x * textureLod(tN, qc * 0.13 + 0.3, 0.0).x * 1.85);
  c = mix(c, mix(uSkyLow * 1.15, uCloudGlow * 1.1, 0.5), cir * smoothstep(0.04, 0.22, y) * (1.0 - blur) * 0.28);
  return max(c, 0.0);
}
`;

// Background Fullscreen Sky Pass (exact camera ray projection, depth=1.0)
const SKY_BG_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D tN;
uniform vec2 uRes;
uniform float uTime, uOpen, uIsLight, uFovScale;
uniform vec3 uCamFwd, uCamRight, uCamUp;
uniform vec3 uSkyLow, uSkyHigh, uSkyZenith, uSunCol, uSunDir, uCloudGlow;
${SKY_SHARED_GLSL}
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float aspect = uRes.x / max(1.0, uRes.y);
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * aspect * uFovScale) + uCamUp * (ndc.y * uFovScale));
  o = vec4(evalSky(rd, 0.0), 1.0);
}
`;

// 13-tap Downsample Bloom pass
const BLOOM_DOWN_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D tA;
uniform vec2 uPx;
uniform float uThr, uFirst;
vec3 s(vec2 d) {
  vec3 c = texture(tA, vUv + d * uPx).rgb;
  c = min(max(c, 0.0), vec3(40.0));
  if (uFirst > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    float k = max(0.0, l - uThr) / max(l, 1e-4);
    c *= k;
    c /= 1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 0.14;
  }
  return c;
}
void main() {
  vec3 c = s(vec2(0.0)) * 0.125;
  c += (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * 0.125;
  c += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,-2)) + s(vec2(0,2))) * 0.0625;
  c += (s(vec2(-2,-2)) + s(vec2(2,-2)) + s(vec2(-2,2)) + s(vec2(2,2))) * 0.03125;
  o = vec4(c, 1.0);
}
`;

const BLOOM_UP_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D tA, tB;
uniform vec2 uPx;
uniform float uR;
void main() {
  vec3 c = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    c += w * texture(tA, vUv + vec2(float(x), float(y)) * uPx).rgb;
  }
  o = vec4(texture(tB, vUv).rgb + (c / 16.0) * uR, 1.0);
}
`;

// Reference AgX Filmic Tonemapping + Halation + Subtle Optical CA + Film Grain
const COMPOSITE_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D tScene, tBloom;
uniform vec2 uRes;
uniform float uTime, uExposure, uBloom, uHalation, uVig, uGrain;

vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 agx(vec3 v) {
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
void main() {
  vec2 d = vUv - 0.5;
  // Subtle cinematic optical chromatic aberration near edges
  vec2 ca = d * dot(d, d) * 0.0035;
  vec3 c = vec3(
    texture(tScene, vUv - ca).r,
    texture(tScene, vUv).g,
    texture(tScene, vUv + ca).b
  );
  c = max(c, 0.0);
  vec3 b = max(texture(tBloom, vUv).rgb, 0.0);
  c += b * uBloom * vec3(1.0 + uHalation * 0.45, 1.0, 1.0 - uHalation * 0.35);
  c *= uExposure;
  c = agx(c);
  c = toSrgb(c);

  // Reference-inspired filmic contrast & richness
  c = (c - 0.5) * 1.12 + 0.5;
  c = mix(vec3(luma(c)), c, 1.16);
  c = c * vec3(1.01, 1.0, 0.99);
  c *= 1.0 - uVig * smoothstep(0.32, 1.12, length(d * vec2(uRes.x / max(1.0, uRes.y), 1.0) * 1.02));
  float n = hash13(vec3(gl_FragCoord.xy, fract(uTime * 5.7) * 89.0)) - 0.5;
  c += n * uGrain * (1.0 - abs(luma(c) - 0.5));
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

// The deployed classic bay shares the active stage's renderer and presentation pass.
export function createClassicBayWorld(gfx) {
  const renderer = gfx.r;
  const fsGeo = new THREE.BufferGeometry();
  fsGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  function createPass(fragmentShader, uniforms = {}) {
    const mat = new THREE.RawShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader,
      uniforms,
      glslVersion: THREE.GLSL3,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(fsGeo, mat);
    mesh.frustumCulled = false;
    const sc = new THREE.Scene();
    sc.add(mesh);
    return {
      u: uniforms,
      render(target) {
        renderer.setRenderTarget(target);
        renderer.render(sc, fsCam);
      },
      dispose() { mat.dispose(); },
    };
  }

  // 1. Pre-bake seamless periodic Worley foam & cloud noise texture tN once
  const rtNoise = gfx.target({ w: 256, h: 256, wrap: THREE.RepeatWrapping, mips: true, type: THREE.UnsignedByteType });
  const bakeNoise = createPass(BAKE_NOISE_FRAG);
  bakeNoise.render(rtNoise);
  bakeNoise.dispose();

  // 2. Live Gerstner Wave Spectra RenderTargets (tA, tB)
  const spectrum = new OceanSpectrum();
  const rtWaveA = gfx.target({ w: 160, h: 160, wrap: THREE.RepeatWrapping, mips: true });
  const rtWaveB = gfx.target({ w: 160, h: 160, wrap: THREE.RepeatWrapping, mips: true });
  const waveAPass = createPass(WAVE_A_FRAG, { uW: { value: spectrum.uA } });
  const waveBPass = createPass(WAVE_B_FRAG, { uW: { value: spectrum.uB } });

  // 3. HDR Main Scene RT (unified hardware Z-buffer!) + 4-level Bloom
  const BLOOM_LEVELS = 4;
  const rtScene = gfx.target({ depth: true });
  const rtDown = [];
  const rtUp = [];
  for (let i = 0; i < BLOOM_LEVELS; i++) {
    const scale = 1 / (2 << i);
    rtDown.push(gfx.target({ scale }));
    rtUp.push(gfx.target({ scale }));
  }

  // Shared world atmosphere uniforms referenced by sky, ocean, terrain, tree, grass, boat & particles
  const lanternY = terrainHeight(LANTERN_POS.x, LANTERN_POS.z) + 0.86;
  const sharedU = {
    tN: { value: rtNoise.texture },
    tA: { value: rtWaveA.texture },
    tB: { value: rtWaveB.texture },
    uTime: { value: 0 },
    uOpen: { value: 0.7 },
    uIsLight: { value: 0.0 },
    uWind: { value: 1.0 },
    uGustPhase: { value: 0.0 },
    uSkyLow: { value: new THREE.Vector3(0.4, 0.6, 0.8) },
    uSkyHigh: { value: new THREE.Vector3(0.1, 0.2, 0.35) },
    uSkyZenith: { value: new THREE.Vector3(0.03, 0.08, 0.16) },
    uSunCol: { value: new THREE.Vector3(1.5, 1.2, 0.9) },
    uSunDir: { value: new THREE.Vector3(0.35, 0.15, -0.92) },
    uWaterDeep: { value: new THREE.Vector3(0.01, 0.04, 0.07) },
    uWaterSSS: { value: new THREE.Vector3(0.06, 0.30, 0.38) },
    uCloudGlow: { value: new THREE.Vector3(0.6, 0.8, 1.0) },
    uFoliageA: { value: new THREE.Vector3(0.04, 0.14, 0.07) },
    uFoliageB: { value: new THREE.Vector3(0.16, 0.28, 0.12) },
    uGrassTip: { value: new THREE.Vector3(0.16, 0.26, 0.11) },
    uLanternPos: { value: new THREE.Vector3(LANTERN_POS.x, lanternY, LANTERN_POS.z) },
    uLanternI: { value: 0.6 },
    uSw0: { value: spectrum.uSw[0] },
    uSw1: { value: spectrum.uSw[1] },
    uSw2: { value: spectrum.uSw[2] },
    uBamp: { value: 0.9 },
    uFoam: { value: 0.78 },
    uWake: { value: 0.7 },
    uBoatInv: { value: new THREE.Matrix4() },
    uBoatPos: { value: new THREE.Vector3(-0.3, 0.1, -1.8) },
    uParticleCol: { value: new THREE.Vector3(1.0, 0.85, 0.75) },
  };

  const skyBgPass = createPass(SKY_BG_FRAG, {
    ...sharedU,
    uRes: { value: new THREE.Vector2(1, 1) },
    uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
    uCamRight: { value: new THREE.Vector3(1, 0, 0) },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    uFovScale: { value: Math.tan(THREE.MathUtils.degToRad(38) * 0.5) },
  });

  const bloomDownPass = createPass(BLOOM_DOWN_FRAG, {
    tA: { value: null },
    uPx: { value: new THREE.Vector2(1, 1) },
    uThr: { value: 0.85 },
    uFirst: { value: 1.0 },
  });
  const bloomUpPass = createPass(BLOOM_UP_FRAG, {
    tA: { value: null },
    tB: { value: null },
    uPx: { value: new THREE.Vector2(1, 1) },
    uR: { value: 0.88 },
  });
  const compositePass = createPass(COMPOSITE_FRAG, {
    tScene: { value: null },
    tBloom: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uExposure: { value: 1.06 },
    uBloom: { value: 0.2 },
    uHalation: { value: 0.16 },
    uVig: { value: 0.26 },
    uGrain: { value: 0.015 },
  });

  // ============================================================================
  // Unified 3D World Scene
  // ============================================================================
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, gfx.aspect, 0.12, 260);

  // Common atmospheric haze & warm lantern lighting helper for all 3D world shaders
  const WORLD_LIGHT_GLSL = `
    vec3 lanternLight(vec3 wp, vec3 N, vec3 alb) {
      if (uLanternI <= 0.01) return vec3(0.0);
      vec3 v = uLanternPos - wp;
      float r2 = dot(v, v);
      if (r2 > 95.0) return vec3(0.0);
      vec3 L = v / sqrt(r2);
      float diff = max(dot(N, L) * 0.72 + 0.28, 0.0);
      float att = (uLanternI * 4.2) / (r2 + 0.35);
      return vec3(1.0, 0.52, 0.18) * alb * diff * att;
    }
    vec3 applyBayHaze(vec3 col, vec3 wp) {
      float dist = length(wp - cameraPosition);
      float hz = 1.0 - exp(-max(dist - 12.0, 0.0) * 0.0145);
      vec3 rd = normalize(wp - cameraPosition);
      vec3 sunD = normalize(uSunDir);
      float sd = max(dot(rd, sunD), 0.0);
      vec3 hazeCol = mix(uSkyHigh * 0.9, uSkyLow, pow(sd, 2.2) * 0.72 + 0.28);
      return mix(col, hazeCol, clamp(hz * hz * 0.92, 0.0, 0.94));
    }
  `;

  // === 1. Real 3D Displaced Gerstner Ocean Surface Mesh (Unified Z-Buffer!) ===
  // Radial polar grid dense near boat & shore, smoothly expanding out to 190m horizon
  const oceanGeo = (() => {
    const rings = 110;
    const spokes = 112;
    const pos = [];
    const idx = [];
    for (let r = 0; r <= rings; r++) {
      const f = r / rings;
      const rad = 0.6 + Math.pow(f, 2.55) * 195.0;
      for (let s = 0; s <= spokes; s++) {
        const a = (s / spokes) * TAU;
        pos.push(Math.cos(a) * rad, 0.0, Math.sin(a) * rad - 8.0);
      }
    }
    const stride = spokes + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < spokes; s++) {
        const a = r * stride + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        // Counter-clockwise winding facing +Y so front-faces render the full ocean!
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  })();

  const oceanMat = new THREE.ShaderMaterial({
    uniforms: sharedU,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform sampler2D tA;
      uniform vec4 uSw0, uSw1, uSw2;
      varying vec3 vWorldPos;
      varying float vWaveH;
      float swell(vec2 p) {
        vec4 w = uSw0; float a = dot(w.xy, p) + w.w; float h = w.z * (cos(a) + 0.16 * cos(2.0 * a));
        w = uSw1; a = dot(w.xy, p) + w.w; h += w.z * (cos(a) + 0.16 * cos(2.0 * a));
        w = uSw2; a = dot(w.xy, p) + w.w; return h + w.z * (cos(a) + 0.16 * cos(2.0 * a));
      }
      void main() {
        vec3 p = position;
        float dist = length(p.xz - cameraPosition.xz);
        float dampFar = smoothstep(180.0, 28.0, dist);
        float h = (swell(p.xz) + textureLod(tA, p.xz / ${PATCH_A.toFixed(1)}, clamp(log2(1.0 + dist * 0.05), 0.0, 3.0)).x) * dampFar;
        p.y = h;
        vWaveH = h;
        vWorldPos = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tA, tB, tN;
      uniform float uTime, uOpen, uIsLight, uBamp, uFoam, uWake, uLanternI;
      uniform vec4 uSw0, uSw1, uSw2;
      uniform vec3 uSkyLow, uSkyHigh, uSkyZenith, uSunCol, uSunDir, uWaterDeep, uWaterSSS, uCloudGlow, uLanternPos;
      uniform mat4 uBoatInv;
      uniform vec3 uBoatPos;
      varying vec3 vWorldPos;
      varying float vWaveH;

      ${SKY_SHARED_GLSL}

      vec2 swellS(vec2 p) {
        vec4 w = uSw0; float a = dot(w.xy, p) + w.w; vec2 s = -w.xy * w.z * (sin(a) + 0.32 * sin(2.0 * a));
        w = uSw1; a = dot(w.xy, p) + w.w; s -= w.xy * w.z * (sin(a) + 0.32 * sin(2.0 * a));
        w = uSw2; a = dot(w.xy, p) + w.w; return s - w.xy * w.z * (sin(a) + 0.32 * sin(2.0 * a));
      }

      float approxLandH(vec2 xz) {
        vec2 d1 = (xz - vec2(6.35, -0.9)) * vec2(0.165, 0.185);
        float cape = 3.26 * exp(-dot(d1, d1) * 1.05);
        vec2 d2 = (xz - vec2(11.4, -5.6)) * vec2(0.12, 0.13);
        float ridge = 3.75 * exp(-dot(d2, d2));
        return cape + ridge - 2.34;
      }

      float foamTex(vec2 p, float k, float l) {
        float a = textureLod(tN, p * 0.31 + uTime * vec2(0.006, -0.004), l).y;
        float b = textureLod(tN, p * 0.83 - uTime * vec2(0.01, 0.006), l + 1.2).y;
        float c = textureLod(tN, p * 0.055, 0.0).x;
        return smoothstep(1.0 - k, 1.24 - k * 0.72, (a * 0.62 + b * 0.5) * (0.6 + 0.8 * c) + k * 0.16);
      }

      void main() {
        vec3 p = vWorldPos;
        vec3 toP = p - cameraPosition;
        float tW = length(toP);
        vec3 rd = toP / max(tW, 1e-4);
        vec3 V = -rd;
        vec3 sunD = normalize(uSunDir);

        // Multi-scale Gerstner normals + wind gusts
        float px = tW * 0.0014;
        float la = log2(max(px * 160.0 / ${PATCH_A.toFixed(1)}, 1e-3));
        float lb = log2(max(px * 160.0 / ${PATCH_B.toFixed(1)} * 2.0, 1e-3));
        vec4 a = textureLod(tA, p.xz / ${PATCH_A.toFixed(1)}, max(la, 0.0));
        vec4 b = textureLod(tB, p.xz / ${PATCH_B.toFixed(1)}, max(lb, 0.0));
        vec4 b2 = textureLod(tB, mat2(0.8, 0.6, -0.6, 0.8) * p.xz / ${(PATCH_B * 2.3).toFixed(1)} + uTime * 0.012, max(lb - 1.2, 0.0));
        float gust = mix(0.55, 1.4, smoothstep(0.32, 0.68, textureLod(tN, p.xz * 0.009 + uTime * 0.004, 1.0).x));
        vec2 slope = a.yz + (b.yz + b2.yz * 0.72) * uBamp * gust + swellS(p.xz);
        vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

        float rough = clamp(0.028 + 0.052 * log2(1.0 + tW * 0.24) * (0.5 + uBamp * 0.6), 0.028, 0.36);
        float nv = max(dot(N, V), 0.02);
        nv = mix(nv, max(nv, 0.12), clamp(tW / 180.0, 0.0, 1.0));
        float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0) * (1.0 - rough * 0.85);

        vec3 R = reflect(rd, N);
        R.y = abs(R.y) + 0.012;
        R = normalize(R);
        vec3 refl = evalSky(R, clamp(rough * 2.2, 0.0, 0.85));

        // Soft paper sailboat shimmer reflection on the ripples under the hull
        vec2 relB = p.xz - uBoatPos.xz;
        float boatReflMask = exp(-dot(relB * vec2(0.85, 0.55), relB * vec2(0.85, 0.55)) * 0.85) * smoothstep(-0.3, 1.8, relB.y + 0.4);
        refl = mix(refl, vec3(0.95, 0.93, 0.88) * (0.35 + 0.65 * max(uSunCol.x * 0.45, 0.35)), boatReflMask * 0.42);

        // Sparkling solar/lunar specular glitter path
        float sl = max(dot(R, sunD), 0.0);
        float pw = mix(1900.0, 72.0, smoothstep(0.028, 0.36, rough));
        refl += uSunCol * (pw * 0.0115) * pow(sl, pw) * mix(0.9, 1.55, uOpen);

        // Warm coastal lantern reflection dancing across near-shore ripples!
        if (uLanternI > 0.01) {
          vec3 toL = uLanternPos - p;
          float dL2 = dot(toL, toL);
          if (dL2 < 120.0) {
            vec3 ld = normalize(toL);
            float lSpec = pow(max(dot(R, ld), 0.0), 42.0);
            refl += vec3(1.0, 0.50, 0.16) * (lSpec * 8.5 + 0.45) * uLanternI / (dL2 + 0.6);
          }
        }

        // Shallow turquoise water tint near shore + glowing SSS through wave crests
        float landH = approxLandH(p.xz);
        float shallow = smoothstep(-0.85, 0.05, landH);
        float crest = smoothstep(-0.08, 0.55, vWaveH);
        vec3 hs = normalize(vec3(sunD.x, 0.0, sunD.z));
        float sss = pow(max(dot(rd, hs), 0.0), 2.8) * (0.25 + crest) * pow(max(1.0 - F, 0.0), 1.85);
        vec3 body = mix(uWaterDeep, uWaterSSS * 0.62, shallow * 0.72) + uWaterSSS * (sss * 1.45 + crest * 0.28);

        vec3 col = mix(body, refl, F);

        // Whitecaps + shoreline surf lace + sailboat hull collar & V-shaped sailing wake!
        float waveFoam = smoothstep(uFoam, uFoam - 0.26, a.w);
        float shoreWave = 0.5 + 0.5 * sin(landH * 14.0 - uTime * 2.2);
        float shoreFoam = smoothstep(-0.28, 0.02, landH) * (0.42 + 0.58 * shoreWave);

        vec3 bl = (uBoatInv * vec4(p, 1.0)).xyz;
        float hullD = (abs(bl.x) / 0.94 + abs(bl.z) / 0.38 - 1.0) * 0.42;
        float hullFoam = hullD < 1.6 ? exp(-max(hullD, 0.0) * 3.8) * (0.6 + 0.55 * uWake) : 0.0;

        float lx = -bl.x - 0.52;
        float wake = 0.0;
        if (lx > -0.2 && lx < 16.0 && abs(bl.z) < 5.0 && uWake > 0.02) {
          float halfW = 0.25 + 0.25 * max(lx, 0.0);
          float arm = smoothstep(0.34, 0.04, abs(abs(bl.z) - halfW));
          float wash = exp(-abs(bl.z) * 2.0) * 0.45;
          wake = (arm + wash) * smoothstep(-0.2, 0.5, lx) * exp(-max(lx, 0.0) * 0.22) * uWake;
        }

        float lace = textureLod(tN, p.xz * 0.024 + uTime * 0.003, 1.0).x;
        float kFoam = clamp(waveFoam * 0.85 + shoreFoam * 0.95 + hullFoam + wake * 0.78 + smoothstep(0.62, 0.82, lace) * 0.14 * uWake, 0.0, 1.0);
        float ft = kFoam > 0.01 ? foamTex(p.xz * 2.35, kFoam, clamp(log2(tW * 0.0014 * 768.0), 0.0, 5.0)) * smoothstep(0.0, 0.22, kFoam) : 0.0;
        ft *= mix(1.0, 0.5, smoothstep(26.0, 140.0, tW));
        vec3 foamLit = uSunCol * (0.18 + 0.52 * max(dot(N, sunD), 0.0)) + mix(vec3(0.28, 0.36, 0.44), vec3(0.65, 0.70, 0.76), uIsLight);
        col = mix(col, foamLit * 0.86, ft * 0.9);

        // Seamless horizon haze blend
        float hz = 1.0 - exp(-max(tW - 18.0, 0.0) * 0.011);
        vec3 hc = evalSky(normalize(vec3(rd.x, 0.018, rd.z)), 0.72);
        col = mix(col, hc, clamp(hz * hz * 0.96, 0.0, 0.98));
        gl_FragColor = vec4(min(max(col, 0.0), vec3(40.0)), 1.0);
      }
    `,
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.frustumCulled = false;
  scene.add(oceanMesh);

  // === 2. Sculpted Coastal Headland & Distant Bay Islands ===
  const landGeo = new THREE.PlaneGeometry(115, 115, 130, 130);
  landGeo.rotateX(-Math.PI / 2);
  landGeo.translate(0, 0, -24);
  {
    const pos = landGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
    }
    landGeo.computeVertexNormals();
  }
  const landMat = new THREE.ShaderMaterial({
    uniforms: sharedU,
    vertexShader: `
      varying vec3 vW, vN;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tN;
      uniform vec3 uSunDir, uSunCol, uSkyLow, uSkyHigh, uFoliageA, uGrassTip, uLanternPos;
      uniform float uLanternI;
      varying vec3 vW, vN;
      ${WORLD_LIGHT_GLSL}
      void main() {
        vec3 N = normalize(vN);
        float n1 = texture2D(tN, vW.xz * 0.08).x;
        float n2 = texture2D(tN, vW.xz * 0.35).z;
        float slope = 1.0 - clamp(N.y, 0.0, 1.0);
        // Meadow moss -> coastal sandstone rock -> wet tidal sand along shoreline
        vec3 meadow = mix(uFoliageA * 0.85, uGrassTip * 0.92, n1 * 0.65 + n2 * 0.35);
        vec3 rock = mix(vec3(0.16, 0.15, 0.14), vec3(0.32, 0.29, 0.25), n1 * 0.6 + n2 * 0.4);
        vec3 alb = mix(meadow, rock, smoothstep(0.24, 0.48, slope + (n2 - 0.5) * 0.15));
        vec3 sand = vec3(0.46, 0.39, 0.29) * (0.82 + 0.35 * n2);
        float shore = vW.y + (n2 - 0.5) * 0.14;
        alb = mix(sand, alb, smoothstep(0.14, 0.42, shore));
        // Wet darkened sand near waterline
        alb = mix(alb * 0.52, alb, smoothstep(-0.02, 0.18, shore));

        vec3 L = normalize(uSunDir);
        float ndl = max(dot(N, L), 0.0);
        vec3 amb = mix(uSkyHigh * 0.38, uSkyLow * 0.62, N.y * 0.5 + 0.5);
        vec3 col = alb * (uSunCol * ndl * 0.78 + amb * 0.72) + lanternLight(vW, N, alb);
        gl_FragColor = vec4(applyBayHaze(col, vW), 1.0);
      }
    `,
  });
  const landMesh = new THREE.Mesh(landGeo, landMat);
  scene.add(landMesh);

  // === 3. 12,000 Wind-Bent 3D Grass Blades & Wildflowers (Reacting to AC Wind & Swing!) ===
  const grassCount = 12000;
  {
    const bladeGeo = new THREE.InstancedBufferGeometry();
    bladeGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.34, 0.48, 0, 0.34, 0.48, 0, 0, 1.0, 0], 3)
    );
    bladeGeo.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);

    const rnd = mulberry32(99);
    const iP = new Float32Array(grassCount * 4);
    const iA = new Float32Array(grassCount * 4);
    let placed = 0;
    for (let tries = 0; tries < grassCount * 6 && placed < grassCount; tries++) {
      const ang = rnd() * TAU;
      const rad = Math.sqrt(rnd()) * 8.2;
      const gx = 6.2 + Math.cos(ang) * rad;
      const gz = -1.0 + Math.sin(ang) * rad * 0.88;
      const gy = terrainHeight(gx, gz);
      if (gy < 0.16) continue;
      if (Math.hypot(gx - LANTERN_POS.x, gz - LANTERN_POS.z) < 0.28) continue;
      const h = (0.24 + 0.34 * Math.pow(rnd(), 1.2)) * clamp((gy - 0.10) * 1.4, 0.65, 1.25);
      const flower = rnd() < 0.085 ? 1 + Math.floor(rnd() * 3) : 0;
      iP.set([gx, gy - 0.02, gz, h], placed * 4);
      iA.set([rnd() * TAU, rnd(), flower, 0.042 + 0.036 * rnd()], placed * 4);
      placed++;
    }
    bladeGeo.setAttribute("iP", new THREE.InstancedBufferAttribute(iP, 4));
    bladeGeo.setAttribute("iA", new THREE.InstancedBufferAttribute(iA, 4));
    bladeGeo.instanceCount = placed;

    const grassMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 iP, iA;
        uniform float uTime, uWind, uGustPhase;
        varying vec3 vW;
        varying vec3 vK;
        void main() {
          float c = cos(iA.x), s = sin(iA.x);
          float y = position.y;
          float gustWave = sin(uTime * (1.25 + uWind * 0.7) + iP.x * 0.65 + iP.z * 0.45 + uGustPhase) * 0.5 + 0.5;
          float flutter = sin(uTime * (2.8 + uWind * 1.6) + iP.x * 4.5 + iA.y * 12.0) * 0.22;
          float h = iP.w * (iA.z > 0.5 ? 1.15 : 1.0);
          float bendAmt = (0.18 + 0.52 * gustWave * uWind + flutter * uWind) * y * y * h;
          vec2 windDir = normalize(vec2(-0.92, -0.35));
          float w = iA.w * (iA.z > 0.5 && y > 0.45 ? 2.8 : 1.0);
          vec3 p = vec3(position.x * w * c, y * h, position.x * w * s);
          p.xz += windDir * bendAmt + vec2(c, s) * 0.14 * y * y * h;
          p.y -= bendAmt * bendAmt * 0.45;
          vW = iP.xyz + p;
          vK = vec3(y, iA.z, gustWave);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir, uSunCol, uSkyLow, uSkyHigh, uFoliageA, uGrassTip, uLanternPos;
        uniform float uLanternI;
        varying vec3 vW, vK;
        ${WORLD_LIGHT_GLSL}
        void main() {
          float h = vK.x;
          vec3 alb = mix(uFoliageA * 0.55, uGrassTip * 1.18, h);
          alb *= 0.84 + 0.36 * vK.z * h;
          // Delicate coastal wildflowers (buttercup gold, daisy white, coral poppy)
          if (vK.y > 0.5 && h > 0.72) {
            alb = vK.y < 1.5 ? vec3(0.95, 0.78, 0.24) : vK.y < 2.5 ? vec3(0.96, 0.94, 0.88) : vec3(0.90, 0.36, 0.26);
          }
          vec3 V = normalize(cameraPosition - vW);
          vec3 L = normalize(uSunDir);
          float trans = pow(clamp(dot(-V, L) * 0.5 + 0.5, 0.0, 1.0), 3.5);
          vec3 col = alb * (uSunCol * (0.28 + 0.55 * h) + uSkyLow * (0.35 + 0.45 * h));
          col += alb * vec3(1.15, 1.05, 0.45) * uSunCol * trans * 0.52 * h;
          col += lanternLight(vW, vec3(0.0, 1.0, 0.0), alb) * (0.65 + 0.65 * h);
          gl_FragColor = vec4(applyBayHaze(col, vW), 1.0);
        }
      `,
    });
    const grassMesh = new THREE.Mesh(bladeGeo, grassMat);
    grassMesh.frustumCulled = false;
    scene.add(grassMesh);
  }

  // === 4. Sculpted Hero 3D Tree (Trunk + 1,400 Backlit Swaying Leaves) ===
  const treeY = terrainHeight(TREE_POS.x, TREE_POS.z);
  const treeOrigin = new THREE.Vector3(TREE_POS.x, treeY, TREE_POS.z);
  {
    const { woodGeo, leaves } = createHeroTreeData();
    const woodMat = new THREE.ShaderMaterial({
      uniforms: { ...sharedU, uTreePos: { value: treeOrigin } },
      vertexShader: `
        uniform vec3 uTreePos;
        uniform float uTime, uWind;
        varying vec3 vW, vN;
        void main() {
          vec3 p = position;
          float sw = (0.04 + 0.05 * sin(uTime * 1.4 + p.y)) * uWind * p.y * p.y * 0.04;
          p.xz += vec2(-0.92, -0.35) * sw;
          vW = uTreePos + p;
          vN = normalize(normal);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir, uSunCol, uSkyLow, uSkyHigh, uLanternPos;
        uniform float uLanternI;
        varying vec3 vW, vN;
        ${WORLD_LIGHT_GLSL}
        void main() {
          vec3 N = normalize(vN);
          vec3 alb = vec3(0.14, 0.10, 0.072);
          float ndl = max(dot(N, normalize(uSunDir)) * 0.75 + 0.25, 0.0);
          vec3 col = alb * (uSunCol * ndl * 0.72 + uSkyLow * 0.45) + lanternLight(vW, N, alb);
          gl_FragColor = vec4(applyBayHaze(col, vW), 1.0);
        }
      `,
    });
    const woodMesh = new THREE.Mesh(woodGeo, woodMat);
    woodMesh.frustumCulled = false;
    scene.add(woodMesh);

    // 1,400 backlit diamond leaves swaying with AC wind speed!
    const leafCount = leaves.length / 4;
    const leafGeo = new THREE.InstancedBufferGeometry();
    leafGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-0.5, 0, 0, -0.1, 0.42, 0.1, -0.1, -0.42, 0.1, 0.5, 0, 0], 3)
    );
    leafGeo.setIndex([0, 2, 1, 1, 2, 3]);
    leafGeo.setAttribute("iP", new THREE.InstancedBufferAttribute(new Float32Array(leaves), 4));
    const rnd = mulberry32(73);
    const leafRand = new Float32Array(leafCount * 4);
    for (let i = 0; i < leafCount * 4; i++) leafRand[i] = rnd();
    leafGeo.setAttribute("iA", new THREE.InstancedBufferAttribute(leafRand, 4));
    leafGeo.instanceCount = leafCount;

    const leafMat = new THREE.ShaderMaterial({
      uniforms: { ...sharedU, uTreePos: { value: treeOrigin } },
      side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 iP, iA;
        uniform vec3 uTreePos;
        uniform float uTime, uWind, uGustPhase;
        varying vec3 vW, vN;
        varying vec3 vMeta;
        void main() {
          vec3 b = iP.xyz;
          float g = sin(uTime * (1.1 + uWind * 0.65) + b.x * 0.9 + uGustPhase) * 0.5 + 0.5;
          float sw = (0.04 + 0.075 * g) * uWind * b.y * b.y * 0.05;
          vec3 p = b + vec3(-0.92, 0.0, -0.35) * sw;
          float flut = uWind * (0.45 + 0.95 * g);
          p += vec3(sin(uTime * 2.5 + iA.x * 30.0), sin(uTime * 3.1 + iA.y * 30.0), sin(uTime * 2.1 + iA.z * 30.0)) * 0.022 * flut;
          float a = iA.x * 6.283 + 0.55 * flut * sin(uTime * 4.8 + iA.w * 40.0);
          float e = (iA.y - 0.5) * 2.0 + 0.4 * flut * sin(uTime * 5.6 + iA.x * 45.0);
          vec3 rx = vec3(cos(a) * cos(e), sin(e), sin(a) * cos(e));
          vec3 ry = normalize(cross(rx, vec3(iA.z - 0.5, 1.0, iA.w - 0.5)));
          vec3 rn = cross(rx, ry);
          float sz = 0.18 + 0.12 * iA.z;
          vW = uTreePos + p + (rx * position.x + ry * position.y + rn * position.z) * sz;
          vec3 crownCenter = vec3(-0.52, 2.18, 0.0);
          vN = normalize(mix(rn, normalize(b - crownCenter), 0.65));
          vMeta = vec3(iA.x, iP.w, iA.w);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir, uSunCol, uSkyLow, uSkyHigh, uFoliageA, uFoliageB, uLanternPos;
        uniform float uLanternI;
        varying vec3 vW, vN, vMeta;
        ${WORLD_LIGHT_GLSL}
        void main() {
          vec3 N = normalize(vN);
          vec3 L = normalize(uSunDir);
          vec3 V = normalize(cameraPosition - vW);
          vec3 alb = mix(uFoliageA, uFoliageB, vMeta.x * 0.65 + vMeta.y * 0.35);
          float shellAO = mix(0.38, 1.0, smoothstep(0.2, 0.95, vMeta.y));
          float nl = dot(N, L);
          float diff = max(nl * 0.72 + 0.28, 0.0);
          // Translucent sunlit leaf glow!
          float sss = (max(-nl, 0.0) * 0.65 + pow(clamp(dot(-V, L) * 0.5 + 0.5, 0.0, 1.0), 4.0) * 0.48) * shellAO;
          vec3 col = alb * (uSunCol * diff * 0.85 + uSkyLow * 0.55 * shellAO) + alb * uSunCol * sss * 1.1;
          col += lanternLight(vW, N, alb);
          gl_FragColor = vec4(applyBayHaze(col, vW), 1.0);
        }
      `,
    });
    const leafMesh = new THREE.Mesh(leafGeo, leafMat);
    leafMesh.frustumCulled = false;
    scene.add(leafMesh);
  }

  // === 5. Warm Coastal Lantern (Lit Bronze Frame + Translucent Glass + Volumetric Halo) ===
  {
    const baseH = terrainHeight(LANTERN_POS.x, LANTERN_POS.z);
    const lanternGroup = new THREE.Group();
    lanternGroup.position.set(LANTERN_POS.x, baseH, LANTERN_POS.z);
    scene.add(lanternGroup);

    // Shaded aged-bronze iron material so lantern reads crisply in both bright day & warm night
    const ironMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      vertexShader: `
        varying vec3 vW, vN;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir, uSunCol, uSkyLow, uSkyHigh;
        uniform float uLanternI;
        varying vec3 vW, vN;
        void main() {
          vec3 N = normalize(vN);
          vec3 V = normalize(cameraPosition - vW);
          vec3 L = normalize(uSunDir);
          vec3 base = vec3(0.16, 0.15, 0.14);
          float ndl = max(dot(N, L) * 0.75 + 0.25, 0.0);
          float spec = pow(max(dot(reflect(-V, N), L), 0.0), 22.0) * 0.45;
          float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.35;
          vec3 col = base * (uSunCol * ndl * 0.85 + uSkyLow * 0.65 + uSkyHigh * 0.35) + (uSunCol * spec + uSkyLow * rim) * 0.5;
          col += vec3(0.85, 0.42, 0.14) * uLanternI * 0.22;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.095, 0.12, 10), ironMat);
    plinth.position.y = 0.05;
    lanternGroup.add(plinth);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.036, 0.72, 10), ironMat);
    post.position.y = 0.42;
    lanternGroup.add(post);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.085, 0.045, 10), ironMat);
    collar.position.y = 0.74;
    lanternGroup.add(collar);

    // 4 delicate cage struts around glass housing
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI * 0.25;
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.24, 6), ironMat);
      strut.position.set(Math.cos(a) * 0.095, 0.86, Math.sin(a) * 0.095);
      lanternGroup.add(strut);
    }

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.165, 0.11, 10), ironMat);
    cap.position.y = 1.02;
    lanternGroup.add(cap);

    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), ironMat);
    finial.position.y = 1.09;
    lanternGroup.add(finial);

    // Translucent glass pane (visible even in bright daylight with soft sky glint, glows warmly at dusk/heat)
    const glassMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec3 vN, vV;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uLanternI, uTime;
        uniform vec3 uSkyLow;
        varying vec3 vN, vV;
        void main() {
          float flick = 0.93 + 0.07 * sin(uTime * 8.6) + 0.03 * sin(uTime * 15.7);
          float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.8);
          vec3 dayGlass = uSkyLow * (0.45 + 0.55 * fres) + vec3(0.18, 0.22, 0.25);
          vec3 warmGlow = vec3(3.1, 1.48, 0.46) * uLanternI * flick * (0.55 + 0.45 * fres);
          gl_FragColor = vec4(dayGlass * 0.42 + warmGlow, clamp(0.42 + uLanternI * 0.56, 0.38, 0.96));
        }
      `,
    });
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.078, 0.22, 14), glassMat);
    glass.position.y = 0.86;
    lanternGroup.add(glass);

    // Soft billboard volumetric warm halo around lantern
    const haloMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          vec3 center = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 wp = center + (right * position.x + up * position.y) * 1.65;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uLanternI, uTime;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float flick = 0.93 + 0.07 * sin(uTime * 7.5);
          float core = exp(-r * r * 16.0) * 1.45 + exp(-r * r * 3.4) * 0.36;
          gl_FragColor = vec4(vec3(1.35, 0.64, 0.20) * core * uLanternI * flick, core * uLanternI);
        }
      `,
    });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), haloMat);
    halo.position.y = 0.86;
    lanternGroup.add(halo);
  }

  // === 6. Hero 14-Face 3D Origami Sailboat (True Waterline Wetness + Sunlit Folds!) ===
  const boatMat = new THREE.ShaderMaterial({
    uniforms: sharedU,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec3 aBary;
      attribute vec2 aKind;
      uniform float uTime, uWind;
      varying vec3 vNormal, vWorldPos, vBary, vLocal;
      varying float vPart;
      void main() {
        vec3 p = position;
        if (aKind.x > 0.5 && aKind.x < 1.5) {
          float up = smoothstep(0.18, 1.02, p.y);
          float flutter = (sin(uTime * (2.6 + uWind * 1.5) + p.x * 2.4) * 0.032 + sin(uTime * 5.8 + p.y * 6.5) * 0.012) * (0.4 + 0.6 * uWind);
          p.z += up * up * (flutter + 0.052 * uWind);
          p.x -= up * up * 0.032 * uWind;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vBary = aBary;
        vLocal = position;
        vPart = aKind.x;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tN;
      uniform vec3 uSunDir, uSunCol, uSkyLow, uSkyHigh, uLanternPos;
      uniform float uOpen, uLanternI;
      varying vec3 vNormal, vWorldPos, vBary, vLocal;
      varying float vPart;
      ${WORLD_LIGHT_GLSL}
      void main() {
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Archival cotton paper fibre + sharp crease highlight (reference craft!)
        float fib = texture2D(tN, vLocal.xy * 2.4).z * 0.5 + texture2D(tN, vLocal.xz * 7.0).z * 0.5;
        vec3 paper = vec3(0.94, 0.925, 0.895) * (0.95 + 0.08 * fib);

        float edge = min(vBary.x, min(vBary.y, vBary.z));
        float creaseAO = 1.0 - smoothstep(0.0, 0.035, edge);
        paper *= 1.0 - 0.11 * creaseAO;

        // Waterline wet paper darkening along lower hull!
        float wet = smoothstep(0.16, -0.06, vWorldPos.y + (fib - 0.5) * 0.08);
        paper = mix(paper, paper * vec3(0.56, 0.62, 0.66), wet * 0.72);

        // Direct sunlight + warm backlit translucent paper sail scattering
        float nl = dot(N, L);
        float trans = mix(0.32, 0.56, vPart > 0.5 ? 1.0 : 0.2);
        vec3 direct = uSunCol * (max(nl, 0.0) * 0.84 + max(-nl, 0.0) * trans * mix(vec3(0.84, 0.88, 0.90), vec3(1.08, 0.86, 0.62), uOpen));
        float cav = vPart > 0.5 && vPart < 1.5 ? smoothstep(-0.05, 0.42, vLocal.y) : mix(0.65, 1.0, smoothstep(-0.3, 0.25, vLocal.y));
        vec3 amb = mix(uSkyHigh * 0.42, uSkyLow * 0.72 + vec3(0.1), N.y * 0.5 + 0.5) * cav;
        vec3 col = paper * (direct + amb) + lanternLight(vWorldPos, N, paper);

        // Wet hull specular sheen + fold rim glint
        float wetSpec = wet * pow(max(dot(reflect(-V, N), normalize(L + vec3(0.0, 0.6, 0.0))), 0.0), 14.0) * 0.28;
        col += uSunCol * wetSpec;
        gl_FragColor = vec4(applyBayHaze(col, vWorldPos), 1.0);
      }
    `,
  });
  const boatMesh = new THREE.Mesh(createOrigamiBoatGeometry(7), boatMat);
  boatMesh.scale.setScalar(1.05);
  scene.add(boatMesh);

  // === 7. Bow Spray & Mist Particles Splashing Off the Origami Boat ===
  const sprayCount = 260;
  const sprayUniforms = {
    ...sharedU,
    uOrigin: { value: new THREE.Vector3() },
    uSprayPow: { value: 0.8 },
  };
  {
    const sGeo = new THREE.InstancedBufferGeometry();
    sGeo.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    sGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const rnd = mulberry32(31);
    const aA = new Float32Array(sprayCount * 4);
    for (let i = 0; i < sprayCount * 4; i++) aA[i] = rnd();
    sGeo.setAttribute("aA", new THREE.InstancedBufferAttribute(aA, 4));
    sGeo.instanceCount = sprayCount;

    const sMat = new THREE.ShaderMaterial({
      uniforms: sprayUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute vec4 aA;
        uniform float uTime, uSprayPow;
        uniform vec3 uOrigin;
        varying vec2 vQ;
        varying float vA;
        void main() {
          float T = 0.85 + aA.x * 0.75;
          float tau = mod(uTime * (0.9 + 0.5 * uSprayPow) + aA.w * T, T);
          float f = tau / T;
          float ang = (aA.y - 0.5) * 1.7 + 2.35;
          vec3 vel = vec3(cos(ang) * (0.45 + aA.z * 0.72), 0.55 + aA.z * 0.78, sin(ang) * (0.45 + aA.z * 0.62)) * uSprayPow;
          vec3 p = uOrigin + vec3(0.0, -0.06, 0.0) + vel * tau + vec3(0.0, -2.8 * tau * tau, 0.0);
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float r = (0.008 + 0.017 * aA.z) * (1.0 + f * 0.9);
          vec3 wp = p + (right * position.x + up * position.y) * r;
          vQ = position.xy * 2.0;
          vA = smoothstep(0.0, 0.14, f) * smoothstep(1.0, 0.30, f) * smoothstep(-0.08, 0.04, p.y) * clamp(uSprayPow, 0.0, 1.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunCol, uSkyLow;
        varying vec2 vQ;
        varying float vA;
        void main() {
          float r = length(vQ);
          if (r > 1.0) discard;
          float a = pow(1.0 - r, 2.2) * vA * 0.52;
          vec3 c = mix(uSkyLow * 0.9 + vec3(0.35), uSunCol * 0.85 + vec3(0.4), 0.5);
          gl_FragColor = vec4(c, a);
        }
      `,
    });
    const sprayMesh = new THREE.Mesh(sGeo, sMat);
    sprayMesh.frustumCulled = false;
    scene.add(sprayMesh);
  }

  // === 8. Distant Fleet of Tiny Sailboats Drifting Across the Bay ===
  {
    const miniGeo = new THREE.InstancedBufferGeometry();
    miniGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([
        // Hull
        -0.45, 0.08, 0, 0.45, 0.08, 0, 0, -0.06, 0.14,
        -0.45, 0.08, 0, 0, -0.06, -0.14, 0.45, 0.08, 0,
        // Tall sunlit sail
        -0.02, 0.1, 0, -0.34, 0.16, 0.04, 0.04, 1.08, 0,
        0.04, 0.1, 0, 0.36, 0.14, 0.03, 0.06, 0.86, 0,
      ], 3)
    );
    const fleetCount = 10;
    const rnd = mulberry32(88);
    const iF = new Float32Array(fleetCount * 4);
    for (let i = 0; i < fleetCount; i++) {
      const fx = -24 + rnd() * 38;
      const fz = -16 - rnd() * 32;
      iF.set([fx, fz, 0.45 + rnd() * 0.55, rnd() * TAU], i * 4);
    }
    miniGeo.setAttribute("iF", new THREE.InstancedBufferAttribute(iF, 4));
    miniGeo.instanceCount = fleetCount;

    const fleetMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 iF;
        uniform float uTime, uWind;
        varying vec3 vW;
        varying float vTint;
        void main() {
          float ang = iF.w + uTime * 0.028 * (0.4 + 0.6 * uWind);
          vec2 pos = iF.xy + vec2(cos(ang), sin(ang)) * 3.8;
          vec2 dir = normalize(vec2(-sin(ang), cos(ang)));
          float heel = 0.14 * uWind + 0.05 * sin(uTime * 1.4 + iF.w);
          vec3 q = position * iF.z;
          float c = cos(heel), s = sin(heel);
          q = vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c);
          vW = vec3(pos.x + q.x * dir.x - q.z * dir.y, 0.02 + 0.04 * sin(uTime * 1.6 + iF.w) + q.y, pos.y + q.x * dir.y + q.z * dir.x);
          vTint = fract(iF.w * 3.7);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunCol, uSkyLow, uSkyHigh, uSunDir, uLanternPos;
        uniform float uLanternI;
        varying vec3 vW;
        varying float vTint;
        ${WORLD_LIGHT_GLSL}
        void main() {
          vec3 sail = vTint < 0.65 ? vec3(0.95, 0.93, 0.88) : vTint < 0.84 ? vec3(0.92, 0.62, 0.24) : vec3(0.84, 0.34, 0.24);
          vec3 col = sail * (uSunCol * 0.62 + uSkyLow * 0.58);
          gl_FragColor = vec4(applyBayHaze(col, vW), 1.0);
        }
      `,
    });
    const fleetMesh = new THREE.Mesh(miniGeo, fleetMat);
    fleetMesh.frustumCulled = false;
    scene.add(fleetMesh);
  }

  // === 9. Three Gliding Paper Airplanes Riding the Bay Breeze (Reference Futures Craft!) ===
  {
    const planeGeo = new THREE.InstancedBufferGeometry();
    planeGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([
        0.72, 0, 0, -0.5, 0.06, 0.48, -0.5, 0, 0.05,
        0.72, 0, 0, -0.5, 0, -0.05, -0.5, 0.06, -0.48,
        0.72, 0, 0, -0.5, 0, 0.05, -0.48, -0.2, 0,
        0.72, 0, 0, -0.48, -0.2, 0, -0.5, 0, -0.05,
      ], 3)
    );
    const specs = [
      [1.4, 3.2, -5.2, 4.4, 2.6, 0.26, 0.4, 0.82],
      [-1.8, 4.3, -11.5, 6.8, 3.8, -0.18, 2.5, 0.96],
      [2.8, 4.8, -14.5, 5.8, 3.4, 0.21, 4.7, 0.92],
    ];
    const iA = new Float32Array(specs.length * 4);
    const iB = new Float32Array(specs.length * 4);
    specs.forEach((sp, i) => {
      iA.set(sp.slice(0, 4), i * 4);
      iB.set(sp.slice(4, 8), i * 4);
    });
    planeGeo.setAttribute("iA", new THREE.InstancedBufferAttribute(iA, 4));
    planeGeo.setAttribute("iB", new THREE.InstancedBufferAttribute(iB, 4));
    planeGeo.instanceCount = specs.length;

    const planeMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 iA, iB;
        uniform float uTime, uWind;
        varying vec3 vW;
        void main() {
          float t = uTime * iB.y * (0.75 + 0.55 * uWind) + iB.z;
          vec3 p = iA.xyz + vec3(cos(t) * iA.w, sin(t * 2.1) * 0.35 + 0.2 * sin(uTime * 0.6 + iB.z), sin(t) * iB.x);
          vec3 f = normalize(vec3(-sin(t) * iA.w, cos(t * 2.1) * 0.25, cos(t) * iB.x) * sign(iB.y));
          vec3 inw = normalize(vec3(-cos(t), 0.0, -sin(t)));
          vec3 up = normalize(vec3(0.0, 1.0, 0.0) + inw * 0.48);
          vec3 rt = normalize(cross(f, up));
          up = cross(rt, f);
          vec3 q = position * iB.w;
          vW = p + f * q.x + up * q.y + rt * q.z;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunCol, uSkyLow, uSkyHigh, uSunDir, uLanternPos;
        uniform float uLanternI;
        varying vec3 vW;
        ${WORLD_LIGHT_GLSL}
        void main() {
          vec3 col = vec3(0.96, 0.95, 0.92) * (uSunCol * 0.72 + uSkyLow * 0.62);
          gl_FragColor = vec4(applyBayHaze(col, vW), 1.0);
        }
      `,
    });
    const planeMesh = new THREE.Mesh(planeGeo, planeMat);
    planeMesh.frustumCulled = false;
    scene.add(planeMesh);
  }

  // === 10. 32 Flapping Seabirds Circling Over the Ocean Horizon ===
  {
    const birdCount = 32;
    const birdGeo = new THREE.InstancedBufferGeometry();
    birdGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([
        0, 0, 0.24, 0, 0, -0.26, 0.95, 0, -0.06,
        0, 0, 0.24, -0.95, 0, -0.06, 0, 0, -0.26,
      ], 3)
    );
    const rnd = mulberry32(44);
    const aB = new Float32Array(birdCount * 4);
    for (let i = 0; i < birdCount * 4; i++) aB[i] = rnd();
    birdGeo.setAttribute("aB", new THREE.InstancedBufferAttribute(aB, 4));
    birdGeo.instanceCount = birdCount;

    const birdMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 aB;
        uniform float uTime, uWind;
        varying float vFade;
        void main() {
          float flk = step(0.5, aB.w);
          float t = uTime * (0.14 + 0.04 * flk) * (0.7 + 0.35 * uWind) + flk * 2.5;
          vec3 center = flk < 0.5
            ? vec3(-3.0 + sin(t) * 14.0, 4.6 + sin(t * 1.6) * 0.8, -18.0 + cos(t) * 9.0)
            : vec3(6.0 + sin(t * 0.8) * 11.0, 6.2 + sin(t * 1.3) * 1.0, -28.0 + cos(t * 0.8) * 11.0);
          vec3 vel = normalize(vec3(cos(t), 0.06 * sin(t * 2.0), -sin(t)));
          vec3 off = (aB.xyz - 0.5) * vec3(7.5, 2.1, 5.5);
          vec3 rt = normalize(cross(vel, vec3(0.0, 1.0, 0.0)));
          vec3 up = cross(rt, vel);
          float flap = sin(uTime * (6.8 + 2.8 * aB.y) + aB.x * 30.0) * (0.4 + 0.6 * smoothstep(-0.2, 0.6, sin(uTime * 0.8 + aB.z * 12.0)));
          float s = 0.24 + 0.14 * aB.y;
          vec3 q = position * s;
          q.y += abs(position.x) * flap * s * 0.85;
          vec3 wp = center + off + rt * q.x + up * q.y + vel * q.z;
          vFade = 0.82;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSkyZenith, uSunCol;
        varying float vFade;
        void main() {
          vec3 col = uSkyZenith * 0.4 + vec3(0.03, 0.04, 0.06) + uSunCol * 0.04;
          gl_FragColor = vec4(col, vFade);
        }
      `,
    });
    const birdMesh = new THREE.Mesh(birdGeo, birdMat);
    birdMesh.frustumCulled = false;
    scene.add(birdMesh);
  }

  // === 11. 160 Mode-Reactive Atmospheric Motes (Petals / Ice Crystals / Golden Embers / Fireflies) ===
  {
    const moteCount = 160;
    const mGeo = new THREE.InstancedBufferGeometry();
    mGeo.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    mGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const rnd = mulberry32(512);
    const iM = new Float32Array(moteCount * 4);
    for (let i = 0; i < moteCount * 4; i++) iM[i] = rnd();
    mGeo.setAttribute("iM", new THREE.InstancedBufferAttribute(iM, 4));
    mGeo.instanceCount = moteCount;

    const moteMat = new THREE.ShaderMaterial({
      uniforms: sharedU,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec4 iM;
        uniform float uTime, uWind;
        varying vec2 vQ;
        varying float vGlow;
        void main() {
          float speed = 0.35 + 0.65 * uWind;
          vec3 p = vec3(
            9.5 - mod(iM.x * 18.0 + uTime * speed * (0.7 + 0.5 * iM.w), 18.0),
            0.45 + iM.y * 4.8 + 0.38 * sin(uTime * 1.1 + iM.x * 30.0),
            5.8 - iM.z * 11.0 + 0.35 * cos(uTime * 0.8 + iM.y * 22.0)
          );
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float r = 0.032 + 0.048 * iM.w;
          vec3 wp = p + (right * position.x + up * position.y) * r;
          vQ = position.xy * 2.0;
          vGlow = 0.45 + 0.55 * sin(uTime * 2.6 + iM.w * 40.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uParticleCol;
        varying vec2 vQ;
        varying float vGlow;
        void main() {
          float r = length(vQ);
          if (r > 1.0) discard;
          float a = pow(1.0 - r, 2.0) * vGlow * 0.78;
          gl_FragColor = vec4(uParticleCol * 1.35 * a, a);
        }
      `,
    });
    const moteMesh = new THREE.Mesh(mGeo, moteMat);
    moteMesh.frustumCulled = false;
    scene.add(moteMesh);
  }

  // ============================================================================
  // Interactive State, Buoyancy & Cinematic Camera Choreography
  // ============================================================================
  const smooth = {
    open: 0.5,
    isLight: 0,
    wind: 0.5,
    waveAmp: 0.55,
    wake: 0.3,
    lantern: 0.7,
    bloom: 0.48,
    halation: 0.16,
    exposure: 1.06,
    camX: -1.4,
    camY: 2.35,
    camZ: 9.8,
    lookX: 0.6,
    lookY: 0.9,
    lookZ: -3.2,
    boatPitch: 0,
    boatRoll: 0,
    boatY: 0.05,
    skyLow: new THREE.Vector3(0.2, 0.32, 0.5),
    skyHigh: new THREE.Vector3(0.06, 0.12, 0.22),
    skyZenith: new THREE.Vector3(0.02, 0.04, 0.08),
    sunCol: new THREE.Vector3(0.95, 1.1, 1.4),
    sunDir: new THREE.Vector3(0.32, 0.17, -0.93),
    waterDeep: new THREE.Vector3(0.008, 0.025, 0.05),
    waterSSS: new THREE.Vector3(0.04, 0.16, 0.22),
    cloudGlow: new THREE.Vector3(0.3, 0.5, 0.7),
    foliageA: new THREE.Vector3(0.03, 0.1, 0.07),
    foliageB: new THREE.Vector3(0.1, 0.2, 0.12),
    grassTip: new THREE.Vector3(0.1, 0.2, 0.11),
    particleCol: new THREE.Vector3(1.0, 0.85, 0.65),
  };

  const tmpVec = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const boatInv = new THREE.Matrix4();
  const bowWorld = new THREE.Vector3();
  let hasFramed = false;

  function render(target, params, state) {
    const { elapsed, dt, isDesktop, mobileFov, isLight, pointerX, pointerY, dragYaw, dragPitch } = params;
    const fov = isDesktop ? 38 : mobileFov;
    if (camera.aspect !== gfx.aspect || camera.fov !== fov) {
      camera.aspect = gfx.aspect;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    skyBgPass.u.uRes.value.set(gfx.W, gfx.H);
    skyBgPass.u.uFovScale.value = Math.tan(fov * Math.PI / 360);
    compositePass.u.uRes.value.set(gfx.W, gfx.H);
    const moodKey = state.signedIn && state.power ? state.mode : "off";
    const mood = (MOODS[moodKey] || MOODS.off)[isLight ? "light" : "dark"];
    const isStale = state.freshness === "stale";
    const lr = 1 - Math.exp(-3.4 * dt);

    smooth.skyLow.lerp(tmpVec.set(...mood.skyLow), lr);
    smooth.skyHigh.lerp(tmpVec.set(...mood.skyHigh), lr);
    smooth.skyZenith.lerp(tmpVec.set(...mood.skyZenith), lr);
    smooth.sunCol.lerp(tmpVec.set(...mood.sunCol), lr);
    smooth.sunDir.lerp(tmpVec.set(...mood.sunDir), lr).normalize();
    smooth.waterDeep.lerp(tmpVec.set(...mood.waterDeep), lr);
    smooth.waterSSS.lerp(tmpVec.set(...mood.waterSSS), lr);
    smooth.cloudGlow.lerp(tmpVec.set(...mood.cloudGlow), lr);
    smooth.foliageA.lerp(tmpVec.set(...mood.foliageA), lr);
    smooth.foliageB.lerp(tmpVec.set(...mood.foliageB), lr);
    smooth.grassTip.lerp(tmpVec.set(...mood.grassTip), lr);
    smooth.particleCol.lerp(tmpVec.set(...mood.particleCol), lr);

    smooth.open = damp(smooth.open, mood.open, 3.0, dt);
    smooth.isLight = damp(smooth.isLight, isLight ? 1 : 0, 4.0, dt);
    smooth.bloom = damp(smooth.bloom, mood.bloom, 3.5, dt);
    smooth.halation = damp(smooth.halation, mood.halation, 3.5, dt);
    smooth.exposure = damp(smooth.exposure, mood.exposure, 3.5, dt);

    const speedFactor = (SPEED_FACTORS[state.speed] || 1.0) * (state.strong ? 1.48 : 1.0);
    const activePower = state.power && !isStale;
    const targetWind = activePower ? speedFactor : 0.32;
    const targetWave = activePower ? 0.58 + speedFactor * 0.44 : 0.34;
    const targetWake = activePower ? clamp(0.45 + speedFactor * 0.52, 0.35, 1.45) : 0.14;
    const targetLantern = mood.lantern + (state.power && state.heating ? 0.65 : 0);

    smooth.wind = damp(smooth.wind, targetWind, 3.0, dt);
    smooth.waveAmp = damp(smooth.waveAmp, targetWave, 2.8, dt);
    smooth.wake = damp(smooth.wake, targetWake, 3.0, dt);
    smooth.lantern = damp(smooth.lantern, clamp(targetLantern, 0, 1.65), 3.6, dt);

    // 1. Update Gerstner Wave Spectrum GPU textures (tA, tB) — crisp luminous wavelets + graceful bay swells
    spectrum.update(elapsed, smooth.waveAmp * 0.72, smooth.waveAmp * 0.92, 0.22 * smooth.waveAmp);
    waveAPass.render(rtWaveA);
    waveBPass.render(rtWaveB);

    // 2. Buoyant Origami Sailboat riding real 3D waves in the bay foreground!
    const boatBaseX = isDesktop ? (state.drawerOpen ? -0.9 : -0.22) : -0.65;
    const boatBaseZ = isDesktop ? -1.4 : -2.6;
    const bx = boatBaseX + Math.sin(elapsed * 0.34) * 0.26;
    const bz = boatBaseZ + Math.cos(elapsed * 0.27) * 0.18;
    const hCenter = spectrum.heightAt(bx, bz);
    const wNorm = spectrum.normalAt(bx, bz);

    // True hull submersion slightly below wave crest so water laps organically around the paper!
    smooth.boatY = damp(smooth.boatY, hCenter + 0.11, 8.5, dt);
    const tPitch = clamp(-wNorm.z * 0.58 + (activePower ? 0.04 * speedFactor : 0), -0.24, 0.24);
    const tRoll = clamp(wNorm.x * 0.62 + Math.sin(elapsed * 1.4) * 0.04, -0.26, 0.26);
    smooth.boatPitch = damp(smooth.boatPitch, tPitch, 6.5, dt);
    smooth.boatRoll = damp(smooth.boatRoll, tRoll, 6.5, dt);

    boatMesh.position.set(bx, smooth.boatY, bz);
    boatMesh.rotation.set(smooth.boatPitch, -0.42 + Math.sin(elapsed * 0.42) * 0.07, smooth.boatRoll);
    boatMesh.updateMatrixWorld();
    boatInv.copy(boatMesh.matrixWorld).invert();

    bowWorld.set(0.92, 0.04, 0).applyMatrix4(boatMesh.matrixWorld);
    sprayUniforms.uOrigin.value.copy(bowWorld);
    sprayUniforms.uSprayPow.value = activePower ? clamp(0.45 + speedFactor * 0.45, 0.3, 1.35) : 0.08;

    // 3. Cinematic Camera Framing (100% full hero tree + lantern + wildflower cape + sailing origami boat!)
    let tCamX = -0.5;
    let tCamY = 2.45;
    let tCamZ = 11.4;
    let tLookX = 1.45;
    let tLookY = 1.65;
    let tLookZ = -2.6;

    if (!isDesktop) {
      tCamX = 0.08;
      tCamY = 2.65;
      tCamZ = 13.7;
      tLookX = 1.95;
      tLookY = state.zenMode ? 1.25 : -3.15;
      tLookZ = -2.5;
    } else if (state.signedIn) {
      if (state.zenMode) {
        tCamX = -0.35;
        tCamY = 2.52;
        tCamZ = 11.4;
        tLookX = 1.48;
        tLookY = 1.72;
        tLookZ = -2.6;
      } else if (state.drawerOpen) {
        tCamX = -0.9;
        tCamY = 2.38;
        tCamZ = 11.6;
        tLookX = 0.25;
        tLookY = 1.55;
        tLookZ = -2.6;
      } else {
        tCamX = -1.78;
        tCamY = 2.42;
        tCamZ = 11.5;
        tLookX = 0.82;
        tLookY = 1.65;
        tLookZ = -2.6;
      }
    }

    const orbitX = Math.sin(dragYaw) * 2.8 + pointerX * 0.38;
    const orbitY = dragPitch * 2.2 - pointerY * 0.22;
    if (!hasFramed && !isDesktop) {
      Object.assign(smooth, { camX: tCamX, camY: tCamY, camZ: tCamZ, lookX: tLookX, lookY: tLookY, lookZ: tLookZ });
    }
    hasFramed = true;
    smooth.camX = damp(smooth.camX, tCamX + orbitX, 3.6, dt);
    smooth.camY = damp(smooth.camY, Math.max(0.85, tCamY + orbitY), 3.6, dt);
    smooth.camZ = damp(smooth.camZ, tCamZ, 3.4, dt);
    smooth.lookX = damp(smooth.lookX, tLookX, 3.6, dt);
    smooth.lookY = damp(smooth.lookY, tLookY, 3.6, dt);
    smooth.lookZ = damp(smooth.lookZ, tLookZ, 3.6, dt);

    camera.position.set(smooth.camX, smooth.camY, smooth.camZ);
    camera.lookAt(smooth.lookX, smooth.lookY, smooth.lookZ);
    camera.updateMatrixWorld();

    // 4. Sync Shared Atmosphere Uniforms
    sharedU.uTime.value = elapsed;
    sharedU.uOpen.value = smooth.open;
    sharedU.uIsLight.value = smooth.isLight;
    sharedU.uWind.value = smooth.wind;
    sharedU.uGustPhase.value = state.swing ? Math.sin(elapsed * 1.15) * 2.2 : 0.0;
    sharedU.uSkyLow.value.copy(smooth.skyLow);
    sharedU.uSkyHigh.value.copy(smooth.skyHigh);
    sharedU.uSkyZenith.value.copy(smooth.skyZenith);
    sharedU.uSunCol.value.copy(smooth.sunCol);
    sharedU.uSunDir.value.copy(smooth.sunDir);
    sharedU.uWaterDeep.value.copy(smooth.waterDeep);
    sharedU.uWaterSSS.value.copy(smooth.waterSSS);
    sharedU.uCloudGlow.value.copy(smooth.cloudGlow);
    sharedU.uFoliageA.value.copy(smooth.foliageA);
    sharedU.uFoliageB.value.copy(smooth.foliageB);
    sharedU.uGrassTip.value.copy(smooth.grassTip);
    sharedU.uLanternI.value = smooth.lantern;
    sharedU.uBamp.value = 0.72 + smooth.waveAmp * 0.55;
    sharedU.uFoam.value = activePower ? 0.84 : 0.68;
    sharedU.uWake.value = smooth.wake;
    sharedU.uBoatInv.value.copy(boatInv);
    sharedU.uBoatPos.value.copy(boatMesh.position);
    sharedU.uParticleCol.value.copy(smooth.particleCol);

    // 5. Render Pipeline: Sky Dome -> Unified Z-Buffer 3D World -> 4-Level HDR Bloom -> AgX Composite
    camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
    camFwd.negate();
    skyBgPass.u.uCamFwd.value.copy(camFwd);
    skyBgPass.u.uCamRight.value.copy(camRight);
    skyBgPass.u.uCamUp.value.copy(camUp);

    renderer.setRenderTarget(rtScene);
    renderer.clear(true, true, false);
    skyBgPass.render(rtScene);

    // Depth buffer stays clean at 1.0; render entire unified 3D bay world with hardware depth testing!
    renderer.clearDepth();
    renderer.render(scene, camera);

    // 4-Level HDR Kawase/Tent Bloom Pyramid
    let prevTex = rtScene.texture;
    let prevW = gfx.W;
    let prevH = gfx.H;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      bloomDownPass.u.tA.value = prevTex;
      bloomDownPass.u.uPx.value.set(1 / prevW, 1 / prevH);
      bloomDownPass.u.uFirst.value = i === 0 ? 1.0 : 0.0;
      bloomDownPass.u.uThr.value = isLight ? 1.18 : 0.86;
      bloomDownPass.render(rtDown[i]);
      prevTex = rtDown[i].texture;
      prevW = rtDown[i].width;
      prevH = rtDown[i].height;
    }

    let upTex = rtDown[BLOOM_LEVELS - 1].texture;
    let upW = rtDown[BLOOM_LEVELS - 1].width;
    let upH = rtDown[BLOOM_LEVELS - 1].height;
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      bloomUpPass.u.tA.value = upTex;
      bloomUpPass.u.tB.value = rtDown[i].texture;
      bloomUpPass.u.uPx.value.set(1 / upW, 1 / upH);
      bloomUpPass.u.uR.value = 0.88;
      bloomUpPass.render(rtUp[i]);
      upTex = rtUp[i].texture;
      upW = rtUp[i].width;
      upH = rtUp[i].height;
    }

    // Preserve the classic grade before the shared liquid glass pass.
    const cu = compositePass.u;
    cu.tScene.value = rtScene.texture;
    cu.tBloom.value = rtUp[0].texture;
    cu.uTime.value = elapsed;
    cu.uExposure.value = smooth.exposure;
    cu.uBloom.value = (smooth.bloom / BLOOM_LEVELS) * 1.48;
    cu.uHalation.value = smooth.halation;
    cu.uVig.value = isLight ? 0.12 : 0.26;
    cu.uGrain.value = 0.015;
    compositePass.render(target);
  }

  return {
    render,
    dispose() {
      fsGeo.dispose();
      for (const pass of [waveAPass, waveBPass, skyBgPass, bloomDownPass, bloomUpPass, compositePass]) {
        pass.dispose();
      }
      scene.traverse((object) => {
        object.geometry?.dispose();
        object.material?.dispose();
      });
    },
  };
}
