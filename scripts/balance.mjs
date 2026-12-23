// Measures the difficulty of every mission by flying it with simulated pilots:
//   npm run balance            40 flights per mission and skill
//   npm run balance -- 100 0,3 100 flights, only the first and fourth missions
// The rules (Dive, Field, Director, Events) don't touch the renderer, so the
// real game code runs here as it is. Each line shows, per skill, the share of
// first flights won, the tries nine players in ten need to win (counting the
// help that comes after each loss), the median time, hits and data banked, and
// how often each star is earned.
import { Dive } from '../src/game/Dive.js';
import { MISSIONS, loadoutFor, reinforce } from '../src/game/campaign.js';
import { WORLD } from '../src/config.js';

// A pilot with human limits: sees only so far ahead, decides a few times a
// second, and never lands exactly where it aims.
const SKILL = {
  novato:  { look: 0.85, react: 0.36, lag: 0.22, err: 0.75, blind: 0.17, boost: 0, abil: 0.15 },
  medio:   { look: 1.15, react: 0.26, lag: 0.16, err: 0.45, blind: 0.07, boost: 0.2, abil: 0.5 },
  bom:     { look: 1.4, react: 0.2, lag: 0.12, err: 0.28, blind: 0.03, boost: 0.35, abil: 0.8 },
  perito:  { look: 1.7, react: 0.15, lag: 0.09, err: 0.16, blind: 0.01, boost: 0.5, abil: 1 },
};
const GRID = [[0, 0]];
for (const r of [0.9, 1.8, 2.7, 3.6, 4.4]) for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283 + r; GRID.push([Math.cos(a) * r, Math.sin(a) * r]); }

function fly(opts, skill, { dt = 1 / 60, max = 600, seed = 1 } = {}) {
  let rs = seed * 7919 + 13;
  const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283 * rnd());
  const S = SKILL[skill];
  const d = new Dive(() => {});
  d.start(opts);
  let think = 0, tx = 0, ty = 0, boost = false; const queue = []; const seen = new Map();
  while (!d.over && d.time < max) {
    think -= dt;
    if (think <= 0) {
      think = S.react * (0.7 + 0.6 * rnd());
      const f = d.field, s = d.ship, v = d.speed;
      const ahead = f.items.filter((i) => !i.done && !i.cleared && (i.at - d.travel) / v < S.look && i.at > d.travel);
      const notice = (i) => { if (!seen.has(i)) seen.set(i, rnd() >= S.blind); return seen.get(i); };
      const haz = ahead.filter((i) => i.lethal && notice(i)), good = ahead.filter((i) => i.pickup);
      const e = d.events.now, lanes = d.events.lanes;
      let best = null, bc = 1e9;
      const cand = [...GRID, [s.x, s.y], ...good.map((g) => [g.x, g.y])];
      if (e && (e.kind === 'uplink' || e.kind === 'comet')) cand.push([e.x, e.y]);
      for (const [cx, cy] of cand) {
        let c = Math.hypot(cx - s.x, cy - s.y) * 0.25 + Math.hypot(cx, cy) * 0.05;
        const k = 7.5 * d.load.agility;
        for (const h of haz) {
          const t = (h.at - d.travel) / v, q = Math.exp(-k * t);
          const x = cx + (s.x - cx) * q, y = cy + (s.y - cy) * q;
          const cl = h.dist(x, y, d.time + t) - WORLD.shipRadius;
          if (cl < 0.55) c += (0.55 - cl) * 26 / (0.6 + t * 0.7) + (cl < 0 ? 30 / (0.5 + t) : 0);
        }
        for (const l of lanes) {
          // Where the ship will be while the beam burns matters; a beam still
          // charging is harmless, one already burning is a wall.
          const left = l.charge - l.t, gone = l.charge + l.burn - l.t;
          if (gone < 0) continue;
          const near = Math.min(...[0, 0.05, 0.1, 0.2, 0.35].map((t) => { const q = Math.exp(-k * t); return Math.hypot(cx + (s.x - cx) * q - l.x, cy + (s.y - cy) * q - l.y); }));
          const dd = (left < 0.35 ? near : Math.hypot(cx - l.x, cy - l.y)) - 1.55;
          if (dd < 0.35) c += (0.35 - dd) * (left < 0.35 ? 80 : 26);
        }
        for (const g of good) {
          const t = (g.at - d.travel) / v, q = Math.exp(-k * t);
          const m = Math.hypot(cx + (s.x - cx) * q - g.x, cy + (s.y - cy) * q - g.y);
          const w = g.kind === 'crystal' ? 1.5 + d.heat * 0.08 : g.kind === 'cell' ? 1.6 : g.kind === 'ring' ? 1.2 : 0.35;
          if (m < g.reach * 0.7) c -= w;
        }
        if (e && (e.kind === 'uplink' || e.kind === 'comet')) { const m = Math.hypot(cx - e.x, cy - e.y); if (m < 1.1) c -= e.kind === 'comet' ? 1.5 + d.heat * 0.05 : 2; }
        if (c < bc) { bc = c; best = [cx, cy]; }
      }
      queue.push([d.time + S.lag, best[0] + gauss() * S.err, best[1] + gauss() * S.err]);
      boost = S.boost > 0 && d.heat < 45 * S.boost + 20 && d.energy > 30 && haz.length < 3 && rnd() < S.boost;
      const th = d.field.threat(s.x, s.y, d.time, v, 0.3);
      if (th && rnd() < S.abil && d.energy >= d.load.shieldCost && d.heat > 40) d.raiseShield();
      if (d.load.pulse && haz.length > 4 && rnd() < S.abil * 0.3) d.firePulse();
    }
    while (queue.length && queue[0][0] <= d.time) [, tx, ty] = queue.shift();
    d.update(dt, { tx, ty, boost });
  }
  return d;
}

const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

const flights = Number(process.argv[2]) || 40;
const only = process.argv[3]?.split(',').map(Number);
// What a player has usually bought by the time each mission opens.
const HANGAR = [
  {}, { shield: 1 }, { shield: 1, radiator: 1, coil: 1 }, { shield: 1, radiator: 1, coolant: 1, coil: 1, collector: 1 },
  { shield: 2, radiator: 2, coolant: 1, coil: 1, collector: 1, pulse: 1 },
  { shield: 2, radiator: 2, coolant: 2, coil: 2, collector: 1, pulse: 1, thrusters: 1 },
  { shield: 3, radiator: 3, coolant: 2, coil: 2, collector: 2, pulse: 2, thrusters: 2 },
  { shield: 4, radiator: 4, coolant: 3, coil: 3, capacitor: 3, collector: 3, pulse: 3, thrusters: 3 },
];
MISSIONS.forEach((m, k) => {
  if (only && !only.includes(k)) return;
  const row = Object.keys(SKILL).map((skill) => {
    const time = [], hits = [], data = [], tries = [], stars = [0, 0, 0];
    let won = 0;
    for (let i = 0; i < flights; i++) {
      const attempt = (n) => fly({ from: m.from, to: m.to, goal: m.goal, rules: m.rules, loadout: reinforce(loadoutFor(HANGAR[k]), n), seed: 500 + i + n * 977 }, skill, { seed: i + 3 + n * 101 });
      const d = attempt(0);
      let n = 0;
      if (!d.won) do n++; while (n < 12 && !attempt(n).won);
      tries.push(n + 1);
      time.push(d.time); hits.push(d.stats.hits); data.push(d.banked);
      if (d.won) { won++; m.stars.forEach(([, test], j) => { if (test(d)) stars[j]++; }); }
    }
    const share = (n) => Math.round((n / flights) * 100);
    const nine = [...tries].sort((x, y) => x - y)[Math.floor(flights * 0.9)];
    return `${skill} ${share(won)}% (9 em 10 até a ${nine}ª) ${med(time).toFixed(0)}s ${med(hits)} batidas ${med(data).toFixed(0)} Gb ★${stars.map(share).join('/')}`;
  });
  console.log(m.name.padEnd(18), row.join('  |  '));
});
