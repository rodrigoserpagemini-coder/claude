import { WORLD } from '../config.js';
import { TAU } from '../core/math.js';

const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a})`;
const HAZARD = [255, 122, 40], DANGER = [255, 59, 48];

// The scope: the corridor's cross-section seen from behind the ship, with
// everything ahead projected onto it. Nearer things draw brighter and thicker;
// whatever would strike on the current line turns red. The same drawing serves
// the HUD and the cockpit's main screen.
// s: { field, events, ship, speed, time, ui, threat }
export function drawRadar(g, cx, cy, radius, s, { background = 'rgba(8,9,13,0.78)' } = {}) {
  const { field, ship, time } = s;
  const range = WORLD.radarRange, k = radius / WORLD.tubeRadius;
  const X = (x) => cx + x * k, Y = (y) => cy - y * k;
  g.save();
  g.beginPath(); g.arc(cx, cy, radius, 0, TAU);
  g.fillStyle = background; g.fill();
  g.clip();

  g.strokeStyle = 'rgba(244,234,217,0.13)';
  g.lineWidth = Math.max(1, radius / 110);
  for (const f of [0.35, 0.7]) { g.beginPath(); g.arc(cx, cy, radius * f, 0, TAU); g.stroke(); }
  g.beginPath(); g.moveTo(cx - radius, cy); g.lineTo(cx + radius, cy); g.moveTo(cx, cy - radius); g.lineTo(cx, cy + radius); g.stroke();

  g.lineCap = 'round';
  s.events?.radar(g, X, Y, k, time);
  // The field keeps its items sorted far to near while it draws them.
  for (const it of field.items) {
    const ahead = it.at - field.travel;
    if (ahead < 0 || ahead > range || it.done || it.cleared || it.kind === 'gate') continue;
    const near = 1 - ahead / range;
    const a = 0.3 + 0.7 * near * near;
    const c = it.lethal ? (it === s.threat ? DANGER : HAZARD) : it.color;
    g.globalAlpha = a;
    g.strokeStyle = g.fillStyle = rgba(c, 1);
    g.lineWidth = (0.7 + near * 3.4) * (radius / 80);
    it.radar(g, X, Y, k, time + ahead / Math.max(s.speed, 1), near);
  }
  g.globalAlpha = 1;

  // Next clear point, when the nav computer is fitted.
  if (s.guide) {
    const n = field.safe.find((p) => p.at - field.travel > s.speed * 0.12);
    if (n) {
      const r = radius * 0.1;
      g.strokeStyle = '#8dffc0'; g.lineWidth = Math.max(1.5, radius / 50);
      g.beginPath(); g.arc(X(n.x), Y(n.y), r, 0, TAU); g.stroke();
    }
  }

  // The ship.
  const px = X(ship.x), py = Y(ship.y), r = radius / 13;
  g.fillStyle = '#fff6e6'; g.strokeStyle = 'rgba(8,9,13,0.9)'; g.lineWidth = Math.max(1.5, radius / 60);
  g.beginPath(); g.moveTo(px, py - r); g.lineTo(px + r, py + r * 0.75); g.lineTo(px, py + r * 0.3); g.lineTo(px - r, py + r * 0.75); g.closePath(); g.fill(); g.stroke();
  g.restore();

  g.strokeStyle = s.ui; g.globalAlpha = 0.75;
  g.lineWidth = Math.max(1.5, radius / 48);
  g.beginPath(); g.arc(cx, cy, radius - g.lineWidth / 2, 0, TAU); g.stroke();
  g.globalAlpha = 1;
}
