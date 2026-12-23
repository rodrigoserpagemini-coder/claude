import {
  ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight, Mesh, PCFShadowMap, PMREMGenerator, Scene, Vector3, WebGLRenderer,
} from 'three';
import { Audio } from '../audio/Audio.js';
import { ENERGY, SUN, ZONES, depthAt, distForRadii, sunlightAt, zoneIndex } from '../config.js';
import { Input } from '../core/Input.js';
import { Quality } from '../core/Quality.js';
import { updateBend } from '../core/bend.js';
import { TAU, clamp, clamp01, damp, lerp, smoothstep } from '../core/math.js';
import { Sparks } from '../fx/Sparks.js';
import { Pipeline } from '../render/Pipeline.js';
import { $, fmt } from '../ui/dom.js';
import { HUD } from '../ui/hud.js';
import { Menus } from '../ui/menus.js';
import { World } from '../world/World.js';
import { ACHIEVEMENTS, HELP, LIVERIES, MISSIONS, STAR_REWARD, UPGRADES, dailyFor, loadoutFor, reinforce } from './campaign.js';
import { Cockpit } from './Cockpit.js';
import { Dive } from './Dive.js';
import { FieldRenderer } from './Field.js';
import { ParkerProbe } from './ParkerProbe.js';
import { Rig } from './Rig.js';
import { Save } from './Save.js';
import { Ship } from './Ship.js';

// Where the camera sits and how the Sun is placed behind each menu. `tall`
// variants serve portrait screens, where text sits below the picture.
const POSES = {
  title: { at: [-2.5, 0.75, 5.2], to: [0.9, 0.35, -6], fov: 48, yaw: 0.4, lift: -0.02, tallAt: [-0.5, 0.5, 8.4], tallTo: [0, -3.1, -4], tallFov: 58, tallYaw: 0.02 },
  plan: { at: [-3.4, 1.5, 7], to: [0.6, 0.2, -8], fov: 46, yaw: 0.34, lift: 0, tallAt: [0, 0.9, 9], tallTo: [0, -3.4, -6], tallFov: 62, tallYaw: 0 },
  records: { at: [-6, 2.2, 6], to: [-2, 1, -8], fov: 46, yaw: 0.42, lift: 0.02, tallAt: [0, 1.4, 10], tallTo: [0, -5, -6], tallFov: 62, tallYaw: 0 },
  results: { at: [-2.9, 1.1, 5], to: [1.0, 0.1, -5], fov: 48, yaw: 0.32, lift: 0, tallAt: [-0.3, 0.6, 7.6], tallTo: [0, -2.6, -4], tallFov: 60, tallYaw: 0 },
  intro: { at: [2.7, 0.5, -3.4], to: [-0.3, 0.1, 0.2], fov: 44 },
  outro: { at: [-3.6, 0.7, 1.6], to: [0.4, 0.1, -1.4], fov: 46, tallAt: [-3.4, 1, 3.4], tallTo: [0, 0, -1], tallFov: 58 },
};
const QUIET = { title: 0.25, plan: 0.45, results: 0.45, hangar: 1, records: 1, settings: 1 };   // fewer lines behind text
const TOUR = [7, 17, 11, 3.7, 1.7];        // the title screen drifts through the regions
const V = new Vector3();

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.save = new Save();
    const r = (this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.toneMapping = ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.info.autoReset = true;

    this.scene = new Scene();
    this.world = new World(r, this.scene, {});
    this.pipe = new Pipeline(r, this.world.noise);
    this.batches = new FieldRenderer(this.scene, this.world.noise, this.world.shared);
    this.ship = new Ship(this.scene, this.world.noise, this.world.shared);
    this.parker = new ParkerProbe(this.scene);
    this.sparks = new Sparks(this.scene);
    this.sparks.uniforms.uPxWorld = this.world.shared.uPxWorld;
    this.cockpit = new Cockpit();
    this.key = new DirectionalLight('#fff', 6);
    this.fill = new HemisphereLight('#fff', '#fff', 2.2);
    this.rear = new DirectionalLight('#fff', 0.9);
    this.rear.position.set(-2, 5, 8);
    this.scene.add(this.key, this.fill, this.rear);
    this.rig = new Rig();

    this.audio = new Audio();
    this.input = new Input(canvas);
    this.dive = new Dive((k, a, b) => this.on(k, a, b));
    this.hud = new HUD();

    this.state = 'menu';
    this.screen = 'title';
    this.pose = POSES.title;
    this.menuRadii = this.menuGoal = TOUR[0];
    this.tour = 0;
    this.travel = 0;
    this.clock = 0;
    this.slow = 1;
    this.view = this.save.data.settings.view;
    this.idle = { x: 0, y: 0, vx: 0, vy: 0 };
    this.fx = { flash: 0, edge: 0, haze: 0, fade: 0, aberration: 0, exposure: 1 };
    this.accent = new Color(ZONES[0].ui);
    this.hudState = {};
    this.touchDevice = matchMedia('(hover: none) and (pointer: coarse)').matches;

    this.quality = new Quality(r.getContext(), (q) => this.applyQuality(q));
    this.quality.set(this.save.data.settings.quality);
    this.menus = new Menus(this);
    this.applySettings();
    this.applyLivery();
    this.resize();
    this.rig.glide(0);
  }

  // --- setup ----------------------------------------------------------------------

  // Get everything ready without freezing the page. The driver compiles shaders
  // on its own threads, so all of them are issued first and waited for together;
  // `progress` receives 0 to 1.
  async prepare(progress = () => {}) {
    const r = this.renderer, w = this.world, cam = this.rig.cam;
    const skies = new Scene(), sky = new Mesh(w.sky.mesh.geometry, w.sky.mesh.material);
    sky.frustumCulled = false;
    skies.add(sky);
    for (const b of w.bakes) b.compile();
    r.setRenderTarget(this.pipe.target);
    r.compile(skies, cam);
    const first = [...r.info.programs];
    // Lit materials have to wait for the reflections; the rest does not.
    this.scene.traverse((o) => { if (o.material?.isShaderMaterial) r.compile(o, cam, this.scene); });
    this.pipe.compile();
    await this.compiled(first, (f) => progress(f * 0.5));

    const steps = [...w.bakes.flatMap((b) => b.steps), ...this.environmentSteps(skies)];
    for (let i = 0; i < steps.length; i++) {
      steps[i]();
      await this.caughtUp();
      progress(0.5 + (0.35 * (i + 1)) / steps.length);
    }
    this.useEnvironment(2);
    r.setRenderTarget(this.pipe.target);
    r.compile(this.scene, cam);
    r.setRenderTarget(null);
    r.compile(this.cockpit.scene, this.cockpit.camera);
    await this.compiled(r.info.programs, (f) => progress(0.85 + f * 0.15));

    this.bind();
    this.resize();
    this.menus.show('title');
    this.last = performance.now();
    r.setAnimationLoop(() => this.frame());
  }

  // Waits for these shaders, however long the driver takes.
  async compiled(programs, progress) {
    for (;;) {
      const ready = programs.filter((p) => p.isReady()).length;
      progress(ready / programs.length);
      if (ready === programs.length) return;
      await new Promise((go) => setTimeout(go, 30));
    }
  }

  // Resolves when the graphics card has finished everything asked of it so far.
  async caughtUp() {
    const gl = this.renderer.getContext(), fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    do await new Promise((go) => setTimeout(go, 0)); while (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED);
    gl.deleteSync(fence);
  }

  // One reflection map per region, rendered from the sky itself.
  environmentSteps(skies) {
    const pm = new PMREMGenerator(this.renderer);
    this.envs = [];
    return ZONES.map((z, i) => () => {
      const next = ZONES[i + 1]?.from ?? 1.2;
      this.world.update(0.016, { time: 0, travel: 0, step: 0, speed: 0, zone: i, radii: lerp(z.from, next, 0.5), snap: true });
      this.envs.push(pm.fromScene(skies, 0, 0.1, 100).texture);
      if (i === ZONES.length - 1) pm.dispose();
    });
  }

  useEnvironment(zone) {
    if (this.envZone === zone) return;
    this.envZone = zone;
    this.ship.setEnvironment(this.envs[zone], 1);
    this.cockpit.setEnvironment(this.envs[zone], 0.7);
    this.parker.setEnvironment(this.envs[zone]);
  }

  bind() {
    const i = this.input;
    i.on = {
      shield: () => this.state === 'dive' && this.dive.raiseShield(),
      pulse: () => this.state === 'dive' && this.dive.firePulse(),
      camera: () => this.toggleView(),
      mute: () => this.toggleMute(),
      pause: () => { if (this.state === 'dive') this.pause(); else if (this.state === 'paused') this.menus.back(); else this.menus.back(); },
      nav: (x, y) => this.menus.nav(x, y),
      confirm: () => this.menus.confirm(),
      back: () => this.menus.back(),
    };
    i.bindTouch({ boost: $('t-boost'), shield: $('t-shield'), pulse: $('t-pulse') });
    $('b-pause').addEventListener('click', () => this.pause());
    $('b-camera').addEventListener('click', () => this.toggleView());
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { if (this.state === 'dive') this.pause(); this.audio.suspend(); } else this.audio.resume();
      this.last = performance.now();
    });
    // Full screen. Leaving it mid-dive (the browser takes the Esc key) pauses.
    window.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) this.fullscreen(!document.fullscreenElement); });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.state === 'dive') this.pause(); this.menus.refreshFullscreen(); });
    const unlock = () => this.audio.start();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    // Drag to turn around the ship, in the hangar and in photo mode; there, the
    // wheel or a pinch also moves closer.
    this.drag = null;
    const fingers = new Map(), spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.screen !== 'hangar' && !this.photo) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.drag = { x: e.clientX, y: e.clientY };
      this.pinch = fingers.size === 2 ? spread() : 0;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.drag || !fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && fingers.size === 2) { const now = spread(); this.rig.still.dist *= this.pinch / Math.max(now, 1); this.pinch = now; return; }
      const o = this.photo ? this.rig.still : this.rig.orbit, dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      o.yaw -= dx * 0.008; o.pitch += dy * 0.006; o.vy = -dx * 0.3; o.vp = dy * 0.12;
      this.drag = { x: e.clientX, y: e.clientY };
    });
    const lift = (e) => { fingers.delete(e.pointerId); this.pinch = 0; const [rest] = fingers.values(); this.drag = rest ? { ...rest } : null; };
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    this.canvas.addEventListener('wheel', (e) => { if (this.photo) { e.preventDefault(); this.rig.still.dist *= Math.exp(e.deltaY * 0.0012); } }, { passive: false });
  }

  fullscreen(on) {
    try { (on ? document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }) : document.exitFullscreen?.())?.catch?.(() => {}); } catch { /* not allowed here */ }
  }

  applyQuality(q) {
    this.q = q;
    this.pipe.configure({ samples: q.samples, levels: q.levels });
    this.world.setDensity(q.density);
    this.batches.threads = q.threads;
    this.batches.strands.setDetail(q.threads > 2);
    this.sparks.amount = q.sparks;
    this.cockpit.setShadows(q.shadows);
    this.resize();
  }

  applySettings() {
    const s = this.save.data.settings;
    this.input.sens = s.sens; this.input.invertY = s.invertY;
    this.rig.calm = s.calm;
    this.audio.setVolumes(s.muted ? 0 : s.music, s.muted ? 0 : s.sfx);
    this.audio.voiceOn = s.voice && !s.muted;
    this.save.write();
  }

  applyLivery() {
    const l = LIVERIES.find((x) => x.id === this.save.data.livery) ?? LIVERIES[0];
    this.ship.setLivery(l);
    this.cockpit.setLivery(l);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    if (!w || !h || !this.q) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.dpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.pipe.setSize(w, h, this.q.scale * dpr, dpr);
    this.rig.aspect = w / h;
    this.cockpit.resize(w / h);
    this.pxHeight = h * this.q.scale * dpr;
    this.hud?.resize(Math.min(window.devicePixelRatio || 1, 2));
  }

  // --- moving between screens ----------------------------------------------------------

  // Dip to black, change everything, come back.
  async cut(fn, ms = 260) {
    if (this.cutting) return;
    this.cutting = true;
    const f = $('fade');
    f.style.transitionDuration = `${ms}ms`;
    f.classList.add('on');
    await new Promise((r) => setTimeout(r, ms + 20));
    fn();
    await new Promise((r) => setTimeout(r, 60));
    f.classList.remove('on');
    this.cutting = false;
  }

  // Called by the menus whenever a screen opens.
  menuScene(name, { radii } = {}) {
    if (this.state === 'paused') return;               // settings opened mid-dive keep the view
    const before = this.screen, r = this.result;
    this.screen = name;
    this.ship.visible = name !== 'results' || !r || r.won || r.cause === 'abort';
    if (name === 'hangar') this.menuGoal = 7;
    else if (radii) this.menuGoal = radii;
    else if (name === 'title') { this.menuGoal = this.menuRadii; this.tour = 0; }
    const pose = POSES[name];
    if (pose) this.pose = pose;
    if (before !== name) this.rig.glide(name === 'hangar' || before === 'hangar' ? 1.1 : 0.9);
    this.audio.music.setMood(name === 'hangar' ? 'hangar' : 'menu');
  }

  play(mode) {
    this.audio.start();
    this.cut(() => this.begin(mode));
  }

  // mode: { type: 'mission', mission } | { type: 'free', from } | { type: 'daily' }
  begin(mode) {
    const save = this.save.data, d = this.dive;
    this.mode = mode;
    const m = mode.mission;
    let opts, goalText = '', title, sub;
    if (mode.type === 'mission') {
      const losses = save.losses[m.id] ?? 0;
      opts = { from: m.from, to: m.to, goal: m.goal, rules: m.rules, loadout: reinforce(loadoutFor(save.levels), losses) };
      title = m.name;
      sub = m.goal.type === 'radii' ? `Chegue a ${fmt(m.goal.to, m.goal.to % 1 ? 2 : 0)} raios solares` : m.brief;
      if (losses) sub = `${sub.replace(/\.$/, '')}. A base reforçou o seu escudo.`;
    } else if (mode.type === 'daily') {
      const day = (mode.day = dailyFor());
      opts = { from: SUN.startRadii, seed: day.seed, rules: day.rules, loadout: day.load };
      title = 'Desafio de hoje';
      sub = day.mods.map((x) => x.name).join(' + ');
    } else {
      opts = { from: mode.from, rules: {}, loadout: loadoutFor(save.levels) };
      title = 'Mergulho livre';
      sub = 'Até onde você chega?';
    }
    d.start(opts);
    this.goalLabel = goalText;
    const to = opts.to ?? (mode.type === 'mission' ? null : SUN.endRadii);
    this.goalDepth = to === null ? null : depthAt(distForRadii(to));
    this.pointsMult = mode.day?.points ?? 1;
    this.passed = { alfven: d.radii < SUN.alfvenRadii, parker: d.radii < SUN.parkerRadii, best: !save.best || mode.type === 'daily' || opts.from < 20 };
    this.bestMark = !this.passed.best ? save.best.radii : null;
    this.guide = !!(m?.guide || (save.settings.guide && save.levels.nav));
    this.tutorial = m?.tutorial ? { step: 0, wait: 2.6 } : null;

    this.state = 'dive';
    this.screen = null;
    this.menus.hide();
    this.stateTime = 0;
    this.slow = 1;
    this.input.reset(); this.input.active = true;
    this.ship.reset(); this.cockpit.reset(); this.sparks.clear();
    Object.assign(this.fx, { flash: 0, edge: 0, haze: 0, exposure: 1 });
    this.pipe.uniforms.uFlash.value.w = 0;
    this.snap = true;
    // Open on the ship's nose, then swing round behind it.
    this.pose = POSES.intro;
    this.rig.glide(0);
    this.rig.update(0.016, { view: 'pose', pose: POSES.intro, x: 0, y: 0, vx: 0, vy: 0, speed: 0, time: this.clock });
    this.rig.glide(2.5);
    this.hud.show(true);
    this.hud.start({ goalDepth: this.goalDepth, record: this.bestMark, pulse: d.load.pulse > 0, touch: this.touchDevice || this.input.device === 'touch' });
    this.hud.card(title, sub, 3.4);
    document.body.classList.add('flying');
    this.audio.music.setMood('dive');
    this.audio.sfx('launch');
  }

  retry() { this.play(this.mode); }

  pause() {
    if (this.state !== 'dive') return;
    this.state = 'paused';
    this.input.active = false; this.input.release();
    document.body.classList.remove('flying');
    this.hud.show(false);
    this.menus.show('pause');
    this.audio.duck(true);
  }

  // Photo mode: the dive is frozen, so the camera is free and the picture finer.
  setPhoto(on) {
    if (on === !!this.photo) return;
    this.photo = on;
    if (on) Object.assign(this.rig.still, { yaw: 0.62, pitch: 0.2, dist: 5.6, d: 5.6, vy: 0, vp: 0 });
    this.drag = null;
    this.quality.still(on);
    this.rig.glide(on ? 0.9 : 0.6);
  }

  turnPhoto(dx, dy) { const o = this.rig.still; o.yaw += dx * 0.12; o.pitch -= dy * 0.09; }

  // The picture as a PNG, with an optional caption in the corner.
  async snapshot(caption) {
    this.step(0, 0);                 // draw and read in one go, before the canvas is cleared
    const src = this.canvas, out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const g = out.getContext('2d'), u = Math.min(out.width, out.height) / 100;
    g.drawImage(src, 0, 0);
    if (caption) {
      const [big, small] = caption, display = getComputedStyle(document.documentElement).getPropertyValue('--display') || 'sans-serif';
      g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = u * 1.5;
      g.fillStyle = '#fff3e0'; g.textBaseline = 'alphabetic';
      g.font = `800 ${u * 7}px ${display}`; g.fillText(big, u * 4, out.height - u * 7.4);
      g.font = `600 ${u * 3}px ${display}`; g.fillText(small, u * 4, out.height - u * 3.8);
    }
    return new Promise((ok) => out.toBlob(ok, 'image/png'));
  }

  resume() {
    if (this.state !== 'paused') return;
    this.menus.hide();
    this.hud.show(true);
    this.state = 'dive';
    this.input.active = true;
    document.body.classList.add('flying');
    this.audio.duck(false);
    this.last = performance.now();
  }

  // Leave a paused dive: it still counts, minus the data that never got sent.
  abandon() {
    if (this.state !== 'paused') return;
    this.dive.abort();
    this.audio.duck(false);
    this.cut(() => { this.finish(); });
  }

  toMenu(screen = 'title') { this.menus.show(screen); }

  toggleView() {
    if (this.state !== 'dive') return;
    this.view = this.view === 'chase' ? 'cockpit' : 'chase';
    this.save.data.settings.view = this.view;
    this.save.write();
    this.rig.glide(0.55);
    this.audio.sfx('switch');
  }

  toggleMute() {
    const s = this.save.data.settings;
    s.muted = !s.muted;
    this.applySettings();
    this.hud.banner(s.muted ? 'Som desligado' : 'Som ligado', '', 1.2);
  }

  // --- progress ------------------------------------------------------------------------

  buy(id) {
    const s = this.save.data, u = UPGRADES.find((x) => x.id === id), lv = s.levels[id] ?? 0, cost = u.cost[lv];
    if (cost === undefined || s.gb < cost) { this.audio.sfx('denied'); return false; }
    s.gb -= cost; s.levels[id] = lv + 1;
    this.award();
    this.save.write();
    this.audio.sfx('upgrade');
    return true;
  }

  // Grants any achievement whose condition now holds. Returns the new ones.
  award(dive = null) {
    const s = this.save.data, fresh = [];
    for (const a of ACHIEVEMENTS) {
      if (s.badges[a.id]) continue;
      let ok = false;
      try { ok = !!a.test(dive ?? NO_DIVE, s, this.mode?.type); } catch { ok = false; }
      if (ok) { s.badges[a.id] = Date.now(); fresh.push(a); }
    }
    return fresh;
  }

  // Settle the books when a dive is over and show the results.
  finish() {
    const d = this.dive, s = this.save.data, mode = this.mode, r = (this.result = {});
    const points = Math.round(d.points * this.pointsMult);
    Object.assign(r, { mode, dive: d, points, won: d.won, cause: d.cause, radii: d.radii, banked: Math.round(d.banked), lost: Math.round(d.lost ?? 0), stars: null, reward: 0 });
    s.totals.dives++; s.totals.data += r.banked; s.totals.time += d.time;
    s.totals.grazes += d.stats.grazes; s.totals.hits += d.stats.hits; s.totals.uplinks += d.stats.uplinks; s.totals.storms += d.stats.storms;
    s.gb += r.banked;
    r.regionBefore = zoneIndex(s.deepest);
    s.deepest = Math.min(s.deepest, d.radii);
    r.regionAfter = zoneIndex(s.deepest);

    if (mode.type === 'mission') {
      const m = mode.mission, had = s.stars[m.id] ?? [false, false, false];
      r.stars = had;
      if (d.won) {
        const now = m.stars.map(([, test]) => !!test(d));
        r.earned = now;
        r.stars = had.map((h, i) => h || now[i]);
        r.reward = r.stars.reduce((sum, on, i) => sum + (on && !had[i] ? STAR_REWARD[i] : 0), 0);
        s.gb += r.reward;
        s.stars[m.id] = r.stars;
        const next = MISSIONS[MISSIONS.indexOf(m) + 1];
        r.next = next ?? null;
        delete s.losses[m.id];
      } else if (d.cause !== 'abort') {
        s.losses[m.id] = (s.losses[m.id] ?? 0) + 1;
        r.help = Math.min(s.losses[m.id], HELP.most);
      }
    }
    if (d.from >= 20 && mode.type !== 'daily') {
      r.record = !s.best || d.radii < s.best.radii - 0.005;
      if (r.record) s.best = { radii: d.radii, points, time: d.time, date: Date.now() };
      s.bestPoints = Math.max(s.bestPoints, points);
    }
    if (mode.type === 'daily') {
      const key = mode.day.key, prev = s.daily[key];
      r.dailyBest = !prev || points > prev.points;
      s.daily[key] = { points: Math.max(points, prev?.points ?? 0), radii: Math.min(d.radii, prev?.radii ?? 99), tries: (prev?.tries ?? 0) + 1 };
      const keys = Object.keys(s.daily).sort();
      while (keys.length > 60) delete s.daily[keys.shift()];
    }
    s.dives.push({ r: +d.radii.toFixed(3), p: points, m: mode.type, won: d.won, d: Date.now() });
    if (s.dives.length > 24) s.dives = s.dives.slice(-24);
    r.badges = this.award(d);
    this.save.write();

    this.state = 'menu';
    this.input.active = false;
    document.body.classList.remove('flying');
    this.hud.show(false);
    this.parker.group.visible = false;
    this.menuRadii = Math.max(d.radii, 1.35);
    this.menuGoal = this.menuRadii;
    this.travel = d.travel;
    this.fx.flash = 0; this.fx.edge = 0; this.fx.exposure = 1;
    this.slow = 1;
    this.menus.show('results', r);
    this.rig.glide(0);
    if (d.won) this.audio.sfx('triumph');
  }

  // --- what happens in the dive -----------------------------------------------------------

  // Screen position of the ship, 0–1.
  shipOnScreen() {
    if (this.view === 'cockpit') return [0.5, 0.52];
    V.set(this.dive.ship.x, this.dive.ship.y, 0).project(this.rig.cam);
    return [clamp(V.x * 0.5 + 0.5, 0.1, 0.9), clamp(V.y * 0.5 + 0.5, 0.1, 0.9)];
  }

  note(text, kind) {
    const [x, y] = this.shipOnScreen();
    const side = Math.random() < 0.5 ? -1 : 1, w = window.innerWidth, h = window.innerHeight;
    const off = this.view === 'cockpit' ? w * 0.13 : Math.min(w * 0.1, 110);
    this.hud.toast(text, kind, x * w + side * off * (0.8 + Math.random() * 0.4), (1 - y) * h - 24 - Math.random() * 30);
  }

  dilate(to, hold) { this.slow = Math.min(this.slow, to); this.slowHold = Math.max(this.slowHold ?? 0, hold); }

  // The side a hazard brushed past on, for sparks, stereo and camera.
  sideOf(it) {
    const s = this.dive.ship, base = it.dist(s.x, s.y, this.dive.time);
    let dx = 0, dy = 0;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, d = base - it.dist(s.x + Math.cos(a) * 0.25, s.y + Math.sin(a) * 0.25, this.dive.time);
      dx += Math.cos(a) * d; dy += Math.sin(a) * d;
    }
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }

  on(kind, a, b) {
    if (!this.dive || this.state !== 'dive') return;
    const d = this.dive, s = d.ship, au = this.audio, hud = this.hud, calm = this.rig.calm;
    switch (kind) {
      case 'graze': {
        const [dx, dy] = this.sideOf(a);
        this.sparks.burst(s.x + dx * 0.7, s.y + dy * 0.7, 0, b.close ? 34 : 18, { color: '#ffb45a', speed: 10, life: 0.6, size: 20, dir: [-dx * 0.6, -dy * 0.6], gain: 3 });
        this.note(`${b.close ? 'Por um triz ' : ''}+${fmt(b.data, b.data < 10 ? 1 : 0)}`, b.close ? 'close' : 'graze');
        au.sfx('graze', { pan: dx, close: b.close, combo: d.combo });
        this.rig.jolt(-dx, -dy, b.close ? 0.12 : 0.05);
        if (b.close && !calm) this.dilate(0.5, 0.1);
        this.input.rumble(b.close ? 0.5 : 0.25, 90);
        this.advance('graze');
        break;
      }
      case 'hit': {
        const [x, y] = this.shipOnScreen();
        this.pipe.shockwave(x, y, calm ? 0.5 : 1.1, 0.7, 1.1);
        this.fx.edge = 1; this.fx.aberration = calm ? 0 : 0.022;
        this.rig.shake = 1.4;
        const side = a.dist ? this.sideOf(a) : [0, 1];
        this.rig.jolt(-side[0], -side[1], 0.45);
        this.cockpit.hit();
        this.sparks.burst(s.x + side[0] * 0.5, s.y + side[1] * 0.5, 0, 90, { color: '#ff7a2a', speed: 15, life: 0.9, size: 30, gain: 4 });
        au.sfx('hit', { pan: side[0] });
        this.dilate(0.3, 0.16);
        this.input.rumble(1, 260);
        this.note(`+${Math.round(b.heat)} % de calor`, 'bad');
        if (d.heat < 100 && d.heat > 80) this.say('Escudo crítico');
        break;
      }
      case 'block': {
        this.ship.hit();
        const [x, y] = this.shipOnScreen();
        this.pipe.shockwave(x, y, 0.6, 0.5, 0.7);
        this.sparks.burst(s.x, s.y, -0.6, 46, { color: '#6fc8ff', speed: 13, life: 0.6, size: 24, gain: 3 });
        au.sfx('block');
        this.rig.shake = Math.max(this.rig.shake, 0.4);
        break;
      }
      case 'crystal':
        this.sparks.burst(a.x, a.y, -0.4, 34, { color: '#66f0ff', speed: 6, life: 0.7, size: 22, gain: 2.6, home: 1 });
        this.note(`−${Math.round(b.cooled)} %`, 'cool');
        au.sfx('crystal');
        this.advance('crystal');
        break;
      case 'cell':
        this.sparks.burst(a.x, a.y, -0.4, 30, { color: '#b58cff', speed: 6, life: 0.7, size: 22, gain: 2.6, home: 1 });
        this.note(`+${b.energy} de energia`, 'energy');
        au.sfx('cell');
        break;
      case 'orb':
        this.sparks.burst(a.x, a.y, -0.3, 7, { color: '#7dffb8', speed: 4, life: 0.5, size: 16, gain: 2, home: 1 });
        au.sfx('orb');
        break;
      case 'ring': {
        const [x, y] = this.shipOnScreen();
        this.pipe.shockwave(x, y, 0.35, 0.5, 0.6);
        this.sparks.burst(s.x, s.y, 0, 26, { color: '#7dffb8', speed: 9, life: 0.6, size: 20, gain: 2.4 });
        au.sfx('ring', { index: a.index });
        if (b.full) { hud.banner('Série completa', `+${fmt(b.data)} Gb`, 2.2, { kind: 'good' }); au.sfx('milestone'); }
        break;
      }
      case 'shield':
        au.sfx('shield');
        this.ship.hit();
        this.advance('shield');
        break;
      case 'pulse': {
        const [x, y] = this.shipOnScreen();
        this.pipe.shockwave(x, y, calm ? 0.8 : 1.6, 1.0, 1.5);
        this.fx.flash = calm ? 0 : 0.18;
        this.sparks.burst(s.x, s.y, -2, 60, { color: '#c9a2ff', speed: 26, life: 0.7, size: 26, gain: 3, flat: 2 });
        au.sfx('pulse');
        if (a > 0) this.note(`${a} ${a === 1 ? 'obstáculo desfeito' : 'obstáculos desfeitos'}`, 'energy');
        break;
      }
      case 'denied': hud.denied(a); au.sfx('denied'); break;
      case 'boost': au.boost(a); if (a) this.advance('boost'); break;
      case 'warn': {
        const t = {
          storm: ['Ejeção de massa coronal', 'Ache o vão entre os plasmoides', 'alert'],
          flare: ['Erupção de classe X', 'Saia da mira antes do disparo', 'alert'],
          uplink: [`Janela de enlace: ${a.station}`, 'Fique dentro do aro azul para transmitir', 'assist'],
          comet: ['Cometa rasante', 'Abrigue-se na cauda para esfriar o escudo', 'assist'],
        }[a.kind];
        hud.banner(t[0], t[1], a.warn + 1.2, { kind: t[2] });
        au.sfx(a.kind === 'storm' || a.kind === 'flare' ? 'siren' : 'signal');
        this.say(t[0]);
        break;
      }
      case 'event':
        if (a.kind === 'storm') hud.banner('Ejeção de massa coronal', 'Aguente firme', a.life, { kind: 'alert', timed: true });
        else if (a.kind === 'flare') hud.banner('Erupção de classe X', 'Saia da mira antes do disparo', a.life, { kind: 'alert', timed: true });
        else hud.banner(a.kind === 'uplink' ? `Enlace com ${a.station}` : 'Cometa rasante', a.kind === 'uplink' ? 'Fique dentro do aro azul para transmitir' : 'Abrigue-se na cauda para esfriar o escudo', a.life, { kind: 'assist', timed: true });
        if (a.kind === 'storm') au.sfx('storm');
        break;
      case 'eventEnd': {
        if (a.kind === 'uplink') {
          if (b.sent !== undefined) { hud.banner('Transmissão concluída', `${fmt(b.sent)} Gb recebidos na Terra`, 3, { kind: 'good' }); au.sfx('milestone'); this.say('Transmissão concluída'); this.advance('uplink'); }
          else hud.banner('Enlace perdido', 'Os dados continuam a bordo', 2.2);
        } else if (a.kind === 'comet') {
          if (b.held > 1.5) hud.banner('O cometa evaporou', `Escudo resfriado por ${fmt(b.held)} s`, 2.6, { kind: 'good' }); else hud.banner(null);
        } else { hud.banner(a.kind === 'storm' ? 'Você atravessou a ejeção' : 'A erupção passou', `${b.clean ? 'Sem bater! ' : ''}+${fmt(b.data)} Gb`, 3, { kind: 'good' }); au.sfx('milestone'); }
        break;
      }
      case 'aim': au.sfx('aim'); break;
      case 'fire': au.sfx('fire'); this.rig.shake = Math.max(this.rig.shake, 0.55); if (!calm) this.fx.flash = Math.max(this.fx.flash, 0.06); break;
      case 'zone': {
        const z = ZONES[a];
        this.pipe.shockwave(0.5, 0.5, calm ? 0.5 : 1.5, 1.3, 1.6);
        this.fx.flash = calm ? 0.1 : 0.55; this.flashColor = z.ui;
        this.cockpit.flash = 1.2;
        this.rig.shake = Math.max(this.rig.shake, 0.6);
        hud.card(z.name, z.note, 5.2);
        au.sfx('gate'); au.music.setZone(a);
        this.useEnvironment(a);
        this.say(z.name);
        break;
      }
      case 'breach':
        this.state = 'dying'; this.stateTime = 0;
        this.input.active = false;
        this.fx.edge = 1; this.fx.flash = calm ? 0.25 : 1; this.flashColor = '#ffe2b0';
        this.blast = { t: 0, x: s.x, y: s.y };
        this.rig.shake = 2.2;
        if (this.view === 'cockpit') { this.view = 'chase'; this.keepView = true; this.rig.glide(0); }
        this.pipe.shockwave(...this.shipOnScreen(), calm ? 0.8 : 2, 1.4, 1.6);
        this.sparks.clear();
        this.sparks.burst(s.x, s.y, 0, 420, { color: '#ffd9a0', speed: 18, life: 1.5, size: 20, gain: 9, drag: 1.7 });
        this.sparks.burst(s.x, s.y, 0, 260, { color: '#ff5a1f', speed: 9, life: 2.2, size: 22, gain: 8, drag: 1.2 });
        this.ship.visible = false;
        this.slow = 0.35; this.slowHold = 1.1;
        this.hud.banner(null); this.hud.hint(null); this.hud.end();
        au.sfx('breach'); au.boost(false); au.music.setMood('over');
        this.input.rumble(1, 700);
        this.say('Escudo rompido');
        break;
      case 'complete': {
        this.state = 'outro'; this.stateTime = 0;
        this.input.active = false;
        this.touched = d.touched;
        this.field.clear(0, Infinity);
        this.pose = POSES.outro;
        this.hud.banner(null); this.hud.hint(null); this.hud.end();
        if (this.touched) { this.rig.shake = 1.2; au.sfx('gate'); this.say('Você tocou o Sol'); } else { this.hud.card('Missão cumprida', this.mode.mission?.name ?? '', 2.6); this.say('Missão cumprida'); }
        this.rig.glide(this.touched ? 2.2 : 1.5);
        au.sfx('milestone'); au.boost(false); au.music.setMood('menu');
        break;
      }
    }
  }

  get field() { return this.dive.field; }

  say(text) { this.audio.say(text); }

  // Short lessons for the first mission, each waiting for its moment.
  advance(what) { if (this.tutorial) this.tutorial.did = { ...this.tutorial.did, [what]: true }; }

  teach(dt) {
    const t = this.tutorial;
    if (!t) return;
    const d = this.dive, touch = this.input.device === 'touch' || this.touchDevice, k = (x) => `<kbd>${x}</kbd>`;
    const steps = [
      { text: touch ? 'Arraste o dedo para pilotar a nave' : `Mova o mouse para pilotar, ou use ${k('W')}${k('A')}${k('S')}${k('D')}`, when: () => true, done: () => t.time > 4.5 },
      { text: 'Siga o aro verde: ele marca o caminho livre', when: () => true, done: () => t.time > 5 },
      { text: 'Cristais azuis esfriam o escudo. Se ele chegar a 100 %, rompe', when: () => d.field.items.some((i) => i.kind === 'crystal' && i.at - d.travel < 190), done: () => t.did?.crystal || t.time > 7 },
      { text: 'Passar raspando nos obstáculos rende energia e dados', when: () => d.time > 18, done: () => t.did?.graze || t.time > 8 },
      { text: touch ? 'Segure o botão da seta para acelerar. Mais rápido, porém mais quente' : `Segure ${k('Espaço')} ou o botão do mouse para acelerar. Mais rápido, porém mais quente`, when: () => d.energy > 50 && d.time > 26 && !d.events.now, done: () => t.did?.boost || t.time > 8 },
      { text: touch ? 'Toque no hexágono para ligar o escudo magnético' : `Aperte ${k('E')} para ligar o escudo magnético: ele bloqueia qualquer batida`, when: () => d.energy >= d.load.shieldCost && d.time > 40 && !d.events.now, done: () => t.did?.shield || t.time > 9 },
    ];
    const step = steps[t.step];
    if (!step) { this.tutorial = null; return; }
    if (t.wait > 0) { t.wait -= dt; return; }
    if (!t.on) { if (step.when()) { t.on = true; t.time = 0; this.hud.hint(step.text); } return; }
    t.time += dt;
    if (step.done()) { t.on = false; t.step++; t.wait = 1.4; this.hud.hint(null); }
  }

  milestones() {
    const d = this.dive, p = this.passed;
    if (!p.alfven && d.radii <= SUN.alfvenRadii) {
      p.alfven = true;
      this.hud.banner('Superfície de Alfvén', 'Você entrou na atmosfera do Sol', 3.4, { kind: 'good' });
      this.pipe.shockwave(0.5, 0.5, 0.9, 1.2, 1.5); this.audio.sfx('milestone');
    }
    if (!p.parker && d.radii < SUN.parkerRadii) {
      p.parker = true;
      this.hud.banner('Recorde da Parker superado', 'Nenhuma nave real chegou tão perto do Sol', 4.4, { kind: 'good' });
      this.audio.sfx('triumph'); this.say('Recorde da Parker superado');
    }
    if (!p.best && this.bestMark && d.radii < this.bestMark) {
      p.best = true;
      this.hud.banner('Novo recorde pessoal', `Você passou de ${fmt(this.bestMark, 2)} raios`, 3, { kind: 'good' });
      this.audio.sfx('milestone');
    }
  }

  // --- the frame ------------------------------------------------------------------------------

  frame() {
    const now = performance.now(), raw = (now - this.last) / 1000;
    this.last = now;
    if (!this.photo) this.quality.sample(raw);
    const real = Math.min(raw, 0.05);
    if (this.slowHold > 0) this.slowHold -= real; else this.slow = damp(this.slow, 1, 7, real);
    this.step(real * this.slow, real);
  }

  // dt is game time; real is wall-clock time for menus and camera.
  step(dt, real) {
    const flying = this.state === 'dive', d = this.dive;
    if (this.state === 'paused') dt = 0;
    this.clock += dt;
    this.stateTime = (this.stateTime ?? 0) + real;
    this.input.update(real);

    let body = this.idle, travel, speed, radii, zone, boost = false, moved;
    if (flying || this.state === 'paused') {
      if (dt > 0) {
        d.update(dt, { tx: this.input.tx, ty: this.input.ty, boost: this.input.boost });
        if (this.state === 'dive') { this.milestones(); this.teach(dt); }
      }
      body = d.ship; travel = d.travel; speed = d.speed; radii = d.radii; zone = d.zone; boost = d.boosting; moved = dt > 0 ? d.step : 0;
      this.travel = travel; this.drift = speed;
    } else if (this.state === 'dying' || this.state === 'outro') {
      // The world keeps streaming while the ship burns up or powers away.
      this.drift = damp(this.drift, this.state === 'dying' ? 16 : this.touched ? 120 : 46, 1.6, dt);
      moved = this.drift * dt;
      this.travel += moved;
      travel = this.travel; speed = this.drift; zone = d.zone;
      radii = d.radii;
      d.field.travel = travel;
      body = d.ship;
      if (this.state === 'outro') { d.ship.x = damp(d.ship.x, 0, 1.5, dt); d.ship.y = damp(d.ship.y, 0, 1.5, dt); d.ship.vx = d.ship.vy = 0; boost = true; }
      const end = this.state === 'dying' ? 2.5 : this.touched ? 3.4 : 2.9;
      if (this.stateTime > end && !this.leaving) {
        this.leaving = true;
        if (this.keepView) { this.view = 'cockpit'; this.keepView = false; }
        this.cut(() => { this.leaving = false; this.finish(); }, this.touched && this.state === 'outro' ? 700 : 320);
      }
    } else {
      // Menus: cruise slowly while the Sun changes with the selection.
      if (this.screen === 'title') {
        this.tour += real;
        if (this.tour > 15) { this.tour = 0; this.menuGoal = TOUR[(TOUR.indexOf(this.menuGoal) + 1) % TOUR.length]; }
      }
      this.menuRadii = damp(this.menuRadii, this.menuGoal, 1.7, real);
      radii = this.menuRadii; zone = zoneIndex(this.menuGoal);
      speed = 24; moved = speed * dt;
      this.travel += moved; travel = this.travel;
      const t = this.clock;
      this.idle.vx = Math.cos(t * 0.5) * 0.5; this.idle.vy = Math.cos(t * 0.37) * 0.3;
      this.idle.x = Math.sin(t * 0.5) * 0.16; this.idle.y = Math.sin(t * 0.37) * 0.1;
    }
    this.useEnvironment(zone);

    const speedN = clamp01((speed - 40) / 44), depth = depthAt(distForRadii(radii));
    const menu = this.state === 'menu';
    const snap = this.snap; this.snap = false;

    // Camera.
    updateBend(travel, menu || this.state === 'outro' ? 0.35 : 1);
    const inside = !menu && !this.photo && this.view === 'cockpit' && this.state !== 'outro' && this.state !== 'dying';
    this.rig.update(real, {
      view: menu ? (this.screen === 'hangar' ? 'orbit' : 'pose') : this.state === 'outro' ? 'pose' : this.photo ? 'photo' : this.view,
      pose: this.pose, x: body.x, y: body.y, vx: body.vx, vy: body.vy, speed: speedN, boost, time: this.clock, dragging: !!this.drag,
    });
    const cam = this.rig.cam;
    const tall = this.rig.tall > 0.5;
    const w = this.world;
    const pose = menu ? this.pose : null;
    w.yaw = snap ? 0 : damp(w.yaw, pose ? (tall ? pose.tallYaw ?? 0 : pose.yaw ?? 0) : 0, 2.2, real);
    w.lift = snap ? 0 : damp(w.lift, pose ? pose.lift ?? 0 : 0, 2.2, real);
    if (this.screen === 'hangar') w.yaw = damp(w.yaw, 0, 2.2, real);

    // World.
    const e = d.events.now, live = !menu && e?.phase === 'live' ? e.kind : null;
    const storm = !menu && e?.kind === 'storm' ? (e.phase === 'live' ? 1 : 0.4) : 0;
    w.setView(cam.fov, this.pxHeight, this.q.scale * this.renderer.getPixelRatio());
    w.update(dt || 0.0001, { time: this.clock, travel, step: moved, speed, zone, radii, boost: boost ? 1 : 0, surge: d.surge > 0 && !menu ? 0.6 : 0, storm, quiet: menu ? QUIET[this.screen] ?? 0.6 : 0, snap });

    // Ship.
    const heat = menu ? 0.18 : clamp01(d.heat / 100);
    this.ship.update(Math.max(dt, 0.0001), {
      body, time: this.clock, heat, speed: menu ? 0.35 : 0.4 + speedN * 0.6, boost, shield: !menu && d.shield > 0,
      parked: menu && this.screen === 'hangar',
      blink: flying && d.invuln > 0.05, show: this.rig.blend < 0.55 || !inside, step: Math.max(moved, 0.0001),
    });
    this.key.position.copy(w.sunDir).multiplyScalar(50);
    this.key.color.copy(w.atmos.key); this.key.intensity = 5 + 2.5 * w.atmos.near;
    this.fill.color.copy(w.atmos.fill); this.fill.groundColor.copy(w.atmos.bounce);
    // Work lights for the hangar.
    this.studio = damp(this.studio ?? 0, menu && this.screen === 'hangar' ? 1 : 0, 3, real);
    this.fill.intensity = 2.2 + 1.8 * this.studio; this.rear.intensity = 0.9 + 3.4 * this.studio;
    if (!menu) this.parker.update(travel, speed, this.clock); else this.parker.group.visible = false;

    // Hazards, pickups, set pieces.
    const b = this.batches;
    b.look.uAccent.value.copy(this.accent);
    b.begin(this.clock);
    if (!menu) {
      d.field.draw(b, d.time);
      d.events.draw(b, d.time);
      if (flying) this.drawAids(b, inside);
      if (this.state === 'dying') this.drawBlast(b, dt);
    }
    b.end();
    this.exhaust(dt, body, boost, heat, inside || menu);
    this.sparks.uniforms.uScale.value = this.pxHeight / 900 * 6;
    // Debris keeps most of the ship's own speed instead of rushing the camera.
    this.sparks.update(dt, this.state === 'dying' ? 1.5 : speed * 0.4, body);

    this.present(dt, real, { inside, heat, boost, speedN, storm, depth, radii, zone, live, menu });
  }

  // Reticle along the flight line and, with the nav computer, the clear route.
  drawAids(b, inside) {
    const d = this.dive, s = d.ship, c = this.accent, hot = !!this.threat;
    const k = inside ? 0.5 : 0.34, r = hot ? 1.2 : c.r * k, g = hot ? 0.16 : c.g * k, bl = hot ? 0.08 : c.b * k;
    b.sprites.push(2, s.x, s.y, -34, inside ? 0.62 : 0.5, r, g, bl);
    b.sprites.push(2, s.x, s.y, -78, 0.8, r * 0.8, g * 0.8, bl * 0.8);
    if (!this.guide) return;
    let n = 0;
    for (const p of d.field.safe) {
      const z = d.travel - p.at;
      if (z > -4) continue;
      if (z < -190 || n++ > 3) break;
      const f = smoothstep(-190, -120, z) * smoothstep(-3, -16, z) * (n === 1 ? 1 : 0.45);
      b.sprites.push(2, p.x, p.y, z, 1.15, 0.12 * f, 1.0 * f, 0.55 * f);
      if (n === 1) b.sprites.push(0, p.x, p.y, z, 0.5, 0.1 * f, 0.8 * f, 0.45 * f);
    }
  }

  // The ship coming apart: a ball of plasma that swells, cools and thins out.
  drawBlast(b, dt) {
    const e = this.blast, t = (e.t += dt), k = smoothstep(1.1, 0.15, t), r = 1.7 * (1 - Math.exp(-t * 6)) * smoothstep(0.75, 0.2, t);
    if (k <= 0) return;
    if (r > 0.08) b.blobs.push(e.x, e.y, 0, r, 0.37, 0.75 - t * 0.35, 1.3, 0.24);
    b.sprites.push(0, e.x, e.y, 0, 3 + t * 5, 1.7 * k * k, 0.62 * k * k, 0.14 * k * k);
    b.sprites.push(2, e.x, e.y, 0, 1 + t * 11, 0.8 * k * k, 0.4 * k * k, 0.16 * k * k);
  }

  exhaust(dt, body, boost, heat, hidden) {
    if (hidden || !this.ship.visible || dt <= 0) return;
    this.embers = (this.embers ?? 0) + dt * ((boost ? 70 : 0) + heat * heat * 46) * this.q.sparks;
    while (this.embers > 1) {
      this.embers--;
      if (boost && Math.random() < 0.7) {
        const n = this.ship.nozzle(Math.random() < 0.5 ? 0 : 1, V);
        this.sparks.emit(n.x, n.y, n.z + 0.2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 6, '#ffb060', 0.35 + Math.random() * 0.3, 14, 1, 2.4);
      } else {
        const a = Math.random() * TAU;
        this.sparks.emit(body.x + Math.cos(a) * 0.7, body.y + Math.sin(a) * 0.7, -1.2, Math.cos(a) * 3, Math.sin(a) * 3, -20, '#ff7a30', 0.5 + Math.random() * 0.4, 12, 0.6, 2.2);
      }
    }
  }

  present(dt, real, { inside, heat, boost, speedN, storm, depth, radii, zone, live, menu }) {
    const d = this.dive, u = this.pipe.uniforms, fx = this.fx, cam = this.rig.cam, w = this.world, calm = this.rig.calm;
    fx.flash = damp(fx.flash, 0, 5, real);
    fx.edge = damp(fx.edge, 0, 2.6, real);
    fx.aberration = damp(fx.aberration, 0, 5, real);
    if (this.state === 'outro' && this.touched) fx.flash = Math.max(fx.flash, smoothstep(0.8, 3.0, this.stateTime) * 0.96);
    if (fx.flash < 0.02) this.flashColor = null;
    const zc = TMP.set(this.flashColor ?? '#ffe6c0');
    u.uFlash.value.set(zc.r, zc.g, zc.b, Math.min(fx.flash, 1));
    const alarm = !menu && heat > 0.78 && this.state === 'dive' ? (heat - 0.78) * 2.2 * (calm ? 0.6 : 0.7 + 0.3 * Math.sin(this.clock * 8)) : 0;
    u.uEdge.value.set(1, 0.12, 0.04, Math.max(fx.edge * 0.8, alarm) * (inside ? 0.45 : 1));
    u.uHaze.value = damp(u.uHaze.value, menu || calm ? 0 : heat * heat * 0.55 + storm * 0.2, 3, real);
    u.uAberration.value = fx.aberration + (calm ? 0 : this.rig.boost * 0.0025);
    u.uTime.value = this.clock;
    V.copy(w.sunDir).multiplyScalar(100).add(cam.position).project(cam);
    u.uSun.value.set(V.x * 0.5 + 0.5, V.y * 0.5 + 0.5, V.z < 1 && w.atmos.angular < 0.45 && Math.abs(V.x) < 1.15 && Math.abs(V.y) < 1.15 ? 1 : 0);
    u.uSunColor.value.copy(w.atmos.rim);
    this.pipe.tick(real);

    this.accent.lerp(TMP.set(ZONES[zone].ui), 1 - Math.exp(-3 * real));
    if (!menu) this.fillHud(real, zone, depth, radii, live);
    else document.documentElement.style.setProperty('--ui', ZONES[zone].ui);

    const overlays = [];
    this.seat = damp(this.seat ?? 0, inside ? 1 : 0, 9, real);
    if (this.seat > 0.02 && inside) {
      const s = this.hudState;
      this.cockpit.update(Math.max(dt, 0.0001), Object.assign(s, {
        roll: this.rig.viewRoll, sunDir: w.sunDir, atmos: w.atmos, accent: this.accent, vx: d.ship.vx, vy: d.ship.vy, boost: this.rig.boost, shake: this.rig.shake,
        steerX: d.ship.vx / 9, steerY: d.ship.vy / 9, speed: speedN, calm,
      }));
      // The cabin settles into place as the pilot takes the seat.
      this.cockpit.cabin.position.y -= (1 - this.seat) * 0.5;
      this.cockpit.cabin.position.z += (1 - this.seat) * 0.12;
      overlays.push(this.cockpit);
    }
    this.pipe.render(this.scene, cam, overlays);

    this.audio.update(real, {
      state: this.state, speed: speedN, heat, boost, storm, zone, depth, combo: menu ? 0 : d.combo, inside,
      event: live, calm: menu, alarm: !menu && heat > 0.8 && this.state === 'dive',
    });
  }

  fillHud(dt, zone, depth, radii, live) {
    const d = this.dive, s = this.hudState, l = d.load, m = this.mode?.mission;
    this.threatIn = (this.threatIn ?? 0) - dt;
    if (this.threatIn <= 0) { this.threatIn = 0.05; this.threat = this.state === 'dive' ? d.field.threat(d.ship.x, d.ship.y, d.time, d.speed) : null; }
    Object.assign(s, {
      view: this.view, time: d.time, field: d.field, events: d.events, ship: d.ship, speed: d.speed, threat: this.threat, guide: this.guide,
      radii, zone, depth, ui: ZONES[zone].ui, kms: d.kms, sunlight: sunlightAt(radii), combo: d.combo, comboFrac: d.comboTime / 5,
      data: d.data, banked: d.banked, heat: clamp01(d.heat / 100), tempC: d.tempC, energy: d.energy / l.energyMax, energyNow: d.energy, energyMax: l.energyMax,
      boosting: d.boosting, shieldOn: d.shield > 0, shieldLeft: d.shield, shieldFrac: d.shield / l.shieldTime, shieldCost: l.shieldCost, canShield: d.energy >= l.shieldCost,
      pulseLevel: l.pulse, pulseCost: ENERGY.pulseCost, canPulse: l.pulse > 0 && d.energy >= ENERGY.pulseCost, hits: d.stats.hits,
      event: live ?? (d.events.now ? d.events.now.kind : null), goalDepth: this.goalDepth,
    });
    const g = m?.goal;
    s.goalText = !g ? (this.mode?.type === 'daily' ? `${fmt(Math.round(d.points * this.pointsMult))} pontos` : '')
      : g.type === 'radii' ? `Objetivo: ${fmt(g.to, g.to % 1 ? 2 : 0)} R☉`
        : `${fmt(Math.min(Math.floor(g.value(d)), g.need))} de ${g.need} ${g.unit}`;
    this.hud.update(dt, s);
  }
}

const TMP = new Color();
const NO_DIVE = { radii: 99, from: 0, finish: 0, time: 0, zone: 0, won: false, comeback: false, stats: { grazes: 0, close: 0, hits: 1, storms: 0, cleanStorms: 0, flares: 0, comets: 0, uplinks: 0, runs: 0, maxCombo: 0, maxHeat: 100 } };
