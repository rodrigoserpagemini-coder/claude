import { WORLD } from '../config.js';
import { TAU, clamp, clamp01, damp, lerp, noise1, smoothstep } from '../core/math.js';

// Set pieces that last several seconds, layered over the regular waves:
//   storm   a coronal mass ejection: a barrage with one moving lane
//   uplink  an Earth link: ride inside the beam to transmit data
//   comet   a sungrazer: shelter in its shadow to cool the shield
//   flare   an X-class eruption: beams that mark their target, then fire

const SCHEDULE = [
  { uplink: 3, comet: 2 },
  { storm: 2, uplink: 2, comet: 2 },
  { storm: 2, uplink: 2, comet: 1.4, flare: 1.2 },
  { flare: 3, uplink: 1.8, storm: 1.6 },
  { flare: 2.4, storm: 2, uplink: 1.6 },
];

const DSN = ['Goldstone', 'Madri', 'Camberra'];      // NASA's Deep Space Network
const LANE = 1.15;                                    // radius of a flare beam

export class Events {
  constructor(hooks) {
    this.hooks = hooks;
    this.reset({});
  }

  reset({ first = 24, every = [20, 28], only = null, rng = null }) {
    this.now = null;
    this.rng = rng;
    this.wait = first;
    this.every = every;
    this.only = only;          // a mission may force its own set pieces
    this.lanes = [];
    this.last = null;
    this.count = 0;
  }

  get kind() { return this.now?.phase === 'live' ? this.now.kind : null; }

  // The route the director should keep clear while something is worth following.
  guideAt(eta) {
    const e = this.now;
    if (!e || (e.kind !== 'uplink' && e.kind !== 'comet')) return null;
    const t = e.t + eta;
    return t < e.life ? this.position(e, t) : null;
  }

  position(e, t) {
    const s = e.kind === 'comet' ? 0.42 : 0.34;
    const x = noise1(t * s, e.seed) * 3.6, y = noise1(t * s, e.seed + 9) * 3.2;
    const r = Math.hypot(x, y), max = 3.3;
    return r > max ? [(x * max) / r, (y * max) / r] : [x, y];
  }

  start(kind, zone) {
    const seed = this.rng.range(1, 900);
    const life = { storm: 9, uplink: 11, comet: 11, flare: 9.5 }[kind];
    this.now = { kind, seed, phase: 'warn', t: 0, warn: kind === 'storm' || kind === 'flare' ? 3.4 : 2.6, life, hold: 0, need: 3.2, shot: 0, x: 0, y: 0, inside: false, station: DSN[this.rng.int(0, 2)] };
    this.last = kind;
    this.count++;
    this.hooks.onWarn(this.now, zone);
  }

  // ctx: { time, zone, ship, travel, speed, busy }
  update(dt, ctx) {
    const e = this.now;
    if (!e) {
      this.wait -= dt;
      if (this.wait <= 0 && !ctx.busy) {
        const table = this.only ?? SCHEDULE[ctx.zone];
        let kind = this.rng.weighted(Object.entries(table));
        if (kind === this.last && Object.keys(table).length > 1) kind = this.rng.weighted(Object.entries(table));
        this.start(kind, ctx.zone);
      }
    } else if (e.phase === 'warn') {
      e.warn -= dt;
      [e.x, e.y] = this.position(e, 0);
      if (e.warn <= 0) { e.phase = 'live'; this.hooks.onStart(e); }
    } else {
      e.t += dt;
      this.tick(e, dt, ctx);
      if (e.t >= e.life || e.finished) {
        this.now = null;
        this.wait = this.rng.range(this.every[0], this.every[1]);
        this.hooks.onEnd(e);
      }
    }

    // Flare beams outlive their event by a moment.
    for (let i = this.lanes.length - 1; i >= 0; i--) {
      const l = this.lanes[i];
      l.t += dt;
      const firing = l.t > l.charge && l.t < l.charge + l.burn;
      if (firing && !l.fired) { l.fired = true; this.hooks.onFire(l); }
      if (firing && Math.hypot(ctx.ship.x - l.x, ctx.ship.y - l.y) < LANE + WORLD.shipRadius * 0.5) this.hooks.onBurn(l);
      if (l.t > l.charge + l.burn + 0.5) this.lanes.splice(i, 1);
    }
  }

  tick(e, dt, ctx) {
    if (e.kind === 'uplink' || e.kind === 'comet') {
      [e.x, e.y] = this.position(e, e.t);
      const d = Math.hypot(ctx.ship.x - e.x, ctx.ship.y - e.y);
      e.inside = d < (e.kind === 'uplink' ? 1.55 : 1.45);
      if (e.inside) {
        e.hold += dt;
        this.hooks.onHold(e, dt);
        if (e.kind === 'uplink' && e.hold >= e.need) { e.done = true; e.finished = true; }
      }
    } else if (e.kind === 'flare') {
      e.shot -= dt;
      if (e.shot <= 0 && e.t < e.life - 1.4) {
        e.shot = lerp(1.7, 1.25, clamp01(ctx.depth));
        // One beam aims at the ship; sometimes another guards the far side.
        this.lane(ctx.ship.x, ctx.ship.y);
        if (this.rng.chance(0.2 + 0.4 * ctx.depth)) {
          const a = Math.atan2(ctx.ship.y, ctx.ship.x) + Math.PI + this.rng.range(-0.8, 0.8);
          this.lane(Math.cos(a) * 2.8, Math.sin(a) * 2.8);
        }
      }
    }
  }

  lane(x, y) {
    const r = Math.hypot(x, y), m = 3.9;
    if (r > m) { x *= m / r; y *= m / r; }
    this.lanes.push({ x, y, t: 0, charge: 1.0, burn: 0.75, fired: false, seed: this.rng.next() });
    this.hooks.onAim();
  }

  draw(b, time) {
    for (const l of this.lanes) {
      const { x, y } = l;
      if (l.t < l.charge) {
        // Aiming: a closing ring and a hairline down the corridor.
        const p = l.t / l.charge;
        const blink = 0.72 + 0.28 * Math.sin(l.t * 34);
        b.strands.push(2, x, y, 8, -230, 0, { r: 0.045, hue: 0.62, gain: 2.2 * blink, seed: l.seed });
        b.glow.push(2, x, y, 12, -230, 0, { width: LANE * lerp(1.7, 1, p), hue: 0.26, gain: 0.16 + 0.3 * p, dark: 0, e0: 6 });
        for (let i = 0; i < 6; i++) {
          const z = 1 - ((i * 13 + time * 60) % 78);
          b.strands.push(0, LANE * lerp(1.9, 1, p), 0, TAU, 0, z, { cx: x, cy: y, r: 0.045, hue: 0.6, gain: 1.9 * blink * smoothstep(-78, -30, z), seed: i });
        }
        // The hoop around the target itself, at the ship's own depth.
        b.strands.push(0, LANE * lerp(1.9, 1, p), 0, TAU, 0, 0, { cx: x, cy: y, r: 0.05, hue: 0.62, gain: 2.4 * blink, seed: 3 });
      } else {
        const f = l.t - l.charge;
        const k = smoothstep(0, 0.06, f) * smoothstep(l.burn + 0.3, l.burn, f);
        const pulse = 1 + Math.sin(time * 70) * 0.05;
        if (k > 0.2) b.strands.push(2, x, y, 3, -250, 0, { r: LANE * 0.52 * k * pulse, hue: 0.92, gain: 2.6, seed: l.seed });
        for (let i = 0; i < 4; i++) {
          b.glow.push(2, x, y, 6, -250, 0, { helix: LANE * 0.85 * k, phase: i * 1.571, turns: 3, spin: 9, width: 0.16 * k, hue: 0.7, gain: 1.6 * k, dark: 0, e0: 1.5 });
        }
        b.glow.push(2, x, y, 12, -250, 0, { width: LANE * 2.4 * k, hue: 0.48, gain: 1.2 * k, dark: 0.6 * k, e0: 1 });
      }
    }

    const e = this.now;
    if (!e) return;
    const appear = e.phase === 'warn' ? smoothstep(2.6, 0.4, e.warn) * 0.55 : smoothstep(0, 0.5, e.t) * smoothstep(e.life, e.life - 0.8, e.t) * 0.45 + 0.55;
    if (e.kind === 'uplink') {
      const R = 1.55, hot = e.inside ? 1.5 : 1;
      const pulse = 0.8 + 0.2 * Math.sin(time * 6);
      // A steady hoop at the ship's own depth marks where to stay; its second
      // ring closes in as the transfer completes.
      b.strands.push(0, R, 0, TAU, 0, 0, { cx: e.x, cy: e.y, tint: 2, r: 0.03, gain: 1.25 * appear * hot, hue: 0.5 });
      b.glow.push(0, R, 0, TAU, 0, 0, { cx: e.x, cy: e.y, tint: 2, width: 0.4, gain: 0.7 * appear * hot * pulse, dark: 0.15, e0: 0, e1: 0 });
      const left = 1 - clamp01(e.hold / e.need);
      if (e.phase === 'live' && left > 0) {
        b.strands.push(0, R * 0.86, Math.PI / 2, TAU * (1 - left), 0, 0, { cx: e.x, cy: e.y, tint: 1, r: 0.05, gain: 1.4 * appear, hue: 0.5 });
      }
      // Ripples run outward, from the ship toward Earth behind it.
      for (let i = 0; i < 9; i++) {
        const z = -(((i * 12 - time * 30) % 108) + 108) % 108;
        const g = appear * hot * pulse * smoothstep(-108, -30, z);
        if (g > 0.02) b.strands.push(0, R, 0, TAU, 0, z, { cx: e.x, cy: e.y, tint: 2, r: 0.03, gain: 1.1 * g, seed: i * 0.1, hue: 0.5 });
      }
      b.glow.push(2, e.x, e.y, 12, -190, 0, { tint: 2, width: R * 1.3, gain: 0.34 * appear * hot, dark: 0, e0: 5 });
      for (let i = 0; i < 4; i++) {
        b.glow.push(2, e.x, e.y, 12, -190, 0, { tint: 2, helix: R, phase: i * 1.571, turns: 3, spin: -3.5, width: 0.08, gain: 1.7 * appear * hot, dark: 0, e0: 2 });
      }
    } else if (e.kind === 'comet') {
      this.drawComet(b, e, time, appear);
    }
  }

  drawComet(b, e, time, appear) {
    const z = lerp(-150, -26, smoothstep(0, 1, appear)) - (e.phase === 'live' ? smoothstep(e.life - 1, e.life, e.t) * -30 : 0);
    const { x, y } = e;
    b.blobs.push(x, y, z, 0.85, e.seed, 0.02, 0.35, 0.34);                      // dark, tumbling nucleus
    b.sprites.push(0, x, y, z + 0.5, 5.2, 0.35, 0.85, 1.25, 0.6);
    b.sprites.push(0, x, y, z + 0.8, 1.9, 1.2, 1.7, 2.0, 0.2);
    b.sprites.push(3, x, y, z + 1, 5.5, 0.6, 1.0, 1.3, 0, 0.35);
    // The tail streams away from the Sun: straight back over the ship.
    const hot = appear * (e.inside ? 1.6 : 1);
    for (let i = 0; i < 11; i++) {
      const r = 0.5 + (i % 4) * 0.36;
      b.glow.push(2, x, y, z, 5, 0, {
        tint: 2, helix: r, funnel: 0.9, phase: i * 0.571, turns: 0.4 + (i % 3) * 0.3, spin: 0.7, width: 0.08 + (i % 3) * 0.05, gain: 1.7 * hot, dark: 0, e0: 1.5,
      });
    }
    b.glow.push(2, x, y, z, 12, 0, { tint: 2, width: 2.3, gain: 0.5 * hot, dark: 0.35, e0: 2 });
    for (let i = 0; i < 14; i++) {
      const s = (i * 0.618) % 1, u = (time * (0.5 + s * 0.5) + s * 7) % 1;
      const a = i * 2.399, r = 0.3 + u * 1.3;
      b.sprites.push(0, x + Math.cos(a) * r, y + Math.sin(a) * r, lerp(z, 5, u), 0.16, 0.5 * (1 - u), 0.8 * (1 - u), 1 - u);
    }
  }

  radar(c, X, Y, s, time) {
    for (const l of this.lanes) {
      const live = l.t >= l.charge;
      c.strokeStyle = c.fillStyle = live ? 'rgba(255,240,200,0.95)' : `rgba(255,59,59,${0.5 + 0.5 * Math.sin(time * 34)})`;
      c.beginPath(); c.arc(X(l.x), Y(l.y), LANE * s, 0, TAU);
      if (live) c.fill(); else c.stroke();
    }
    const e = this.now;
    if (e && (e.kind === 'uplink' || e.kind === 'comet')) {
      c.strokeStyle = 'rgba(120,200,255,0.95)';
      c.fillStyle = 'rgba(120,200,255,0.16)';
      c.beginPath(); c.arc(X(e.x), Y(e.y), 1.5 * s, 0, TAU); c.fill(); c.stroke();
    }
  }
}
