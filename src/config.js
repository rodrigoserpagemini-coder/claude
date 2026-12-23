import { clamp01 } from './core/math.js';

// World scale: 1 unit ≈ half the ship's length. Speeds are in units per second.
export const WORLD = {
  tubeRadius: 6,         // magnetic flux tube that bounds the corridor
  moveRadius: 4.6,       // how far from the axis the ship may fly
  shipRadius: 0.5,       // collision radius
  grazeMargin: 0.8,      // extra clearance that still counts as a graze
  spawnZ: -270,          // where hazards and pickups appear
  despawnZ: 13,          // where they are recycled
  radarRange: 180,
};

export const PACE = {
  startSpeed: 40,
  maxExtraSpeed: 44,
  speedRamp: 6000,       // travel units for the ramp to reach ~63%
  kmPerUnit: 3.2,        // speed readout: units/s → km/s
  boostMult: 1.45,
  surgeMult: 1.22,       // free push from a switchback ring
};

// Heliocentric distance in solar radii (R☉).
export const SUN = {
  startRadii: 20,
  endRadii: 1.05,
  diveLength: 22000,     // travel units from 20 R☉ to the photosphere
  parkerRadii: 9.86,     // Parker Solar Probe perihelion, 24 Dec 2024
  parkerSpeed: 191.7,    // km/s at that perihelion
  alfvenRadii: 18.8,     // where Parker first crossed into the corona, 28 Apr 2021
  earthRadii: 215,       // 1 AU in solar radii, for the sunlight readout
};

export const HEAT = {
  start: 12,
  baseRate: 1.7,         // %/s at the start of a dive
  depthRate: 3.3,        // extra %/s at full depth
  boostRate: 2.0,        // extra %/s while boosting
  stormMult: 1.35,       // multiplier during a coronal mass ejection
  coolant: 20,
  hit: 26,
  comet: 7,              // %/s shed while flying in a comet's shadow
  shieldMinC: 320,       // shield temperature readout range
  shieldMaxC: 1650,
};

export const ENERGY = {
  max: 100,
  start: 45,
  passive: 1.8,          // %/s
  graze: 9,
  cell: 35,
  ring: 14,
  boostDrain: 22,        // %/s
  shieldCost: 55,
  shieldTime: 3.2,       // s
  pulseCost: 45,
  pulseRange: 95,        // units ahead cleared by a magnetic pulse
};

// Science data is the campaign currency. It rides on board until transmitted.
export const DATA = {
  orb: 1,
  graze: 1,
  ring: 4,
  crystal: 2,
  comet: 5,              // per second in the shadow
  storm: 30,
  zone: 15,
  lostOnBreach: 0.5,     // share of untransmitted data lost when the shield fails
  uplinkBonus: 1.25,     // multiplier for data sent through an Earth link
};

// The five regions of the dive. Each is seen the way solar observatories see
// it: Parker's white-light camera first, then the extreme-ultraviolet channels
// of NASA's Solar Dynamics Observatory, whose official false colours give every
// region its palette.
export const ZONES = [
  {
    id: 'wind', name: 'Vento solar', from: 20,
    filter: 'Luz visível', ui: '#ffcf87',
    note: 'O gás do Sol escapa a até 800 km/s. As ondas em S nas linhas de campo são os “switchbacks” que a Parker encontrou.',
    space: ['#02030a', '#0a1230'], corona: ['#ffe2b8', '#5f86d8'], coronaGain: 0.85,
    sun: ['#8a3d06', '#ff9d2e', '#fff0cf'], sunGain: 1.55, rim: '#ff8a3a',
    line: ['#6f9bff', '#ffdca6'], lineGain: 0.6, stars: 1,
    arcade: ['#7fa6ff', '#ffe0b0'], arcadeGain: 0.35,
    key: '#ffdcae', fill: '#31457e', bounce: '#1c2446',
  },
  {
    id: 'outer', name: 'Coroa externa', from: 14,
    filter: 'Filtro 211 Å', ui: '#f0a6ff',
    note: 'Plasma a 2 milhões de graus, torcido pelo campo magnético do Sol.',
    space: ['#07020c', '#200a30'], corona: ['#ffc4f2', '#a04bd0'], coronaGain: 0.8,
    sun: ['#22062e', '#b04fc0', '#ffe3ff'], sunGain: 1.5, rim: '#ff6fd0',
    line: ['#c66bff', '#ff9d7a'], lineGain: 0.6, stars: 0.6,
    arcade: ['#b965f0', '#ffb39a'], arcadeGain: 0.5,
    key: '#ffd0f4', fill: '#5a2a78', bounce: '#3a1250',
  },
  {
    id: 'inner', name: 'Coroa interna', from: 9,
    filter: 'Filtro 171 Å', ui: '#ffc857',
    note: 'Laços coronais: arcos de plasma presos às manchas solares, muito maiores que a Terra.',
    space: ['#060301', '#241203'], corona: ['#ffe2a0', '#c07a1c'], coronaGain: 0.7,
    sun: ['#1c0d01', '#b8741a', '#fff0b8'], sunGain: 1.15, rim: '#ffc860',
    line: ['#cf8a24', '#ffe2a6'], lineGain: 0.44, stars: 0.3,
    arcade: ['#b06a14', '#ffd890'], arcadeGain: 0.72,
    key: '#ffe0a0', fill: '#7a4a14', bounce: '#b0701c',
  },
  {
    id: 'active', name: 'Região ativa', from: 5,
    filter: 'Filtro 131 Å', ui: '#7ff5ea',
    note: 'Aqui nascem as erupções: o campo se rompe, se reconecta e aquece o plasma a 10 milhões de graus.',
    space: ['#010608', '#04242a'], corona: ['#b8fff6', '#178a92'], coronaGain: 0.5,
    sun: ['#01161a', '#0f7f88', '#dcfffb'], sunGain: 0.95, rim: '#6ff5ea',
    line: ['#35d6d6', '#d6fffa'], lineGain: 0.42, stars: 0.18,
    arcade: ['#1fa3a8', '#c8fffa'], arcadeGain: 0.75,
    key: '#d2fff8', fill: '#14606a', bounce: '#1fa6a8',
  },
  {
    id: 'chromo', name: 'Cromosfera', from: 2.5,
    filter: 'Filtro 304 Å', ui: '#ff8f70',
    note: 'Milhões de jatos de plasma, as espículas, sobem e caem a cada poucos minutos.',
    space: ['#070101', '#2c0605'], corona: ['#ffb48a', '#c02a12'], coronaGain: 0.4,
    sun: ['#1c0202', '#b3220c', '#ffd2a0'], sunGain: 0.95, rim: '#ff7a48',
    line: ['#ff5a34', '#ffd0a8'], lineGain: 0.34, stars: 0.08,
    arcade: ['#e0401f', '#ffc090'], arcadeGain: 0.55,
    key: '#ffc79c', fill: '#7a1c10', bounce: '#d03a1a',
  },
];

// 0 at 20 R☉, 1 at the photosphere.
export const depthAt = (dist) => clamp01(dist / SUN.diveLength);

export function radiiAt(dist) {
  const x = 1 - depthAt(dist);
  return SUN.endRadii + (SUN.startRadii - SUN.endRadii) * x * x;
}

// Inverse of radiiAt: travel needed to reach a given distance from the Sun.
export function distForRadii(radii) {
  const y = (radii - SUN.endRadii) / (SUN.startRadii - SUN.endRadii);
  return (1 - Math.sqrt(clamp01(y))) * SUN.diveLength;
}

export const baseSpeedAt = (dist) =>
  PACE.startSpeed + PACE.maxExtraSpeed * (1 - Math.exp(-dist / PACE.speedRamp));

// Sunlight relative to Earth's: falls off with the square of distance.
export const sunlightAt = (radii) => (SUN.earthRadii / radii) ** 2;

export function zoneIndex(radii) {
  let i = 0;
  while (i < ZONES.length - 1 && radii <= ZONES[i + 1].from) i++;
  return i;
}
