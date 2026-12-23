import { DATA, ENERGY, SUN, ZONES } from '../config.js';
import { Rng } from '../core/math.js';
import { BASE_LOADOUT } from './Dive.js';

const num = (v, d = 1) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

// --- hangar ----------------------------------------------------------------------

// apply(load, level) edits a copy of the base loadout; `gain` describes a level.
export const UPGRADES = [
  {
    id: 'shield', name: 'Escudo de carbono', effect: 'Batidas esquentam menos',
    cost: [110, 260, 560, 1100], gain: (n) => `−${[12, 24, 35, 45][n - 1]} % de calor por batida`,
    apply: (l, n) => { l.hitDamage = [1, 0.88, 0.76, 0.65, 0.55][n]; },
  },
  {
    id: 'radiator', name: 'Radiadores', effect: 'A nave esquenta mais devagar',
    cost: [120, 290, 620, 1200], gain: (n) => `−${[9, 18, 26, 34][n - 1]} % de aquecimento`,
    apply: (l, n) => { l.heatRate = [1, 0.91, 0.82, 0.74, 0.66][n]; },
  },
  {
    id: 'coolant', name: 'Circuito de resfriamento', effect: 'Cada cristal resfria mais',
    cost: [100, 250, 540], gain: (n) => `+${[15, 30, 50][n - 1]} % por cristal`,
    apply: (l, n) => { l.coolant = [1, 1.15, 1.3, 1.5][n]; },
  },
  {
    id: 'capacitor', name: 'Capacitor', effect: 'Mais energia e recarga mais rápida',
    cost: [90, 230, 500], gain: (n) => `${[115, 130, 150][n - 1]} de energia, recarga +${[30, 60, 100][n - 1]} %`,
    apply: (l, n) => { l.energyMax = [100, 115, 130, 150][n]; l.energyRate = [1, 1.3, 1.6, 2][n]; },
  },
  {
    id: 'thrusters', name: 'Propulsores', effect: 'Nave mais ágil; acelerar esquenta menos',
    cost: [100, 250, 540], gain: (n) => `agilidade +${[12, 25, 40][n - 1]} %, aceleração −${[20, 40, 60][n - 1]} % de calor`,
    apply: (l, n) => { l.agility = [1, 1.12, 1.25, 1.4][n]; l.boostHeat = [1, 0.8, 0.6, 0.4][n]; },
  },
  {
    id: 'coil', name: 'Bobina magnética', effect: 'Escudo magnético mais longo e barato',
    cost: [100, 250, 540], gain: (n) => `${num([3.9, 4.7, 5.6][n - 1])} s por ${[50, 45, 40][n - 1]} de energia`,
    apply: (l, n) => { l.shieldTime = [ENERGY.shieldTime, 3.9, 4.7, 5.6][n]; l.shieldCost = [ENERGY.shieldCost, 50, 45, 40][n]; },
  },
  {
    id: 'collector', name: 'Coletor', effect: 'Recolhe de mais longe e rende mais dados',
    cost: [90, 230, 500], gain: (n) => `alcance +${[30, 60, 95][n - 1]} %, dados +${[10, 20, 35][n - 1]} %`,
    apply: (l, n) => { l.reach = [0, 0.35, 0.7, 1.1][n]; l.dataGain = [1, 1.1, 1.2, 1.35][n]; },
  },
  {
    id: 'pulse', name: 'Pulso magnético', effect: 'Desfaz os obstáculos à frente', key: 'Q',
    cost: [160, 320, 640], gain: (n) => `limpa ${[95, 130, 170][n - 1]} unidades por ${ENERGY.pulseCost} de energia`,
    apply: (l, n) => { l.pulse = [0, ENERGY.pulseRange, 130, 170][n]; },
  },
  {
    id: 'nav', name: 'Computador de rota', effect: 'Marca no visor o próximo ponto seguro',
    cost: [140], gain: () => 'rota sempre visível',
    apply: () => {},
  },
];

export function loadoutFor(levels = {}) {
  const l = { ...BASE_LOADOUT };
  for (const u of UPGRADES) u.apply(l, Math.min(levels[u.id] ?? 0, u.cost.length));
  return l;
}

// Losing the same mission several times in a row brings help from the ground, a
// little more each time, so nobody stays stuck. The first win ends it.
export const HELP = { most: 5, hit: 0.14, heat: 0.1 };
export function reinforce(load, losses = 0) {
  const n = Math.min(losses, HELP.most);
  return { ...load, hitDamage: load.hitDamage * (1 - HELP.hit * n), heatRate: load.heatRate * (1 - HELP.heat * n) };
}

// --- missions ----------------------------------------------------------------------

// goal.value(dive) counts toward goal.need; distance missions end at `to`.
const distance = (to) => ({ type: 'radii', to });
const count = (type, need, value, unit) => ({ type, need, value, unit });

export const MISSIONS = [
  {
    id: 'contact', name: 'Primeiro contato', from: 20, to: 14, goal: distance(14),
    brief: 'Aprenda a pilotar a Ícaro-1 e desça até a coroa externa.',
    fact: 'A 20 raios solares o Sol já brilha 115 vezes mais forte que na Terra.',
    rules: { tempo: 1.4, first: 30, only: { uplink: 1 }, heat: 0.45, damage: 0.5 }, guide: true, tutorial: true,
    stars: [['Conclua a missão', () => true], ['Passe raspando em 5 obstáculos', (d) => d.stats.grazes >= 5], ['Termine com o escudo abaixo de 30 %', (d) => d.heat < 30]],
  },
  {
    id: 'parker', name: 'Recorde da Parker', from: 20, to: SUN.parkerRadii, goal: distance(SUN.parkerRadii),
    brief: 'Chegue mais perto do Sol do que qualquer nave já chegou.',
    fact: 'Em 24 de dezembro de 2024 a sonda Parker, da NASA, passou a 9,86 raios do centro do Sol, a 192 km/s.',
    rules: { tempo: 1.15, heat: 0.92, damage: 0.85 },
    stars: [['Conclua a missão', () => true], ['Faça uma transmissão para a Terra', (d) => d.stats.uplinks >= 1], ['Bata no máximo 2 vezes', (d) => d.stats.hits <= 2]],
  },
  {
    id: 'ejection', name: 'Ejeção', from: 13.5, goal: count('storms', 3, (d) => d.stats.storms, 'ejeções'),
    brief: 'Sobreviva a três ejeções de massa coronal.',
    fact: 'Uma ejeção de massa coronal lança bilhões de toneladas de plasma. Quando atinge a Terra, provoca auroras e pode derrubar redes elétricas.',
    rules: { first: 7, every: [9, 12], only: { storm: 1 }, tempo: 1.25, coolant: 1.7, heat: 0.66, damage: 0.8 },
    stars: [['Conclua a missão', () => true], ['Atravesse uma ejeção sem bater', (d) => d.stats.cleanStorms >= 1], ['Atravesse as três sem bater', (d) => d.stats.cleanStorms >= 3]],
  },
  {
    id: 'relay', name: 'Linha direta', from: 12, goal: count('banked', 240, (d) => d.banked, 'Gb'),
    brief: 'Colete dados e transmita 240 Gb nas janelas de enlace com a Terra.',
    fact: 'As antenas de Goldstone, Madri e Camberra se revezam para que sempre haja uma voltada para a nave.',
    rules: { first: 12, every: [11, 15], only: { uplink: 3, comet: 1.4 }, orbs: 0.85 },
    stars: [['Conclua a missão', () => true], ['Faça uma sequência de 8 raspões', (d) => d.stats.maxCombo >= 8], ['Abrigue-se na sombra de um cometa', (d) => d.stats.comets >= 1]],
  },
  {
    id: 'forest', name: 'Floresta de laços', from: 9, to: 5, goal: distance(5),
    brief: 'Atravesse o labirinto de laços coronais até a região ativa.',
    fact: 'Um único laço coronal pode ter dez vezes o tamanho da Terra e plasma a mais de um milhão de graus.',
    rules: { mix: { 2: { spiral: 3, doubleArc: 2.4, weave: 2, curtainRun: 1.6, helix: 1.2, rings: 1 } }, first: 26 },
    stars: [['Conclua a missão', () => true], ['Passe raspando em 15 obstáculos', (d) => d.stats.grazes >= 15], ['Bata no máximo 2 vezes', (d) => d.stats.hits <= 2]],
  },
  {
    id: 'xclass', name: 'Classe X', from: 5, goal: count('flares', 3, (d) => d.stats.flares, 'erupções'),
    brief: 'Aguente três erupções solares da classe mais forte.',
    fact: 'Uma erupção de classe X libera em minutos a energia de bilhões de bombas de hidrogênio.',
    rules: { first: 6, every: [7, 10], only: { flare: 1 }, tempo: 1.2, coolant: 1.8, heat: 0.72 },
    stars: [['Conclua a missão', () => true], ['Bata no máximo 3 vezes', (d) => d.stats.hits <= 3], ['Não deixe o escudo passar de 80 %', (d) => d.stats.maxHeat <= 80]],
  },
  {
    id: 'chromo', name: 'Cromosfera', from: 2.5, to: 1.25, goal: distance(1.25),
    brief: 'Voe rente à superfície, entre milhões de jatos de plasma.',
    fact: 'As espículas sobem a 100 km/s e desaparecem em poucos minutos. Há uns 10 milhões delas ao mesmo tempo.',
    rules: { mix: { 4: { spicules: 4, jaws: 2.6, curtain: 1, rotor: 1, spiral: 1 } }, first: 18 },
    stars: [['Conclua a missão', () => true], ['Bata no máximo 2 vezes', (d) => d.stats.hits <= 2], ['Acelere por 8 segundos', (d) => d.stats.boostTime >= 8]],
  },
  {
    id: 'touch', name: 'Tocar o Sol', from: 20, to: SUN.endRadii, goal: distance(SUN.endRadii),
    brief: 'O mergulho completo: do vento solar à superfície.',
    fact: 'Nenhuma nave real chegaria tão perto: a fotosfera está a 5.500 graus e a coroa acima dela passa de um milhão.',
    rules: {},
    stars: [['Conclua a missão', () => true], ['Bata no máximo 5 vezes', (d) => d.stats.hits <= 5], ['Chegue em menos de 4 min 40 s', (d) => d.time < 280]],
  },
];

export const STAR_REWARD = [60, 40, 40];        // Gb for each star, once

// --- daily challenge -----------------------------------------------------------------

export const MODIFIERS = [
  { id: 'fury', name: 'Sol furioso', text: 'Ejeções e erupções uma atrás da outra', rules: { first: 10, every: [9, 13], only: { storm: 2, flare: 1.4 } } },
  { id: 'tailwind', name: 'Vento a favor', text: 'Tudo 15 % mais rápido, pontos ×1,3', rules: { speed: 1.15 }, points: 1.3 },
  { id: 'thin', name: 'Escudo fino', text: 'Batidas doem mais, pontos ×1,4', load: { hitDamage: 1.3 }, points: 1.4 },
  { id: 'comets', name: 'Chuva de cometas', text: 'Cometas a todo momento, pouco resfriamento', rules: { first: 9, every: [6, 10], only: { comet: 1 }, coolant: 0.6 } },
  { id: 'dense', name: 'Campo denso', text: 'Obstáculos mais próximos, pontos ×1,3', rules: { tempo: 0.88 }, points: 1.3 },
  { id: 'charged', name: 'Alta tensão', text: 'Energia em dobro, calor +20 %', load: { energyRate: 3, energyMax: 150 }, rules: { heat: 1.2 } },
  { id: 'harvest', name: 'Safra de dados', text: 'Trilhas de dados por toda parte', rules: { orbs: 1 }, load: { dataGain: 1.5 } },
  { id: 'relay', name: 'Céu aberto', text: 'Janelas de enlace frequentes', rules: { first: 10, every: [8, 12], only: { uplink: 1 } } },
];

// Everyone flies the same mid-level ship, so scores can be compared.
const DAILY_LEVELS = { shield: 2, radiator: 2, coolant: 1, capacitor: 1, thrusters: 1, coil: 1, collector: 1, pulse: 1 };

export function dayKey(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function dailyFor(date = new Date()) {
  const key = dayKey(date);
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const rng = new Rng(h);
  const anniversary = date.getMonth() === 11 && date.getDate() === 24;
  const first = rng.int(0, MODIFIERS.length - 1);
  // Two modifiers that don't both claim the schedule of set pieces.
  let second;
  do { second = rng.int(0, MODIFIERS.length - 1); } while (second === first || (MODIFIERS[first].rules?.only && MODIFIERS[second].rules?.only));
  const mods = [MODIFIERS[first], MODIFIERS[second]];
  const load = loadoutFor(DAILY_LEVELS);
  const rules = {};
  let points = 1;
  for (const m of mods) {
    for (const [k, v] of Object.entries(m.load ?? {})) load[k] = k === 'energyMax' ? v : load[k] * v;
    Object.assign(rules, m.rules);
    points *= m.points ?? 1;
  }
  return {
    key, seed: h, mods, load, rules, points, anniversary, years: date.getFullYear() - 2024,
    label: date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' }),
  };
}

// --- achievements ----------------------------------------------------------------------

// test(dive, save, mode) runs when a dive ends; `mode` is mission, free or daily.
export const ACHIEVEMENTS = [
  { id: 'alfven', name: 'Dentro da coroa', text: 'Cruze a superfície de Alfvén, a 18,8 raios', test: (d) => d.radii <= SUN.alfvenRadii },
  { id: 'parker', name: 'Além da Parker', text: 'Passe de 9,86 raios do centro do Sol', test: (d) => d.radii < SUN.parkerRadii },
  { id: 'inner', name: 'Milhão de graus', text: 'Alcance a região ativa', test: (d) => d.zone >= 3 },
  { id: 'chromo', name: 'Céu vermelho', text: 'Alcance a cromosfera', test: (d) => d.zone >= 4 },
  { id: 'touch', name: 'Tocar o Sol', text: 'Chegue à superfície', test: (d) => d.touched },
  { id: 'fullTouch', name: 'De ponta a ponta', text: 'Vá de 20 raios à superfície num só mergulho', test: (d) => d.touched && d.from >= 20 },
  { id: 'close', name: 'Por um triz', text: 'Dê 10 raspões de altíssimo risco num mergulho', test: (d) => d.stats.close >= 10 },
  { id: 'combo', name: 'Dança com o fogo', text: 'Faça uma sequência de 10 raspões', test: (d) => d.stats.maxCombo >= 10 },
  { id: 'clean', name: 'Sem um arranhão', text: 'Fique 60 segundos num mergulho sem bater', test: (d) => d.stats.hits === 0 && d.time >= 60 },
  { id: 'storm', name: 'Olho da tempestade', text: 'Atravesse uma ejeção sem bater', test: (d) => d.stats.cleanStorms >= 1 },
  { id: 'flare', name: 'Classe X', text: 'Sobreviva a uma erupção solar', test: (d) => d.stats.flares >= 1 },
  { id: 'comet', name: 'Carona na cauda', text: 'Abrigue-se em 2 cometas no mesmo mergulho', test: (d) => d.stats.comets >= 2 },
  { id: 'uplink', name: 'Alô, Terra', text: 'Faça sua primeira transmissão', test: (d) => d.stats.uplinks >= 1 },
  { id: 'rings', name: 'Surfista magnético', text: 'Atravesse 3 séries completas de anéis', test: (d) => d.stats.runs >= 3 },
  { id: 'ice', name: 'Sangue-frio', text: 'Passe de 9,86 raios sem o escudo ultrapassar 50 %', test: (d) => d.radii < SUN.parkerRadii && d.from >= 20 && d.stats.maxHeat <= 50 },
  { id: 'edge', name: 'No limite', text: 'Chegue a 95 % de calor e volte a menos de 40 %', test: (d) => d.comeback },
  { id: 'data', name: 'Arquivo solar', text: 'Junte 2.000 Gb ao longo da carreira', test: (d, s) => s.totals.data >= 2000 },
  { id: 'upgrade', name: 'Mão na massa', text: 'Leve uma melhoria ao nível máximo', test: (d, s) => UPGRADES.some((u) => u.cost.length > 1 && (s.levels[u.id] ?? 0) >= u.cost.length) },
  { id: 'stars', name: 'Constelação', text: 'Ganhe 16 estrelas nas missões', test: (d, s) => starTotal(s) >= 16 },
  { id: 'daily', name: 'Ritual diário', text: 'Voe o desafio em 3 dias diferentes', test: (d, s) => Object.keys(s.daily).length >= 3 },
];

export const starTotal = (save) => Object.values(save.stars).reduce((a, s) => a + s.filter(Boolean).length, 0);

// --- liveries ----------------------------------------------------------------------------

export const LIVERIES = [
  { id: 'icaro', name: 'Ícaro', band: '#ff6a1a', hull: '#e9e4da', trail: '#7fdcff', glow: '#5cf2ff', need: null },
  { id: 'parker', name: 'Parker', band: '#d9a13a', hull: '#f4efe6', trail: '#ffe0a0', glow: '#ffd27a', need: 'Passe do recorde da Parker', test: (s) => !!s.badges.parker },
  { id: 'f211', name: '211 Å', band: '#b04fc0', hull: '#dcd2e4', trail: '#f0a6ff', glow: '#e08cff', need: 'Ganhe 5 estrelas', test: (s) => starTotal(s) >= 5 },
  { id: 'f131', name: '131 Å', band: '#0f9f9c', hull: '#d2e2e0', trail: '#7ff5ea', glow: '#6ff5ea', need: 'Ganhe 12 estrelas', test: (s) => starTotal(s) >= 12 },
  { id: 'comet', name: 'Cometa', band: '#4d8dff', hull: '#dfe9f5', trail: '#bfe4ff', glow: '#9fd2ff', need: 'Conquista “Carona na cauda”', test: (s) => !!s.badges.comet },
  { id: 'f304', name: '304 Å', band: '#d0281a', hull: '#3a2622', trail: '#ff8f70', glow: '#ff7a48', need: 'Alcance a cromosfera', test: (s) => !!s.badges.chromo },
  { id: 'eclipse', name: 'Eclipse', band: '#ffe9b0', hull: '#17161a', trail: '#fff3d0', glow: '#fff0c4', need: 'Toque o Sol', test: (s) => !!s.badges.touch },
];

export const zoneOf = (radii) => ZONES.findLast((z) => radii <= z.from) ?? ZONES[0];
export { DATA };
