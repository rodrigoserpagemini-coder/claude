import { ZONES, depthAt, distForRadii } from '../config.js';
import { clamp01 } from '../core/math.js';
import { $, el, fmt, icon } from './dom.js';
import { drawRadar } from './radar.js';

const SPANS = ZONES.map((z, i) => {
  const a = depthAt(distForRadii(z.from));
  return [a, (i < ZONES.length - 1 ? depthAt(distForRadii(ZONES[i + 1].from)) : 1) - a, z.ui];
});

// A strip of the whole dive in its five filter colours.
export function ribbon({ from = null, to = null } = {}) {
  const n = el('div.ribbon');
  for (const [a, w, color] of SPANS) {
    const seg = el('i', { style: { left: `${a * 100}%`, width: `${w * 100}%`, background: color } });
    n.append(seg);
  }
  if (from !== null) {
    const a = depthAt(distForRadii(from)), b = to === null ? null : depthAt(distForRadii(to));
    n.append(el('span.range', { style: { left: `${a * 100}%`, width: `${((b ?? Math.min(a + 0.16, 1)) - a) * 100}%` }, className: b === null ? 'range open' : 'range' }));
  }
  return n;
}

// Everything drawn over the dive. Values are cached, so the page is only
// touched when something actually changed.
export class HUD {
  constructor() {
    this.root = $('hud');
    this.cache = {};
    this.radar = $('h-radar');
    this.rg = this.radar.getContext('2d');
    this.toastNodes = [];
    $('h-route').prepend(ribbon());
    this.marker = el('b.marker');
    this.flag = el('b.flag');
    this.record = el('b.record', { title: 'Seu recorde' });
    $('h-route').querySelector('.ribbon').append(this.record, this.flag, this.marker);
    for (const [id, name] of [['k-boost', 'boost'], ['k-shield', 'shield'], ['k-pulse', 'pulse'], ['t-boost', 'boost'], ['t-shield', 'shield'], ['t-pulse', 'pulse']]) $(id).querySelector('i').innerHTML = icon(name, id[0] === 't' ? 30 : 22);
    $('b-pause').innerHTML = icon('pause'); $('b-camera').innerHTML = icon('camera');
    this.frame = 0;
  }

  set(key, value, fn) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    fn(value);
  }

  text(id, value) { this.set(id, value, (v) => { $(id).textContent = v; }); }

  show(on) { this.root.hidden = !on; }

  // The dive is over: instruments bow out and leave the picture alone.
  end() { this.root.classList.add('ending'); }

  // info: { goalText, goalDepth, record, pulse, touch }
  start(info) {
    this.cache = {};
    this.info = info;
    this.root.classList.remove('ending');
    this.flag.hidden = info.goalDepth === null;
    if (info.goalDepth !== null) this.flag.style.left = `${info.goalDepth * 100}%`;
    this.record.hidden = !info.record;
    if (info.record) this.record.style.left = `${depthAt(distForRadii(info.record)) * 100}%`;
    for (const id of ['k-pulse', 't-pulse']) $(id).hidden = !info.pulse;
    $('touch').hidden = !info.touch;
    this.root.classList.toggle('touching', info.touch);
    $('h-toasts').replaceChildren();
    this.toastNodes.length = 0;
    this.banner(null); this.hint(null); this.card(null);
  }

  resize(dpr) {
    const r = this.radar.getBoundingClientRect();
    if (!r.width) return;
    this.radar.width = Math.round(r.width * dpr); this.radar.height = Math.round(r.height * dpr);
  }

  update(dt, s) {
    this.frame++;
    this.set('view', s.view, (v) => { this.root.dataset.view = v; requestAnimationFrame(() => this.resize(Math.min(window.devicePixelRatio || 1, 2))); });
    this.set('ui', s.ui, (c) => document.documentElement.style.setProperty('--ui', c));
    if (this.frame % 2 === 0) this.text('h-radii', fmt(s.radii, 2));
    this.text('h-zone', ZONES[s.zone].name);
    this.text('h-filter', ZONES[s.zone].filter);
    this.marker.style.left = `${s.depth * 100}%`;
    this.text('h-goal', s.goalText);

    this.text('h-data', fmt(Math.floor(s.data)));
    this.text('h-banked', s.banked >= 1 ? `${fmt(Math.floor(s.banked))} Gb na Terra` : 'a bordo');
    this.set('combo', s.combo, (v) => {
      const n = $('h-combo');
      n.hidden = v < 2;
      n.firstChild.textContent = `${v} seguidos`;
      if (v > 1) { n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); }
    });
    if (s.combo > 1) $('h-combo').style.setProperty('--left', clamp01(s.comboFrac));

    // Bars.
    const heat = Math.round(clamp01(s.heat) * 200) / 200;
    this.set('heat', heat, (v) => $('h-heat').style.setProperty('--v', v));
    this.set('hot', s.heat > 0.8 ? 2 : s.heat > 0.55 ? 1 : 0, (v) => { this.root.dataset.hot = v; });
    if (this.frame % 4 === 0) this.text('h-temp', `${fmt(Math.round(s.tempC / 5) * 5)} °C`);
    const en = Math.round(clamp01(s.energy) * 200) / 200;
    this.set('energy', en, (v) => $('h-energy').style.setProperty('--v', v));
    this.set('need', s.shieldCost / s.energyMax, (v) => $('h-energy').style.setProperty('--need', v));
    if (this.frame % 4 === 1) { this.text('h-charge', fmt(Math.round(s.energyNow))); this.text('h-speed', fmt(Math.round(s.kms))); }

    for (const [k, on, live] of [['boost', s.energyNow > 1, s.boosting], ['shield', s.canShield, s.shieldOn], ['pulse', s.canPulse, false]]) {
      this.set(`${k}On`, `${on}${live}`, () => { for (const p of ['k-', 't-']) { const n = $(p + k); n.classList.toggle('ready', !!on); n.classList.toggle('live', !!live); } });
    }

    if (s.view !== 'cockpit' && this.radar.width > 2 && this.frame % 2) {
      const w = this.radar.width;
      this.rg.clearRect(0, 0, w, w);
      drawRadar(this.rg, w / 2, w / 2, w / 2 - 1, s);
    }

    if (this.bannerLeft > 0) {
      this.bannerLeft -= dt;
      if (this.bannerTimed) $('h-event').style.setProperty('--left', clamp01(this.bannerLeft / this.bannerFor));
      if (this.bannerLeft <= 0) this.banner(null);
    }
    if (this.cardLeft > 0 && (this.cardLeft -= dt) <= 0) this.card(null);
    for (let i = this.toastNodes.length - 1; i >= 0; i--) {
      const t = this.toastNodes[i];
      if ((t.left -= dt) <= 0) { t.node.remove(); this.toastNodes.splice(i, 1); }
    }
  }

  // One set piece at a time, under the ribbon.
  banner(title, text = '', seconds = 4, { kind = '', timed = false } = {}) {
    const n = $('h-event');
    n.hidden = !title;
    this.bannerLeft = title ? seconds : 0;
    if (!title) return;
    this.bannerFor = seconds; this.bannerTimed = timed;
    n.className = `event ${kind}${timed ? ' timed' : ''}`;
    n.children[0].textContent = title; n.children[1].textContent = text;
    n.style.setProperty('--left', 1);
    n.style.animation = 'none'; void n.offsetWidth; n.style.animation = '';
  }

  hint(text) {
    const n = $('h-hint');
    n.hidden = !text;
    if (text) n.innerHTML = text;
  }

  // Large title for regions and the start of a mission.
  card(title, sub = '', seconds = 3) {
    const n = $('h-card');
    n.hidden = !title;
    this.cardLeft = title ? seconds : 0;
    if (!title) return;
    n.children[0].textContent = title; n.children[1].textContent = sub;
    n.style.setProperty('--t', `${seconds}s`);
    n.style.animation = 'none'; void n.offsetWidth; n.style.animation = '';
  }

  // Small score notes beside the ship: x, y in CSS pixels.
  toast(text, kind, x, y) {
    if (this.toastNodes.length > 5) { const t = this.toastNodes.shift(); t.node.remove(); }
    const node = el('span', { className: `toast ${kind}`, style: { left: `${x}px`, top: `${y}px` } }, text);
    $('h-toasts').append(node);
    this.toastNodes.push({ node, left: 1.1 });
  }

  denied(kind) {
    for (const p of ['k-', 't-']) { const n = $(p + kind); n.classList.remove('denied'); void n.offsetWidth; n.classList.add('denied'); }
  }
}
