import { WORLD } from '../config.js';
import { Rng, TAU, clamp, lerp } from '../core/math.js';
import { Field } from './Field.js';

// Lays out the dive. The director first decides where the ship can safely be
// at each beat, then builds hazards around that point and rejects any that
// come too close. The route it leaves behind is always flyable, however dense
// the region gets, and the trails of data orbs simply trace it.

// Seconds between waves at each region's entry and exit.
const TEMPO = [[1.25, 1.0], [1.05, 0.9], [0.98, 0.82], [0.9, 0.76], [0.82, 0.66]];

const MIX = [
  { filament: 3, plasmoid: 2.4, arc: 1.4, weave: 0.35, rings: 1.3 },
  { arc: 3, filament: 1.4, cross: 1.5, plasmoid: 1.6, rotor: 1.3, weave: 0.8, curtain: 0.8, rings: 0.8 },
  { arc: 2, doubleArc: 2.2, spiral: 1.5, curtain: 1.8, gauntlet: 1.4, cross: 1, rings: 0.8, helix: 0.6 },
  { rotor: 1.8, curtainRun: 1.5, helix: 1.4, cross: 1.4, doubleArc: 1.2, spiral: 1.2, gauntlet: 1.4, weave: 1, rings: 0.8 },
  { spicules: 3.4, jaws: 1.8, spiral: 1.2, curtain: 1.4, gauntlet: 1.2, rotor: 1, helix: 1, rings: 0.8 },
];

export class Director {
  constructor(field) {
    this.field = field;
    this.reset({ travel: 0 });
  }

  // tempo > 1 thins the waves out; mix lets a mission feature some patterns.
  reset({ travel, seed, lead = 90, tempo = 1, mix = null, orbs = 0.55, coolant = 1 }) {
    this.rng = new Rng(seed);
    this.next = travel + lead;
    this.path = { x: 0, y: 0 };
    this.lastSafe = null;
    this.tempo = tempo;
    this.mixBias = mix;
    this.orbs = orbs;
    this.coolant = coolant;
    this.sinceCoolant = 0;
    this.sinceCell = 0;
    this.last = null;
  }

  // Pick the next safe point, `sec` after the previous beat.
  step(at, reach, max = 3.6) {
    const { rng, path } = this;
    const guide = this.guide?.(at);
    let x = path.x, y = path.y;
    if (guide) { x = guide[0]; y = guide[1]; } else {
      for (let i = 0; i < 8; i++) {
        const a = rng.range(0, TAU), d = rng.range(0.35, 1) * reach;
        x = path.x + Math.cos(a) * d; y = path.y + Math.sin(a) * d;
        if (Math.hypot(x, y) <= max) break;
      }
      const r = Math.hypot(x, y);
      if (r > max) { x *= max / r; y *= max / r; }
    }
    return this.mark(at, x, y);
  }

  mark(at, x, y) {
    this.prevSafe = this.lastSafe;
    this.path = { x, y };
    this.lastSafe = { at, x, y };
    this.field.safe.push(this.lastSafe);
    return this.lastSafe;
  }

  // Try candidates until one leaves the safe point clear; keep the best.
  fit(make, p, margin, time = 0) {
    let best = null, bestD = -Infinity;
    for (let i = 0; i < 26; i++) {
      const it = make();
      const d = it.dist(p.x, p.y, time);
      if (d > bestD) { best = it; bestD = d; }
      if (d >= margin) break;
    }
    if (bestD < WORLD.shipRadius + 0.12) return null;
    return this.field.add(best);
  }

  // Data orbs tracing the clear line between the last two safe points.
  trail(n = 5) {
    const a = this.prevSafe, b = this.lastSafe;
    if (!a || !b || b.at - a.at < 14) return;
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1), s = t * t * (3 - 2 * t);
      this.field.add(Field.pickup('orb', lerp(a.at, b.at, t), lerp(a.x, b.x, s), lerp(a.y, b.y, s)));
    }
  }

  // ctx: { travel, time, speed, zone, depth, storm, quiet, calm, progress }
  update(ctx) {
    while (ctx.travel >= this.next) this.wave(ctx);
  }

  wave(ctx) {
    const { rng } = this;
    const v = ctx.speed;
    const at = Math.max(this.next, ctx.travel) - WORLD.spawnZ;
    const [slow, fast] = TEMPO[ctx.zone];
    const hard = clamp(ctx.progress, 0, 1);
    const beat = lerp(slow, fast, hard) * this.tempo * (ctx.calm ?? 1);
    const margin = WORLD.shipRadius + lerp(0.85, 0.4, ctx.depth);
    const time = ctx.time - WORLD.spawnZ / v;            // when this wave meets the ship
    const reach = 1.1 + 2.1 * beat;
    const S = (sec) => at + sec * v;
    let used = beat;

    if (ctx.storm) {
      // Coronal mass ejection: a barrage of plasmoids around one moving lane.
      const p = this.step(at, 1.5, 3.2);
      const n = rng.int(2, 3);
      for (let i = 0; i < n; i++) {
        this.fit(() => {
          const a = rng.range(0, TAU), d = rng.range(0.6, 4.6);
          return Field.plasmoid(at + rng.range(-6, 6), Math.cos(a) * d, Math.sin(a) * d, rng.range(0.7, 1.35), rng.next());
        }, p, margin + 0.1);
      }
      if (rng.chance(0.3)) this.field.add(Field.pickup('orb', at, p.x, p.y));
      this.next += 0.44 * v * this.tempo;
      return;
    }

    if (ctx.quiet) {
      // A flare is a duel with its beams: only loose supplies in the way.
      const p = this.step(at, 2.2);
      if (rng.chance(0.3)) this.drop(rng.chance(0.65) ? 'crystal' : 'cell', at, p);
      else this.trail(3);
      this.next += 1.1 * v;
      return;
    }

    let kind;
    do {
      kind = rng.weighted(Object.entries(this.mixBias?.[ctx.zone] ?? MIX[ctx.zone]));
    } while (kind === this.last && (kind === 'rings' || kind === 'curtainRun') && !this.mixBias);
    this.last = kind;

    switch (kind) {
      case 'arc': {
        const p = this.step(at, reach);
        this.fit(() => Field.arc(at, rng.range(2.1, 4.7), rng.range(0, TAU), rng.range(1.15, 1.6) * Math.PI), p, margin);
        break;
      }
      case 'doubleArc': {
        const p = this.step(at, reach);
        this.fit(() => Field.arc(at, rng.range(3.7, 4.7), rng.range(0, TAU), rng.range(1.2, 1.5) * Math.PI), p, margin);
        this.fit(() => Field.arc(at + 7, rng.range(1.7, 2.5), rng.range(0, TAU), rng.range(1.2, 1.55) * Math.PI), p, margin);
        used = beat * 1.15;
        break;
      }
      case 'filament': {
        const p = this.step(at, reach);
        this.fit(() => Field.filament(at, rng.range(0, TAU), rng.range(0, 3.4)), p, margin);
        break;
      }
      case 'cross': {
        const p = this.step(at, reach);
        const a = rng.range(0, TAU);
        this.fit(() => Field.filament(at, a, rng.range(-2.6, 2.6)), p, margin);
        this.fit(() => Field.filament(at + 1.5, a + Math.PI / 2 + rng.range(-0.4, 0.4), rng.range(-2.6, 2.6)), p, margin);
        break;
      }
      case 'plasmoid': {
        const p = this.step(at, reach);
        const n = rng.int(1, 2 + Math.round(hard));
        for (let i = 0; i < n; i++) {
          this.fit(() => {
            const a = rng.range(0, TAU), d = rng.range(0, 4);
            return Field.plasmoid(at + i * 5, Math.cos(a) * d, Math.sin(a) * d, rng.range(1.0, 1.75), rng.next());
          }, p, margin);
        }
        break;
      }
      case 'gauntlet': {
        const p = this.step(at, reach);
        this.fit(() => Field.arc(at + 10, rng.range(2.4, 4.6), rng.range(0, TAU), rng.range(1.15, 1.5) * Math.PI), p, margin);
        this.fit(() => {
          const a = rng.range(0, TAU), d = rng.range(0.8, 4);
          return Field.plasmoid(at, Math.cos(a) * d, Math.sin(a) * d, rng.range(1.1, 1.7), rng.next());
        }, p, margin);
        used = beat * 1.15;
        break;
      }
      case 'weave': {
        // Slalom between parallel threads.
        const psi = rng.range(0, TAU), n = rng.int(4, 5), gap = Math.max(beat * 0.85, 0.62);
        let side = rng.sign();
        for (let i = 0; i < n; i++) {
          const t = S(i * gap);
          const x = Math.cos(psi) * side * 1.7, y = Math.sin(psi) * side * 1.7;
          this.mark(t, x, y);
          this.field.add(Field.filament(t, psi, -side * 0.35));
          if (ctx.zone > 0) this.field.add(Field.filament(t + 2, psi, -side * 2.6));
          if (i) this.trail(2);
          side = -side;
        }
        used = n * gap + beat * 0.4;
        break;
      }
      case 'spiral': {
        // Loops whose gap turns by a steady step: fly the corkscrew.
        const n = rng.int(5, 7), dir = rng.sign(), gap = Math.max(beat * 0.5, 0.36);
        const turn = lerp(0.42, 0.66, hard) * dir;
        let a = Math.atan2(this.path.y, this.path.x) + dir * 0.3;
        const radius = 3.1, open = lerp(1.15, 0.95, hard);       // half-gap in radians
        for (let i = 0; i < n; i++) {
          const t = S(i * gap);
          this.mark(t, Math.cos(a) * radius, Math.sin(a) * radius);
          this.field.add(Field.arc(t, radius, a + open, TAU - open * 2));
          if (i) this.trail(2);
          a += turn;
        }
        used = n * gap + beat * 0.5;
        break;
      }
      case 'curtain': {
        const p = this.step(at, reach * 0.9, 3.1);
        this.field.add(Field.curtain(at, p.x, p.y, lerp(2.1, 1.6, ctx.depth)));
        used = beat * 1.1;
        break;
      }
      case 'curtainRun': {
        const n = 3, gap = Math.max(beat * 0.92, 0.72);
        for (let i = 0; i < n; i++) {
          const t = S(i * gap);
          const p = this.step(t, 1.0 + gap * 1.7, 3.0);
          this.field.add(Field.curtain(t, p.x, p.y, lerp(2.0, 1.6, ctx.depth)));
          if (i) this.trail(4);
        }
        used = n * gap + beat * 0.3;
        break;
      }
      case 'rotor': {
        const arms = ctx.zone >= 3 && rng.chance(0.55) ? 3 : 2;
        const spin = rng.sign() * rng.range(0.55, 0.95 + 0.35 * ctx.depth);
        const p = this.step(at, reach, 3.3);
        const r = Math.hypot(p.x, p.y);
        if (r < 1.9) { const a = r > 0.2 ? Math.atan2(p.y, p.x) : rng.range(0, TAU); this.mark(at, Math.cos(a) * 2.4, Math.sin(a) * 2.4); }
        const q = this.lastSafe;
        // Phase it so the clear sector faces the safe point on arrival.
        const angle = Math.atan2(q.y, q.x) + Math.PI / arms;
        this.field.add(Field.rotor(at, arms, angle, spin, time));
        used = beat * 1.2;
        break;
      }
      case 'helix': {
        const n = 7, gap = Math.max(beat * 0.34, 0.26), dir = rng.sign();
        const a0 = rng.range(0, TAU);
        for (let i = 0; i < n; i++) {
          const a = a0 + dir * i * 0.95, t = S(i * gap);
          this.field.add(Field.plasmoid(t, Math.cos(a) * 2.7, Math.sin(a) * 2.7, 1.2, rng.next()));
          if (i % 2 === 0) this.mark(t, -Math.cos(a) * 1.5, -Math.sin(a) * 1.5);
          if (i % 2 === 0 && i) this.trail(2);
        }
        used = n * gap + beat * 0.5;
        break;
      }
      case 'spicules': {
        const p = this.step(at, reach, 3.4);
        const n = rng.int(5, 6 + Math.round(hard * 2));
        const segs = [];
        const start = rng.range(0, TAU);
        for (let i = 0; i < n; i++) {
          const a = start + (i / n) * TAU + rng.range(-0.25, 0.25);
          let len = rng.range(3.0, 6.0);
          // Shorten any jet that would reach the safe point.
          for (; len > 0.8; len -= 0.4) {
            if (Field.spicules(at, [[a, len]]).dist(p.x, p.y) >= margin) break;
          }
          if (len > 0.9) segs.push([a, len]);
        }
        if (segs.length) this.field.add(Field.spicules(at, segs));
        break;
      }
      case 'jaws': {
        // Two facing rows of jets with a corridor between them that shifts.
        const n = 3, gap = Math.max(beat * 0.7, 0.55), tilt = rng.range(0, TAU);
        let c = clamp(this.path.x * Math.cos(tilt) + this.path.y * Math.sin(tilt), -2, 2);
        for (let i = 0; i < n; i++) {
          const t = S(i * gap);
          c = clamp(c + rng.sign() * rng.range(1.2, 2.0), -2.2, 2.2);
          const nx = Math.cos(tilt), ny = Math.sin(tilt);
          this.mark(t, nx * c, ny * c);
          const segs = [];
          for (const o of [-0.62, -0.2, 0.2, 0.62]) {
            const w = WORLD.tubeRadius + 0.6;
            segs.push([tilt + o, clamp(w * Math.cos(o) - c - 1.25, 0.8, 7.5)]);
            segs.push([tilt + Math.PI + o, clamp(w * Math.cos(o) + c - 1.25, 0.8, 7.5)]);
          }
          this.field.add(Field.spicules(t, segs));
          if (i) this.trail(3);
        }
        used = n * gap + beat * 0.4;
        break;
      }
      case 'rings': {
        const n = rng.int(3, 5), gap = 0.52;
        const a0 = rng.range(0, TAU), curl = rng.sign() * rng.range(0.4, 0.8);
        for (let i = 0; i < n; i++) {
          const t = S(i * gap);
          const r = 2.1 + 0.6 * Math.sin(i * 1.1);
          const p = this.mark(t, Math.cos(a0 + i * curl) * r, Math.sin(a0 + i * curl) * r);
          this.field.add(Field.ring(t, p.x, p.y, i, n));
        }
        used = n * gap + beat * 0.6;
        break;
      }
    }

    // Supplies. A drought raises the odds until one shows up.
    const p = this.lastSafe;
    this.sinceCoolant += used; this.sinceCell += used;
    const mid = p.at + beat * v * 0.45;
    if (rng.chance(clamp((this.sinceCoolant - 1.6) * 0.17, 0, 1) * this.coolant)) {
      this.sinceCoolant = 0;
      this.drop('crystal', mid, p);
    } else if (rng.chance(clamp((this.sinceCell - 5) * 0.08, 0, 1))) {
      this.sinceCell = 0;
      this.drop('cell', mid, p);
    } else if (rng.chance(this.orbs) && !['spiral', 'weave', 'helix', 'jaws', 'curtainRun', 'rings'].includes(kind)) {
      this.trail(4);
    }
    this.next += used * v;
  }

  // Supplies sit near the safe line, a short detour away.
  drop(kind, at, p) {
    const { rng } = this;
    for (let i = 0; i < 12; i++) {
      const a = rng.range(0, TAU), d = rng.range(0.4, 1.9);
      const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
      if (Math.hypot(x, y) > WORLD.moveRadius - 0.4) continue;
      const clash = this.field.items.some((it) => it.lethal && it.kind !== 'rotor' && Math.abs(it.at - at) < 7 && it.dist(x, y, 0) < 0.7);
      if (clash) continue;
      this.field.add(Field.pickup(kind, at, x, y));
      return;
    }
    this.field.add(Field.pickup(kind, at, p.x, p.y));
  }
}
