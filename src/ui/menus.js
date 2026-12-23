import { SUN, ZONES, depthAt, distForRadii, zoneIndex } from '../config.js';
import { ACHIEVEMENTS, HELP, LIVERIES, MISSIONS, UPGRADES, dailyFor, starTotal } from '../game/campaign.js';
import { $, clock, el, fmt, icon, shareSheet, stars } from './dom.js';
import { ribbon } from './hud.js';

const radii = (r) => fmt(r, r % 1 ? 2 : 0);
const CAUSES = {
  calor: 'O escudo passou de 1.650 °C e se rompeu.', feixe: 'Um feixe da erupção rompeu o escudo.', arco: 'Um arco de plasma rompeu o escudo.',
  filamento: 'Um filamento de plasma rompeu o escudo.', plasmoide: 'Um plasmoide rompeu o escudo.', 'espícula': 'Uma espícula rompeu o escudo.',
  rotor: 'Um rotor de plasma rompeu o escudo.', cortina: 'Uma cortina de fogo rompeu o escudo.', abort: 'Você encerrou o mergulho. O que já estava na Terra ficou salvo.',
};

// All full-screen interfaces. Each screen is rebuilt when opened, from the save
// and the campaign tables, so there is no state to keep in sync.
export class Menus {
  constructor(game) {
    this.game = game;
    this.root = $('menus');
    this.stack = [];
    this.current = null;
    this.data = {};                 // what each screen was last opened with
    document.addEventListener('keydown', (e) => {
      if (!this.current || e.target.matches?.('input')) return;
      const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (d) { e.preventDefault(); this.nav(...d); }
    });
    this.root.addEventListener('pointerover', (e) => { const b = e.target.closest?.('button'); if (b && b !== this.over && !b.disabled) { this.over = b; game.audio.sfx('hover'); } });
    this.root.addEventListener('click', (e) => { if (e.target.closest?.('button')) game.audio.sfx('click'); });
  }

  get save() { return this.game.save.data; }

  show(name, data) {
    if (name === 'title') this.stack = [];
    else if (this.current && this.current !== name && !['results', 'pause'].includes(name)) this.stack.push(this.current);
    if (name === 'results' || name === 'pause') this.stack = [];
    this.current = name;
    if (data) this.data[name] = data;
    this.game.setPhoto(name === 'photo');
    const node = this[name](this.data[name]);
    node.classList.add('screen', name);
    this.root.replaceChildren(node);
    this.root.hidden = false;
    if (name !== 'pause') this.game.menuScene(name, node.scene);
    // Focus the main action for keyboard and gamepad, without a visible jump.
    (node.querySelector('[data-first]') ?? node.querySelector('button'))?.focus({ preventScroll: true, focusVisible: false });
  }

  hide() { this.game.setPhoto(false); this.root.hidden = true; this.root.replaceChildren(); this.current = null; this.stack = []; }

  back() {
    if (!this.current) return;
    if (this.current === 'pause') { this.game.resume(); return; }
    if (this.current === 'title') return;
    const to = this.stack.pop() ?? 'title';
    this.game.audio.sfx('click');
    this.current = null;
    this.show(to);
  }

  // --- keyboard and gamepad focus --------------------------------------------------

  nav(dx, dy) {
    if (this.current === 'photo') { this.game.turnPhoto(dx, dy); return; }
    const a = document.activeElement, all = [...this.root.querySelectorAll('button:not(:disabled), input')].filter((n) => n.offsetParent !== null);
    if (!all.length) return;
    if (!this.root.contains(a)) { all[0].focus(); return; }
    if (a.matches('input[type=range]') && dx) { a.value = Number(a.value) + dx * Number(a.step || 1) * 5; a.dispatchEvent(new Event('input')); return; }
    const r = a.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let best = null, bd = Infinity;
    for (const n of all) {
      if (n === a) continue;
      const q = n.getBoundingClientRect(), x = q.left + q.width / 2 - cx, y = q.top + q.height / 2 - cy;
      const along = dx * x + dy * y, across = Math.abs(dx ? y : x);
      if (along < 4) continue;
      const d = along + across * (dx ? 3 : 0.6);
      if (d < bd) { bd = d; best = n; }
    }
    best?.focus();
    best?.scrollIntoView({ block: 'nearest' });
  }

  confirm() { if (this.root.contains(document.activeElement)) document.activeElement.click(); }

  // --- pieces ------------------------------------------------------------------------

  head(title, sub) {
    return el('header', {}, el('button.back', { onclick: () => this.back(), 'aria-label': 'Voltar', innerHTML: icon('back', 26) }), el('div', {}, el('h2', {}, title), sub ? el('p', {}, sub) : null));
  }

  wallet() { return el('span.wallet', {}, el('b', {}, fmt(Math.floor(this.save.gb))), ' Gb'); }

  // --- title -----------------------------------------------------------------------------

  nextMission() { return MISSIONS.find((m) => !this.save.stars[m.id]?.[0]) ?? null; }

  title() {
    const s = this.save, next = this.nextMission(), fresh = !s.totals.dives;
    const buyable = UPGRADES.some((u) => { const c = u.cost[s.levels[u.id] ?? 0]; return c !== undefined && c <= s.gb; });
    const link = (label, note, fn) => el('button.link', { onclick: fn }, el('span', {}, label), note ? el('small', {}, note) : null);
    const day = dailyFor(), done = s.daily[day.key];
    return el('section', {},
      el('div.col', {},
        el('h1', {}, el('span', {}, 'Mergulho'), el('span', {}, 'Solar')),
        el('p.lead', {}, day.anniversary
          ? `Hoje faz ${day.years} ${day.years === 1 ? 'ano' : 'anos'} que a sonda Parker passou a 9,86 raios do centro do Sol. Consegue ir mais fundo?`
          : 'Pilote a Ícaro-1 coroa adentro e chegue à superfície do Sol.'),
        el('button.primary', { 'data-first': true, onclick: () => (next ? this.game.play({ type: 'mission', mission: next }) : this.game.play({ type: 'free', from: 20 })) },
          el('span', {}, fresh ? 'Começar' : next ? 'Continuar' : 'Mergulhar'), el('small', {}, next ? next.name : 'Mergulho livre')),
        el('nav', {},
          link('Plano de voo', `${starTotal(s)} de ${MISSIONS.length * 3} estrelas`, () => this.show('plan', { open: next?.id })),
          link('Mergulho livre', s.best ? `recorde ${fmt(s.best.radii, 2)} R☉` : '', () => this.show('plan', { open: 'free' })),
          link('Desafio de hoje', done ? `${fmt(done.points)} pontos` : day.mods.map((m) => m.name).join(' + '), () => this.show('plan', { open: 'daily' })),
          link('Hangar', buyable ? `${fmt(Math.floor(s.gb))} Gb para gastar` : `${fmt(Math.floor(s.gb))} Gb`, () => this.show('hangar')),
          link('Registros', '', () => this.show('records')),
          link('Ajustes', '', () => this.show('settings')))));
  }

  // --- flight plan --------------------------------------------------------------------------

  plan({ open } = {}) {
    const s = this.save, g = this.game, day = dailyFor();
    const firstLocked = MISSIONS.findIndex((m) => !s.stars[m.id]?.[0]);
    const unlocked = firstLocked < 0 ? MISSIONS.length : firstLocked;
    this.from ??= 20;
    const items = [];
    const row = (id, title, span, side, locked, scene, body) => {
      const li = el('li', { className: locked ? 'locked' : '' },
        el('button.row', { onclick: () => select(id), disabled: locked, 'aria-expanded': 'false' }, el('span.name', {}, title), span, side),
        el('div.detail', {}, el('div', {}, body)));
      items.push({ id, li, scene });
      return li;
    };
    const select = (id) => {
      for (const it of items) { const on = it.id === id; it.li.classList.toggle('open', on); it.li.firstChild.setAttribute('aria-expanded', String(on)); }
      const it = items.find((x) => x.id === id);
      if (it) { g.menuGoal = it.scene; this.data.plan = { open: id }; }
    };
    const list = el('ol.missions', {}, MISSIONS.map((m, i) => {
      const got = s.stars[m.id] ?? [false, false, false], locked = i > unlocked;
      return row(m.id, m.name, ribbon({ from: m.from, to: m.to ?? null }), locked ? el('span.lock', {}, 'bloqueada') : stars(got), locked, Math.max(((m.to ?? m.from - 1.5) + m.from) / 2 - (m.id === 'touch' ? 9 : 0), 1.5), [
        el('p', {}, m.brief),
        el('ul.goals', {}, m.stars.map(([t], k) => el('li', { className: got[k] ? 'on' : '' }, stars([got[k]], 15), t))),
        el('p.fact', {}, m.fact),
        el('button.primary', { onclick: () => g.play({ type: 'mission', mission: m }) }, el('span', {}, 'Voar'), el('small', {}, m.goal.type === 'radii' ? `de ${radii(m.from)} a ${radii(m.goal.to)} R☉` : `${m.goal.need} ${m.goal.unit}`)),
      ]);
    }));

    const reach = zoneIndex(s.deepest);
    const picks = ZONES.map((z, i) => el('button', { disabled: i > reach, className: z.from === this.from ? 'on' : '', style: { '--c': z.ui }, onclick: (e) => { this.from = z.from; for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget); g.menuGoal = Math.max(z.from - 0.6, 1.6); } }, `${radii(z.from)} R☉`));
    const free = row('free', 'Mergulho livre', ribbon({ from: 20, to: 1.05 }), el('span.lock', {}, s.best ? `${fmt(s.best.radii, 2)} R☉` : ''), false, 16, [
      el('p', {}, 'Sem objetivo além de chegar mais perto. Regiões que você já alcançou viram pontos de partida; só o mergulho completo, de 20 raios, vale recorde.'),
      el('div.segmented', { role: 'group', 'aria-label': 'Ponto de partida' }, picks),
      el('button.primary', { onclick: () => g.play({ type: 'free', from: this.from }) }, el('span', {}, 'Mergulhar')),
    ]);
    const got = s.daily[day.key];
    const daily = row('daily', 'Desafio de hoje', el('span.date', {}, day.label), el('span.lock', {}, got ? `${fmt(got.points)} pts` : 'novo'), false, 9, [
      el('p', {}, 'O mesmo percurso e a mesma nave para todo mundo, só hoje.'),
      el('ul.mods', {}, day.mods.map((m) => el('li', {}, el('b', {}, m.name), m.text))),
      el('button.primary', { onclick: () => g.play({ type: 'daily' }) }, el('span', {}, got ? 'Tentar de novo' : 'Voar o desafio'), got ? el('small', {}, `melhor: ${fmt(got.radii, 2)} R☉`) : null),
    ]);
    list.append(free, daily);
    const node = el('section', {}, el('div.col', {}, this.head('Plano de voo', 'Do vento solar à superfície, em oito missões'), list));
    const id = items.some((i) => i.id === open && !i.li.classList.contains('locked')) ? open : MISSIONS[Math.min(unlocked, MISSIONS.length - 1)].id;
    select(id);
    node.scene = { radii: g.menuGoal };
    const it = items.find((x) => x.id === id);
    it.li.querySelector('.primary').dataset.first = '';
    requestAnimationFrame(() => it.li.scrollIntoView({ block: 'nearest' }));
    return node;
  }

  // --- hangar ----------------------------------------------------------------------------------

  hangar() {
    const s = this.save, g = this.game;
    const wallet = this.wallet();
    const list = el('ul.upgrades', {}, UPGRADES.map((u) => {
      const li = el('li');
      const paint = () => {
        const lv = s.levels[u.id] ?? 0, max = u.cost.length, cost = u.cost[lv];
        li.replaceChildren(
          el('div', {}, el('h3', {}, u.name, el('span.pips', { role: 'img', 'aria-label': `nível ${lv} de ${max}` }, Array.from({ length: max }, (_, i) => el('i', { className: i < lv ? 'on' : '' })))),
            el('p', {}, u.effect, lv ? el('b', {}, ` ${u.gain(lv)}`) : null)),
          cost === undefined ? el('span.maxed', {}, 'completo')
            : el('button.buy', { className: s.gb >= cost ? 'buy' : 'buy poor', title: `Próximo nível: ${u.gain(lv + 1)}`, 'aria-label': `${lv ? 'Melhorar' : 'Instalar'} ${u.name} por ${cost} Gb`, onclick: () => { if (g.buy(u.id)) { wallet.firstChild.textContent = fmt(Math.floor(s.gb)); refresh(); li.classList.add('bought'); } else { li.classList.remove('nope'); void li.offsetWidth; li.classList.add('nope'); } } }, el('b', {}, fmt(cost)), ' Gb'));
      };
      li.paint = paint;
      paint();
      return li;
    }));
    const refresh = () => { for (const li of list.children) { const had = li.contains(document.activeElement); li.classList.remove('bought'); li.paint(); if (had) li.querySelector('button')?.focus(); } };
    const swatches = el('div.liveries', { role: 'group', 'aria-label': 'Pintura' }, LIVERIES.map((l) => {
      const open = !l.need || l.test(s);
      return el('button', {
        className: s.livery === l.id ? 'on' : '', disabled: !open, title: open ? l.name : `${l.name}: ${l.need}`, 'aria-label': open ? `Pintura ${l.name}` : `Pintura ${l.name}, bloqueada: ${l.need}`,
        style: { '--a': l.hull, '--b': l.band, '--g': l.glow },
        onclick: (e) => { s.livery = l.id; g.applyLivery(); g.save.write(); for (const b of swatches.children) b.classList.toggle('on', b === e.currentTarget); note.textContent = l.name; },
      });
    }));
    const locked = LIVERIES.find((l) => l.need && !l.test(s));
    const note = el('p.fact', {}, locked ? `Próxima pintura, ${locked.name}: ${locked.need[0].toLowerCase()}${locked.need.slice(1)}.` : LIVERIES.find((l) => l.id === s.livery).name);
    return el('section', {}, el('div.col', {}, this.head('Hangar', 'Troque dados científicos por melhorias'), el('div.balance', {}, wallet, el('span', {}, 'para gastar')), list, el('h3.sub', {}, 'Pintura'), swatches, note));
  }

  // --- records -------------------------------------------------------------------------------------

  records() {
    const s = this.save, t = s.totals;
    const stat = (v, k) => el('div', {}, el('b', {}, v), el('span', {}, k));
    const chart = el('canvas.chart', { role: 'img', 'aria-label': 'Profundidade dos últimos mergulhos' });
    const node = el('section', {}, el('div.col.wide', {}, this.head('Registros'),
      el('div.stats', {},
        stat(s.best ? `${fmt(s.best.radii, 2)} R☉` : '—', 'mais perto do Sol'), stat(fmt(s.bestPoints), 'melhor pontuação'), stat(fmt(t.dives), 'mergulhos'),
        stat(`${fmt(Math.round(t.data))} Gb`, 'enviados à Terra'), stat(fmt(t.grazes), 'raspões'), stat(clock(t.time), 'minutos de voo')),
      el('h3.sub', {}, 'Últimos mergulhos'), s.dives.length ? chart : el('p.fact', {}, 'Seus mergulhos aparecem aqui, um traço para cada um.'),
      el('h3.sub', {}, `Conquistas, ${Object.keys(s.badges).length} de ${ACHIEVEMENTS.length}`),
      el('ul.badges', {}, ACHIEVEMENTS.map((a) => el('li', { className: s.badges[a.id] ? 'on' : '' }, el('b', {}, a.name), el('span', {}, a.text))))));
    if (s.dives.length) requestAnimationFrame(() => this.drawDives(chart, s.dives));
    node.scene = { radii: s.best ? Math.max(s.best.radii, 1.6) : 12 };
    return node;
  }

  // Every recent dive hangs from the top at 20 R☉ down to where it ended,
  // coloured by the filter of each region it crossed.
  drawDives(c, dives) {
    const w = c.clientWidth, h = c.clientHeight, k = Math.min(window.devicePixelRatio || 1, 2);
    c.width = w * k; c.height = h * k;
    const g = c.getContext('2d');
    g.scale(k, k);
    const L = 46, top = 6, H = h - top - 8, Y = (r) => top + depthAt(distForRadii(r)) * H;
    g.font = '500 12px "Instrument Sans", sans-serif'; g.textBaseline = 'middle';
    ZONES.forEach((z) => { const y = Y(z.from); g.fillStyle = 'rgba(255,243,224,0.6)'; g.fillText(radii(z.from), 0, y + (z.from === 20 ? 4 : 0)); g.fillStyle = 'rgba(255,243,224,0.13)'; g.fillRect(L - 14, y, w - L + 14, 1); });
    const py = Y(SUN.parkerRadii);
    g.strokeStyle = 'rgba(255,243,224,0.55)'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(L - 14, py); g.lineTo(w, py); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(255,243,224,0.8)'; g.textAlign = 'right'; g.fillText('Parker', w, py - 9); g.textAlign = 'left';
    const step = Math.min((w - L) / dives.length, 34);
    dives.forEach((d, i) => {
      const x = L + i * step + step / 2 - 3.5, end = Y(d.r);
      ZONES.forEach((z, j) => {
        const a = Y(z.from), b = j < ZONES.length - 1 ? Y(ZONES[j + 1].from) : Y(SUN.endRadii);
        if (end <= a) return;
        g.fillStyle = z.ui; g.globalAlpha = i === dives.length - 1 ? 1 : 0.62;
        g.fillRect(x, a, 7, Math.min(b, end) - a);
      });
      g.globalAlpha = 1;
      g.fillStyle = '#fff3e0'; g.beginPath(); g.arc(x + 3.5, end, d.won ? 5 : 3, 0, 7); g.fill();
    });
  }

  // --- settings --------------------------------------------------------------------------------------

  settings() {
    const s = this.save.settings, g = this.game;
    const row = (label, note, control) => el('div.setting', {}, el('div', {}, el('b', {}, label), note ? el('span', {}, note) : null), control);
    const seg = (key, opts, after) => el('div.segmented', { role: 'group' }, opts.map(([v, t]) => el('button', { className: s[key] === v ? 'on' : '', onclick: (e) => { s[key] = v; for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget); after?.(v); g.applySettings(); } }, t)));
    const onoff = (key, after) => seg(key, [[true, 'Sim'], [false, 'Não']], after);
    const slide = (key, min, max, step, show) => {
      const out = el('output', {}, show(s[key]));
      return el('div.slide', {}, el('input', { type: 'range', min, max, step, value: s[key], 'aria-label': key, oninput: (e) => { s[key] = Number(e.target.value); out.textContent = show(s[key]); g.applySettings(); } }), out);
    };
    const pct = (v) => `${Math.round(v * 100)} %`;
    let sure = false;
    return el('section', {}, el('div.col', {}, this.head('Ajustes'),
      row('Qualidade gráfica', 'No automático, o jogo se adapta à sua placa de vídeo', seg('quality', [['auto', 'Auto'], ['low', 'Baixa'], ['medium', 'Média'], ['high', 'Alta'], ['ultra', 'Ultra']], (v) => g.quality.set(v))),
      document.fullscreenEnabled ? row('Tela cheia', g.touchDevice ? '' : 'Ou aperte F a qualquer momento', el('div.segmented.full', { role: 'group' }, [[true, 'Sim'], [false, 'Não']].map(([v, t]) => el('button', { className: !!document.fullscreenElement === v ? 'on' : '', onclick: () => g.fullscreen(v) }, t)))) : null,
      row('Câmera', g.touchDevice ? 'Troque durante o voo pelo botão no alto da tela' : 'Troque durante o voo com a tecla C', seg('view', [['chase', 'Externa'], ['cockpit', 'Cabine']], (v) => { g.view = v; })),
      row('Música', '', slide('music', 0, 1, 0.05, pct)),
      row('Efeitos sonoros', '', slide('sfx', 0, 1, 0.05, pct)),
      row('Sensibilidade', '', slide('sens', 0.5, 2, 0.05, (v) => `${fmt(v, 2)}×`)),
      row('Inverter eixo vertical', '', onoff('invertY')),
      row('Reduzir tremores e clarões', 'Menos movimento de câmera e luz piscando', onoff('calm')),
      row('Guia de rota', 'Mostra o caminho livre, com o computador de rota instalado', onoff('guide')),
      row('Voz do computador', 'Depende das vozes do seu navegador', onoff('voice', (v) => { if (v) { g.audio.voiceOn = true; g.audio.say('Computador de bordo ativo'); } })),
      row('Apagar progresso', 'Missões, melhorias e registros', el('button.danger', { onclick: (e) => { if (!sure) { sure = true; e.currentTarget.textContent = 'Confirmar'; return; } g.save.reset(); g.applyLivery(); this.stack = []; this.show('title'); } }, 'Apagar')),
      g.touchDevice ? null : [el('h3.sub', {}, 'Controles'), this.keys(true)]));
  }

  refreshFullscreen() {
    const b = this.root.querySelectorAll('.full button'), on = !!document.fullscreenElement;
    if (b.length) { b[0].classList.toggle('on', on); b[1].classList.toggle('on', !on); }
  }

  // --- pause -----------------------------------------------------------------------------------------------

  pause() {
    const g = this.game, touch = g.touchDevice, m = g.mode?.mission;
    return el('section', {}, el('div.col', {},
      el('h2.big', {}, 'Pausado'),
      m ? el('p.lead', {}, m.brief) : null,
      el('button.primary', { 'data-first': true, onclick: () => g.resume() }, el('span', {}, 'Continuar')),
      el('nav', {},
        el('button.link', { onclick: () => { this.hide(); g.state = 'menu'; g.audio.duck(false); g.play(g.mode); } }, el('span', {}, 'Recomeçar')),
        el('button.link', { onclick: () => this.show('photo') }, el('span', {}, 'Modo foto')),
        el('button.link', { onclick: () => this.show('settings') }, el('span', {}, 'Ajustes')),
        el('button.link', { onclick: () => { this.hide(); g.abandon(); } }, el('span', {}, 'Encerrar mergulho'))),
      touch ? null : this.keys(g.dive.load.pulse)));
  }

  // --- photo mode ---------------------------------------------------------------------------------------------

  photo() {
    const g = this.game, d = g.dive;
    const lines = [`${fmt(d.radii, 2)} R☉`, `${ZONES[d.zone].name}, a bordo da Ícaro-1`];
    this.caption ??= true;
    const tag = el('p.caption', { hidden: !this.caption }, el('b', {}, lines[0]), el('span', {}, lines[1]));
    const save = el('button.primary', { 'data-first': true, onclick: async () => {
      const label = save.firstChild, name = `mergulho-solar-${fmt(d.radii, 2).replace(',', '-')}.png`;
      const say = (t) => { label.textContent = t; setTimeout(() => { label.textContent = 'Salvar imagem'; }, 1800); };
      const blob = await g.snapshot(this.caption ? lines : null);
      if (!blob) { say('Não deu certo'); return; }
      if (await shareSheet({ files: [new window.File([blob], name, { type: 'image/png' })] })) return;
      const url = URL.createObjectURL(blob);
      // The browsers built into apps, and any page shown inside another, drop
      // downloads without a word. There the picture opens, to be saved by hand.
      if (g.touchDevice || window.self !== window.top) { this.picture(url); return; }
      el('a', { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      say('Imagem salva');
    } }, el('span', {}, 'Salvar imagem'));
    return el('section', {}, tag,
      el('div.bar', {},
        el('p', {}, g.touchDevice ? 'Arraste para girar, belisque para aproximar' : 'Arraste para girar, role para aproximar'),
        el('div', {}, save,
          el('button.ghost', { onclick: (e) => { this.caption = !this.caption; tag.hidden = !this.caption; e.currentTarget.textContent = this.caption ? 'Sem legenda' : 'Com legenda'; } }, this.caption ? 'Sem legenda' : 'Com legenda'),
          el('button.ghost', { onclick: () => this.back() }, 'Voltar'))));
  }

  picture(src) {
    const d = el('dialog.picture', { onkeydown: (e) => e.stopPropagation(), onclose: () => { d.remove(); URL.revokeObjectURL(src); } },
      el('img', { src, alt: 'Foto do seu mergulho' }),
      el('p', {}, this.game.touchDevice ? 'Toque e segure a imagem para salvar' : 'Clique na imagem com o botão direito para salvar'),
      el('button.ghost', { onclick: () => d.close() }, 'Fechar'));
    this.root.append(d);
    d.showModal();
  }

  keys(pulse) {
    const k = (t) => el('kbd', {}, t);
    return el('dl.keys', {},
      el('dt', {}, 'Mouse ou ', k('W'), k('A'), k('S'), k('D')), el('dd', {}, 'pilotar'),
      el('dt', {}, k('Espaço'), ' ou botão esquerdo'), el('dd', {}, 'acelerar'),
      el('dt', {}, k('E'), ' ou botão direito'), el('dd', {}, 'escudo magnético'),
      pulse ? [el('dt', {}, k('Q')), el('dd', {}, 'pulso magnético')] : null,
      el('dt', {}, k('C')), el('dd', {}, 'trocar de câmera'),
      el('dt', {}, k('M')), el('dd', {}, 'som'),
      el('dt', {}, k('F')), el('dd', {}, 'tela cheia'));
  }

  // --- results ----------------------------------------------------------------------------------------------

  results(r) {
    const g = this.game, d = r.dive, mode = r.mode, m = mode.mission;
    const title = d.touched ? 'Você tocou o Sol' : r.won ? 'Missão cumprida' : r.cause === 'abort' ? 'Mergulho encerrado' : 'Escudo rompido';
    const gap = Math.abs(r.radii - SUN.parkerRadii);
    const verdict = d.touched ? 'Você alcançou a fotosfera, a superfície visível do Sol, a 5.500 °C. Nenhuma nave real chegou nem perto disso.'
      : r.won ? m?.fact ?? ''
        : `${CAUSES[r.cause] ?? ''} ${r.cause === 'abort' ? '' : r.radii < SUN.parkerRadii ? `Mesmo assim, você passou ${fmt(gap, 2)} raios além da Parker.` : `Faltaram ${fmt(gap, 2)} raios para alcançar a Parker.`}`;
    const line = (k, v) => [el('dt', {}, k), el('dd', {}, v)];
    const st = d.stats;
    const next = r.next && this.save.stars[m.id]?.[0] ? r.next : null;
    const again = r.won ? 'Voar de novo' : 'Tentar de novo';
    const main = next ? el('button.primary', { 'data-first': true, onclick: () => g.play({ type: 'mission', mission: next }) }, el('span', {}, 'Próxima missão'), el('small', {}, next.name))
      : el('button.primary', { 'data-first': true, onclick: () => g.retry() }, el('span', {}, again), m ? el('small', {}, m.name) : null);
    const share = el('button.copy', { onclick: async () => {
      const text = this.shareText(r);
      if (await shareSheet({ text })) return;
      try { await navigator.clipboard.writeText(text); share.firstChild.textContent = 'Resultado copiado'; } catch { share.firstChild.textContent = 'Não foi possível copiar'; }
    } }, el('span', {}, 'Copiar resultado'));
    return el('section', {}, el('div.col', {},
      el('h2.big', {}, title),
      el('p.score', {}, el('b', {}, fmt(r.radii, 2)), el('i', {}, 'R☉'), el('span', {}, r.record ? 'novo recorde' : 'do centro do Sol'), share),
      r.earned ? el('ul.goals.earned', {}, m.stars.map(([t], i) => el('li', { className: r.stars[i] ? 'on' : '', style: { '--i': i } }, stars([r.stars[i]], 20), t))) : null,
      el('p.lead', {}, verdict),
      r.help ? el('p.help', {}, `A base vai reforçar o escudo: na próxima tentativa ele esquenta ${Math.round(r.help * HELP.heat * 100)} % mais devagar e cada batida pesa ${Math.round(r.help * HELP.hit * 100)} % menos.`) : null,
      el('dl.tally', {},
        line('Dados enviados', `${fmt(r.banked)} Gb`), r.lost > 0 ? line('Perdidos com a nave', `${fmt(r.lost)} Gb`) : null, r.reward ? line('Prêmio pelas estrelas', `${fmt(r.reward)} Gb`) : null,
        line('Pontos', fmt(r.points)), line('Tempo', clock(d.time)), line('Raspões', `${st.grazes}${st.close ? `, ${st.close} por um triz` : ''}`), line('Batidas', String(st.hits)), line('Velocidade', `${fmt(Math.round(st.maxSpeed))} km/s`)),
      r.badges.length ? el('ul.newbadges', {}, r.badges.map((a) => el('li', {}, el('b', {}, a.name), el('span', {}, a.text)))) : null,
      r.regionAfter > r.regionBefore && mode.type !== 'mission' ? el('p.fact', {}, `Novo ponto de partida: ${ZONES[r.regionAfter].name}, a ${radii(ZONES[r.regionAfter].from)} raios.`) : null,
      main,
      el('nav', {},
        next ? el('button.link', { onclick: () => g.retry() }, el('span', {}, again)) : null,
        el('button.link', { onclick: () => this.show('hangar') }, el('span', {}, 'Hangar'), el('small', {}, `${fmt(Math.floor(this.save.gb))} Gb`)),
        el('button.link', { onclick: () => this.show('plan', { open: next?.id ?? m?.id ?? mode.type }) }, el('span', {}, 'Plano de voo')),
        el('button.link', { onclick: () => this.show('title') }, el('span', {}, 'Início')))));
  }

  shareText(r) {
    const cells = 10, n = Math.round(depthAt(distForRadii(r.radii)) * cells), sq = ['🟨', '🟪', '🟧', '🟩', '🟥'];
    let bar = '';
    for (let i = 0; i < cells; i++) bar += i < n ? sq[zoneIndex(SUN.endRadii + (SUN.startRadii - SUN.endRadii) * (1 - (i + 0.5) / cells) ** 2)] : '⬛';
    const head = r.mode.type === 'daily' ? `Mergulho Solar, desafio de ${r.mode.day.label}` : `Mergulho Solar, ${r.mode.mission?.name ?? 'mergulho livre'}`;
    return `${head}\n${bar}\nCheguei a ${fmt(r.radii, 2)} raios do centro do Sol, ${fmt(r.points)} pontos.\nhttps://rodrigoserpagemini-coder.github.io/claude/`;
  }
}
