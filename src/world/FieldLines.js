import {
  BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector2,
} from 'three';
import { LIGHT } from '../render/blend.js';
import { WORLD } from '../config.js';
import { bendGLSL, bendUniform } from '../core/bend.js';
import { TAU, damp } from '../core/math.js';
import { ribbonEdgeGLSL, ribbonGLSL } from '../render/glsl.js';

// A strip of `segments` quads along x ∈ [0, 1] with y = ±1 marking its sides.
export function ribbonStrip(segments) {
  const pos = new Float32Array((segments + 1) * 2 * 3);
  const idx = [];
  for (let i = 0; i <= segments; i++) {
    pos.set([i / segments, -1, 0, i / segments, 1, 0], i * 6);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

// World-locked patterns repeat every PERIOD units, so the shader never sees the
// large travel values that would make 32-bit floats jitter.
export const PERIOD = 720;

// How the tube's field lines behave in each region:
//   twist: radians per unit, wave: undulation, kink: switchback amplitude
const SHAPES = [
  { twist: 0.0, wave: 0.5, kink: 1.0 },
  { twist: 0.011, wave: 0.9, kink: 0.35 },
  { twist: -0.008, wave: 1.3, kink: 0.1 },
  { twist: 0.02, wave: 1.7, kink: 0.55 },
  { twist: 0.004, wave: 1.0, kink: 0.0 },
];

// The magnetic flux tube the ship flies inside: thin luminous field lines that
// bound the corridor, show its curves far ahead and carry pulses of plasma for
// a sense of speed, while leaving the view between them completely clear.
export class FieldLines {
  constructor(scene, shared, count = 54) {
    this.max = count;
    const geo = ribbonStrip(150);
    const line = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const outer = i % 3 === 2;
      line.set([
        (i / count) * TAU + (Math.random() - 0.5) * 0.09,
        outer ? 8.5 + Math.random() * 5 : WORLD.tubeRadius + 0.35 + Math.random() * 0.8,
        Math.random(),
        outer ? 0.02 : 0.028 + Math.random() * 0.02,
      ], i * 4);
    }
    // Interleave so trimming the instance count thins the tube evenly.
    const order = [...Array(count).keys()].sort((a, b) => ((a * 7) % count) - ((b * 7) % count));
    const mixed = new Float32Array(count * 4);
    order.forEach((src, dst) => mixed.set(line.subarray(src * 4, src * 4 + 4), dst * 4));
    geo.setAttribute('iLine', new InstancedBufferAttribute(mixed, 4));
    geo.instanceCount = count;

    this.uniforms = {
      ...shared, uBend: bendUniform,
      uTravel: { value: 0 }, uTime: { value: 0 }, uTwistA: { value: 0 }, uTwistR: { value: 0 },
      uWave: { value: 0.5 }, uKink: { value: 1 }, uGain: { value: 1 }, uSurge: { value: 0 }, uStorm: { value: 0 }, uNear: { value: new Vector2(2, 15) },
      uA: { value: null }, uB: { value: null },
    };
    const mat = new ShaderMaterial({
      uniforms: this.uniforms, ...LIGHT, side: DoubleSide,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        ${ribbonGLSL}
        attribute vec4 iLine;
        uniform float uTravel, uTime, uTwistA, uTwistR, uWave, uKink, uStorm; uniform vec2 uNear;
        varying vec3 vInfo;   // brightness, across, tint
        const float W = 6.28318530718 / ${PERIOD.toFixed(1)};
        vec3 at(float z) {
          float s = uTravel - z;
          float sd = iLine.z * 6.2831853;
          float wob = sin(s * W * 5.0 + sd) * 0.6 + sin(s * W * 13.0 + sd * 3.0) * 0.3 + sin(s * W * 31.0 + sd * 7.0) * 0.1;
          float th = iLine.x + uTwistA - uTwistR * z + wob * 0.09 * uWave;
          float R = iLine.y * (1.0 + 0.05 * wob * uWave);
          // Switchback: the line doubles over in an S that rides along with it.
          float k = (fract(s / 180.0 + iLine.z) - 0.5) * 180.0;
          float sw = sin(k * 0.3) * exp(-k * k / 180.0) * uKink;
          R += max(sw, -0.35) * 1.5;
          th += sw * 0.16;
          R += uStorm * 0.5 * sin(s * W * 40.0 - uTime * 14.0 + sd);
          return applyBend(vec3(cos(th) * R, sin(th) * R, z));
        }
        void main() {
          float t = position.x;
          float z = 11.0 - 330.0 * pow(t, 1.7);
          vec3 p = at(z), q = at(z - 0.6 - 3.0 * t);
          float dim;
          gl_Position = ribbonPoint(p, q, position.y, iLine.w, dim);
          float s = uTravel - z;
          float pulse = fract(s / 90.0 + iLine.z * 5.0 + uTime * 0.55);
          pulse = pow(pulse, 14.0) * 5.0 + pow(fract(s / 45.0 - iLine.z * 3.0 + uTime * 0.2), 5.0) * 0.8;
          float dist = length(p - cameraPosition);
          float fade = smoothstep(uNear.x, uNear.y, dist) * (1.0 - smoothstep(0.72, 1.0, t));
          vInfo = vec3((0.34 + pulse * 0.6) * dim * fade, position.y, fract(iLine.z * 7.3));
        }
      `,
      fragmentShader: /* glsl */ `
        ${ribbonEdgeGLSL}
        uniform vec3 uA, uB; uniform float uGain, uSurge;
        varying vec3 vInfo;
        void main() {
          float e = ribbonEdge(vInfo.y);
          vec3 c = mix(uA, uB, vInfo.z * 0.6 + 0.4 * e * e);
          gl_FragColor = vec4(c * vInfo.x * e * e * uGain * (1.0 + uSurge * 1.2), 1.0);
        }
      `,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1010;
    scene.add(this.mesh);
    this.twist = SHAPES[0].twist;
  }

  setDensity(f) { this.mesh.geometry.instanceCount = Math.max(18, Math.round(this.max * f)); }

  update(dt, time, travel, step, atmos, surge, storm, quiet) {
    const u = this.uniforms;
    const shape = SHAPES[atmos.zone];
    this.twist = damp(this.twist, shape.twist, 0.9, dt);
    u.uTwistA.value = (u.uTwistA.value + this.twist * step) % TAU;
    u.uTwistR.value = this.twist;
    u.uWave.value = damp(u.uWave.value, shape.wave, 0.9, dt);
    u.uKink.value = damp(u.uKink.value, shape.kink, 0.9, dt);
    u.uTravel.value = travel % PERIOD;
    u.uTime.value = time;
    u.uGain.value = atmos.lineGain * (1 - 0.5 * quiet);
    u.uNear.value.set(2 + 10 * quiet, 15 + 22 * quiet);
    u.uA.value = atmos.lineA; u.uB.value = atmos.lineB;
    u.uSurge.value = surge;
    u.uStorm.value = storm;
  }
}
