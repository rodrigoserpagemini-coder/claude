// Rendering presets, best first. `scale` is the world's resolution relative to
// the canvas; the cockpit and HUD always draw at the canvas's own resolution,
// so instruments stay sharp on every step.
const STEPS = [
  { id: 'ultra', dpr: 2, scale: 1, samples: 4, levels: 6, density: 1, threads: 5, shadows: true, sparks: 1 },
  { id: 'high', dpr: 1.5, scale: 1, samples: 4, levels: 6, density: 1, threads: 5, shadows: true, sparks: 1 },
  { id: 'fine', dpr: 1.5, scale: 0.9, samples: 0, levels: 6, density: 0.9, threads: 4, shadows: true, sparks: 0.8 },
  { id: 'medium', dpr: 1.25, scale: 0.82, samples: 0, levels: 5, density: 0.75, threads: 3, shadows: true, sparks: 0.7 },
  { id: 'modest', dpr: 1, scale: 0.75, samples: 0, levels: 5, density: 0.6, threads: 3, shadows: false, sparks: 0.5 },
  { id: 'low', dpr: 1, scale: 0.6, samples: 0, levels: 4, density: 0.45, threads: 2, shadows: false, sparks: 0.4 },
  { id: 'minimum', dpr: 1, scale: 0.48, samples: 0, levels: 4, density: 0.3, threads: 2, shadows: false, sparks: 0.3 },
];
const NAMED = { ultra: 0, high: 1, medium: 3, low: 5 };
const MEMORY = 'mergulho-solar:gpu';

// A first guess from the graphics card's name; the frame rate decides after.
function guess(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  if (/swiftshader|llvmpipe|basic render|software/i.test(name)) return 6;
  if (/nvidia|geforce|rtx|gtx|radeon (rx|pro)|arc|apple m\d/i.test(name)) return 1;
  if (/adreno|mali|powervr|apple/i.test(name)) return 3;
  return 3;                           // integrated graphics and anything unknown
}

// Picks a preset and, on "auto", steps down whenever the game can't hold a
// smooth rate. It never steps back up mid-session, which would only oscillate;
// the next visit starts one step above where this one settled. If two steps in
// a row buy nothing, the limit is not the graphics card (a 30 Hz screen, a
// battery saver), so the picture goes back to how it was and stays there.
export class Quality {
  constructor(gl, apply) {
    this.apply = apply;
    this.mode = 'auto';
    let from = guess(gl);
    try { const m = Number(localStorage.getItem(MEMORY)); if (localStorage.getItem(MEMORY) !== null && m >= 0) from = Math.max(Math.min(m, 6) - 1, 0); } catch { /* storage unavailable */ }
    this.index = this.autoIndex = from;
    this.sum = 0; this.n = 0; this.slow = 0; this.hold = 2;
    this.trail = [];                  // rate measured at each step on the way down
    this.cap = 0;                     // a frame time nothing here can improve
  }

  get step() { return STEPS[this.index]; }

  set(mode) {
    this.mode = NAMED[mode] === undefined ? 'auto' : mode;
    this.index = this.mode === 'auto' ? this.autoIndex : NAMED[mode];
    this.hold = 2;
    this.apply(this.step);
  }

  // A frozen scene can afford a finer picture than a moving one.
  still(on) { this.apply(STEPS[on ? Math.min(this.index, 1) : this.index]); }

  // dt is the raw time between frames, in seconds.
  sample(dt) {
    if (this.mode !== 'auto' || dt > 0.4) return;
    if (this.hold > 0) { this.hold -= dt; this.sum = this.n = 0; return; }
    this.sum += dt; this.n++;
    if (this.sum < 0.9) return;
    const avg = this.sum / this.n;
    this.sum = this.n = 0;
    if (this.cap && avg < this.cap * 1.25) return;
    this.slow = avg > 0.0205 ? this.slow + (avg > 0.032 ? 2 : 1) : Math.max(0, this.slow - 1);
    if (this.slow < 2 || this.index >= STEPS.length - 1) return;
    const before = this.trail.at(-2);
    if (before && avg > before.avg * 0.94) { this.cap = avg; this.trail = []; this.settle(before.index); return; }
    this.trail.push({ index: this.index, avg });
    this.settle(this.index + (avg > 0.045 ? Math.min(2, STEPS.length - 1 - this.index) : 1));
  }

  settle(index) {
    this.index = this.autoIndex = index;
    this.slow = 0;
    this.hold = 1.2;
    try { localStorage.setItem(MEMORY, String(index)); } catch { /* storage unavailable */ }
    this.apply(this.step);
  }
}
