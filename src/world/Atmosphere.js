import { Color } from 'three';
import { ZONES } from '../config.js';
import { damp, smoothstep } from '../core/math.js';

const COLOR_KEYS = [
  ['spaceA', (z) => z.space[0]], ['spaceB', (z) => z.space[1]],
  ['coronaA', (z) => z.corona[0]], ['coronaB', (z) => z.corona[1]],
  ['sunDark', (z) => z.sun[0]], ['sunMid', (z) => z.sun[1]], ['sunHot', (z) => z.sun[2]],
  ['rim', (z) => z.rim],
  ['lineA', (z) => z.line[0]], ['lineB', (z) => z.line[1]],
  ['arcadeA', (z) => z.arcade[0]], ['arcadeB', (z) => z.arcade[1]],
  ['key', (z) => z.key], ['fill', (z) => z.fill], ['bounce', (z) => z.bounce],
];
const NUM_KEYS = ['coronaGain', 'sunGain', 'lineGain', 'arcadeGain', 'stars'];

const PRESETS = ZONES.map((z) => {
  const p = {};
  for (const [k, get] of COLOR_KEYS) p[k] = new Color(get(z));
  for (const k of NUM_KEYS) p[k] = z[k];
  return p;
});

// The look of the current region. Every world shader reads its colours from
// here, so changing filter is a single crossfade and nothing can drift apart.
export class Atmosphere {
  constructor() {
    this.weights = ZONES.map((_, i) => (i === 0 ? 1 : 0));
    this.zone = 0;
    for (const [k] of COLOR_KEYS) this[k] = PRESETS[0][k].clone();
    for (const k of NUM_KEYS) this[k] = PRESETS[0][k];
    // Geometry of the view, in solar radii and radians.
    this.radii = 20;
    this.distance = 9;
    this.angular = 0.11;
    this.pitch = 0;
    this.near = 0;
  }

  // Jump straight to a region (menus, mission start) or glide to it.
  update(dt, zone, radii, snap = false) {
    this.zone = zone;
    for (let i = 0; i < this.weights.length; i++) {
      const t = i === zone ? 1 : 0;
      this.weights[i] = snap ? t : damp(this.weights[i], t, 2.6, dt);
    }
    const sum = this.weights.reduce((a, b) => a + b, 0);
    for (const [k] of COLOR_KEYS) this[k].setRGB(0, 0, 0);
    for (const k of NUM_KEYS) this[k] = 0;
    for (let i = 0; i < PRESETS.length; i++) {
      const w = this.weights[i] / sum;
      if (w < 0.001) continue;
      const p = PRESETS[i];
      for (const [k] of COLOR_KEYS) {
        this[k].r += p[k].r * w; this[k].g += p[k].g * w; this[k].b += p[k].b * w;
      }
      for (const k of NUM_KEYS) this[k] += p[k] * w;
    }

    this.radii = radii;
    // The real Sun spans only 5.7° at 20 R☉. Compressing the distance makes it
    // a presence from the start while keeping true growth near the end, where
    // the limb becomes a horizon.
    const D = 1 + 0.75 * Math.max(radii - 1, 0.02) ** 0.8;
    this.distance = D;
    this.angular = Math.asin(Math.min(1 / D, 0.9999));
    // 0 far away → 1 skimming the surface.
    this.near = smoothstep(3.4, 1.15, D);
    // The Sun starts dead ahead and sinks as it grows, until its limb rides
    // just under the flight path like a planet's horizon.
    const horizon = this.angular + 0.14;
    this.pitch = horizon * smoothstep(0.15, 0.62, this.angular) + 0.02;
  }
}
