import { clamp01, damp, lerp } from '../core/math.js';

const NATURAL = [0, 2, 3, 5, 7, 8, 10], DORIAN = [0, 2, 3, 5, 7, 9, 10], PHRYGIAN = [0, 1, 3, 5, 7, 8, 10], HARMONIC = [0, 2, 3, 5, 7, 8, 11];

// One entry per region: key, scale, chord degrees (two bars each), tempo, and
// the bass, kick and arpeggio patterns over sixteen steps.
const REGIONS = [
  { root: 38, scale: NATURAL, chords: [0, 5, 2, 6], bpm: 100, bass: 'x.....x...x.....', kick: 'x.........x.....', arp: [0, 2, 4, 7, 4, 2, 5, 2] },
  { root: 40, scale: NATURAL, chords: [0, 3, 5, 4], bpm: 106, bass: 'x..x..x...x..x..', kick: 'x...x...x...x...', arp: [0, 4, 2, 7, 5, 4, 2, 4] },
  { root: 41, scale: DORIAN, chords: [0, 3, 6, 0], bpm: 112, bass: 'x..x..x.x..x..x.', kick: 'x...x...x...x...', arp: [0, 2, 4, 6, 7, 6, 4, 2] },
  { root: 43, scale: PHRYGIAN, chords: [0, 1, 0, 6], bpm: 118, bass: 'x.xx..x.x.xx..x.', kick: 'x...x...x...x.x.', arp: [0, 7, 4, 7, 1, 7, 4, 8] },
  { root: 45, scale: HARMONIC, chords: [0, 5, 3, 4], bpm: 126, bass: 'x.x.x.x.x.x.x.xx', kick: 'x...x...x...x.xx', arp: [0, 4, 7, 9, 11, 9, 7, 4] },
];
const CALM = { menu: { ...REGIONS[0], bpm: 76, chords: [0, 5, 3, 6] }, hangar: { ...REGIONS[2], bpm: 88, chords: [0, 6, 3, 0], root: 38 }, over: { ...REGIONS[0], bpm: 60, chords: [0, 5] } };

// Melody fragments: [step within two bars, scale degree above the chord, length].
const MOTIFS = [
  [[0, 4, 6], [6, 5, 2], [8, 7, 8], [20, 6, 4], [24, 4, 8]],
  [[0, 7, 4], [4, 6, 4], [8, 4, 10], [22, 5, 2], [24, 2, 8]],
  [[0, 2, 3], [3, 4, 3], [6, 7, 8], [16, 9, 6], [22, 7, 10]],
  [[0, 0, 2], [2, 4, 2], [4, 7, 10], [16, 8, 6], [24, 7, 8]],
];
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

// A small generative score. Notes are scheduled a little ahead on the audio
// clock; layers enter and leave with the intensity of the dive.
export class Music {
  constructor() {
    this.mood = 'menu'; this.zone = 0; this.heat = 0; this.level = 0;
    this.step = 0; this.next = 0; this.bar = 0;
    this.score = CALM.menu;
  }

  attach(ctx, out, send, noise) {
    this.ctx = ctx; this.noise = noise;
    const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
    // A little air on top, so the score carries on small speakers.
    const air = ctx.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 1800; air.gain.value = 5; air.connect(out);
    this.pump = gain(1, air);                 // dips with every kick
    this.drums = gain(0.85, air);
    this.pads = gain(0.5, this.pump);
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 700; this.tone.Q.value = 0.4;
    this.tone.connect(this.pads);
    this.pads.connect(gain(0.5, send));
    this.plucks = gain(0.95, this.pump);
    this.lead = gain(0.85, this.pump);
    // Dotted-eighth echo for the plucks and melody.
    this.echo = ctx.createDelay(1.5);
    const fb = gain(0.38, this.echo), tone = ctx.createBiquadFilter();
    tone.type = 'bandpass'; tone.frequency.value = 1500; tone.Q.value = 0.4;
    this.echo.connect(tone); tone.connect(fb); tone.connect(gain(0.5, this.pump)); tone.connect(gain(0.35, send));
    this.plucks.connect(gain(0.5, this.echo)); this.lead.connect(gain(0.55, this.echo)); this.lead.connect(gain(0.4, send));
    this.next = ctx.currentTime + 0.1;
  }

  setMood(m) { if (this.mood !== m) { this.mood = m; this.pending = true; } }
  setZone(z) { this.zone = z; }

  update(dt, s) {
    this.heat = s.heat;
    const target = this.mood === 'dive'
      ? clamp01(0.3 + s.depth * 0.34 + (s.boost ? 0.14 : 0) + Math.min(s.combo, 12) * 0.016 + s.storm * 0.35 + (s.event ? 0.1 : 0) + s.heat * 0.1)
      : this.mood === 'hangar' ? 0.24 : this.mood === 'over' ? 0 : 0.1;
    this.level = damp(this.level, target, 0.9, dt);
    this.storm = s.storm;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.next < now - 0.25) this.next = now + 0.05;
    this.tone.frequency.setTargetAtTime(420 + this.level * 1700, now, 0.4);
    this.pads.gain.setTargetAtTime(this.mood === 'over' ? 0.35 : 0.5, now, 0.6);
    while (this.next < now + 0.28) { this.play(this.next); this.advance(); }
  }

  advance() {
    this.next += 15 / this.score.bpm;
    this.step = (this.step + 1) % 32;
    if (this.step === 0) this.bar++;
  }

  note(chord, degree, octave = 0) {
    const s = this.score.scale, d = chord + degree;
    return this.score.root + 12 * (Math.floor(d / 7) + octave) + s[((d % 7) + 7) % 7];
  }

  play(t) {
    if (this.step === 0 || (this.pending && this.step % 16 === 0)) {
      const want = this.mood === 'dive' ? REGIONS[this.zone] : CALM[this.mood] ?? CALM.menu;
      if (want !== this.score || this.pending) { this.score = want; this.step = 0; this.bar = 0; this.pending = false; }
      this.echo.delayTime.setTargetAtTime(45 / this.score.bpm, t, 0.05);
    }
    const { score, step, level } = this, s16 = 15 / score.bpm, i = step % 16;
    const chord = score.chords[this.bar % score.chords.length], dive = this.mood === 'dive';
    if (step === 0) this.pad(t, chord, s16 * 32);
    if (!dive) {
      if (this.mood === 'over') return;
      // Menus: a slow line of bells over the pad.
      const line = MOTIFS[Math.floor(this.bar / 2) % 2];
      for (const [at, deg, len] of line) if (at === step && (this.bar % 2 === 0 || at > 14)) this.bell(t, hz(this.note(chord, deg, 2)), s16 * len, 0.1);
      if (this.mood === 'hangar' && i % 2 === 0) this.pluck(t, hz(this.note(chord, score.arp[(i / 2) % 8], 1)), 0.055 + (i % 8 === 0 ? 0.03 : 0), 900);
      return;
    }
    // Rhythm.
    if (score.kick[i] === 'x' && level > 0.33) this.kick(t, 0.5 + level * 0.3);
    if (level > 0.44 && (i === 4 || i === 12)) this.snare(t, 0.2 + level * 0.16);
    if (level > 0.36 && (i % 4 === 2 || level > 0.62)) this.hat(t, (i % 4 === 2 ? 0.15 : 0.075) * (0.6 + level * 0.7), i % 8 === 6 && level > 0.55 ? 0.16 : 0.045);
    if (this.storm > 0.5 && 'x..x..x.x..x.xx.'[i] === 'x') this.tom(t, i % 6 === 0 ? 62 : 88, 0.42);
    if (level > 0.55 && step >= 28 && this.bar % 4 === 3) this.tom(t, 150 - (step - 28) * 18, 0.26);
    // Bass and arpeggio.
    if (score.bass[i] === 'x') this.bass(t, hz(this.note(chord, 0, i % 8 === 6 ? 1 : 0)), s16 * 1.7, 0.13 + level * 0.09);
    if (level > 0.2) {
      const oct = level > 0.55 && i % 8 > 4 ? 2 : 1, quiet = level < 0.45 && i % 2;
      if (!quiet) this.pluck(t, hz(this.note(chord, score.arp[i % 8], oct)), (0.045 + level * 0.05) * (i % 4 === 0 ? 1.4 : 1), 700 + level * 3200);
    }
    // Melody, every other pair of bars once the dive warms up.
    if (level > 0.46 && this.bar % 4 >= 2) for (const [at, deg, len] of MOTIFS[(this.zone + (this.bar >> 2)) % 4]) if (at === step) this.sing(t, hz(this.note(chord, deg, 1)), s16 * len, 0.055 + level * 0.05);
  }

  // --- voices ------------------------------------------------------------------

  osc(type, f, t, stop, to, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
    o.connect(to); o.start(t); o.stop(stop);
    return o;
  }

  env(t, attack, peak, hold, release, to) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + Math.max(hold, attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(hold, attack) + release);
    g.connect(to);
    return g;
  }

  pad(t, chord, dur) {
    const end = t + dur + 1.6;
    [[0, 0, 0.1], [4, 0, 0.075], [2, 1, 0.07], [8, 0, 0.05]].forEach(([deg, oct, vol], k) => {
      const g = this.env(t, 0.7 + k * 0.15, vol, dur - 0.2, 1.6, this.tone), f = hz(this.note(chord, deg, oct));
      this.osc('sawtooth', f, t, end, g, -7 - k); this.osc('sawtooth', f, t, end, g, 7 + k);
    });
    this.osc('sine', hz(this.note(chord, 0, 0)), t, end, this.env(t, 0.5, 0.1, dur - 0.2, 1.2, this.pads));
  }

  bass(t, f, dur, vol) {
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 5;
    lp.frequency.setValueAtTime(240 + this.level * 1300, t); lp.frequency.exponentialRampToValueAtTime(150, t + dur);
    lp.connect(this.env(t, 0.006, vol, dur * 0.55, 0.12, this.pump));
    this.osc('sawtooth', f, t, t + dur + 0.2, lp); this.osc('square', f, t, t + dur + 0.2, lp, 6);
  }

  pluck(t, f, vol, bright) {
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 3;
    lp.frequency.setValueAtTime(Math.min(bright + f, 9000), t); lp.frequency.exponentialRampToValueAtTime(Math.max(f * 0.9, 180), t + 0.2);
    lp.connect(this.env(t, 0.003, vol, 0.02, 0.26, this.plucks));
    this.osc('sawtooth', f, t, t + 0.35, lp, -4); this.osc('triangle', f * 2, t, t + 0.35, lp, 4);
  }

  sing(t, f, dur, vol) {
    const g = this.env(t, 0.05, vol, dur * 0.8, 0.35, this.lead), lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1700 + this.level * 1400; lp.Q.value = 1; lp.connect(g);
    const a = this.osc('sawtooth', f, t, t + dur + 0.5, lp, -5), b = this.osc('square', f, t, t + dur + 0.5, lp, 5);
    const v = this.ctx.createOscillator(), vg = this.ctx.createGain();
    v.frequency.value = 5.2; vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(dur, 0.5));
    v.connect(vg); vg.connect(a.frequency); vg.connect(b.frequency); v.start(t); v.stop(t + dur + 0.5);
  }

  bell(t, f, dur, vol) {
    this.osc('sine', f, t, t + 2.4, this.env(t, 0.004, vol, 0.03, 2.2, this.lead));
    this.osc('sine', f * 2.01, t, t + 1.2, this.env(t, 0.003, vol * 0.32, 0.02, 1.0, this.lead));
    this.osc('sine', f * 3.98, t, t + 0.4, this.env(t, 0.002, vol * 0.12, 0.01, 0.35, this.lead));
  }

  kick(t, vol) {
    const o = this.osc('sine', 150, t, t + 0.4, this.env(t, 0.002, vol, 0.04, 0.3, this.drums));
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    const p = this.pump.gain;
    p.setValueAtTime(1, t); p.linearRampToValueAtTime(lerp(1, 0.5, this.level), t + 0.006); p.linearRampToValueAtTime(1, t + 0.24);
  }

  burst(t, type, freq, q, vol, dur) {
    const n = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter();
    n.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
    n.connect(f); f.connect(this.env(t, 0.001, vol, 0.004, dur, this.drums));
    n.start(t, Math.random()); n.stop(t + dur + 0.05);
  }

  hat(t, vol, dur) { this.burst(t, 'highpass', 8200, 0.7, vol, dur); }

  snare(t, vol) {
    this.burst(t, 'bandpass', 1900, 0.6, vol * 1.5, 0.17);
    const o = this.osc('triangle', 220, t, t + 0.16, this.env(t, 0.001, vol, 0.01, 0.12, this.drums));
    o.frequency.exponentialRampToValueAtTime(150, t + 0.1);
  }

  tom(t, f, vol) {
    const o = this.osc('sine', f * 1.7, t, t + 0.5, this.env(t, 0.002, vol, 0.03, 0.4, this.drums));
    o.frequency.exponentialRampToValueAtTime(f, t + 0.09);
    this.burst(t, 'lowpass', 900, 0.5, vol * 0.4, 0.07);
  }
}
