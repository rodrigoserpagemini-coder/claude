import { clamp01, lerp } from '../core/math.js';
import { Music } from './Music.js';
import { SFX } from './sfx.js';

// Mix trims: the score and the ship sit well under the effects, which carry
// what the player needs to know.
const SCORE = 0.5, SHIP = 0.5;

// Everything you hear is synthesised here; the game ships no audio files.
//
//   music ─ muffle ┐
//   effects ───────┼─ master ─ limiter ─ speakers
//   ship ─ cabin ──┤
//   reverb ────────┘
export class Audio {
  constructor() {
    this.ctx = null;
    this.vol = { music: 0.7, sfx: 0.85 };
    this.voiceOn = false;
    this.music = new Music();
    this.alarmIn = 0;
    this.boosting = false;
  }

  // Browsers only allow sound after a click or key press.
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume(); return; }
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return;
    try { this.build(new AC({ latencyHint: 'interactive' })); } catch { this.ctx = null; }
  }

  suspend() { this.ctx?.suspend(); }
  resume() { this.ctx?.resume(); }

  build(ctx) {
    this.ctx = ctx;
    const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    const filter = (type, f, q, to) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9; limiter.ratio.value = 14; limiter.attack.value = 0.002; limiter.release.value = 0.16; limiter.knee.value = 6;
    limiter.connect(ctx.destination);
    this.master = gain(0.9, limiter);
    this.effects = gain(this.vol.sfx, this.master);
    this.muffle = filter('lowpass', 15900, 0.3, this.master);
    this.songs = gain(this.vol.music * SCORE, this.muffle);

    // Two seconds of noise feed every whoosh; a longer decaying burst is the hall.
    const rate = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, rate * 2, rate);
    const n = this.noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    const hall = ctx.createBuffer(2, rate * 2.6, rate);
    for (let c = 0; c < 2; c++) {
      const d = hall.getChannelData(c);
      let low = 0;
      for (let i = 0; i < d.length; i++) { const t = i / d.length; low += (Math.random() * 2 - 1 - low) * lerp(0.7, 0.12, t); d[i] = low * (1 - t) ** 3.2; }
    }
    const conv = ctx.createConvolver(); conv.buffer = hall;
    conv.connect(gain(0.9, this.master));
    this.sendSfx = gain(this.vol.sfx, conv);
    this.sendMusic = gain(this.vol.music * SCORE * 0.7, conv);
    this.music.attach(ctx, this.songs, this.sendMusic, this.noise);

    // The ship and the plasma around it: continuous layers steered every frame.
    this.cabin = filter('lowpass', 9000, 0.3, gain(SHIP, this.effects));
    const loop = (to) => { const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.connect(to); s.start(); };
    const hum = (type, f, to) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.connect(to); o.start(); return o; };
    this.engine = gain(0, this.cabin);
    this.engineTone = filter('lowpass', 240, 2, this.engine);
    this.engineOsc = [hum('sawtooth', 52, this.engineTone), hum('sawtooth', 52.7, this.engineTone), hum('sine', 26, this.engineTone)];
    this.wind = gain(0, this.cabin); this.windTone = filter('bandpass', 600, 0.7, this.wind); loop(this.windTone);
    this.roar = gain(0, this.cabin); this.roarTone = filter('lowpass', 150, 0.8, this.roar); loop(this.roarTone);
    this.burn = gain(0, this.cabin); this.burnTone = filter('bandpass', 1400, 0.5, this.burn); loop(this.burnTone);
  }

  setVolumes(music, sfx) {
    this.vol = { music, sfx };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.songs.gain.setTargetAtTime(music * SCORE, t, 0.05); this.sendMusic.gain.setTargetAtTime(music * SCORE * 0.7, t, 0.05);
    this.effects.gain.setTargetAtTime(sfx, t, 0.05); this.sendSfx.gain.setTargetAtTime(sfx, t, 0.05);
  }

  // Pausing muffles the score and silences the ship.
  duck(on) {
    this.ducked = on;
    if (this.ctx) this.muffle.frequency.setTargetAtTime(on ? 420 : 15900, this.ctx.currentTime, 0.12);
  }

  // --- effects ---------------------------------------------------------------------

  get now() { return this.ctx.currentTime; }

  sfx(name, opts) {
    if (!this.ctx || (this.ctx.state !== 'running' && !this.offline) || !this.vol.sfx) return;
    SFX[name]?.(this, opts);
  }

  out(t, { dur, attack = 0.003, gain, pan = 0, wet = 0 }) {
    const g = this.ctx.createGain(), end = t + dur;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(attack, dur * 0.8));
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    let last = g;
    if (pan && this.ctx.createStereoPanner) { last = this.ctx.createStereoPanner(); last.pan.value = pan; g.connect(last); }
    last.connect(this.effects);
    if (wet) { const s = this.ctx.createGain(); s.gain.value = wet; last.connect(s); s.connect(this.sendSfx); }
    return g;
  }

  tone(o) {
    const t = this.now + (o.delay ?? 0) + 0.004, osc = this.ctx.createOscillator();
    let to = this.out(t, o);
    if (o.cut) { const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.cut; lp.connect(to); to = lp; }
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    osc.connect(to); osc.start(t); osc.stop(t + o.dur + 0.03);
  }

  hiss(o) {
    const t = this.now + (o.delay ?? 0) + 0.004, src = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter();
    src.buffer = this.noise; src.loop = true;
    f.type = o.type ?? 'bandpass'; f.Q.value = o.q ?? 1;
    f.frequency.setValueAtTime(o.f, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    src.connect(f); f.connect(this.out(t, o));
    src.start(t, Math.random() * 1.5); src.stop(t + o.dur + 0.03);
  }

  boost(on) {
    if (on && !this.boosting && this.ctx) { this.tone({ f: 60, to: 150, dur: 0.5, gain: 0.25, type: 'sawtooth', cut: 600 }); this.hiss({ f: 500, to: 2600, q: 0.7, dur: 0.45, attack: 0.08, gain: 0.2 }); }
    this.boosting = on;
  }

  say(text) {
    if (!this.voiceOn || !window.speechSynthesis) return;
    const voice = speechSynthesis.getVoices().filter((v) => /^pt/i.test(v.lang)).sort((a, b) => /BR/i.test(b.lang) - /BR/i.test(a.lang))[0];
    if (!voice) return;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.lang = voice.lang; u.rate = 1.08; u.pitch = 0.85; u.volume = clamp01(this.vol.sfx);
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }

  // --- every frame ------------------------------------------------------------------------

  update(dt, s) {
    this.music.update(dt, s);
    if (!this.ctx) return;
    const t = this.now, to = (p, v, k = 0.12) => p.setTargetAtTime(v, t, k);
    const flying = s.state === 'dive' || s.state === 'outro', on = this.ducked ? 0 : flying ? 1 : s.state === 'dying' ? 0.35 : 0.12;
    const f = lerp(46, 84, s.speed) * (s.boost ? 1.28 : 1);
    this.engineOsc.forEach((o, i) => to(o.frequency, f * [1, 1.013, 0.5][i], 0.15));
    to(this.engineTone.frequency, 170 + s.speed * 240 + (s.boost ? 420 : 0), 0.15);
    to(this.engine.gain, on * (0.075 + s.speed * 0.05 + (s.boost ? 0.05 : 0)));
    to(this.windTone.frequency, 380 + s.speed * 1000 + (s.boost ? 500 : 0), 0.2);
    to(this.wind.gain, on * (0.018 + s.speed * 0.05 + (s.boost ? 0.04 : 0)));
    to(this.roarTone.frequency, 110 + s.depth * 170 + s.storm * 160, 0.4);
    to(this.roar.gain, on * (0.1 + s.depth * 0.2 + s.storm * 0.25), 0.4);
    to(this.burn.gain, on * (s.boost ? 0.075 : 0), 0.09);
    to(this.cabin.frequency, s.inside ? 1100 : 9000, 0.15);
    if (s.alarm && !this.ducked) { this.alarmIn -= dt; if (this.alarmIn <= 0) { this.alarmIn = lerp(1.15, 0.5, clamp01((s.heat - 0.8) * 5)); this.sfx('alarm'); } } else this.alarmIn = 0;
  }
}
