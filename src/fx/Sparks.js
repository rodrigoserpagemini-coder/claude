import { BufferAttribute, Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';
import { LIGHT } from '../render/blend.js';
import { bendGLSL, bendUniform } from '../core/bend.js';
import { TAU } from '../core/math.js';

const C = new Color();
const DYNAMIC = 35048;
const TRAIL = 0.07;        // seconds of travel each spark draws behind itself

// Pooled particles for exhaust, grazes, pickups and the final breach. Each one
// is a streak along its own motion: still sparks read as points, fast ones as
// lines. A ring buffer recycles the oldest slot, and only live particles are
// packed and uploaded.
export class Sparks {
  constructor(scene, capacity = 1600) {
    this.cap = capacity;
    this.head = 0;
    this.amount = 1;
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.c = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.max = new Float32Array(capacity).fill(1);
    this.drag = new Float32Array(capacity);
    this.home = new Uint8Array(capacity);             // 1: drawn toward the ship

    const g = this.geometry = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = 0;
    this.out = {};
    for (const [name, size] of [['aPos', 3], ['aStep', 3], ['aColor', 3], ['aSize', 1]]) {
      const at = new InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(DYNAMIC);
      g.setAttribute(name, at);
      this.out[name] = at;
    }

    this.uniforms = { uBend: bendUniform, uScale: { value: 1 }, uPxWorld: { value: 0.001 } };
    this.mesh = new Mesh(g, new ShaderMaterial({
      uniforms: this.uniforms, ...LIGHT,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        attribute vec3 aPos, aStep, aColor; attribute float aSize;
        uniform float uScale, uPxWorld;
        varying vec3 vC; varying vec2 vQ; varying float vL;
        void main() {
          vec3 head = (viewMatrix * vec4(applyBend(aPos), 1.0)).xyz;
          vec3 tail = (viewMatrix * vec4(applyBend(aPos - aStep), 1.0)).xyz;
          float z = max(-head.z, 0.2);
          // Everything below happens on the image plane at distance 1.
          float r = clamp(aSize * uScale / z, 3.0, 30.0) * 0.32 * uPxWorld;
          vec2 h = head.xy / z, d = h - tail.xy / max(-tail.z, 0.2);
          float len = length(d);
          vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
          len = min(len, r * 40.0);
          float along = position.x > 0.0 ? r : -(len + r);
          vec2 at = h + dir * along + vec2(-dir.y, dir.x) * position.y * r;
          vQ = vec2(along, position.y * r) / r;
          vL = len / r;
          // Fade beside the lens so nothing ever blots out the view; long streaks
          // spread the same light over more pixels.
          vC = aColor * smoothstep(1.2, 4.0, -head.z) / (1.0 + vL * 0.04);
          gl_Position = projectionMatrix * vec4(at * z, -z, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying vec2 vQ; varying float vL;
        void main() {
          float back = clamp(-vQ.x, 0.0, vL), f = back / max(vL, 1e-3);
          vec2 q = vec2(vQ.x + back, vQ.y) / (1.0 - 0.6 * f);
          float g = max(exp(-dot(q, q) * 5.5) - 0.004, 0.0) * (1.0 - f);
          gl_FragColor = vec4(vC * g, 1.0);
        }
      `,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1045;
    scene.add(this.mesh);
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
    this.size[i] = size;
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
    if (dt <= 0) return;             // paused: the last frame stays as it was
    const g = this.geometry;
    if (this.live <= 0) { g.instanceCount = 0; return; }
    this.live -= dt;
    const { p, v, c, life, max } = this, { aPos, aStep, aColor, aSize } = this.out, k0 = TRAIL / dt;
    let n = 0;
    for (let i = 0; i < this.cap; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) continue;
      const j = i * 3, k = Math.exp(-this.drag[i] * dt), t = life[i] / max[i];
      v[j] *= k; v[j + 1] *= k; v[j + 2] *= k;
      let dx = v[j] * dt, dy = v[j + 1] * dt, dz = v[j + 2] * dt;
      if (this.home[i]) {
        // Collected light curls into the ship.
        const a = 1 - Math.exp(-9 * (1 - t) * dt * 1.6);
        dx += (ship.x - p[j]) * a; dy += (ship.y - p[j + 1]) * a; dz += (0.1 - p[j + 2]) * a;
      } else {
        dz += flow * dt;
      }
      p[j] += dx; p[j + 1] += dy; p[j + 2] += dz;
      const o = n++ * 3, a = t * t;
      aPos.array[o] = p[j]; aPos.array[o + 1] = p[j + 1]; aPos.array[o + 2] = p[j + 2];
      aStep.array[o] = dx * k0; aStep.array[o + 1] = dy * k0; aStep.array[o + 2] = dz * k0;
      aColor.array[o] = c[j] * a; aColor.array[o + 1] = c[j + 1] * a; aColor.array[o + 2] = c[j + 2] * a;
      aSize.array[n - 1] = this.size[i];
    }
    g.instanceCount = n;
    for (const at of Object.values(this.out)) { at.clearUpdateRanges(); at.addUpdateRange(0, n * at.itemSize); at.needsUpdate = true; }
  }

  clear() { this.life.fill(0); this.live = 0; this.geometry.instanceCount = 0; }
}
