import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide,
  ExtrudeGeometry, Group, IcosahedronGeometry, LatheGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  ShaderMaterial, Shape, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector2, Vector3,
} from 'three';
import { LIGHT } from '../render/blend.js';
import { glowFromCore, softenGlare } from '../render/lit.js';
import { ribbonEdgeGLSL, ribbonGLSL } from '../render/glsl.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng, TAU, clamp, damp, lerp } from '../core/math.js';

function canvas(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Smooth body through elliptical sections [z, halfWidth, halfHeight, y].
export function hull(sections, around = 24, along = 6, power = 2.4) {
  const rows = [];
  for (let i = 0; i < sections.length - 1; i++) {
    const p = [sections[Math.max(i - 1, 0)], sections[i], sections[i + 1], sections[Math.min(i + 2, sections.length - 1)]];
    for (let k = 0; k < along; k++) {
      const t = k / along;
      rows.push(p[0].map((_, c) => {
        const [a, b, d, e] = p.map((s) => s[c]);
        return 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
      }));
    }
  }
  rows.push(sections.at(-1));
  const pos = [], uv = [], idx = [];
  rows.forEach(([z, w, h, y], r) => {
    for (let j = 0; j <= around; j++) {
      const a = (j / around) * TAU;
      const c = Math.cos(a), s = Math.sin(a), q = 2 / power;
      pos.push(Math.sign(c) * Math.abs(c) ** q * Math.max(w, 0.001), Math.sign(s) * Math.abs(s) ** q * Math.max(h, 0.001) + y, z);
      uv.push(j / around, r / (rows.length - 1));
      if (r < rows.length - 1 && j < around) {
        const a0 = r * (around + 1) + j, b0 = a0 + around + 1;
        idx.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
      }
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const move = (g, x = 0, y = 0, z = 0) => g.translate(x, y, z);

function rod(a, b, r, sides = 6) {
  const d = new Vector3().subVectors(b, a), len = d.length();
  const g = new CylinderGeometry(r, r, len, sides, 1);
  g.translate(0, len / 2, 0);
  const m = new Mesh(g);
  m.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d.normalize());
  m.position.copy(a);
  m.updateMatrix();
  g.applyMatrix4(m.matrix);
  return g;
}

const COOL = new Color('#ff5a1f'), HOT = new Color('#fff1c9'), EMBER = new Color(1, 0.2, 0.03);

// Ícaro-1: a crewed solar diver. A hexagonal carbon heat shield leads, the way
// the Parker Solar Probe's does; everything else hides in its shadow: a slim
// hull with a gold visor canopy, swept radiator wings, twin ion engines, the
// FIELDS antennas and a magnetometer boom.
export class Ship {
  constructor(scene, noise, shared) {
    this.group = new Group();
    this.model = new Group();
    this.group.add(this.model);
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.visible = true;

    this.livery = { band: '#ff6a1a', hull: '#e9e4da', trail: '#7fdcff', glow: '#5cf2ff' };
    this.cool = new Color(this.livery.glow);
    const hullTex = (this.hullTex = canvas(1024, 512, (g, w, h) => this.paintHull(g, w, h)));

    const paintWing = (g, w, h, glow) => {
      g.fillStyle = glow ? '#000' : '#191b20'; g.fillRect(0, 0, w, h);
      if (!glow) {
        for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) {
          const grad = g.createLinearGradient(0, y * 64, 0, y * 64 + 62);
          grad.addColorStop(0, '#24345c'); grad.addColorStop(1, '#0d1428');
          g.fillStyle = grad; g.fillRect(x * 32 + 1.5, y * 64 + 1.5, 29, 61);
          g.fillStyle = 'rgba(170,196,255,0.14)'; g.fillRect(x * 32 + 15, y * 64 + 1, 1.5, 62);
        }
      }
      // Radiator channels.
      g.fillStyle = glow ? '#fff' : '#7a8794';
      for (let i = 0; i < 5; i++) g.fillRect(40 + i * 100, 0, glow ? 5 : 7, h);
      g.fillRect(0, h * 0.5 - 3, w, glow ? 4 : 7);
    };
    const wingTex = canvas(512, 512, (g, w, h) => paintWing(g, w, h, false));
    const wingGlow = canvas(512, 512, (g, w, h) => paintWing(g, w, h, true));

    const shieldTex = canvas(512, 512, (g, w, h) => {
      g.fillStyle = '#4a4541'; g.fillRect(0, 0, w, h);
      g.translate(w / 2, h / 2);
      for (let i = 0; i < 6; i++) {
        g.save(); g.rotate((i * Math.PI) / 3);
        g.fillStyle = '#6d665f'; g.fillRect(-7, 0, 14, 256);
        g.restore();
      }
      g.strokeStyle = '#2b2725'; g.lineWidth = 6;
      for (const r of [60, 120, 180, 232]) {
        g.beginPath();
        for (let i = 0; i <= 6; i++) { const a = (i * Math.PI) / 3; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        g.stroke();
      }
    });

    this.mats = {
      hull: new MeshStandardMaterial({ map: hullTex, roughness: 0.42, metalness: 0.15 }),
      dark: new MeshStandardMaterial({ color: '#23252b', roughness: 0.38, metalness: 0.8 }),
      steel: new MeshStandardMaterial({ color: '#9aa1aa', roughness: 0.3, metalness: 0.95 }),
      gold: new MeshStandardMaterial({ color: '#d9a13a', roughness: 0.26, metalness: 1 }),
      // Rods are too thin for a mirror finish: its highlight would break into dots.
      strut: new MeshStandardMaterial({ color: '#b98a35', roughness: 0.8, metalness: 0.55 }),
      wire: new MeshStandardMaterial({ color: '#8b929b', roughness: 0.8, metalness: 0.5 }),
      wing: new MeshStandardMaterial({ map: wingTex, emissiveMap: wingGlow, emissive: '#5cf2ff', emissiveIntensity: 1.2, roughness: 0.28, metalness: 0.55 }),
      shield: new MeshStandardMaterial({ map: shieldTex, roughness: 0.85, metalness: 0.1 }),
      visor: new MeshPhysicalMaterial({ color: '#c87a16', roughness: 0.06, metalness: 0.95, clearcoat: 1, clearcoatRoughness: 0.05 }),
      rim: new MeshStandardMaterial({ color: '#000', emissive: COOL.clone(), emissiveIntensity: 1.6 }),
      tip: new MeshStandardMaterial({ color: '#000', emissive: '#ff4a1a', emissiveIntensity: 4 }),
      nozzle: new MeshStandardMaterial({ color: '#000', emissive: '#9df4ff', emissiveIntensity: 5 }),
      lampL: new MeshStandardMaterial({ color: '#000', emissive: '#ff2f2f', emissiveIntensity: 5 }),
      lampR: new MeshStandardMaterial({ color: '#000', emissive: '#3dff8a', emissiveIntensity: 4 }),
    };
    const m = this.mats;
    softenGlare([m.hull, m.dark, m.steel, m.gold, m.strut, m.wire, m.wing, m.shield, m.visor]);
    glowFromCore([m.rim, m.tip, m.lampL, m.lampR]);
    const add = (geos, mat) => {
      const list = (Array.isArray(geos) ? geos : [geos]).map((g) => {
        const n = g.index ? g.toNonIndexed() : g;
        for (const name of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(name)) n.deleteAttribute(name);
        return n;
      });
      const mesh = new Mesh(list.length > 1 ? mergeGeometries(list) : list[0], mat);
      this.model.add(mesh);
      return mesh;
    };

    // Hull and canopy.
    add(hull([[-1.0, 0.06, 0.05, 0], [-0.84, 0.17, 0.13, 0], [-0.45, 0.255, 0.2, 0], [0, 0.29, 0.22, 0], [0.45, 0.25, 0.19, 0.01], [0.86, 0.17, 0.14, 0.02], [1.02, 0.12, 0.1, 0.03]]), m.hull);
    add(hull([[-0.74, 0.01, 0.01, 0.1], [-0.62, 0.1, 0.09, 0.12], [-0.36, 0.145, 0.16, 0.13], [-0.08, 0.12, 0.13, 0.14], [0.14, 0.02, 0.02, 0.17]], 20, 5, 2), m.visor);
    add([
      move(new TorusGeometry(0.15, 0.014, 6, 24, Math.PI), 0, 0.12, -0.36),
      rod(new Vector3(0, 0.285, -0.6), new Vector3(0, 0.27, 0.05), 0.012),
    ], m.dark);

    // Heat shield on its truss.
    const plate = new CylinderGeometry(0.735, 0.7, 0.04, 6, 1);
    plate.rotateX(Math.PI / 2);
    // Planar mapping so the ribs on its back line up with the hexagon.
    const pu = plate.getAttribute('uv'), pp = plate.getAttribute('position');
    for (let i = 0; i < pu.count; i++) pu.setXY(i, pp.getX(i) / 1.5 + 0.5, pp.getY(i) / 1.5 + 0.5);
    add(move(plate, 0, 0, -1.2), m.shield);
    // Thicker than the plate, so the glowing tube never fights it for the same pixels.
    const rim = new TorusGeometry(0.738, 0.038, 10, 6);
    rim.rotateZ(Math.PI / 2);
    this.rim = add(move(rim, 0, 0, -1.2), m.rim);
    const struts = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + Math.PI / 6;
      struts.push(rod(new Vector3(Math.cos(a) * 0.1, Math.sin(a) * 0.08, -0.86), new Vector3(Math.cos(a) * 0.5, Math.sin(a) * 0.5, -1.17), 0.016));
    }
    add(struts, m.strut);

    // Radiator wings.
    const wingShape = new Shape([
      new Vector2(0.22, 0.42), new Vector2(0.55, 0.2), new Vector2(1.18, -0.42), new Vector2(1.2, -0.78),
      new Vector2(1.08, -0.84), new Vector2(0.5, -0.62), new Vector2(0.22, -0.66),
    ]);
    const wings = [];
    for (const s of [1, -1]) {
      const w = new ExtrudeGeometry(wingShape, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2 });
      const u = w.getAttribute('uv'), p = w.getAttribute('position');
      for (let i = 0; i < u.count; i++) u.setXY(i, p.getX(i) / 1.25, (p.getY(i) + 0.9) / 1.4);
      w.rotateX(-Math.PI / 2);
      w.rotateZ(0.12);
      if (s < 0) {
        w.scale(-1, 1, 1);
        // Mirroring flips the winding: swap it back.
        const q = w.getAttribute('position'), n = w.getAttribute('normal'), t = w.getAttribute('uv');
        for (const at of [q, n, t]) for (let i = 0; i < at.count; i += 3) {
          for (let c = 0; c < at.itemSize; c++) {
            const a = at.array[(i + 1) * at.itemSize + c];
            at.array[(i + 1) * at.itemSize + c] = at.array[(i + 2) * at.itemSize + c];
            at.array[(i + 2) * at.itemSize + c] = a;
          }
        }
      }
      wings.push(move(w, 0, -0.06, 0));
    }
    add(wings, m.wing);

    // Engines, fins, boom, greebles.
    const dark = [], steel = [], wires = [], lamps = [[], []];
    this.nozzles = [];
    for (const s of [-1, 1]) {
      const x = s * 0.4;
      dark.push(move(hull([[-0.22, 0.03, 0.03, 0], [-0.1, 0.1, 0.1, 0], [0.25, 0.135, 0.135, 0], [0.7, 0.125, 0.125, 0], [0.94, 0.1, 0.1, 0]], 18, 4, 2), x, 0.0, 0));
      steel.push(move(new TorusGeometry(0.108, 0.018, 8, 24), x, 0, 0.95));
      wires.push(move(new TorusGeometry(0.137, 0.012, 6, 24), x, 0, 0.32), move(new TorusGeometry(0.132, 0.012, 6, 24), x, 0, 0.62));
      const fin = new ExtrudeGeometry(new Shape([new Vector2(-0.95, 0), new Vector2(-0.42, 0), new Vector2(-0.72, 0.34), new Vector2(-0.98, 0.36)]), { depth: 0.018, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1 });
      fin.rotateY(Math.PI / 2);
      fin.rotateZ(-s * 0.32);
      dark.push(move(fin, x + s * 0.02, 0.1, 0));
      this.nozzles.push(new Vector3(x, 0, 0.96));
      lamps[s < 0 ? 0 : 1].push(move(new SphereGeometry(0.024, 10, 8), s * 1.19, 0.1, 0.44));
    }
    // Docking port: closes the hull at the back, right where the camera looks.
    dark.push(move(new CylinderGeometry(0.112, 0.112, 0.03, 24).rotateX(Math.PI / 2), 0, 0.03, 1.012));
    steel.push(move(new TorusGeometry(0.1, 0.016, 8, 28), 0, 0.03, 1.03));
    add(dark, m.dark);
    add(steel, m.steel);
    add([move(new SphereGeometry(0.03, 10, 8), 0, 0.165, 1.77), rod(new Vector3(0, 0.2, 0.3), new Vector3(0, 0.42, 0.42), 0.012), move(new SphereGeometry(0.016, 8, 6), 0, 0.43, 0.425)], m.gold);
    add(lamps[0], m.lampL); add(lamps[1], m.lampR);
    add(this.nozzles.map((n) => move(new CylinderGeometry(0.088, 0.088, 0.02, 20).rotateX(Math.PI / 2), n.x, n.y, 0.93)), m.nozzle);

    // FIELDS antennas reaching past the shield, their tips red hot.
    const mounts = [], tips = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
      const b = new Vector3(c * 1.04, s * 1.04, -1.62);
      mounts.push(rod(new Vector3(c * 0.54, s * 0.54, -1.168), new Vector3(c * 0.715, s * 0.715, -1.15), 0.024, 8));
      wires.push(rod(new Vector3(c * 0.7, s * 0.7, -1.15), b, 0.013));
      tips.push(move(new SphereGeometry(0.028, 10, 8), b.x, b.y, b.z));
    }
    wires.push(rod(new Vector3(0, 0.08, 0.95), new Vector3(0, 0.16, 1.75), 0.014));
    add(wires, m.wire); add(mounts, m.dark); add(tips, m.tip);

    this.buildPlumes(noise);
    this.buildShock(noise);
    this.buildBubble();
    this.buildTrails(shared);
    scene.add(this.group);
    scene.add(this.trails);
  }

  // Panel seams, rivets, livery band and dark belly.
  paintHull(g, w, h) {
    const rng = new Rng(7), base = new Color(this.livery.hull), dark = base.getHSL({}).l < 0.4;
    g.fillStyle = this.livery.hull; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      g.fillStyle = rng.chance(0.5) ? `rgba(255,255,255,${dark ? 0.05 : 0.16})` : `rgba(0,0,0,${dark ? 0.16 : 0.06})`;
      g.fillRect(rng.int(0, 15) * 64, rng.int(0, 11) * 43, 64 * rng.int(1, 2), 43);
    }
    g.strokeStyle = dark ? 'rgba(0,0,0,0.6)' : 'rgba(60,52,46,0.55)'; g.lineWidth = 1.5;
    for (let y = 43; y < h; y += 43) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let i = 0; i < 70; i++) { const x = rng.int(0, 15) * 64, y = rng.int(0, 11) * 43; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 43); g.stroke(); }
    g.fillStyle = 'rgba(50,44,40,0.5)';
    for (let i = 0; i < 700; i++) g.fillRect(rng.int(0, 63) * 16 + 3, rng.int(0, 11) * 43 + 4, 1.6, 1.6);
    g.fillStyle = this.livery.band; g.fillRect(0, h * 0.60, w, h * 0.045);
    g.fillStyle = '#1b1815'; g.fillRect(0, h * 0.655, w, h * 0.012);
    const belly = g.createLinearGradient(w * 0.55, 0, w * 0.95, 0);
    belly.addColorStop(0, 'rgba(30,27,25,0)'); belly.addColorStop(0.25, 'rgba(30,27,25,0.92)');
    belly.addColorStop(0.75, 'rgba(30,27,25,0.92)'); belly.addColorStop(1, 'rgba(30,27,25,0)');
    g.fillStyle = belly; g.fillRect(w * 0.5, 0, w * 0.5, h);
  }

  setLivery(l) {
    this.livery = l;
    this.cool.set(l.glow);
    this.trailU.uColor.value.set(l.trail);
    const c = this.hullTex.image;
    this.paintHull(c.getContext('2d'), c.width, c.height);
    this.hullTex.needsUpdate = true;
  }

  // Ion exhaust: two nested cones per engine shaded along their length.
  buildPlumes(noise) {
    this.plumeU = { uTime: { value: 0 }, uPower: { value: 0.4 }, uBoost: { value: 0 }, tNoise: { value: noise } };
    const mat = new ShaderMaterial({
      uniforms: this.plumeU, ...LIGHT, side: DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uPower, uBoost, uTime;
        varying vec2 vUv; varying vec3 vN, vV;
        void main() {
          vUv = uv;
          vec3 p = position;
          float len = 0.9 + uPower * 1.3 + uBoost * 2.0;
          p.z *= len;
          p.xy *= 1.0 + 0.05 * sin(p.z * 22.0 - uTime * 60.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uPower, uBoost, uTime; uniform sampler2D tNoise;
        varying vec2 vUv; varying vec3 vN, vV;
        void main() {
          float t = vUv.y;                                  // 0 nozzle → 1 tip
          float f = abs(dot(normalize(vN), normalize(vV)));
          float n = texture2D(tNoise, vec2(vUv.x * 2.0, t * 0.6 - uTime * 2.2)).a;
          float shape = pow(1.0 - t, 1.7) * (0.45 + 0.75 * n) * smoothstep(0.0, 0.55, f);
          float diamonds = 0.75 + 0.45 * sin(t * 30.0 - uTime * 8.0) * uBoost;
          vec3 cool = mix(vec3(0.12, 0.5, 1.0), vec3(0.75, 0.97, 1.0), pow(1.0 - t, 2.5));
          vec3 hot = mix(vec3(1.0, 0.3, 0.05), vec3(1.0, 0.9, 0.66), pow(1.0 - t, 2.0));
          gl_FragColor = vec4(mix(cool, hot, uBoost) * shape * diamonds * (1.1 + 1.6 * uBoost + uPower), 1.0);
        }
      `,
    });
    const cone = (r) => {
      const g = new LatheGeometry([new Vector2(r * 0.9, 0), new Vector2(r, 0.12), new Vector2(r * 0.8, 0.4), new Vector2(r * 0.35, 0.8), new Vector2(0.001, 1)], 18);
      g.rotateX(Math.PI / 2);
      return g;
    };
    this.plumes = [];
    for (const n of this.nozzles) for (const r of [0.085, 0.045]) {
      const p = new Mesh(cone(r), mat);
      p.position.copy(n);
      p.renderOrder = 1040;
      this.model.add(p);
      this.plumes.push(p);
    }
  }

  // Hot plasma sheath peeling off the heat shield, stronger as it nears failure.
  buildShock(noise) {
    this.shockU = { uTime: { value: 0 }, uHeat: { value: 0 }, tNoise: { value: noise } };
    const pts = [];
    for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(new Vector2(0.16 + 0.92 * Math.sqrt(t), -1.5 + t * 2.9)); }
    const g = new LatheGeometry(pts, 40);
    g.rotateX(Math.PI / 2);
    this.shock = new Mesh(g, new ShaderMaterial({
      uniforms: this.shockU, ...LIGHT, side: DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vN, vV;
        void main() {
          vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uHeat; uniform sampler2D tNoise;
        varying vec2 vUv; varying vec3 vN, vV;
        void main() {
          float t = vUv.y;
          float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
          float n = texture2D(tNoise, vec2(vUv.x * 3.0, t * 0.35 - uTime * 1.3)).g;
          float lick = smoothstep(0.35, 0.95, n + (1.0 - t) * 0.35);
          vec3 c = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.72, 0.35), uHeat * (1.0 - t));
          gl_FragColor = vec4(c * rim * lick * (1.0 - t) * smoothstep(0.0, 0.2, t) * uHeat * uHeat * 1.7, 1.0);
        }
      `,
    }));
    this.shock.renderOrder = 1041;
    this.model.add(this.shock);
  }

  // Magnetic shield: a hexagonal lattice that flares where something strikes.
  buildBubble() {
    this.bubbleU = { uTime: { value: 0 }, uAlpha: { value: 0 }, uHit: { value: 0 } };
    this.bubble = new Mesh(new IcosahedronGeometry(1.62, 5), new ShaderMaterial({
      uniforms: this.bubbleU, ...LIGHT,
      vertexShader: /* glsl */ `
        varying vec3 vN, vV, vP;
        void main() {
          vP = normalize(position); vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * vP); vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uAlpha, uHit;
        varying vec3 vN, vV, vP;
        float hex(vec2 p) {
          p = abs(p); return max(dot(p, vec2(0.5, 0.8660254)), p.x);
        }
        float lattice(vec2 p) {
          vec2 r = vec2(1.0, 1.7320508), h = r * 0.5;
          vec2 a = mod(p, r) - h, b = mod(p - h, r) - h;
          vec2 g = dot(a, a) < dot(b, b) ? a : b;
          return smoothstep(0.40, 0.49, hex(g));
        }
        void main() {
          float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4);
          float grid = lattice(vec2(atan(vP.x, vP.z) * 3.6, asin(clamp(vP.y, -1.0, 1.0)) * 4.2) * 1.4);
          float wave = 0.5 + 0.5 * sin(vP.z * 9.0 + uTime * 7.0);
          vec3 c = vec3(0.16, 0.72, 1.0) * (rim * 0.95 + grid * (0.045 + 0.3 * wave * rim + 0.8 * uHit));
          gl_FragColor = vec4(c * uAlpha, 1.0);
        }
      `,
    }));
    this.bubble.renderOrder = 1042;
    this.bubble.visible = false;
    this.group.add(this.bubble);
  }

  // Wing-tip ribbons that remember where the ship has just been.
  buildTrails(shared) {
    const N = (this.trailN = 26);
    this.history = [];
    const g = new BufferGeometry();
    this.trailPos = new Float32Array(2 * N * 2 * 3);
    this.trailNext = new Float32Array(2 * N * 2 * 3);
    const info = new Float32Array(2 * N * 2 * 2), idx = [];           // fade, side
    for (let s = 0; s < 2; s++) for (let i = 0; i < N; i++) {
      const o = (s * N + i) * 2, f = (1 - i / (N - 1)) ** 1.6;
      info.set([f, -1, f, 1], o * 2);
      if (i < N - 1) idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    g.setAttribute('position', new BufferAttribute(this.trailPos, 3).setUsage(35048));
    g.setAttribute('aNext', new BufferAttribute(this.trailNext, 3).setUsage(35048));
    g.setAttribute('aInfo', new BufferAttribute(info, 2));
    g.setIndex(idx);
    this.trailU = { uPxWorld: shared.uPxWorld, uMinPx: shared.uMinPx, uColor: { value: new Color(this.livery.trail) } };
    this.trails = new Mesh(g, new ShaderMaterial({
      uniforms: this.trailU, ...LIGHT, side: DoubleSide,
      vertexShader: /* glsl */ `
        ${ribbonGLSL}
        attribute vec3 aNext; attribute vec2 aInfo;
        varying vec2 vF;
        void main() {
          float dim;
          gl_Position = ribbonPoint(position, aNext, aInfo.y, 0.034, dim);
          vF = vec2(aInfo.x * dim * smoothstep(0.8, 3.5, gl_Position.w), aInfo.y);
        }
      `,
      fragmentShader: /* glsl */ `
        ${ribbonEdgeGLSL}
        uniform vec3 uColor; varying vec2 vF;
        void main() { float e = ribbonEdge(vF.y); gl_FragColor = vec4(uColor * vF.x * e * e, 1.0); }
      `,
    }));
    this.trails.frustumCulled = false;
    this.trails.renderOrder = 1039;
  }

  // s: { body, time, heat, speed, boost, shield, blink, show, step, parked }, where
  // body is { x, y, vx, vy } in the corridor's cross-section.
  update(dt, s) {
    this.x = s.body.x; this.y = s.body.y;
    this.vx = s.body.vx; this.vy = s.body.vy;

    const g = this.group;
    g.position.set(this.x, this.y + Math.sin(s.time * 2.1) * 0.03, 0);
    g.rotation.z = damp(g.rotation.z, clamp(-this.vx * 0.075, -0.95, 0.95), 9, dt);
    g.rotation.x = damp(g.rotation.x, clamp(this.vy * 0.042, -0.5, 0.5), 9, dt);
    g.rotation.y = damp(g.rotation.y, clamp(-this.vx * 0.022, -0.35, 0.35), 9, dt);

    const m = this.mats, heat = s.heat;
    m.rim.emissive.copy(COOL).lerp(HOT, heat);
    m.rim.emissiveIntensity = 1.2 + heat * 4.5;
    m.tip.emissiveIntensity = 3 + heat * 6;
    m.wing.emissive.copy(this.cool).lerp(EMBER, heat);
    m.wing.emissiveIntensity = 1.1 + heat * 1.4;
    const flash = (s.time * 0.9) % 1 < 0.12 ? 1 : 0.12;
    m.lampL.emissiveIntensity = 9 * flash; m.lampR.emissiveIntensity = 7 * flash;

    this.plumeU.uTime.value = this.shockU.uTime.value = this.bubbleU.uTime.value = s.time;
    this.plumeU.uPower.value = s.speed;
    this.plumeU.uBoost.value = damp(this.plumeU.uBoost.value, s.boost ? 1 : 0, 7, dt);
    m.nozzle.emissive.setRGB(lerp(0.4, 1, this.plumeU.uBoost.value), lerp(0.9, 0.72, this.plumeU.uBoost.value), lerp(1, 0.35, this.plumeU.uBoost.value));
    this.shockU.uHeat.value = clamp(heat * 1.05 + this.plumeU.uBoost.value * 0.2, 0, 1.2);
    this.bubbleU.uAlpha.value = damp(this.bubbleU.uAlpha.value, s.shield ? 1 : 0, 9, dt);
    this.bubbleU.uHit.value = damp(this.bubbleU.uHit.value, 0, 5, dt);

    // Blink while recovering from a hit; the model hides in the cockpit view.
    const on = this.visible && s.show;
    this.model.visible = on && (!s.blink || Math.sin(s.time * 34) > -0.6);
    this.bubble.visible = on && this.bubbleU.uAlpha.value > 0.01;
    for (const p of this.plumes) p.visible = !s.parked;
    this.updateTrails(s.step ?? 0.8, on && !s.parked);
  }

  updateTrails(step, on) {
    this.trails.visible = on;
    const c = Math.cos(this.group.rotation.z), n = Math.sin(this.group.rotation.z);
    this.history.unshift([this.x, this.y, c, n, 0]);
    if (this.history.length > this.trailN * 3) this.history.pop();
    for (let i = 1; i < this.history.length; i++) this.history[i][4] += step;
    // Resample the history at even spacing behind the wing tips.
    const N = this.trailN, L = 7;
    let h = 0;
    for (let i = 0; i < N; i++) {
      const z = (i / (N - 1)) * L;
      while (h < this.history.length - 2 && this.history[h + 1][4] < z) h++;
      const a = this.history[h], b = this.history[Math.min(h + 1, this.history.length - 1)];
      const f = clamp((z - a[4]) / Math.max(b[4] - a[4], 1e-3), 0, 1);
      const x = lerp(a[0], b[0], f), y = lerp(a[1], b[1], f), cc = lerp(a[2], b[2], f), sn = lerp(a[3], b[3], f);
      for (let s = 0; s < 2; s++) {
        const side = s ? 1 : -1, o = (s * N + i) * 6, P = this.trailPos, Q = this.trailNext;
        const wx = side * 1.17, wy = 0.095;
        P[o] = P[o + 3] = x + wx * cc - wy * sn; P[o + 1] = P[o + 4] = y + wx * sn + wy * cc; P[o + 2] = P[o + 5] = 0.72 + z;
        // Each point aims at the next one down the trail; the last keeps going.
        for (let k = 0; k < 6 && i; k++) Q[o - 6 + k] = P[o + k];
        if (i === N - 1) for (let k = 0; k < 6; k++) Q[o + k] = 2 * P[o + k] - P[o - 6 + k];
      }
    }
    this.trails.geometry.attributes.position.needsUpdate = true;
    this.trails.geometry.attributes.aNext.needsUpdate = true;
  }

  setEnvironment(tex, intensity = 1) {
    for (const m of Object.values(this.mats)) { m.envMap = tex; m.envMapIntensity = intensity; m.needsUpdate = true; }
  }

  // World position of an exhaust nozzle.
  nozzle(i, out) { return this.group.localToWorld(out.copy(this.nozzles[i])); }

  hit() { this.bubbleU.uHit.value = 1; }

  reset() {
    this.x = this.y = this.vx = this.vy = 0;
    this.group.rotation.set(0, 0, 0);
    this.history.length = 0;
    this.visible = true;
  }
}
