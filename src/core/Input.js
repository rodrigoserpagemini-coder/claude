import { WORLD } from '../config.js';
import { clamp, damp } from './math.js';

const STEER = { arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0], arrowup: [0, 1], w: [0, 1], arrowdown: [0, -1], s: [0, -1] };
const R = WORLD.moveRadius;

// Turns mouse, touch, keyboard and gamepad into a steering target on the
// corridor's cross-section plus a handful of actions. The mouse steers
// absolutely (where the cursor is, the ship goes); touch steers relatively, so
// the finger never has to cover the ship; a stick's rest position is the axis.
export class Input {
  constructor(el) {
    this.el = el;
    this.tx = 0; this.ty = 0;
    this.sens = 1; this.invertY = false;
    this.active = false;              // only steers during a dive
    this.device = 'mouse';
    this.keys = new Set();
    this.kv = { x: 0, y: 0 };
    this.held = { key: false, mouse: false, touch: false, pad: false };
    this.touch = null;
    this.on = {};                     // shield, pulse, camera, pause, mute, nav, confirm, back
    this.padPrev = [];

    window.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      if (e.pointerType === 'mouse') {
        if (e.button === 0) this.held.mouse = true;
        if (e.button === 2) this.on.shield?.();
        if (e.button === 1) { e.preventDefault(); this.on.pulse?.(); }
      } else if (this.touch === null) {
        this.device = 'touch';
        this.touch = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    });
    const up = (e) => {
      if (e.pointerType === 'mouse') { if (e.button === 0) this.held.mouse = false; }
      if (this.touch?.id === e.pointerId) this.touch = null;
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') { if (!e.repeat) this.on.pause?.(); return; }
      if (!this.active) return;
      if (STEER[k]) { this.keys.add(k); this.device = 'keys'; e.preventDefault(); return; }
      if (k === ' ' || k === 'shift') { this.held.key = true; e.preventDefault(); return; }
      if (e.repeat) return;
      if (k === 'e') this.on.shield?.();
      else if (k === 'q' || k === 'r') this.on.pulse?.();
      else if (k === 'c' || k === 'v') this.on.camera?.();
      else if (k === 'p') this.on.pause?.();
      else if (k === 'm') this.on.mute?.();
    });
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'shift') this.held.key = false;
      this.keys.delete(k);
    });
    window.addEventListener('blur', () => this.release());
  }

  release() {
    this.keys.clear();
    this.touch = null;
    this.held = { key: false, mouse: false, touch: false, pad: false };
  }

  get boost() { const h = this.held; return h.key || h.mouse || h.touch || h.pad; }

  move(e) {
    if (!this.active) return;
    const w = window.innerWidth, h = window.innerHeight, f = this.invertY ? -1 : 1;
    if (e.pointerType === 'mouse') {
      this.device = 'mouse';
      const half = Math.min(h, w * 0.75) / 2, gain = R * 1.3 * this.sens;
      this.tx = ((e.clientX - w / 2) / half) * gain;
      this.ty = -((e.clientY - h / 2) / half) * gain * f;
      this.limit();
    } else if (this.touch && this.touch.id === e.pointerId) {
      const s = (R * 2.7 * this.sens) / Math.min(w, h);
      this.tx += (e.clientX - this.touch.x) * s;
      this.ty -= (e.clientY - this.touch.y) * s * f;
      this.touch.x = e.clientX; this.touch.y = e.clientY;
      this.limit();
    }
  }

  // Hold-to-boost and tap buttons shown on touch screens.
  bindTouch({ boost, shield, pulse }) {
    const hold = (v) => (e) => { e.preventDefault(); e.stopPropagation(); this.device = 'touch'; this.held.touch = v; boost.classList.toggle('held', v); };
    boost.addEventListener('pointerdown', (e) => { boost.setPointerCapture?.(e.pointerId); hold(true)(e); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) boost.addEventListener(t, hold(false));
    shield.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.on.shield?.(); });
    pulse.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.on.pulse?.(); });
  }

  update(dt) {
    // Keys push the target with a short ramp, so a tap nudges and a hold flies.
    let x = 0, y = 0;
    for (const k of this.keys) { x += STEER[k][0]; y += STEER[k][1]; }
    const l = Math.hypot(x, y) || 1, v = R * 2.1 * (0.6 + 0.4 * this.sens);
    this.kv.x = damp(this.kv.x, (x / l) * v, 14, dt);
    this.kv.y = damp(this.kv.y, (y / l) * v, 14, dt);
    if (Math.abs(this.kv.x) + Math.abs(this.kv.y) > 0.01) {
      this.tx += this.kv.x * dt; this.ty += this.kv.y * dt;
      this.limit();
    }
    this.pollPad(dt);
  }

  pollPad(dt) {
    const pads = navigator.getGamepads?.() ?? [];
    let p = null;
    for (const g of pads) if (g?.connected && g.mapping === 'standard') { p = g; break; }
    if (!p) return;
    const b = p.buttons.map((q) => q.pressed || q.value > 0.4);
    const hit = (i) => b[i] && !this.padPrev[i];
    let x = p.axes[0] ?? 0, y = p.axes[1] ?? 0;
    const m = Math.hypot(x, y);
    if (this.active) {
      if (m > 0.14) this.device = 'pad';
      if (this.device === 'pad') {
        const g = m > 0.14 ? (Math.min((m - 0.14) / 0.8, 1) ** 1.25 * R) / m : 0;
        this.tx = damp(this.tx, x * g, 16, dt);
        this.ty = damp(this.ty, -y * g * (this.invertY ? -1 : 1), 16, dt);
      }
      this.held.pad = !!(b[0] || b[7]);
      if (hit(1) || hit(4) || hit(6)) this.on.shield?.();
      if (hit(2) || hit(5)) this.on.pulse?.();
      if (hit(3)) this.on.camera?.();
    } else {
      this.held.pad = false;
      const dy = y < -0.55 ? -1 : y > 0.55 ? 1 : 0, dx = x < -0.55 ? -1 : x > 0.55 ? 1 : 0;
      if (hit(12) || (dy < 0 && this.padDy !== dy)) this.on.nav?.(0, -1);
      if (hit(13) || (dy > 0 && this.padDy !== dy)) this.on.nav?.(0, 1);
      if (hit(14) || (dx < 0 && this.padDx !== dx)) this.on.nav?.(-1, 0);
      if (hit(15) || (dx > 0 && this.padDx !== dx)) this.on.nav?.(1, 0);
      if (hit(0)) this.on.confirm?.();
      if (hit(1)) this.on.back?.();
      this.padDy = dy; this.padDx = dx;
    }
    if (hit(9)) this.on.pause?.();
    this.padPrev = b;
  }

  rumble(strength, ms) {
    if (this.device !== 'pad') return;
    for (const g of navigator.getGamepads?.() ?? []) {
      g?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strength, 0, 1), weakMagnitude: clamp(strength * 0.7, 0, 1) })?.catch?.(() => {});
    }
  }

  limit() {
    const r = Math.hypot(this.tx, this.ty);
    if (r > R) { this.tx *= R / r; this.ty *= R / r; }
  }

  reset() { this.tx = 0; this.ty = 0; this.kv.x = this.kv.y = 0; this.release(); }
}
