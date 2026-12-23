import { SUN } from '../config.js';

const KEY = 'mergulho-solar:save';

// The saved game, field by field. Each reader takes whatever was stored and
// returns something valid, so a damaged or hand-edited save loses only what
// makes no sense and never stops the game from opening. Reading an empty object
// gives a fresh start.
const number = (or, lo = 0, hi = 1e15) => (v) => (Number.isFinite(v) ? Math.min(Math.max(v, lo), hi) : or);
const flag = (or) => (v) => (typeof v === 'boolean' ? v : or);
const oneOf = (or, ...more) => (v) => ([or, ...more].includes(v) ? v : or);
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const record = (fields) => (v) => { const o = plain(v); return Object.fromEntries(Object.entries(fields).map(([k, read]) => [k, read(o[k])])); };
const map = (read) => (v) => Object.fromEntries(Object.entries(plain(v)).map(([k, x]) => [k, read(x)]).filter(([, x]) => x !== null));
const list = (read) => (v) => (Array.isArray(v) ? v : []).map(read).filter((x) => x !== null);
const having = (key, read) => (v) => (Number.isFinite(v?.[key]) ? read(v) : null);

const count = number(0), radii = number(SUN.startRadii, 1, SUN.startRadii);

const read = record({
  v: () => 3,
  gb: count,                                        // science data to spend in the hangar
  levels: map(number(0, 0, 9)),                     // upgrade id → level
  stars: map((v) => (Array.isArray(v) ? [0, 1, 2].map((i) => !!v[i]) : null)),
  losses: map(count),                               // mission id → lost in a row
  badges: map(number(null)),                        // achievement id → when
  livery: (v) => (typeof v === 'string' ? v : 'icaro'),
  best: having('radii', record({ radii, points: count, time: count, date: count })),   // closest full dive
  bestPoints: count,
  deepest: radii,                                   // in any mode; unlocks starting regions
  daily: map(having('points', record({ points: count, radii: number(99), tries: count }))),
  dives: list(having('r', record({ r: radii, p: count, m: oneOf('free', 'mission', 'daily'), won: flag(false), d: count }))),
  totals: record({ dives: count, data: count, time: count, grazes: count, hits: count, uplinks: count, storms: count }),
  settings: record({
    quality: oneOf('auto', 'low', 'medium', 'high', 'ultra'), view: oneOf('chase', 'cockpit'),
    music: number(0.7, 0, 1), sfx: number(0.85, 0, 1), sens: number(1, 0.5, 2),
    muted: flag(false), invertY: flag(false), calm: flag(false), voice: flag(false), guide: flag(true),
  }),
});

// Progress lives in the browser. When storage is blocked (private windows,
// embedded pages) the game still runs and simply forgets on reload.
export class Save {
  constructor() {
    const raw = this.load(KEY);
    this.data = read(raw);
    if (raw?.v === 3) return;
    this.migrate();
    this.data.settings.calm = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  load(key) {
    try { const v = localStorage.getItem(key); return v == null ? null : JSON.parse(v); } catch { return null; }
  }

  // Bring over records from the first versions of the game.
  migrate() {
    const log = this.load('mergulho-solar:log');
    if (Array.isArray(log) && log.length) {
      const past = log.map((e) => e?.radii).filter((r) => Number.isFinite(r) && r > 1 && r <= SUN.startRadii);
      if (past.length) {
        const best = Math.min(...past);
        this.data.best = { radii: best, points: 0, time: 0, date: Date.now() };
        this.data.deepest = best;
        this.data.dives = past.slice(-8).map((r) => ({ r, p: 0, m: 'free', won: false, d: 0 }));
      }
    }
    if (this.load('mergulho-solar:view') === 'cockpit') this.data.settings.view = 'cockpit';
  }

  write() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable */ }
  }

  reset() {
    this.data = { ...read(), settings: this.data.settings };
    this.write();
  }
}
