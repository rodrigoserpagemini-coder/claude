import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial } from 'three';
import { bendGLSL, bendUniform } from '../core/bend.js';
import { TAU } from '../core/math.js';

const C = new Color();
const DYNAMIC = 35048;

// Pooled particles for exhaust, grazes, pickups and the final breach. One draw
// call; a ring buffer recycles the oldest slot, and dead particles cost nothing
// because only the live range is simulated and uploaded.
export class Sparks {
  constructor(scene, capacity = 1600) {
    this.cap = capacity;
    this.head = 0;
    this.amount = 1;
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.c = new Float32Array(capacity * 3);
    this.info = new Float32Array(capacity * 2);       // size, alpha
    this.life = new Float32Array(capacity);
    this.max = new Float32Array(capacity).fill(1);
    this.drag = new Float32Array(capacity);
    this.home = new Uint8Array(capacity);             // 1: drawn toward the ship
    const g = new BufferGeometry();
    this.attrs = [['position', this.p, 3], ['aColor', this.c, 3], ['aInfo', this.info, 2]].map(([n, a, s]) => {
      const at = new BufferAttribute(a, s).setUsage(DYNAMIC);
      g.setAttribute(n, at);
      return at;
    });
    this.uniforms = { uBend: bendUniform, uScale: { value: 1 } };
    this.points = new Points(g, new ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        attribute vec3 aColor; attribute vec2 aInfo; uniform float uScale;
        varying vec3 vC;
        void main() {
          vec4 mv = viewMatrix * vec4(applyBend(position), 1.0);
          // Fade beside the lens so nothing ever blots out the view.
          vC = aColor * aInfo.y * smoothstep(1.2, 4.0, -mv.z);
          gl_PointSize = clamp(aInfo.x * uScale / max(-mv.z, 0.2), 1.5, 48.0);
          gl_Position = aInfo.y <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vC;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = dot(d, d);
          gl_FragColor = vec4(vC * max(exp(-r * 22.0) - 0.004, 0.0), 1.0);
        }
      `,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 1045;
    scene.add(this.points);
    this.live = 0;
  }

  emit(x, y, z, vx, vy, vz, color, life, size, drag = 1.5, gain = 1, home = 0) {
    const i = this.head, j = i * 3;
    this.head = (i + 1) % this.cap;
    this.p[j] = x; this.p[j + 1] = y; this.p[j + 2] = z;
    this.v[j] = vx; this.v[j + 1] = vy; this.v[j + 2] = vz;
    C.set(color);
    this.c[j] = C.r * gain; this.c[j + 1] = C.g * gain; this.c[j + 2] = C.b * gain;
    this.life[i] = this.max[i] = life;
    this.info[i * 2] = size; this.info[i * 2 + 1] = 1;
    this.drag[i] = drag; this.home[i] = home;
    this.live = Math.max(this.live, life);
  }

  burst(x, y, z, count, { color = '#ffb347', speed = 8, life = 0.9, size = 26, flat = 1, drag = 2.2, gain = 2, dir = null, home = 0 } = {}) {
    const n = Math.ceil(count * this.amount);
    for (let k = 0; k < n; k++) {
      const u = Math.random() * 2 - 1, t = Math.random() * TAU, s = Math.sqrt(1 - u * u);
      const v = speed * (0.3 + Math.random() * 0.7);
      let vx = Math.cos(t) * s * v, vy = Math.sin(t) * s * v;
      const vz = u * v * flat;
      if (dir) { vx = vx * 0.45 + dir[0] * v; vy = vy * 0.45 + dir[1] * v; }
      this.emit(x, y, z, vx, vy, vz, color, life * (0.45 + Math.random() * 0.55), size * (0.4 + Math.random()), drag, gain * (0.5 + Math.random()), home);
    }
  }

  update(dt, flow, ship) {
    if (this.live <= 0) return;
    this.live -= dt;
    const { p, v, life, max, info } = this;
    for (let i = 0; i < this.cap; i++) {
      if (life[i] <= 0) { info[i * 2 + 1] = 0; continue; }
      life[i] -= dt;
      const j = i * 3, k = Math.exp(-this.drag[i] * dt);
      v[j] *= k; v[j + 1] *= k; v[j + 2] *= k;
      if (this.home[i]) {
        // Collected light curls into the ship.
        const a = 1 - Math.exp(-9 * (1 - life[i] / max[i]) * dt * 1.6);
        p[j] += v[j] * dt + (ship.x - p[j]) * a; p[j + 1] += v[j + 1] * dt + (ship.y - p[j + 1]) * a; p[j + 2] += v[j + 2] * dt + (0.1 - p[j + 2]) * a;
      } else {
        p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += (v[j + 2] + flow) * dt;
      }
      const t = Math.max(life[i], 0) / max[i];
      info[i * 2 + 1] = t * t;
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }

  clear() { this.life.fill(0); this.info.fill(0); this.live = 0.1; }
}
