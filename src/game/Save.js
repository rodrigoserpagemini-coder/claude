const KEY = 'mergulho-solar:save';

const DEFAULTS = {
  v: 3,
  gb: 0,                    // science data available to spend in the hangar
  levels: {},               // upgrade id → level
  stars: {},                // mission id → [bool, bool, bool]
  badges: {},               // achievement id → timestamp
  livery: 'icaro',
  best: null,               // closest full dive: { radii, points, time, date }
  bestPoints: 0,
  deepest: 20,              // closest point in any mode; unlocks starting regions
  daily: {},                // day → { points, radii, tries }
  dives: [],                // recent history: { r, p, m, won, d }
  totals: { dives: 0, data: 0, time: 0, grazes: 0, hits: 0, uplinks: 0, storms: 0 },
  seen: {},                 // one-time hints already shown
  settings: {
    quality: 'auto', music: 0.7, sfx: 0.85, muted: false, sens: 1, invertY: false,
    calm: false, voice: false, guide: true, view: 'chase',
  },
};

const clone = (o) => JSON.parse(JSON.stringify(o));

// Progress lives in the browser. When storage is blocked (private windows,
// embedded pages) the game still runs and simply forgets on reload.
export class Save {
  constructor() {
    this.data = clone(DEFAULTS);
    const raw = this.read(KEY);
    if (raw && raw.v === 3) this.merge(raw);
    else {
      this.migrate();
      this.data.settings.calm = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    }
  }

  read(key) {
    try { const v = localStorage.getItem(key); return v == null ? null : JSON.parse(v); } catch { return null; }
  }

  merge(raw) {
    const d = this.data;
    for (const k of Object.keys(d)) {
      if (raw[k] === undefined || raw[k] === null) continue;
      if (typeof d[k] === 'object' && d[k] && !Array.isArray(d[k])) Object.assign(d[k], raw[k]);
      else d[k] = raw[k];
    }
  }

  // Bring over records from the first versions of the game.
  migrate() {
    const log = this.read('mergulho-solar:log');
    if (Array.isArray(log) && log.length) {
      const radii = log.map((e) => e?.radii).filter((r) => Number.isFinite(r) && r > 1 && r <= 20);
      if (radii.length) {
        const best = Math.min(...radii);
        this.data.best = { radii: best, points: 0, time: 0, date: Date.now() };
        this.data.deepest = best;
        this.data.dives = radii.slice(-8).map((r) => ({ r, p: 0, m: 'free', won: false, d: 0 }));
      }
    }
    const view = this.read('mergulho-solar:view');
    if (view === 'cockpit') this.data.settings.view = 'cockpit';
  }

  write() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable */ }
  }

  reset() {
    const { settings } = this.data;
    this.data = clone(DEFAULTS);
    this.data.settings = settings;
    this.write();
  }
}
