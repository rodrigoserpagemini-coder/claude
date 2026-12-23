export const $ = (id) => document.getElementById(id);

// el('button.main', { onclick }, 'text', child…)
export function el(spec, props = {}, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const n = document.createElement(tag || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? n.style.setProperty(p, x) : (n.style[p] = x);
    else if (k in n && k !== 'list' && !k.startsWith('aria')) n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}

// Offers the phone's own share sheet. False means it can't be used here and the
// caller needs another way; closing the sheet without sharing counts as done.
export async function shareSheet(data) {
  if (!matchMedia('(hover: none) and (pointer: coarse)').matches || !navigator.canShare?.(data)) return false;
  try { await navigator.share(data); return true; } catch (e) { return e.name === 'AbortError'; }
}

export const fmt = (v, d = 0) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const STAR = 'M12 2.6l2.9 6.2 6.7.8-5 4.6 1.4 6.7L12 17.5l-6 3.4 1.4-6.7-5-4.6 6.7-.8z';
export function stars(flags, size = 18) {
  const n = el('span.stars', { role: 'img', 'aria-label': `${flags.filter(Boolean).length} de ${flags.length} estrelas` });
  n.innerHTML = flags.map((on, i) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" class="${on ? 'on' : ''}" style="--i:${i}"><path d="${STAR}"/></svg>`).join('');
  return n;
}

const PATHS = {
  boost: 'M5 19 12 5l7 14-7-4z',
  shield: 'M12 3l7.5 4.3v9.4L12 21l-7.5-4.3V7.3z',
  pulse: 'M12 9.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5zM6.7 6.7a7.5 7.5 0 000 10.6M17.3 6.7a7.5 7.5 0 010 10.6',
  camera: 'M4 8h3l2-2.5h6L17 8h3v10H4zM12 10a3 3 0 100 6 3 3 0 000-6z',
  pause: 'M8 5v14M16 5v14',
  sound: 'M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11',
  mute: 'M4 9.5v5h3.5L12 18V6L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5',
  back: 'M14.5 5l-7 7 7 7',
};
export function icon(name, size = 22) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;
}
