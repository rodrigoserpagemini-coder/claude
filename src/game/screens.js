import { SUN, ZONES, depthAt, distForRadii } from '../config.js';
import { TAU, clamp01, lerp } from '../core/math.js';
import { drawRadar } from '../ui/radar.js';

const INK = '#f4ead9', DIM = 'rgba(244,234,217,0.55)';
const mono = (px, w = 500) => `${w} ${px}px "IBM Plex Mono", monospace`;
const show = (px) => `800 ${px}px "Big Shoulders Display", "Arial Narrow", sans-serif`;
export const fmt = (v, d = 0) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

const heatColor = (h) => (h > 0.8 ? '#ff4a32' : h > 0.55 ? '#ffb347' : '#8dffc0');

class Screen {
  constructor(w, h) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = w; this.canvas.height = h;
    this.g = this.canvas.getContext('2d');
    this.w = w; this.h = h;
  }
  clear(tint = '#080a0d') {
    const { g, w, h } = this;
    g.globalAlpha = 1;
    g.fillStyle = tint; g.fillRect(0, 0, w, h);
    g.textBaseline = 'alphabetic';
  }
}

// Forward scope: everything ahead projected on the corridor's cross-section.
export class CenterScreen extends Screen {
  constructor() { super(560, 406); }
  paint(s) {
    const { g, w, h } = this;
    this.clear();
    const r = h * 0.455;
    drawRadar(g, w / 2, h / 2, r, s, { labels: false });
    g.font = mono(19); g.fillStyle = DIM; g.textAlign = 'left';
    g.fillText('VEL', 16, 32); g.fillText('SOL', 16, h - 56);
    g.textAlign = 'right';
    g.fillText('SEQ', w - 16, 32); g.fillText('Gb', w - 16, h - 56);
    g.fillStyle = INK; g.font = show(40);
    g.textAlign = 'left';
    g.fillText(fmt(s.kms), 16, 72); g.fillText(`${fmt(s.sunlight)}×`, 16, h - 20);
    g.textAlign = 'right';
    g.fillStyle = s.combo ? s.ui : DIM; g.fillText(`×${s.combo}`, w - 16, 72);
    g.fillStyle = INK; g.fillText(fmt(s.data), w - 16, h - 20);
  }
}

// Ship schematic: the hexagonal shield seen head-on, coloured by its heat.
export class SystemsScreen extends Screen {
  constructor() { super(512, 384); }
  paint(s) {
    const { g, w, h } = this;
    this.clear();
    const cx = 126, cy = 182, hot = heatColor(s.heat);
    const hex = (r) => { g.beginPath(); for (let i = 0; i <= 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } };
    g.save(); hex(98); g.clip();
    g.fillStyle = 'rgba(244,234,217,0.07)'; g.fillRect(0, 0, w, h);
    g.fillStyle = hot; g.globalAlpha = 0.85;
    g.fillRect(0, cy + 98 - 196 * clamp01(s.heat), 260, 200);
    g.restore();
    g.strokeStyle = 'rgba(8,10,13,0.75)'; g.lineWidth = 4;
    for (const r of [34, 66]) { hex(r); g.stroke(); }
    g.beginPath();
    for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * 98, cy + Math.sin(a) * 98); }
    g.stroke();
    g.strokeStyle = s.shieldOn ? '#5cc8ff' : INK; g.lineWidth = s.shieldOn ? 9 : 4; hex(102); g.stroke();
    g.textAlign = 'center'; g.fillStyle = INK; g.font = mono(20); g.fillText('ESCUDO TÉRMICO', cx, 44);
    g.font = show(46); g.fillStyle = hot; g.fillText(`${fmt(s.tempC)} °C`, cx, h - 40);

    const row = (y, name, value, frac, color) => {
      g.textAlign = 'left'; g.font = mono(20); g.fillStyle = DIM; g.fillText(name, 262, y);
      g.textAlign = 'right'; g.fillStyle = INK; g.font = mono(22, 600); g.fillText(value, w - 18, y);
      g.fillStyle = 'rgba(244,234,217,0.14)'; g.fillRect(262, y + 12, w - 280, 12);
      g.fillStyle = color; g.fillRect(262, y + 12, (w - 280) * clamp01(frac), 12);
    };
    row(48, 'ENERGIA', fmt(s.energyNow), s.energy, '#b58cff');
    row(128, 'ESC. MAG.', s.shieldOn ? `${fmt(s.shieldLeft, 1)} s` : s.canShield ? 'PRONTO' : 'CARGA', s.shieldOn ? s.shieldFrac : clamp01(s.energyNow / s.shieldCost), '#5cc8ff');
    row(208, 'PULSO', s.pulseLevel ? (s.canPulse ? 'PRONTO' : 'CARGA') : '—', s.pulseLevel ? clamp01(s.energyNow / s.pulseCost) : 0, '#c9a2ff');
    row(288, 'IMPACTOS', String(s.hits), Math.min(s.hits / 8, 1), '#ff7a48');
    g.textAlign = 'left'; g.font = mono(18); g.fillStyle = DIM; g.fillText('CASCO ÍCARO-1', 262, h - 34);
  }
}

// Dive profile: how deep, in which filter, and what comes next.
export class NavScreen extends Screen {
  constructor() { super(512, 384); }
  paint(s) {
    const { g, w, h } = this;
    this.clear();
    g.textAlign = 'left'; g.font = mono(20); g.fillStyle = DIM; g.fillText('DISTÂNCIA AO SOL', 20, 40);
    g.font = show(92); g.fillStyle = s.ui; g.fillText(fmt(s.radii, 2), 18, 124);
    const tw = g.measureText(fmt(s.radii, 2)).width;
    g.font = show(38); g.fillStyle = INK; g.fillText('R☉', 28 + tw, 124);
    // The dive curve, one band of colour per region.
    const X = (t) => lerp(20, w - 20, t), Y = (t) => lerp(166, h - 84, t * t * (1.6 - 0.6 * t));
    ZONES.forEach((z, i) => {
      const a = depthAt(distForRadii(z.from)), b = i < ZONES.length - 1 ? depthAt(distForRadii(ZONES[i + 1].from)) : 1;
      g.strokeStyle = z.ui; g.globalAlpha = i === s.zone ? 1 : 0.4; g.lineWidth = i === s.zone ? 9 : 5;
      g.beginPath(); for (let k = 0; k <= 12; k++) { const t = lerp(a, b, k / 12); g.lineTo(X(t), Y(t)); } g.stroke();
    });
    g.globalAlpha = 1;
    if (s.goalDepth != null) {
      const x = X(s.goalDepth), y = Y(s.goalDepth);
      g.fillStyle = INK; g.beginPath(); g.moveTo(x, y - 8); g.lineTo(x, y - 44); g.lineTo(x + 26, y - 34); g.lineTo(x + 3, y - 24); g.fill();
      g.fillRect(x - 1.5, y - 44, 3, 40);
    }
    const t = s.depth;
    g.fillStyle = INK; g.beginPath(); g.arc(X(t), Y(t), 11, 0, TAU); g.fill();
    g.strokeStyle = '#080a0d'; g.lineWidth = 4; g.stroke();
    g.font = mono(21, 600); g.fillStyle = s.ui; g.textAlign = 'left'; g.fillText(ZONES[s.zone].name.toUpperCase(), 20, h - 34);
    g.textAlign = 'right'; g.fillStyle = DIM; g.fillText(ZONES[s.zone].filter, w - 20, h - 34);
    if (s.radii > SUN.parkerRadii) { const p = depthAt(distForRadii(SUN.parkerRadii)); g.fillStyle = DIM; g.font = mono(16); g.textAlign = 'center'; g.fillText('PARKER', X(p), Y(p) - 14); }
  }
}

// Printed faces for the two analogue gauges: 0 heat, 1 energy.
export function paintDial(g, size, kind) {
  const c = size / 2, r = c * 0.97;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#0d0c0e'; g.fillRect(0, 0, size, size);
  const A = (v) => -Math.PI / 2 + lerp(-2.25, 2.25, v);
  const arc = (a, b, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(c, c, r * 0.86, A(a), A(b)); g.stroke(); };
  arc(0, 1, 'rgba(244,234,217,0.16)', 13);
  if (kind === 0) { arc(0.55, 0.8, '#ffb347', 13); arc(0.8, 1, '#ff3b2a', 13); } else { arc(0, 0.36, '#6d4aa8', 13); arc(0.36, 1, '#b58cff', 13); }
  for (let i = 0; i <= 20; i++) {
    const a = A(i / 20), big = i % 5 === 0;
    g.strokeStyle = INK; g.lineWidth = big ? 4 : 1.6;
    g.beginPath(); g.moveTo(c + Math.cos(a) * r * 0.76, c + Math.sin(a) * r * 0.76); g.lineTo(c + Math.cos(a) * r * (big ? 0.62 : 0.69), c + Math.sin(a) * r * (big ? 0.62 : 0.69)); g.stroke();
  }
  g.fillStyle = INK; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = mono(21, 600);
  (kind === 0 ? ['3', '7', '10', '13', '16'] : ['0', '25', '50', '75', '100']).forEach((t, i) => { const a = A(i / 4); g.fillText(t, c + Math.cos(a) * r * 0.45, c + Math.sin(a) * r * 0.45); });
  g.font = mono(16); g.fillStyle = DIM; g.fillText(kind === 0 ? '×100 °C' : '% CARGA', c, c + r * 0.6);
}
