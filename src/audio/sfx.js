// Every sound effect, built from oscillators and filtered noise. `k` is the
// kit handed over by Audio: k.tone(...) and k.hiss(...) schedule one voice.
const PENTA = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24, 27, 29];
const up = (f, semis) => f * 2 ** (semis / 12);
let orbRun = 0, orbAt = -9;

export const SFX = {
  hover: (k) => k.tone({ f: 1900, dur: 0.03, gain: 0.025, type: 'sine' }),
  click: (k) => { k.tone({ f: 640, to: 420, dur: 0.05, gain: 0.1, type: 'triangle' }); k.hiss({ f: 5200, q: 1.2, dur: 0.025, gain: 0.07 }); },
  switch: (k) => { k.tone({ f: 340, to: 760, dur: 0.11, gain: 0.09, type: 'triangle' }); k.hiss({ f: 2400, to: 5200, q: 0.8, dur: 0.14, gain: 0.06 }); },
  denied: (k) => { for (const d of [0, 0.1]) k.tone({ f: 150, dur: 0.075, delay: d, gain: 0.14, type: 'square', cut: 900 }); },
  upgrade: (k) => {
    for (let i = 0; i < 3; i++) k.hiss({ f: 3000 + i * 700, q: 3, dur: 0.03, delay: i * 0.055, gain: 0.14 });
    [0, 7, 12, 16].forEach((s, i) => k.tone({ f: up(294, s), dur: 0.7, delay: 0.17 + i * 0.05, gain: 0.09, type: 'triangle', wet: 0.5 }));
  },

  launch: (k) => {
    k.hiss({ f: 160, to: 1500, q: 0.6, dur: 2.2, attack: 1.0, gain: 0.3, wet: 0.3 });
    k.tone({ f: 38, to: 92, dur: 2.0, attack: 0.7, gain: 0.3, type: 'sawtooth', cut: 420 });
  },
  graze: (k, { pan = 0, close = false, combo = 0 } = {}) => {
    k.hiss({ f: 700, to: 3400, q: 1.6, dur: close ? 0.34 : 0.24, attack: 0.05, gain: close ? 0.62 : 0.4, pan: pan * 0.8 });
    if (close) k.tone({ f: 320, to: 70, dur: 0.3, gain: 0.24, type: 'sawtooth', cut: 1300, pan: pan * 0.8 });
    k.tone({ f: up(587, PENTA[Math.min(combo, PENTA.length - 1)]), dur: 0.32, gain: 0.13, type: 'triangle', delay: 0.03, wet: 0.4 });
  },
  hit: (k, { pan = 0 } = {}) => {
    k.tone({ f: 130, to: 30, dur: 0.8, gain: 0.75, type: 'sine' });
    k.hiss({ type: 'lowpass', f: 3600, to: 180, q: 0.5, dur: 0.65, gain: 0.55, pan: pan * 0.4 });
    for (const f of [211, 367, 523, 812]) k.tone({ f, to: f * 0.92, dur: 0.24, gain: 0.05, type: 'square', cut: 2600, pan: pan * 0.4, wet: 0.3 });
  },
  block: (k) => {
    k.tone({ f: 190, to: 95, dur: 0.35, gain: 0.32, type: 'sine' });
    for (const f of [830, 1244, 1868]) k.tone({ f, dur: 0.6, gain: 0.07, type: 'sine', wet: 0.6 });
    k.hiss({ f: 4200, to: 1200, q: 2, dur: 0.25, gain: 0.18 });
  },
  crystal: (k) => { [0, 5, 9, 12, 17].forEach((s, i) => k.tone({ f: up(1175, s), dur: 0.55, delay: i * 0.035, gain: 0.11, type: 'sine', wet: 0.7 })); k.hiss({ f: 7000, to: 3000, q: 1, dur: 0.3, gain: 0.1 }); },
  cell: (k) => { k.tone({ f: 220, to: 660, dur: 0.22, gain: 0.22, type: 'sawtooth', cut: 2200 }); [7, 12].forEach((s, i) => k.tone({ f: up(440, s), dur: 0.35, delay: 0.09 + i * 0.07, gain: 0.13, type: 'triangle', wet: 0.4 })); },
  orb: (k) => {
    orbRun = k.now - orbAt < 0.9 ? Math.min(orbRun + 1, 10) : 0; orbAt = k.now;
    k.tone({ f: up(784, PENTA[orbRun]), dur: 0.13, gain: 0.13, type: 'sine', wet: 0.25 });
  },
  ring: (k, { index = 0 } = {}) => { const f = up(523, PENTA[Math.min(index, 8)]); k.tone({ f, dur: 0.6, gain: 0.18, type: 'sine', wet: 0.6 }); k.tone({ f: f * 2.01, dur: 0.3, gain: 0.07, type: 'sine', wet: 0.5 }); },
  milestone: (k) => [0, 4, 7, 12, 16].forEach((s, i) => k.tone({ f: up(392, s), dur: 0.9, delay: i * 0.07, gain: 0.12, type: 'triangle', wet: 0.6 })),
  triumph: (k) => {
    [[0, 0], [7, 0], [12, 0.18], [16, 0.36], [19, 0.54], [24, 0.72]].forEach(([s, d]) => { k.tone({ f: up(196, s), dur: 1.9, delay: d, attack: 0.02, gain: 0.1, type: 'sawtooth', cut: 2400, wet: 0.6 }); k.tone({ f: up(392, s), dur: 1.6, delay: d, gain: 0.05, type: 'triangle', wet: 0.6 }); });
    k.tone({ f: 98, dur: 2.4, gain: 0.22, type: 'sine' });
  },
  shield: (k) => { k.tone({ f: 110, to: 440, dur: 0.5, attack: 0.04, gain: 0.17, type: 'sawtooth', cut: 1500 }); k.tone({ f: 660, to: 1320, dur: 0.5, attack: 0.08, gain: 0.07, type: 'sine', wet: 0.6 }); k.hiss({ f: 900, to: 4800, q: 1, dur: 0.45, attack: 0.1, gain: 0.12 }); },
  pulse: (k) => { k.tone({ f: 210, to: 28, dur: 0.95, gain: 0.7, type: 'sine' }); k.hiss({ f: 260, to: 7000, q: 0.8, dur: 0.75, gain: 0.36, wet: 0.5 }); k.tone({ f: 1400, to: 180, dur: 0.5, gain: 0.1, type: 'sawtooth', cut: 3000, wet: 0.4 }); },

  siren: (k) => { for (let i = 0; i < 3; i++) { k.tone({ f: 466, dur: 0.24, delay: i * 0.52, gain: 0.19, type: 'sawtooth', cut: 1700, attack: 0.02, wet: 0.3 }); k.tone({ f: 370, dur: 0.24, delay: i * 0.52 + 0.26, gain: 0.19, type: 'sawtooth', cut: 1700, attack: 0.02, wet: 0.3 }); } },
  signal: (k) => [0, 0.12, 0.24, 0.48].forEach((d, i) => k.tone({ f: i === 3 ? 1318 : 988, dur: i === 3 ? 0.3 : 0.07, delay: d, gain: 0.13, type: 'sine', wet: 0.4 })),
  storm: (k) => { k.hiss({ type: 'lowpass', f: 90, to: 700, q: 0.7, dur: 3, attack: 1.2, gain: 0.7 }); k.tone({ f: 44, to: 58, dur: 3, attack: 0.8, gain: 0.4, type: 'sine' }); },
  aim: (k) => k.tone({ f: 520, to: 1480, dur: 0.75, attack: 0.3, gain: 0.09, type: 'sawtooth', cut: 2600 }),
  fire: (k) => { k.hiss({ f: 5200, to: 240, q: 0.6, dur: 0.6, gain: 0.5 }); k.tone({ f: 420, to: 42, dur: 0.55, gain: 0.32, type: 'sawtooth', cut: 1800 }); },
  gate: (k) => {
    k.tone({ f: 74, to: 32, dur: 1.9, gain: 0.7, type: 'sine' });
    k.hiss({ f: 420, to: 6200, q: 0.5, dur: 1.4, gain: 0.32, wet: 0.7 });
    [0, 7, 12, 19, 24].forEach((s, i) => k.tone({ f: up(147, s), dur: 2.6, delay: i * 0.02, attack: 0.03, gain: 0.07, type: 'sawtooth', cut: 1900, wet: 0.8 }));
  },
  breach: (k) => {
    k.tone({ f: 170, to: 22, dur: 2.4, gain: 0.95, type: 'sine' });
    k.hiss({ type: 'lowpass', f: 7000, to: 90, q: 0.4, dur: 2.8, gain: 0.8, wet: 0.5 });
    k.tone({ f: 880, to: 55, dur: 1.7, gain: 0.12, type: 'sawtooth', cut: 2200, wet: 0.5 });
    for (let i = 0; i < 7; i++) k.hiss({ f: 1200 + Math.random() * 3800, q: 5, dur: 0.05 + Math.random() * 0.08, delay: 0.25 + Math.random() * 1.2, gain: 0.16, pan: Math.random() * 1.6 - 0.8 });
  },
  alarm: (k) => { k.tone({ f: 988, dur: 0.09, gain: 0.1, type: 'square', cut: 2600 }); k.tone({ f: 740, dur: 0.09, delay: 0.12, gain: 0.1, type: 'square', cut: 2600 }); },
};
