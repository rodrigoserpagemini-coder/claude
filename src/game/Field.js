import { Color, CylinderGeometry, OctahedronGeometry } from 'three';
import { WORLD } from '../config.js';
import { TAU, clamp01, distToSegment, lerp, smoothstep, wrapAngle } from '../core/math.js';
import { BlobBatch, CurtainBatch, GemBatch, GlowBatch, SpriteBatch, StrandBatch } from '../render/batches.js';

const TUBE = 0.3;              // collision radius of a plasma thread bundle
const WALL = WORLD.tubeRadius + 0.6;

// The batches every moving thing is drawn with.
export class FieldRenderer {
  constructor(scene, noise, shared) {
    // Hazards lean redder or whiter so they stand apart from each region.
    this.look = { uHue: { value: 0 }, uAccent: { value: new Color('#ffcf87') } };
    this.strands = new StrandBatch(shared, noise, this.look);
    this.glow = new GlowBatch(shared, this.look);
    this.blobs = new BlobBatch(shared, noise);
    this.sprites = new SpriteBatch();
    this.curtains = new CurtainBatch(noise);
    const crystal = new OctahedronGeometry(0.42, 0);
    crystal.scale(0.8, 1.35, 0.8);
    this.crystals = new GemBatch(crystal, new Color(0.1, 0.8, 1.0));
    this.cells = new GemBatch(new CylinderGeometry(0.34, 0.34, 0.5, 6), new Color(0.52, 0.28, 1.0));
    this.all = [this.strands, this.glow, this.blobs, this.sprites, this.curtains, this.crystals, this.cells];
    for (const b of this.all) scene.add(b.mesh);
    this.threads = 5;          // threads per bundle, lowered on slow machines
  }

  begin(time) {
    for (const b of this.all) {
      b.begin();
      if (b.uniforms?.uTime) b.uniforms.uTime.value = time;
    }
  }

  end() { for (const b of this.all) b.end(); }

  // A bundle of plasma threads twisted around a hot core, plus its glow.
  bundle(type, a0, a1, a2, a3, z, k, { seed = 0, len = 8, size = 1, r0 = 1, r1 = 1, e0 = 0.03, e1 = 0.03, hue = 0, gain = 1, spin = 0.9, root = 0 } = {}) {
    const g = gainAt(k) * gain;
    if (g <= 0.01) return;
    this.strands.push(type, a0, a1, a2, a3, z, { seed, r: 0.115 * size, hue: 0.72 + hue, gain: 1.9 * g, r0, r1, root });
    const turns = Math.max(1, Math.round(len / 3.4));
    for (let i = 0; i < this.threads; i++) {
      this.strands.push(type, a0, a1, a2, a3, z, {
        seed: seed + i * 0.17, helix: 0.21 * size, phase: (i / this.threads) * TAU, turns, spin,
        r: (i % 2 ? 0.05 : 0.07) * size, hue: 0.46 + hue + (i % 2) * 0.08, gain: 1.35 * g, r0, r1, root,
      });
    }
    this.glow.push(type, a0, a1, a2, a3, z, { width: 1.35 * size, hue: 0.4 + hue, gain: 0.85 * g, dark: 0.75 * clamp01(g), e0, e1 });
  }
}

// Things fade out just after passing the ship, so nothing sweeps the camera.
const fadeAt = (z) => smoothstep(4.6, 0.6, z);
const gainAt = (k) => k;

// Everything the ship meets. Objects are plain descriptions: where they cross
// the ship's path (`at`, in travel units), how to measure the distance to them
// in the corridor's cross-section, and how to draw themselves on the scene and
// on the radar.
export class Field {
  constructor(events) {
    this.events = events;
    this.items = [];
    this.safe = [];            // guaranteed-clear points, for the nav computer
    this.travel = 0;
  }

  reset(travel) {
    this.items.length = 0;
    this.safe.length = 0;
    this.travel = travel;
  }

  add(item) {
    item.done = false;
    item.seed ??= (item.at * 0.137) % 1;
    this.items.push(item);
    return item;
  }

  // --- hazards ----------------------------------------------------------------

  // An open loop of plasma: slip through the gap, or through the middle.
  static arc(at, radius, phi, sweep) {
    return {
      kind: 'arc', at, lethal: true, name: 'arco',
      dist(x, y) {
        const ang = wrapAngle(Math.atan2(y, x) - phi);
        if (ang <= sweep) return Math.abs(Math.hypot(x, y) - radius) - TUBE;
        const e0 = Math.hypot(x - Math.cos(phi) * radius, y - Math.sin(phi) * radius);
        const e1 = Math.hypot(x - Math.cos(phi + sweep) * radius, y - Math.sin(phi + sweep) * radius);
        return Math.min(e0, e1) - 0.45;
      },
      draw(b, z, k) {
        b.bundle(0, radius, phi, sweep, 0, z, k, { seed: this.seed, len: radius * sweep, e0: 0.05, e1: 0.05 });
        for (const a of [phi, phi + sweep]) {
          const x = Math.cos(a) * radius, y = Math.sin(a) * radius;
          b.blobs.push(x, y, z, 0.36, this.seed + a, 0.62, 1.3 * k, 0.2);
          b.sprites.push(0, x, y, z, 1.3, 0.9 * k, 0.28 * k, 0.05 * k, 0.4);
        }
      },
      radar(c, X, Y, s) {
        c.beginPath(); c.arc(X(0), Y(0), radius * s, -phi, -(phi + sweep), true); c.stroke();
      },
    };
  }

  // A straight plasma thread spanning the corridor.
  static filament(at, psi, offset) {
    const half = Math.sqrt(Math.max(WALL * WALL - offset * offset, 0.1));
    const nx = Math.cos(psi), ny = Math.sin(psi);
    const cx = nx * offset, cy = ny * offset;
    const ax = cx + ny * half, ay = cy - nx * half, bx = cx - ny * half, by = cy + nx * half;
    return {
      kind: 'filament', at, lethal: true, name: 'filamento',
      dist: (x, y) => distToSegment(x, y, ax, ay, bx, by) - TUBE,
      draw(b, z, k) { b.bundle(1, ax, ay, bx, by, z, k, { seed: this.seed, len: half * 2, e0: 0.2, e1: 0.2, root: 2 }); },
      radar(c, X, Y) { c.beginPath(); c.moveTo(X(ax), Y(ay)); c.lineTo(X(bx), Y(by)); c.stroke(); },
    };
  }

  // A drifting ball of plasma.
  static plasmoid(at, x, y, r, seed = 0) {
    return {
      kind: 'plasmoid', at, lethal: true, seed, name: 'plasmoide',
      dist: (px, py) => Math.hypot(px - x, py - y) - r * 1.02,
      draw(b, z, k) {
        b.blobs.push(x, y, z, r * (0.4 + 0.6 * k), seed, 0.5, 1.35 * k, 0.2);
        b.sprites.push(0, x, y, z, r * 2.5, 0.95 * k, 0.26 * k, 0.04 * k, 0.6 * k);
      },
      radar(c, X, Y, s) {
        c.beginPath(); c.arc(X(x), Y(y), r * s, 0, TAU);
        c.globalAlpha *= 0.45; c.fill(); c.globalAlpha /= 0.45; c.stroke();
      },
    };
  }

  // Jets rising from the wall toward the axis. segs: [angle, length][]
  static spicules(at, segs) {
    const ROOT = 19;           // drawn from far outside, where the surface is
    const lines = segs.map(([a, len]) => {
      const c = Math.cos(a), s = Math.sin(a);
      return [c * WALL, s * WALL, c * (WALL - len), s * (WALL - len), len, c * ROOT, s * ROOT, ROOT - WALL + len];
    });
    return {
      kind: 'spicules', at, lethal: true, name: 'espícula',
      dist(x, y) {
        let best = Infinity;
        for (const [ax, ay, bx, by, len] of lines) {
          const along = Math.min(1, Math.hypot(x - bx, y - by) / len);
          best = Math.min(best, distToSegment(x, y, ax, ay, bx, by) - (0.06 + 0.42 * along));
        }
        return best;
      },
      draw(b, z, k) {
        lines.forEach(([, , bx, by, , rx, ry, total], i) => {
          const g = gainAt(k);
          const r0 = 0.06 + 0.075 * total;     // same taper as the collision cone
          b.strands.push(1, rx, ry, bx, by, z, { seed: this.seed + i * 0.3, r: 1, root: 1, hue: 0.42, gain: 1.35 * g, r0: r0 * 1.1, r1: 0.03 });
          for (let j = 0; j < 3; j++) {
            b.strands.push(1, rx, ry, bx, by, z, {
              seed: this.seed + i + j * 0.21, helix: 0.2, phase: j * 2.1, turns: 2.5, spin: 1.6, root: 1, r: 0.075, hue: 0.72, gain: 1.4 * g, r0: 1.8, r1: 0.25,
            });
          }
          b.glow.push(1, rx, ry, bx, by, z, { width: 1.5, hue: 0.36, gain: 0.8 * g, dark: 0.7 * k, e0: 0.5, e1: 0.22 });
        });
      },
      radar(c, X, Y) {
        c.beginPath();
        for (const [ax, ay, bx, by] of lines) { c.moveTo(X(ax), Y(ay)); c.lineTo(X(bx), Y(by)); }
        c.stroke();
      },
    };
  }

  // Arms of plasma turning about the axis.
  static rotor(at, arms, angle, spin, t0) {
    const L = WALL;
    const ang = (time, i) => angle + spin * (time - t0) + (i / arms) * TAU;
    return {
      kind: 'rotor', at, lethal: true, name: 'rotor',
      dist(x, y, time) {
        let best = Math.hypot(x, y) - 0.62;
        for (let i = 0; i < arms; i++) {
          const a = ang(time, i);
          best = Math.min(best, distToSegment(x, y, 0, 0, Math.cos(a) * L, Math.sin(a) * L) - TUBE);
        }
        return best;
      },
      draw(b, z, k, time) {
        for (let i = 0; i < arms; i++) {
          const a = ang(time, i);
          b.bundle(1, 0, 0, Math.cos(a) * L, Math.sin(a) * L, z, k, { seed: this.seed + i * 0.4, len: L, e0: 0.02, e1: 0.18 });
        }
        b.blobs.push(0, 0, z, 0.6, this.seed, 0.6, 1.5 * k, 0.16);
        b.sprites.push(0, 0, 0, z, 1.9, k, 0.35 * k, 0.07 * k, 0.5 * k);
      },
      radar(c, X, Y, s, time) {
        c.beginPath();
        for (let i = 0; i < arms; i++) {
          const a = ang(time, i);
          c.moveTo(X(0), Y(0)); c.lineTo(X(Math.cos(a) * L), Y(Math.sin(a) * L));
        }
        c.stroke();
      },
    };
  }

  // A sheet of fire with a single opening: be inside it.
  static curtain(at, x, y, radius) {
    return {
      kind: 'curtain', at, lethal: true, name: 'cortina', gap: true,
      dist: (px, py) => radius - Math.hypot(px - x, py - y),
      draw(b, z, k) {
        b.curtains.push(z, x, y, radius, this.seed, smoothstep(3.6, -0.5, z));
        b.strands.push(0, radius, 0, TAU, 0, z, { cx: x, cy: y, r: 0.07, hue: 0.86, gain: 1.7 * k, helix: 0.05, turns: 9, seed: this.seed });
      },
      radar(c, X, Y, s) {
        c.globalAlpha *= 0.4;
        c.beginPath(); c.arc(X(0), Y(0), WORLD.tubeRadius * s, 0, TAU); c.arc(X(x), Y(y), radius * s, 0, TAU, true); c.fill();
        c.globalAlpha /= 0.4;
        c.beginPath(); c.arc(X(x), Y(y), radius * s, 0, TAU); c.stroke();
      },
    };
  }

  // --- pickups ----------------------------------------------------------------

  static pickup(kind, at, x, y) {
    const look = {
      crystal: (b, z, k) => {
        b.crystals.push(x, y, z, k);
        b.sprites.push(0, x, y, z, 1.35 * k, 0.05, 0.4, 0.55, 0.35);
        b.sprites.push(2, x, y, z, 0.95 * k, 0.06, 0.45, 0.6);
      },
      cell: (b, z, k) => {
        b.cells.push(x, y, z, k);
        b.sprites.push(0, x, y, z, 1.35 * k, 0.28, 0.14, 0.6, 0.35);
        b.sprites.push(2, x, y, z, 0.95 * k, 0.32, 0.18, 0.65);
      },
      orb: (b, z, k) => b.sprites.push(1, x, y, z, 0.62 * k, 0.12, 0.85, 0.5, 0.25),
    }[kind];
    const color = { crystal: [92, 242, 255], cell: [181, 140, 255], orb: [94, 255, 180] }[kind];
    return {
      kind, at, x, y, pickup: true, reach: kind === 'orb' ? 0.95 : 1.15, color,
      draw(b, z, k) { look(b, z, this.taken ? 0 : k); },
      radar(c, X, Y, s, time, near) {
        const r = (kind === 'orb' ? 0.13 : 0.3 + near * 0.12) * s;
        c.beginPath();
        c.moveTo(X(x), Y(y) - r); c.lineTo(X(x) + r, Y(y)); c.lineTo(X(x), Y(y) + r); c.lineTo(X(x) - r, Y(y));
        c.closePath(); c.fill();
      },
    };
  }

  // A magnetic switchback: fly through for a free push.
  static ring(at, x, y, index = 0, of = 1) {
    const R = 1.35;
    return {
      kind: 'ring', at, x, y, pickup: true, reach: R + 0.1, index, of, color: [94, 255, 180],
      draw(b, z, k, time) {
        const pop = this.taken ? 1 + (1 - k) * 1.4 : 1;
        const p = 0.8 + 0.2 * Math.sin(time * 5 - index);
        for (let j = 0; j < 3; j++) {
          b.strands.push(0, R * pop, 0, TAU, 0, z, { cx: x, cy: y, tint: 1, r: 0.045, helix: 0.1, phase: j * 2.09, turns: 6, spin: 2.4, gain: 1.35 * p * k, seed: j * 0.3, hue: 0.5 });
        }
        b.glow.push(0, R * pop, 0, TAU, 0, z, { cx: x, cy: y, tint: 1, width: 0.7, gain: 0.7 * p * k, dark: 0.35 * k, e0: 0, e1: 0 });
      },
      radar(c, X, Y, s) { c.beginPath(); c.arc(X(x), Y(y), R * s, 0, TAU); c.stroke(); },
    };
  }

  // The glowing boundary between two regions. Harmless, just magnificent.
  static gate(at, zone) {
    return {
      kind: 'gate', at, zone,
      draw(b, z, k, time) {
        const far = smoothstep(-WORLD.radarRange * 1.5, -60, z);
        for (let j = 0; j < 4; j++) {
          const R = 6.9 + j * 1.5 + Math.sin(time * 1.7 + j) * 0.15;
          b.strands.push(0, R, j, TAU, 0, z - j * 1.5, { tint: 3, r: 0.08 - j * 0.01, helix: 0.18, turns: 14 + j * 5, spin: 3 - j, gain: (1.5 - j * 0.25) * k, seed: j * 0.21 });
          b.glow.push(0, R, j, TAU, 0, z - j * 1.5, { tint: 3, width: 1.7 + j * 0.5, gain: 0.6 * k * far, dark: 0, e0: 0, e1: 0 });
        }
      },
      radar() {},
    };
  }

  // --- simulation ---------------------------------------------------------------

  // ship: { x, y, px, py } — current and previous position this frame.
  update(travel, time, ship, live, reachBonus = 0) {
    const prev = this.travel, step = Math.max(travel - prev, 1e-6);
    this.travel = travel;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      // Each object is resolved once, at the instant it crosses the ship.
      if (!it.done && it.at <= travel) {
        it.done = true;
        if (live) {
          const f = clamp01((it.at - prev) / step);
          this.resolve(it, lerp(ship.px, ship.x, f), lerp(ship.py, ship.y, f), time, reachBonus);
        }
      }
      if (travel - it.at > WORLD.despawnZ) this.items.splice(i, 1);
    }
    while (this.safe.length && this.safe[0].at < travel) this.safe.shift();
  }

  resolve(it, x, y, time, reachBonus) {
    if (it.kind === 'gate') { this.events.onGate(it); return; }
    if (it.pickup) {
      const reach = it.reach + (it.kind === 'ring' ? 0 : reachBonus);
      if (Math.hypot(x - it.x, y - it.y) < reach) { it.taken = true; this.events.onPickup(it); }
      else if (it.kind === 'ring') this.events.onMissRing(it);
      return;
    }
    if (!it.lethal || it.cleared) return;
    const d = it.dist(x, y, time);
    if (d < WORLD.shipRadius) this.events.onHit(it, d);
    else if (d < WORLD.shipRadius + WORLD.grazeMargin) this.events.onGraze(it, d);
    else this.events.onPass(it, d);
  }

  // Dissolves the hazards between two distances ahead. Returns how many.
  clear(from, to) {
    let n = 0;
    for (const it of this.items) {
      const d = it.at - this.travel;
      if (it.lethal && !it.done && !it.cleared && d >= from && d < to) { it.cleared = true; it.clearedAt = this.travel; n++; }
    }
    return n;
  }

  // The next hazard that would strike a ship holding this line.
  threat(x, y, time, speed, horizon = 1.4) {
    let best = null;
    for (const it of this.items) {
      if (it.done || !it.lethal || it.cleared) continue;
      const eta = (it.at - this.travel) / speed;
      if (eta > horizon || (best && it.at > best.at)) continue;
      if (it.dist(x, y, time + eta) < WORLD.shipRadius + 0.08) best = it;
    }
    return best;
  }

  draw(b, time) {
    // Painter's order: far to near, for the translucent layers.
    this.items.sort((p, q) => q.at - p.at);
    for (const it of this.items) {
      const z = this.travel - it.at;
      if (z < WORLD.spawnZ - 60) continue;
      let k = fadeAt(z) * smoothstep(WORLD.spawnZ - 60, WORLD.spawnZ + 30, z);
      if (it.cleared) k *= clamp01(1 - (this.travel - it.clearedAt) / 16);
      if (k <= 0.01) continue;
      it.draw(b, z, k, time);
    }
  }
}
