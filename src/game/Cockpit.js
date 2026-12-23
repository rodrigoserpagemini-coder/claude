import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CapsuleGeometry, CatmullRomCurve3, CircleGeometry, Color,
  CylinderGeometry, DirectionalLight, DoubleSide, Group, HemisphereLight, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PointLight, Quaternion,
  RepeatWrapping, Scene, SphereGeometry, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU, clamp, clamp01, damp, lerp, noise1, smoothstep } from '../core/math.js';
import { CenterScreen, NavScreen, SystemsScreen, paintDial } from './screens.js';

const FOV = 58;
const MM = 0.001;
const HALF = 920;              // dash half-width, mm
const DEPTH = 330;             // dash height along its slope, mm

function canvasTexture(w, h, paint, { repeat = false, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  if (srgb) t.colorSpace = SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

const clean = (g) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
  return n;
};
const merge = (list) => mergeGeometries(list.map(clean));

// The dash is a curved surface that wraps around the pilot. x runs across it
// and y down from the lip, both in millimetres, so instruments, printed labels
// and switches all share one drawing.
function surface(x, y) {
  const u = x / HALF, w = u * u;
  const top = -0.212 - 0.055 * w - 0.03 * w * w, back = -0.8 + 0.25 * w;
  const v = y * MM;
  return new Vector3(x * MM * (1 - 0.06 * w), top - v * 0.86, back + v * 0.51);
}
const eps = 2;
function frame(x, y, lift = 0, spin = 0) {
  const p = surface(x, y);
  const right = surface(x + eps, y).sub(surface(x - eps, y)).normalize();
  const up = surface(x, y - eps).sub(surface(x, y + eps)).normalize();
  const out = new Vector3().crossVectors(right, up).normalize();
  up.crossVectors(out, right);
  const m = new Matrix4().makeBasis(right, up, out);
  if (spin) m.multiply(new Matrix4().makeRotationZ(spin));
  return m.setPosition(p.addScaledVector(out, lift * MM));
}

// The cabin of Ícaro-1, seen by its pilot. It lives in its own scene with its
// own camera and lights and is drawn over the finished frame at full canvas
// resolution, so instruments stay sharp even when the world renders at half
// size. Nothing is drawn over the view ahead except thin cracks after a hit,
// and those stay near the edges and seal themselves.
export class Cockpit {
  constructor() {
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(FOV, 1, 0.05, 12);
    this.cabin = new Group();
    this.scene.add(this.cabin);
    this.sway = { x: 0, y: 0, r: 0, p: 0 };
    this.head = new Vector3();
    this.stick = { x: 0, y: 0 };
    this.throttle = 0.4;
    this.alarm = 0;
    this.flash = 0;
    this.blink = 0;
    this.turn = 0;
    this.accent = new Color('#ffcf87');

    this.materials();
    this.lights();
    this.buildDash();
    this.buildInstruments();
    this.buildControls();
    this.buildTrinkets();
    this.buildCracks();
    this.resize(16 / 9);
  }

  materials() {
    const grain = canvasTexture(256, 256, (g, w, h) => {
      const img = g.createImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        const v = 128 + (Math.random() - 0.5) * 70;
        img.data.set([v, v, v, 255], i * 4);
      }
      g.putImageData(img, 0, 0);
      g.globalAlpha = 0.5;
      g.filter = 'blur(1.2px)';
      g.drawImage(g.canvas, 0, 0);
    }, { repeat: true, srgb: false });
    grain.repeat.set(10, 3);
    const weave = canvasTexture(128, 128, (g, w, h) => {
      g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
        const v = ((x + y) / 4) % 2 ? 165 : 95;
        g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, 3, 3);
      }
    }, { repeat: true, srgb: false });
    weave.repeat.set(5, 5);

    this.mats = {
      leather: new MeshStandardMaterial({ color: '#2a2422', roughness: 0.72, metalness: 0.05, bumpMap: grain, bumpScale: 0.7 }),
      frame: new MeshStandardMaterial({ color: '#4c4a4c', roughness: 0.42, metalness: 0.75 }),
      dark: new MeshStandardMaterial({ color: '#17161a', roughness: 0.5, metalness: 0.45 }),
      steel: new MeshStandardMaterial({ color: '#a9adb4', roughness: 0.3, metalness: 0.95 }),
      gold: new MeshStandardMaterial({ color: '#f0b445', roughness: 0.32, metalness: 0.55, emissive: '#5a3606', emissiveIntensity: 0.5 }),
      orange: new MeshStandardMaterial({ color: '#e2571a', roughness: 0.5, metalness: 0.1 }),
      glove: new MeshStandardMaterial({ color: '#cfc9be', roughness: 0.85, bumpMap: weave, bumpScale: 0.5 }),
      rubber: new MeshStandardMaterial({ color: '#2b2a2d', roughness: 0.7, metalness: 0.05 }),
      lining: new MeshStandardMaterial({ color: '#35302e', roughness: 0.8, metalness: 0.05, bumpMap: grain, bumpScale: 0.6, side: DoubleSide }),
    };
    this.strip = new MeshBasicMaterial({ color: '#ffcf87', toneMapped: false });
  }

  lights() {
    this.key = new DirectionalLight('#fff', 4);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    const c = this.key.shadow.camera;
    c.left = -1.1; c.right = 1.1; c.top = 0.9; c.bottom = -0.9; c.near = 0.5; c.far = 6;
    this.key.shadow.bias = -0.0008;
    this.key.shadow.normalBias = 0.006;
    this.key.shadow.radius = 3;
    this.key.target.position.set(0, -0.15, -0.5);
    this.fill = new HemisphereLight('#fff', '#fff', 1);
    // Cabin light behind the pilot's shoulder, screen glow and the red alarm.
    this.lamp = new PointLight('#ffe2bd', 0.62, 2.6, 1.5);
    this.lamp.position.set(-0.25, 0.32, 0.25);
    this.glow = new PointLight('#7fdcff', 0.05, 0.9, 1.8);
    this.glow.position.set(0, -0.2, -0.55);
    this.red = new PointLight('#ff2a12', 0, 2.5, 1.5);
    this.red.position.set(0, 0.4, -0.25);
    this.scene.add(this.key, this.key.target, this.fill, this.lamp, this.glow, this.red);
  }

  add(geo, mat, { cast = true, receive = true, parent = this.cabin } = {}) {
    const m = new Mesh(geo, mat);
    m.castShadow = cast; m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  // --- structure ----------------------------------------------------------------

  buildDash() {
    // Printed panel, drawn in the same millimetre grid the instruments use.
    const W = 2048, H = 512;
    const paint = (g, w, h) => {
      const base = g.createLinearGradient(0, 0, 0, h);
      base.addColorStop(0, '#6d675f'); base.addColorStop(1, '#5a554e');
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      g.setTransform(w / (HALF * 2), 0, 0, h / DEPTH, w / 2, 0);
      const plate = (x, y, pw, ph, tone) => {
        g.fillStyle = tone; g.beginPath(); g.roundRect(x, y, pw, ph, 7); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1.6; g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 0.8;
        g.beginPath(); g.moveTo(x + 7, y + 1.6); g.lineTo(x + pw - 7, y + 1.6); g.stroke();
        g.fillStyle = 'rgba(20,18,16,0.8)';
        for (const sx of [x + 7, x + pw - 7]) for (const sy of [y + 7, y + ph - 7]) {
          g.beginPath(); g.arc(sx, sy, 2.4, 0, TAU); g.fill();
        }
      };
      plate(-236, 20, 472, 300, '#69635b');
      for (const s of [-1, 1]) {
        plate(s < 0 ? -462 : 244, 20, 218, 300, '#645e57');
        plate(s < 0 ? -712 : 470, 20, 242, 300, '#6b655d');
        plate(s < 0 ? -912 : 720, 20, 192, 300, '#5f5a53');
      }
      g.fillStyle = 'rgba(242,234,220,0.82)';
      g.textAlign = 'center';
      g.font = '600 9px "IBM Plex Mono", monospace';
      const label = (t, x, y) => g.fillText(t, x, y);
      label('CALOR', -171, 35); label('ENERGIA', 171, 35);
      ['BOMBA A', 'BOMBA B', 'CABINE', 'GIRO', 'LASTRO'].forEach((t, i) => label(t, -688 + i * 45 + 5, 46));
      ['O₂', 'CO₂', 'LUZ', 'RÁDIO', 'TRAVA'].forEach((t, i) => label(t, 499 + i * 45 + 5, 46));
      label('RESFRIAMENTO', -591, 136); label('COMUNICAÇÃO', 591, 136);
      g.strokeStyle = 'rgba(242,234,220,0.4)'; g.lineWidth = 1;
      for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 591 - 100, 122); g.lineTo(s * 591 + 100, 122); g.stroke(); }
      // Hazard stripes around the canopy release.
      for (const s of [-1, 1]) {
        g.save(); g.beginPath(); g.rect(s * 816 - 62, 40, 124, 12); g.clip();
        g.fillStyle = '#e2571a'; g.fillRect(s * 816 - 62, 40, 124, 12); g.fillStyle = '#171512';
        for (let x = -80; x < 80; x += 16) { g.beginPath(); g.moveTo(s * 816 + x, 52); g.lineTo(s * 816 + x + 8, 52); g.lineTo(s * 816 + x + 16, 40); g.lineTo(s * 816 + x + 8, 40); g.fill(); }
        g.restore();
        label(s < 0 ? 'EJEÇÃO' : 'CANOPI', s * 816, 66);
      }
      // Soft wear along the edges.
      g.setTransform(1, 0, 0, 1, 0, 0);
      const sh = g.createLinearGradient(0, 0, 0, h * 0.22);
      sh.addColorStop(0, 'rgba(0,0,0,0.75)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sh; g.fillRect(0, 0, w, h * 0.22);
    };
    const tex = canvasTexture(W, H, paint);
    document.fonts?.ready.then(() => { const g = tex.image.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); paint(g, W, H); tex.needsUpdate = true; });

    const strip = (fn, nu, nv, uvs = (u, v) => [u, 1 - v]) => {
      const pos = [], uv = [], idx = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const p = fn(i / nu, j / nv);
        pos.push(p.x, p.y, p.z); uv.push(...uvs(i / nu, j / nv));
        if (i < nu && j < nv) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
      g.setIndex(idx); g.computeVertexNormals();
      return g;
    };
    this.add(strip((u, v) => surface((u * 2 - 1) * HALF, v * DEPTH), 48, 4),
      new MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.12 }), { cast: false });

    // Padded glare shield. Its far side drops away behind the lip, so it costs
    // almost none of the view.
    const hood = (u, v) => {
      const p = surface((u * 2 - 1) * HALF * 1.02, 0), r = 0.019;
      if (v < 0.4) { const f = v / 0.4; return new Vector3(p.x * lerp(1.14, 1, f), p.y + r + 0.004 - (1 - f) * 0.1, p.z - 0.32 * (1 - f) - 0.01); }
      const roll = ((v - 0.4) / 0.6) * Math.PI * 1.05;
      return new Vector3(p.x, p.y + 0.004 + Math.cos(roll) * r, p.z - 0.01 + Math.sin(roll) * r);
    };
    this.add(strip(hood, 56, 24, (u, v) => [u * 6, v * 2]), this.mats.leather);
    // Stitching along the lip.
    const stitch = new CapsuleGeometry(0.0009, 0.006, 2, 5);
    stitch.rotateZ(Math.PI / 2);
    const N = 118, seams = new InstancedMesh(stitch, this.mats.orange, N);
    for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N * 2 - 1) * HALF;
      const p = surface(x, 0), q = surface(x + 4, 0).sub(p).normalize();
      const m = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), q));
      m.setPosition(p.x, p.y + 0.0225, p.z - 0.012);
      seams.setMatrixAt(i, m);
    }
    this.cabin.add(seams);
  }

  // The canopy: a slim window frame hugging the edges of the view, rebuilt for
  // each aspect ratio. Everything outside the window is solid cabin lining.
  buildFrame(aspect) {
    this.hoop?.removeFromParent();
    this.hoop?.traverse((o) => o.geometry?.dispose());
    const g = (this.hoop = new Group());
    const th = Math.tan((FOV * Math.PI) / 360), Z = -0.98;
    const hw = -Z * th * aspect * 0.972, hh = -Z * th * 0.962;
    const N = 72, n = aspect > 1 ? 5 : 7, from = -0.62, to = Math.PI + 0.62;
    // Window outline: k scales it, d moves it toward the pilot.
    const edge = (i, k = 1, d = 0) => {
      const a = lerp(from, to, i / N), c = Math.cos(a), s = Math.sin(a);
      return new Vector3(Math.sign(c) * Math.abs(c) ** (2 / n) * hw * k, Math.sign(s) * Math.abs(s) ** (2 / n) * hh * k, Z + d);
    };
    const curve = (k, d) => new CatmullRomCurve3(Array.from({ length: N + 1 }, (_, i) => edge(i, k, d)), false, 'centripetal');
    const pos = [], uv = [], idx = [];
    const rows = [[1, -0.012], [1.012, 0.006], [1.05, 0.012], [1.3, 0.05], [1.7, 0.4]];
    rows.forEach(([k, d], j) => {
      for (let i = 0; i <= N; i++) {
        const p = edge(i, k, d);
        pos.push(p.x, p.y, p.z); uv.push(i / 9, j * 0.6);
        if (i < N && j < rows.length - 1) { const a = j * (N + 1) + i, b = a + N + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      }
    });
    const lining = new BufferGeometry();
    lining.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    lining.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    lining.setIndex(idx); lining.computeVertexNormals();
    this.add(lining, this.mats.lining, { parent: g });
    this.add(new TubeGeometry(curve(1.004, 0.004), 200, 0.0062, 8), this.mats.frame, { parent: g });
    // A light strip around the window mirrors the ship's state, so the pilot
    // can feel heat, shield and impacts without looking away.
    this.add(new TubeGeometry(curve(1.026, 0.016), 200, 0.0019, 5), this.strip, { parent: g, cast: false, receive: false });
    const rivets = [];
    for (let i = 4; i < N; i += 4) { const p = edge(i, 1.052, 0.0135), r = new SphereGeometry(0.0034, 6, 5); r.translate(p.x, p.y, p.z); rivets.push(r); }
    this.add(merge(rivets), this.mats.steel, { parent: g, cast: false });
    this.cabin.add(g);
  }

  // --- instruments ----------------------------------------------------------------

  buildInstruments() {
    const bezels = [], place = (geo, x, y, lift = 0, spin = 0) => { geo.applyMatrix4(frame(x, y, lift, spin)); return geo; };
    this.screens = [
      new CenterScreen(), new SystemsScreen(), new NavScreen(),
    ];
    const spots = [[0, 98, 204, 146], [-336, 96, 184, 138], [336, 96, 184, 138]];
    this.screens.forEach((s, i) => {
      const [x, y, w, h] = spots[i];
      bezels.push(place(new RoundedBoxGeometry((w + 18) * MM, (h + 18) * MM, 0.016, 3, 0.006), x, y, 1));
      const tex = new CanvasTexture(s.canvas);
      tex.colorSpace = SRGBColorSpace;
      tex.anisotropy = 8;
      s.texture = tex;
      const quad = this.add(place(new PlaneGeometry(w * MM, h * MM), x, y, 9.6), new MeshBasicMaterial({ map: tex, toneMapped: false }), { cast: false, receive: false });
      s.mesh = quad;
    });

    // Two real dials flank the scope, so heat and energy read at a glance.
    this.dials = [-171, 171].map((x, i) => {
      const y = 90, r = 47;
      const ring = new TorusGeometry(r * MM, 0.0048, 10, 40);
      bezels.push(place(ring, x, y, 5));
      const face = canvasTexture(256, 256, (g, w) => paintDial(g, w, i));
      document.fonts?.ready.then(() => { paintDial(face.image.getContext('2d'), 256, i); face.needsUpdate = true; });
      this.add(place(new CircleGeometry(r * MM, 40), x, y, 2.5), new MeshBasicMaterial({ map: face, toneMapped: false }), { cast: false, receive: false });
      const pivot = new Group();
      pivot.applyMatrix4(frame(x, y, 5));
      const needle = new BoxGeometry(0.0022, 0.040, 0.0012);
      needle.translate(0, 0.0135, 0);
      const hub = new CylinderGeometry(0.0055, 0.0055, 0.003, 16);
      hub.rotateX(Math.PI / 2);
      const n = new Mesh(merge([needle, hub]), new MeshBasicMaterial({ color: '#ff6a2a', toneMapped: false }));
      pivot.add(n);
      this.cabin.add(pivot);
      return { needle: n, value: 0, vel: 0 };
    });
    this.add(merge(bezels), this.mats.dark);

    // Annunciator lights in a row above the scope.
    this.lampNames = ['CALOR', 'IMPACTO', 'ESCUDO', 'PULSO', 'EVENTO', 'ENLACE'];
    this.lampState = this.lampNames.map(() => null);
    this.lampCanvas = document.createElement('canvas');
    this.lampCanvas.width = 768; this.lampCanvas.height = 48;
    this.lampTex = new CanvasTexture(this.lampCanvas);
    this.lampTex.colorSpace = SRGBColorSpace;
    this.lampTex.anisotropy = 8;
    const lip = surface(0, 0), tilt = new Matrix4().makeRotationX(-0.32);
    const onLip = (geo, z) => geo.translate(0, 0, z).applyMatrix4(tilt).translate(lip.x, lip.y + 0.0035, lip.z + 0.0095);
    this.add(onLip(new RoundedBoxGeometry(0.318, 0.023, 0.014, 3, 0.005), 0), this.mats.dark);
    this.add(onLip(new PlaneGeometry(0.304, 0.0165), 0.0075), new MeshBasicMaterial({ map: this.lampTex, toneMapped: false }), { cast: false, receive: false });

    // Backlit keys: a grid on each side bank and a row under each screen.
    const keys = [];
    for (const s of [-1, 1]) {
      for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) keys.push([s * 591 + (c - 2) * 38, 158 + r * 27, 28, 17]);
      for (let c = 0; c < 5; c++) keys.push([s * 336 + (c - 2) * 35, 189, 25, 11]);
      for (let c = 0; c < 3; c++) keys.push([s * 171 + (c - 1) * 31, 156, 23, 12]);
    }
    for (let c = 0; c < 6; c++) keys.push([(c - 2.5) * 33, 195, 25, 11]);
    const cap = new RoundedBoxGeometry(1, 1, 1, 2, 0.12);
    this.keys = new InstancedMesh(cap, new MeshStandardMaterial({ color: '#2b2829', roughness: 0.55, metalness: 0.1 }), keys.length);
    this.legends = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ toneMapped: false }), keys.length);
    this.keyBase = [];
    const palette = ['#ffcf87', '#7fdcff', '#ff7a48', '#8dffc0', '#fff0da'];
    keys.forEach(([x, y, w, h], i) => {
      this.keys.setMatrixAt(i, frame(x, y, 4).multiply(new Matrix4().makeScale(w * MM, h * MM, 0.009)));
      this.legends.setMatrixAt(i, frame(x, y, 8.9).multiply(new Matrix4().makeScale(w * MM * 0.62, 0.0022, 1)));
      const c = new Color(palette[(i * 7) % 5]).multiplyScalar((i * 13) % 4 === 0 ? 0.95 : 0.32);
      this.keyBase.push(c);
      this.legends.setColorAt(i, c);
    });
    this.keys.receiveShadow = true;
    this.cabin.add(this.keys, this.legends);

    // Toggle switches under their printed names.
    const stems = [], bases = [];
    this.toggles = 0;
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      const x = s < 0 ? -683 + i * 45 : 504 + i * 45, up = (i * 3 + (s > 0 ? 1 : 0)) % 4 !== 0;
      bases.push(place(new CylinderGeometry(0.0085, 0.0095, 0.005, 12).rotateX(Math.PI / 2), x, 78, 2));
      const stem = new CapsuleGeometry(0.0032, 0.017, 3, 8);
      stem.translate(0, 0.011, 0);
      stem.rotateX(Math.PI / 2 - (up ? 0.55 : -0.55));
      stems.push(place(stem, x, 78, 3));
    }
    this.add(merge(bases), this.mats.dark);
    this.add(merge(stems), this.mats.steel);

    // Rotary knobs beside the canopy release.
    const knobs = [], marks = [];
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const x = s * 816 + (i % 2 ? 32 : -32), y = 110 + Math.floor(i / 2) * 66;
      const k = new CylinderGeometry(0.016, 0.0185, 0.018, 24); k.rotateX(Math.PI / 2);
      knobs.push(place(k, x, y, 9));
      const mk = new BoxGeometry(0.0024, 0.013, 0.0012); mk.translate(0, 0.0075, 0);
      marks.push(place(mk, x, y, 18.6, (i * 2.1 + s) % 3 - 1.4));
    }
    this.add(merge(knobs), this.mats.rubber);
    this.add(merge(marks), new MeshBasicMaterial({ color: '#efe6d6' }), { cast: false });
  }

  // --- hands on the controls ------------------------------------------------------

  // A pressurised glove closed around a vertical grip at the origin.
  hand() {
    const soft = [], pads = [];
    const R = 0.0185 + 0.010;
    const wrap = (y, from, to, r, tilt = 0) => {
      const pts = [];
      for (let i = 0; i <= 10; i++) { const a = lerp(from, to, i / 10); pts.push(new Vector3(Math.cos(a) * R, y + tilt * (i / 10), -Math.sin(a) * R)); }
      return new CatmullRomCurve3(pts);
    };
    // Four fingers close from the palm (right) around the front to the left.
    for (let f = 0; f < 4; f++) {
      const y = 0.032 - f * 0.0205, r = 0.0112 - f * 0.0005;
      const c = wrap(y, -0.35, 3.35 - f * 0.08, r, -0.002);
      soft.push(new TubeGeometry(c, 22, r, 9));
      for (const t of [0.06, 0.42, 0.74]) { const p = c.getPoint(t); const j = new SphereGeometry(r * 1.14, 10, 8); j.translate(p.x, p.y, p.z); soft.push(j); }
      const tip = c.getPoint(1), cap = new SphereGeometry(r * 1.06, 10, 8); cap.translate(tip.x, tip.y, tip.z); pads.push(cap);
    }
    // Back of the hand, thumb over the top, wrist and cuff.
    const back = new SphereGeometry(1, 20, 14); back.scale(0.024, 0.045, 0.036); back.rotateY(-0.35); back.translate(0.041, 0.002, 0.018); soft.push(back);
    const heel = new SphereGeometry(1, 16, 12); heel.scale(0.026, 0.036, 0.036); heel.translate(0.036, -0.012, 0.042); soft.push(heel);
    const th = new CatmullRomCurve3([new Vector3(0.034, 0.024, 0.03), new Vector3(0.018, 0.045, 0.03), new Vector3(-0.004, 0.056, 0.018), new Vector3(-0.012, 0.058, 0.0)]);
    soft.push(new TubeGeometry(th, 16, 0.0122, 10));
    for (const t of [0.05, 0.5]) { const p = th.getPoint(t); const j = new SphereGeometry(0.0138, 10, 8); j.translate(p.x, p.y, p.z); soft.push(j); }
    const tip = th.getPoint(1), tc = new SphereGeometry(0.0128, 12, 10); tc.translate(tip.x, tip.y, tip.z); pads.push(tc);
    const armDir = new Vector3(0.10, -0.32, 1).normalize(), at = new Vector3(0.04, -0.018, 0.062);
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), armDir);
    const along = (geo, d) => { geo.applyQuaternion(q); const p = at.clone().addScaledVector(armDir, d); geo.translate(p.x, p.y, p.z); return geo; };
    soft.push(along(new CylinderGeometry(0.036, 0.031, 0.05, 20, 1), 0.012));
    const ring = along(new CylinderGeometry(0.0395, 0.0395, 0.014, 28), 0.044);
    const sleeve = [];
    for (let i = 0; i < 7; i++) { const t = new TorusGeometry(0.040 + (i % 2) * 0.0025, 0.0085, 8, 22); t.rotateX(Math.PI / 2); sleeve.push(along(t, 0.062 + i * 0.0135)); }
    return { soft: merge(soft), pads: merge(pads), ring, sleeve: merge(sleeve) };
  }

  buildControls() {
    const parts = this.hand();
    const suit = (this.mats.suit = new MeshStandardMaterial({ color: '#d85a1c', roughness: 0.9, bumpMap: this.mats.glove.bumpMap, bumpScale: 0.6 }));
    const hand = () => {
      const g = new Group();
      this.add(parts.soft, this.mats.glove, { parent: g });
      this.add(parts.pads, this.mats.rubber, { parent: g });
      this.add(parts.ring, this.mats.steel, { parent: g });
      this.add(parts.sleeve, suit, { parent: g });
      return g;
    };
    // Sidestick, right.
    const st = (this.stickRig = new Group());
    const grip = [new CapsuleGeometry(0.0185, 0.082, 6, 16)];
    const head = new RoundedBoxGeometry(0.044, 0.026, 0.05, 3, 0.009); head.translate(0, 0.062, -0.006); grip.push(head);
    const boot = new CylinderGeometry(0.024, 0.045, 0.05, 20); boot.translate(0, -0.082, 0);
    this.add(merge(grip), this.mats.rubber, { parent: st });
    this.add(boot, this.mats.leather, { parent: st });
    const btn = new CylinderGeometry(0.006, 0.006, 0.006, 16); btn.translate(0.011, 0.077, -0.012);
    this.add(btn, this.mats.orange, { parent: st });
    this.stickHand = hand();
    st.add(this.stickHand);
    st.position.set(0.405, -0.27, -0.5);
    st.rotation.y = -0.2;
    this.cabin.add(st);

    // Throttle, left: a crossbar on two arms.
    const tl = (this.throttleRig = new Group());
    const bar = [new CapsuleGeometry(0.0175, 0.082, 6, 16)];
    const arm = new RoundedBoxGeometry(0.018, 0.022, 0.12, 2, 0.005); arm.rotateX(-0.2); arm.translate(0, -0.05, 0.05); bar.push(arm);
    this.add(merge(bar), this.mats.rubber, { parent: tl });
    const lh = hand();
    lh.scale.x = -1;
    tl.add(lh);
    tl.rotation.set(0.15, 0.25, 0.55);
    tl.position.set(-0.405, -0.278, -0.5);
    this.cabin.add(tl);

    // Side consoles under both arms.
    for (const s of [-1, 1]) {
      const c = new RoundedBoxGeometry(0.2, 0.06, 0.5, 3, 0.014);
      c.translate(s * 0.4, -0.395, -0.42);
      this.add(c, this.mats.leather);
    }
  }

  // Small things a pilot would bring along.
  buildTrinkets() {
    // A photo of Earth tucked by the right screen.
    const photo = canvasTexture(256, 300, (g, w, h) => {
      g.fillStyle = '#efe9dc'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#05070d'; g.fillRect(16, 16, w - 32, h - 76);
      const x = w / 2, y = 128, r = 88;
      g.save(); g.beginPath(); g.arc(x, y, r, 0, TAU); g.clip();
      const sea = g.createRadialGradient(x - 34, y - 34, 10, x, y, r * 1.1);
      sea.addColorStop(0, '#8fd0ff'); sea.addColorStop(0.5, '#2f7fe6'); sea.addColorStop(1, '#0d2f7a');
      g.fillStyle = sea; g.fillRect(0, 0, w, h);
      g.fillStyle = '#6fa35a';
      for (const [px, py, rw, rh, a] of [[-6, 26, 24, 40, 0.35], [-32, -38, 38, 24, -0.4], [58, 4, 16, 34, 0.2]]) { g.beginPath(); g.ellipse(x + px, y + py, rw, rh, a, 0, TAU); g.fill(); }
      g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineCap = 'round';
      for (const [x0, y0, x1, y1, lw] of [[-70, -50, 10, -62, 9], [-84, -6, -20, 8, 11], [10, -14, 80, -30, 8], [-40, 58, 40, 66, 12], [20, 34, 78, 22, 7]]) { g.lineWidth = lw; g.beginPath(); g.moveTo(x + x0, y + y0); g.quadraticCurveTo(x + (x0 + x1) / 2, y + y0 + 16, x + x1, y + y1); g.stroke(); }
      const night = g.createLinearGradient(x - 10, y - 20, x + r, y + r);
      night.addColorStop(0.35, 'rgba(2,4,14,0)'); night.addColorStop(1, 'rgba(2,4,14,0.9)');
      g.fillStyle = night; g.fillRect(0, 0, w, h); g.restore();
      g.fillStyle = '#2b2723'; g.font = 'italic 600 26px "Instrument Sans", sans-serif'; g.textAlign = 'center'; g.fillText('volta logo', w / 2, h - 24);
    });
    const ph = new PlaneGeometry(0.052, 0.061);
    ph.applyMatrix4(frame(-497, 34, 9, 0.09));
    const m = this.add(ph, new MeshStandardMaterial({ map: photo, roughness: 0.5, side: DoubleSide }), { cast: false });
    m.position.set(0, 0.012, 0.006);

    // A sun medallion hanging from the hoop, free to swing.
    this.charm = new Group();
    const cord = new CylinderGeometry(0.0007, 0.0007, 0.1, 5); cord.translate(0, -0.05, 0);
    this.add(cord, this.mats.rubber, { parent: this.charm, cast: false });
    const disc = [new CylinderGeometry(0.0145, 0.0145, 0.003, 32).rotateX(Math.PI / 2), new TorusGeometry(0.0145, 0.0014, 8, 32)];
    for (let i = 0; i < 12; i++) { const ray = new CylinderGeometry(0, 0.0032, i % 2 ? 0.008 : 0.012, 4); ray.scale(1, 1, 0.5); ray.translate(0, i % 2 ? 0.0205 : 0.0225, 0); ray.rotateZ((i / 12) * TAU); disc.push(ray); }
    const sun = merge(disc); sun.translate(0, -0.125, 0);
    this.add(sun, this.mats.gold, { parent: this.charm });
    this.swing = { x: 0, z: 0, vx: 0, vz: 0 };
    this.cabin.add(this.charm);
  }

  // Hairline cracks near the edge of the glass; each heals after a while.
  buildCracks() {
    this.crackCanvas = document.createElement('canvas');
    this.crackCanvas.width = 1024; this.crackCanvas.height = 576;
    this.crackTex = new CanvasTexture(this.crackCanvas);
    this.crackTex.colorSpace = SRGBColorSpace;
    this.cracks = [];
    this.crackMesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: this.crackTex, transparent: true, depthWrite: false, toneMapped: false }));
    this.crackMesh.position.z = -1.05;
    this.crackMesh.visible = false;
    this.cabin.add(this.crackMesh);
  }

  crack(side) {
    const a = side + (Math.random() - 0.5) * 0.7;
    const x = 0.5 + Math.cos(a) * 0.485, y = 0.5 - Math.sin(a) * 0.465;
    const arms = [];
    for (let i = 0; i < 8; i++) {
      let ang = (i / 8) * TAU + Math.random() * 0.5, px = x * 1024, py = y * 576;
      const pts = [[px, py]], n = 3 + ((Math.random() * 4) | 0);
      for (let k = 0; k < n; k++) { ang += (Math.random() - 0.5) * 0.7; const l = 9 + Math.random() * 20; px += Math.cos(ang) * l; py += Math.sin(ang) * l; pts.push([px, py]); }
      arms.push(pts);
    }
    this.cracks.push({ arms, t: 0, life: 5 });
    if (this.cracks.length > 3) this.cracks.shift();
    this.paintCracks();
  }

  paintCracks() {
    const g = this.crackCanvas.getContext('2d');
    g.clearRect(0, 0, 1024, 576);
    for (const c of this.cracks) {
      const k = 1 - c.t / c.life;
      g.lineJoin = 'round';
      for (const pts of c.arms) for (const [w, style] of [[2.6, `rgba(0,0,0,${0.3 * k})`], [1.1, `rgba(235,248,255,${0.7 * k})`]]) {
        g.lineWidth = w; g.strokeStyle = style;
        g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
      }
    }
    this.crackTex.needsUpdate = true;
    this.crackMesh.visible = this.cracks.length > 0;
  }

  // --- life ----------------------------------------------------------------------------

  resize(aspect) {
    this.aspect = aspect;
    this.camera.aspect = aspect;
    // Upright phones: lift the dash so thumbs rest below the instruments.
    if (aspect < 0.8) this.camera.setViewOffset(aspect, 1, 0, 0.1, aspect, 1); else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.buildFrame(aspect);
    const th = Math.tan((FOV * Math.PI) / 360), h = 1.05 * th * 2;
    this.crackMesh.scale.set(h * aspect, h, 1);
    this.charm.position.set(Math.min(0.5, 0.66 * th * aspect), 0.98 * th * 0.965, -0.9);
  }

  setEnvironment(tex, intensity = 0.7) {
    for (const m of Object.values(this.mats)) { m.envMap = tex; m.envMapIntensity = intensity; m.needsUpdate = true; }
  }

  setShadows(on) { this.key.castShadow = on; }

  // Stitching, handles and the pilot's suit follow the ship's colours.
  setLivery(l) {
    this.mats.orange.color.set(l.band);
    this.mats.suit.color.set(l.band).multiplyScalar(0.85);
  }

  hit(side = Math.random() * TAU) { this.alarm = 1; this.crack(side); }

  reset() { this.cracks.length = 0; this.paintCracks(); this.alarm = 0; }

  // s: everything the instruments show, plus how the ship is moving.
  update(dt, s) {
    // The cabin lags behind the pilot's head as the ship is thrown around.
    const w = this.sway, k = s.calm ? 0.35 : 1;
    w.x = damp(w.x, clamp(-s.vx * 0.0013, -0.022, 0.022) * k, 7, dt);
    w.y = damp(w.y, clamp(-s.vy * 0.0011, -0.016, 0.016) * k, 7, dt);
    w.r = damp(w.r, clamp(s.vx * 0.0028, -0.035, 0.035) * k, 6, dt);
    w.p = damp(w.p, clamp(-s.vy * 0.0018, -0.02, 0.02) * k, 6, dt);
    const buzz = (0.00025 + 0.0011 * s.boost + 0.004 * s.shake) * k;
    const n = (seed) => noise1(s.time * 19, seed) * buzz;
    this.cabin.position.set(w.x + n(1), w.y + n(2) + Math.sin(s.time * 1.1) * 0.0012, n(3) + s.boost * 0.012 * k);
    this.cabin.rotation.set(w.p + n(4), 0, w.r + n(5));

    // Sunlight sweeps across the cabin as the ship rolls.
    const c = Math.cos(-s.roll), r = Math.sin(-s.roll), d = s.sunDir;
    this.key.position.set((d.x * c - d.y * r) * 3, (d.x * r + d.y * c) * 3 + 0.55, d.z * 3).add(this.key.target.position);
    this.key.color.copy(s.atmos.key);
    this.flash = damp(this.flash, 0, 5, dt);
    this.key.intensity = (2.6 + 2.6 * s.atmos.near) * (1 + this.flash * 2.5);
    this.fill.color.copy(s.atmos.fill).lerp(WHITE, 0.45);
    this.fill.groundColor.copy(s.atmos.bounce).lerp(WHITE, 0.2);
    this.fill.intensity = 1.5 + this.flash * 2;
    this.accent.copy(s.accent);
    this.glow.color.copy(this.accent);
    this.alarm = damp(this.alarm, 0, 1.6, dt);
    const siren = s.heat > 0.8 ? 0.5 + 0.5 * Math.sin(s.time * 8) : 0;
    this.red.intensity = Math.max(this.alarm * 1.6, siren * 0.55);

    const strip = this.strip.color;
    if (this.alarm > 0.05 || s.heat > 0.8) strip.set('#ff3322').multiplyScalar(0.35 + 0.65 * Math.max(this.alarm, siren));
    else if (s.shieldOn) strip.set('#5cc8ff');
    else strip.copy(this.accent).multiplyScalar(0.55 + 0.35 * s.boost);

    // Needles overshoot and settle like the real thing.
    [s.heat, s.energy].forEach((v, i) => {
      const g = this.dials[i];
      const a = (clamp(v, 0, 1.05) - g.value) * 130 - g.vel * 13;
      g.vel += a * dt; g.value += g.vel * dt;
      g.needle.rotation.z = lerp(2.25, -2.25, g.value) + n(6 + i) * 6;
    });

    this.stick.x = damp(this.stick.x, clamp(s.steerX, -1, 1), 14, dt);
    this.stick.y = damp(this.stick.y, clamp(s.steerY, -1, 1), 14, dt);
    this.stickRig.rotation.set(-this.stick.y * 0.22, -0.2, -this.stick.x * 0.26);
    this.throttle = damp(this.throttle, s.boost > 0.5 ? 1 : 0.35 + s.speed * 0.25, 8, dt);
    this.throttleRig.position.z = lerp(-0.47, -0.535, this.throttle);
    this.throttleRig.rotation.x = lerp(0.24, -0.05, this.throttle);

    // The medallion is a damped pendulum driven by the ship's acceleration.
    const p = this.swing;
    p.vz += (-(p.z - clamp(s.vx * 0.045, -0.9, 0.9)) * 46 - p.vz * 1.9) * dt;
    p.vx += (-(p.x - (s.boost * 0.35 + clamp(s.vy * 0.03, -0.4, 0.4))) * 46 - p.vx * 1.9) * dt;
    p.z += p.vz * dt; p.x += p.vx * dt;
    this.charm.rotation.set(p.x + Math.sin(s.time * 0.9) * 0.03, Math.sin(s.time * 0.5) * 0.6, p.z + Math.sin(s.time * 1.3) * 0.03);

    if (this.cracks.length) {
      const before = Math.floor(this.cracks[0].t * 5);
      for (const x of this.cracks) x.t += dt;
      while (this.cracks.length && this.cracks[0].t >= this.cracks[0].life) this.cracks.shift();
      if (!this.cracks.length || Math.floor(this.cracks[0].t * 5) !== before) this.paintCracks();
    }

    // One screen repaints per frame: plenty for the eye, light on the GPU.
    const scr = this.screens[this.turn];
    this.turn = (this.turn + 1) % this.screens.length;
    scr.paint(s);
    scr.texture.needsUpdate = true;
    this.updateLamps(s);
    this.blink -= dt;
    if (this.blink <= 0) {
      this.blink = 0.25 + Math.random() * 0.5;
      const i = (Math.random() * this.keyBase.length) | 0;
      this.legends.setColorAt(i, TMP.copy(this.keyBase[i]).multiplyScalar(0.6 + Math.random() * 1.5));
      this.legends.instanceColor.needsUpdate = true;
    }
  }

  updateLamps(s) {
    const fast = Math.sin(s.time * 16) > 0, slow = Math.sin(s.time * 6) > -0.2;
    const on = [
      s.heat > 0.8 ? (fast ? '#ff3b2a' : '#5a120c') : s.heat > 0.55 ? '#ffb347' : null,
      s.threat ? (fast ? '#ff3b2a' : '#5a120c') : null,
      s.shieldOn ? '#5cc8ff' : s.canShield ? '#8dffc0' : null,
      s.pulseLevel ? (s.canPulse ? '#c9a2ff' : null) : null,
      s.event && s.event !== 'uplink' ? (slow ? '#ff9a3a' : '#4a2408') : null,
      s.event === 'uplink' ? (slow ? '#5cc8ff' : '#123048') : null,
    ];
    if (on.every((v, i) => v === this.lampState[i])) return;
    this.lampState = on;
    const g = this.lampCanvas.getContext('2d');
    g.fillStyle = '#0c0a0b'; g.fillRect(0, 0, 768, 48);
    g.font = '600 22px "IBM Plex Mono", monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    on.forEach((col, i) => {
      g.fillStyle = col ?? '#1d191a';
      g.beginPath(); g.roundRect(i * 128 + 3, 4, 122, 40, 5); g.fill();
      g.fillStyle = col ? '#0c0608' : '#5d544e';
      g.fillText(this.lampNames[i], i * 128 + 64, 26);
    });
    this.lampTex.needsUpdate = true;
  }
}

const WHITE = new Color(1, 1, 1), TMP = new Color();
