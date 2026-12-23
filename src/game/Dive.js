import {
  DATA, ENERGY, HEAT, PACE, SUN, WORLD, ZONES, baseSpeedAt, depthAt, distForRadii, radiiAt, zoneIndex,
} from '../config.js';
import { clamp, clamp01, damp, lerp } from '../core/math.js';
import { Director } from './Director.js';
import { Events } from './Events.js';
import { Field } from './Field.js';

const COMBO_TIME = 5;          // seconds a graze chain survives without a new one
const MAX_COMBO = 10;

// Ship capabilities before any upgrade. The hangar edits a copy of this.
export const BASE_LOADOUT = {
  heatRate: 1, hitDamage: 1, coolant: 1, energyMax: ENERGY.max, energyRate: 1,
  boostDrain: 1, boostHeat: 1, agility: 1, shieldTime: ENERGY.shieldTime, shieldCost: ENERGY.shieldCost,
  reach: 0, dataGain: 1, pulse: 0, startHeat: HEAT.start,
};

// The rules of a dive, with no rendering, sound or DOM: everything that happens
// is reported through `emit`. The same class drives the game and the headless
// autopilot used to balance it.
export class Dive {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.ship = { x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0 };
    this.field = new Field({
      onHit: (it) => this.strike(it),
      onGraze: (it, d) => this.graze(it, d),
      onPass: () => {},
      onPickup: (it) => this.pickup(it),
      onMissRing: () => { this.ringRun = 0; },
      onGate: () => {},
    });
    this.director = new Director(this.field);
    this.events = new Events({
      onWarn: (e) => {
        // Long patterns laid earlier must not run into a barrage.
        if (e.kind === 'storm' || e.kind === 'flare') this.field.clear(this.speed * e.warn, Infinity);
        this.emit('warn', e);
      },
      onStart: (e) => { this.noHitEvent = true; this.emit('event', e); },
      onEnd: (e) => this.eventEnd(e),
      onHold: (e, dt) => this.hold(e, dt),
      onAim: (l) => this.emit('aim', l),
      onFire: (l) => this.emit('fire', l),
      onBurn: () => this.strike({ name: 'feixe', kind: 'beam' }),
    });
    this.director.guide = (at) => this.events.guideAt((at - this.travel) / Math.max(this.speed, 1));
    this.start({});
  }

  start({ from = SUN.startRadii, to = null, seed, loadout = {}, rules = {}, goal = null, lead = 110 }) {
    this.load = { ...BASE_LOADOUT, ...loadout };
    // rules: tempo, mix, orbs, coolant, heat, damage, speed, first, every, only —
    // set by missions and daily modifiers.
    this.rules = { tempo: 1, heat: 1, damage: 1, speed: 1, coolant: 1, orbs: 0.55, first: 24, every: [20, 28], ...rules };
    this.travel = distForRadii(from);
    this.origin = this.travel;
    this.from = from;
    this.finish = distForRadii(to ?? SUN.endRadii);
    this.goal = goal;
    this.seed = seed ?? (Math.random() * 2 ** 32) >>> 0;
    this.time = 0;
    this.radii = from;
    this.zone = zoneIndex(from - 1e-6);
    this.speed = baseSpeedAt(this.travel) * this.rules.speed;
    this.step = 0;
    this.heat = this.load.startHeat;
    this.energy = Math.min(ENERGY.start + (this.load.energyMax - ENERGY.max), this.load.energyMax);
    this.data = 0;              // on board, at risk
    this.banked = 0;            // safely sent to Earth
    this.points = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.boosting = false;
    this.boostLock = false;
    this.shield = 0;
    this.surge = 0;
    this.invuln = 0;
    this.ringRun = 0;
    this.over = false;
    this.won = false;
    this.cause = null;
    this.scorched = false;
    this.comeback = false;
    this.stats = {
      grazes: 0, close: 0, hits: 0, blocked: 0, crystals: 0, cells: 0, orbs: 0, rings: 0, runs: 0,
      storms: 0, cleanStorms: 0, uplinks: 0, comets: 0, cometTime: 0, flares: 0, cleared: 0,
      maxCombo: 0, boostTime: 0, maxHeat: this.heat, maxSpeed: 0, zones: 0,
    };
    Object.assign(this.ship, { x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0 });
    this.field.reset(this.travel);
    this.director.reset({ travel: this.travel, seed: this.seed, lead, tempo: this.rules.tempo, mix: this.rules.mix, orbs: this.rules.orbs, coolant: this.rules.coolant });
    this.events.reset({ rng: this.director.rng, first: this.rules.first, every: this.rules.every, only: this.rules.only });
    // Region boundaries still ahead.
    for (let i = this.zone + 1; i < ZONES.length; i++) this.field.add(Field.gate(distForRadii(ZONES[i].from), i));
  }

  // input: { tx, ty, boost }
  update(dt, input) {
    if (this.over) return;
    this.time += dt;
    const { load, rules } = this;
    const depth = depthAt(this.travel);

    // Boost.
    if (input.boost && !this.boostLock && this.energy > 0.5) {
      if (!this.boosting) { this.boosting = true; this.emit('boost', true); }
      this.energy -= ENERGY.boostDrain * load.boostDrain * dt;
      this.stats.boostTime += dt;
      if (this.energy <= 0) { this.energy = 0; this.boostLock = true; }   // release to re-arm
    } else if (this.boosting) { this.boosting = false; this.emit('boost', false); }
    if (!input.boost) this.boostLock = false;
    if (!this.boosting) this.energy = Math.min(this.energy + ENERGY.passive * load.energyRate * dt, load.energyMax);

    // Speed.
    this.surge = Math.max(0, this.surge - dt);
    const mult = (this.boosting ? PACE.boostMult : 1) * (this.surge > 0 ? PACE.surgeMult : 1);
    this.speed = damp(this.speed, baseSpeedAt(this.travel) * rules.speed * mult, 3, dt);
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, this.speed * PACE.kmPerUnit);
    this.step = this.speed * dt;
    this.travel += this.step;
    this.radii = radiiAt(this.travel);

    this.steer(dt, input);

    // Region.
    const zone = zoneIndex(this.radii);
    if (zone !== this.zone) {
      this.zone = zone;
      this.stats.zones++;
      this.gain(DATA.zone);
      this.emit('zone', zone);
    }

    // The waves ease off while a flare is firing, and a storm replaces them.
    const kind = this.events.kind, set = this.events.now, near = set?.kind;
    const quiet = near === 'flare' && !(set.phase === 'live' && set.t > set.life + WORLD.spawnZ / this.speed);
    const p = (this.travel - distForRadii(ZONES[zone].from)) / Math.max(distForRadii(ZONES[zone + 1]?.from ?? SUN.endRadii) - distForRadii(ZONES[zone].from), 1);
    if (this.finish - this.travel > 300) {
      this.director.update({
        travel: this.travel, time: this.time, speed: this.speed, zone, depth, progress: clamp01(p),
        storm: kind === 'storm', quiet, calm: near === 'storm' ? 1.35 : 1,
      });
    }
    this.events.update(dt, { time: this.time, zone, depth, ship: this.ship, travel: this.travel, speed: this.speed, busy: this.finish - this.travel < 700 });

    // Combo.
    if (this.combo > 0) {
      this.comboTime -= dt;
      if (this.comboTime <= 0) { this.emit('comboEnd', this.combo); this.combo = 0; }
    }

    // Heat.
    this.shield = Math.max(0, this.shield - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    let rate = HEAT.baseRate + HEAT.depthRate * depth;
    if (this.boosting) rate += HEAT.boostRate * load.boostHeat;
    if (kind === 'storm') rate *= HEAT.stormMult;
    rate *= load.heatRate * rules.heat;
    if (this.sheltered) rate = -HEAT.comet;
    this.sheltered = false;
    this.heat = Math.max(0, this.heat + rate * dt);
    this.stats.maxHeat = Math.max(this.stats.maxHeat, Math.min(this.heat, 100));

    this.points += this.step * 0.1 * (1 + depth) * (this.boosting ? 1.5 : 1);

    this.field.update(this.travel, this.time, this.ship, true, load.reach);

    if (this.stats.maxHeat >= 95) this.scorched = true;
    if (this.scorched && this.heat < 40) this.comeback = true;
    if (!this.over && this.heat >= 100) this.breach('calor');
    if (!this.over && (this.travel >= this.finish || (this.goal?.need && this.goal.value(this) >= this.goal.need))) this.complete();
  }

  steer(dt, { tx, ty }) {
    const s = this.ship, max = WORLD.moveRadius;
    const r = Math.hypot(tx, ty);
    if (r > max) { tx *= max / r; ty *= max / r; }
    s.px = s.x; s.py = s.y;
    const k = 7.5 * this.load.agility;
    s.x = damp(s.x, tx, k, dt);
    s.y = damp(s.y, ty, k, dt);
    const inv = 1 / Math.max(dt, 1e-4);
    s.vx = damp(s.vx, (s.x - s.px) * inv, 24, dt);
    s.vy = damp(s.vy, (s.y - s.py) * inv, 24, dt);
  }

  gain(n) {
    const v = n * this.load.dataGain;
    this.data += v;
    return v;
  }

  charge(n) { this.energy = Math.min(this.energy + n, this.load.energyMax); }

  chain() {
    this.combo = Math.min(this.combo + 1, MAX_COMBO);
    this.comboTime = COMBO_TIME;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.combo);
  }

  // --- contact ------------------------------------------------------------------

  strike(it) {
    if (this.over) return;
    if (this.shield > 0) {
      if (this.blockedAt !== it || it.kind !== 'beam') { this.stats.blocked++; this.emit('block', it); }
      this.blockedAt = it;
      return;
    }
    if (this.invuln > 0) return;
    const heat = HEAT.hit * this.load.hitDamage * this.rules.damage;
    this.heat += heat;
    this.stats.hits++;
    this.noHitEvent = false;
    this.combo = 0;
    this.ringRun = 0;
    this.invuln = 1.5;
    this.stats.maxHeat = Math.max(this.stats.maxHeat, Math.min(this.heat, 100));
    this.emit('hit', it, { heat });
    if (this.heat >= 100) this.breach(it.name);
  }

  graze(it, d) {
    if (this.over) return;
    this.chain();
    const close = d < WORLD.shipRadius + 0.22;
    this.stats.grazes++;
    if (close) this.stats.close++;
    this.charge(ENERGY.graze * (close ? 1.4 : 1));
    const v = this.gain(DATA.graze * (1 + this.combo * 0.25) * (close ? 2 : 1));
    this.points += 12 * this.combo * (close ? 2 : 1);
    this.emit('graze', it, { close, data: v });
  }

  pickup(it) {
    if (this.over) return;
    const s = this.stats;
    if (it.kind === 'crystal') {
      s.crystals++;
      const cooled = HEAT.coolant * this.load.coolant;
      this.heat = Math.max(0, this.heat - cooled);
      this.points += 20;
      this.emit('crystal', it, { cooled, data: this.gain(DATA.crystal) });
    } else if (it.kind === 'cell') {
      s.cells++;
      this.charge(ENERGY.cell);
      this.points += 20;
      this.emit('cell', it, { energy: ENERGY.cell });
    } else if (it.kind === 'orb') {
      s.orbs++;
      this.points += 5 + this.combo;
      this.emit('orb', it, { data: this.gain(DATA.orb * (1 + this.combo * 0.1)) });
    } else if (it.kind === 'ring') {
      s.rings++;
      this.ringRun = it.index === 0 ? 1 : this.ringRun + 1;
      const full = this.ringRun === it.of;
      if (full) s.runs++;
      this.charge(ENERGY.ring);
      this.surge = 1.3;
      this.points += 25 + (full ? 100 : 0);
      this.emit('ring', it, { data: this.gain(DATA.ring * (full ? 3 : 1)), full });
    }
  }

  // --- abilities ------------------------------------------------------------------

  raiseShield() {
    if (this.over || this.shield > 0) return false;
    if (this.energy < this.load.shieldCost) { this.emit('denied', 'shield'); return false; }
    this.energy -= this.load.shieldCost;
    this.shield = this.load.shieldTime;
    this.emit('shield');
    return true;
  }

  firePulse() {
    if (this.over || !this.load.pulse) return false;
    if (this.energy < ENERGY.pulseCost) { this.emit('denied', 'pulse'); return false; }
    this.energy -= ENERGY.pulseCost;
    const n = this.field.clear(0, this.load.pulse);
    this.events.lanes.length = 0;
    this.stats.cleared += n;
    this.points += n * 15;
    this.emit('pulse', n);
    return true;
  }

  // --- set pieces -------------------------------------------------------------------

  hold(e, dt) {
    if (e.kind === 'comet') {
      this.sheltered = true;
      this.stats.cometTime += dt;
      this.gain(DATA.comet * dt);
    }
  }

  eventEnd(e) {
    if (e.kind === 'storm') {
      this.stats.storms++;
      if (this.noHitEvent) this.stats.cleanStorms++;
      this.emit('eventEnd', e, { data: this.gain(DATA.storm * (this.noHitEvent ? 1.5 : 1)), clean: this.noHitEvent });
      this.points += 200;
    } else if (e.kind === 'uplink') {
      if (e.done) {
        const sent = this.data * DATA.uplinkBonus;
        this.stats.uplinks++;
        this.banked += sent;
        this.data = 0;
        this.points += 150;
        this.emit('eventEnd', e, { sent });
      } else this.emit('eventEnd', e, { missed: true });
    } else if (e.kind === 'comet') {
      if (e.hold > 1.5) this.stats.comets++;
      this.emit('eventEnd', e, { held: e.hold });
    } else if (e.kind === 'flare') {
      this.stats.flares++;
      this.points += 200;
      this.emit('eventEnd', e, { data: this.gain(DATA.storm * (this.noHitEvent ? 1.5 : 1)), clean: this.noHitEvent });
    }
  }

  // --- endings ------------------------------------------------------------------------

  breach(cause) {
    this.over = true;
    this.cause = cause;
    this.lost = this.data * DATA.lostOnBreach;
    this.banked += this.data - this.lost;
    this.data = 0;
    this.emit('breach', cause);
  }

  complete() {
    this.over = true;
    this.won = true;
    this.lost = 0;
    this.banked += this.data;
    this.data = 0;
    this.emit('complete');
  }

  // Leaving early sends what is on board, minus the same loss as a breach.
  abort() {
    if (this.over) return;
    this.over = true;
    this.cause = 'abort';
    this.lost = this.data * DATA.lostOnBreach;
    this.banked += this.data - this.lost;
    this.data = 0;
  }

  get kms() { return this.speed * PACE.kmPerUnit; }
  get tempC() { return lerp(HEAT.shieldMinC, HEAT.shieldMaxC, clamp01(this.heat / 100)); }
  // Reached the surface itself, not just won: some missions end far above it.
  get touched() { return this.won && this.travel >= SUN.diveLength * 0.999; }

  get progress() { return clamp((this.travel - this.origin) / Math.max(this.finish - this.origin, 1), 0, 1); }
}
