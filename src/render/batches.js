import {
  BufferAttribute, DoubleSide, DynamicDrawUsage, FrontSide, IcosahedronGeometry, InstancedBufferGeometry,
  InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, ShaderMaterial,
} from 'three';
import { bendGLSL, bendUniform } from '../core/bend.js';
import { SMOKE } from './blend.js';
import { rampGLSL, ribbonGLSL, simplexGLSL } from './glsl.js';

// Immediate-mode instancing: gameplay code pushes shapes every frame between
// begin() and end(), and each batch turns them into a single draw call. A full
// screen of hazards costs five draw calls and a few kilobytes of upload.
class Batch {
  constructor(geometry, layout, capacity, material, renderOrder) {
    this.capacity = capacity;
    this.stride = Object.values(layout).reduce((a, b) => a + b, 0);
    this.data = new Float32Array(capacity * this.stride);
    this.buffer = new InstancedInterleavedBuffer(this.data, this.stride);
    this.buffer.setUsage(DynamicDrawUsage);
    let offset = 0;
    for (const [name, size] of Object.entries(layout)) {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, size, offset));
      offset += size;
    }
    this.geometry = geometry;
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.n = 0;
  }

  begin() { this.n = 0; }

  // Returns the write offset of a fresh instance, or -1 when full.
  slot() { return this.n < this.capacity ? this.n++ * this.stride : -1; }

  end() {
    this.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.n * this.stride);
    this.buffer.needsUpdate = true;
  }
}

// Shared curve evaluation. Three kinds of centre line cover every hazard:
//   0 arc   iA = radius, phi, sweep, –      (centred on iE.xy, in the z plane)
//   1 line  iA = ax, ay, bx, by             (in the z plane)
//   2 lane  iA = x, y, zNear, zFar          (parallel to the flight path)
const curveGLSL = /* glsl */ `
void curve(vec4 a, vec4 b, vec2 c, float t, out vec3 p, out vec3 n, out vec3 k, out float len) {
  if (b.y < 0.5) {
    float ang = a.y + a.z * t;
    n = vec3(cos(ang), sin(ang), 0.0);
    p = vec3(c + n.xy * a.x, b.x);
    k = vec3(0.0, 0.0, 1.0);
    len = a.x * a.z;
  } else if (b.y < 1.5) {
    vec2 d = a.zw - a.xy;
    len = length(d);
    d /= max(len, 1e-4);
    n = vec3(-d.y, d.x, 0.0);
    p = vec3(mix(a.xy, a.zw, t), b.x);
    k = vec3(0.0, 0.0, 1.0);
  } else {
    p = vec3(a.xy, mix(a.z, a.w, t));
    n = vec3(1.0, 0.0, 0.0);
    k = vec3(0.0, 1.0, 0.0);
    len = abs(a.w - a.z);
  }
}
`;

const STRAND_LAYOUT = { iA: 4, iB: 4, iC: 4, iD: 4, iE: 4 };

// Solid glowing tubes: the threads that make up arcs, filaments, rotors, jets
// and rings.
export class StrandBatch extends Batch {
  constructor(shared, noise, look, capacity = 420) {
    // Coiled threads need about a dozen rings per turn to read as curves. Slow
    // machines draw the same tube through every other ring.
    const S = 96, K = 6;
    const g = new InstancedBufferGeometry();
    const pos = new Float32Array((S + 1) * K * 3), fine = [], coarse = [];
    const wall = (list, i, step) => {
      for (let j = 0; j < K; j++) {
        const a = i * K + j, b = i * K + ((j + 1) % K), c = a + K * step, d = b + K * step;
        list.push(a, c, b, b, c, d);
      }
    };
    for (let i = 0; i <= S; i++) {
      for (let j = 0; j < K; j++) pos.set([i / S, (j / K) * Math.PI * 2, 0], (i * K + j) * 3);
      if (i < S) wall(fine, i, 1);
      if (i < S && i % 2 === 0) wall(coarse, i, 2);
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(fine);
    const index = { fine: g.index, coarse: new BufferAttribute(new Uint16Array(coarse), 1) };
    const uniforms = { ...shared, uBend: bendUniform, uTime: { value: 0 }, tNoise: { value: noise }, uHue: look.uHue, uAccent: look.uAccent };
    super(g, STRAND_LAYOUT, capacity, new ShaderMaterial({
      uniforms, side: DoubleSide,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        ${curveGLSL}
        attribute vec4 iA, iB, iC, iD, iE;   // see push()
        uniform float uTime, uHue, uPxWorld;
        varying vec3 vN, vV; varying vec4 vS, vTint;
        void main() {
          float t = position.x, ang = position.y;
          vec3 p, n, k; float len;
          curve(iA, iB, iE.xy, t, p, n, k, len);
          float h = iC.y + iC.z * t * 6.2831853 + uTime * iB.w;
          // Full circles wobble in whole waves, and carry a whole number of
          // noise tiles (one every 1 / 0.07 units), so their ends always meet.
          bool closed = iB.y < 0.5 && abs(iA.z) > 6.28;
          float wob = sin((closed ? t * 18.849556 : t * len * 1.1) + uTime * 2.3 + iB.z * 40.0) * 0.05;
          p += (cos(h) * n + sin(h) * k) * iC.x + n * wob;
          // root 1 grows from its base (jets); root 2 also thins at both ends.
          float taper = iE.w < 0.5 ? 1.0 : iE.w < 1.5 ? smoothstep(0.0, 0.5, t) : smoothstep(0.0, 0.2, t) * smoothstep(1.0, 0.8, t);
          // The tubes are solid: one that is fading out thins away instead of
          // turning into a dark wire.
          float lit = smoothstep(0.0, 0.9, iD.y);
          float r = iC.w * mix(iD.z, iD.w, t) * (iE.w > 1.5 ? 0.3 + 0.7 * taper : taper) * lit;
          float cold = iE.w > 1.5 ? 1.0 - taper : 0.0;           // thin ends glow like embers
          // Beams along the flight path slim down beside the camera.
          if (iB.y > 1.5) r *= smoothstep(-2.0, 16.0, length(p - cameraPosition));
          // A tube thinner than a pixel would break up into dots. Far ones are
          // held at that width; tapering ends are cut to a clean point instead.
          float px = uPxWorld * length(p - cameraPosition);
          r = taper * lit < 0.99 && r < 0.45 * px ? 0.0 : max(r, 0.85 * px);
          vec3 nn = cos(ang) * n + sin(ang) * k;
          // Two pixels are too few to show a round section: its bright middle and
          // dark sides would alternate into dashes. Far tubes are shaded flat.
          float thin = 1.0 - smoothstep(0.9, 3.0, r / px);
          p = applyBend(p + nn * r);
          vN = nn; vV = cameraPosition - p;
          // Plasma sweeping past the lens cools to ember red instead of
          // blowing the picture out to white.
          float near = smoothstep(1.0, 12.0, length(vV));
          float run = closed ? t * max(floor(len * 0.07 + 0.5), 1.0) / 0.07 : t * len;
          vS = vec4(run, iB.z, iD.x + uHue * 0.5 - 0.34 * (1.0 - near) - 0.4 * cold, max(iD.y, 0.7) * (0.4 + 0.6 * near) * (1.0 - 0.9 * cold));
          vTint = vec4(iE.z, cos(ang), sin(ang), 1.0 - smoothstep(6.0, 45.0, length(vV)) - thin);   // 1 close … -1 thin
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${rampGLSL}
        uniform sampler2D tNoise; uniform float uTime; uniform vec3 uAccent;
        varying vec3 vN, vV; varying vec4 vS, vTint;
        void main() {
          float close = max(vTint.w, 0.0);
          float facing = mix(abs(dot(normalize(vN), normalize(vV))), 0.66, max(-vTint.w, 0.0));
          float flow = texture2D(tNoise, vec2(vS.x * 0.07 - uTime * 0.45, vS.y)).g;
          // Up close the surface resolves into fibres streaming along the tube.
          float fibre = texture2D(tNoise, vec2(vS.x * 0.14 - uTime * 0.8 + vTint.z * 0.05, vTint.y * 0.13 + vS.y * 3.0)).g - 0.45;
          float t = vS.z + 0.24 * facing + 0.34 * (flow - 0.45) + 0.6 * fibre * close;
          vec3 c = plasmaRamp(t);
          // tint > 0 swaps the plasma ramp: 1 mint, 2 blue, 3 the region's accent.
          if (vTint.x > 0.5) {
            vec3 cool = vTint.x < 1.5 ? vec3(0.10, 0.95, 0.52) : vTint.x < 2.5 ? vec3(0.16, 0.62, 1.0) : uAccent;
            c = mix(cool * 0.7, mix(cool, vec3(1.0), 0.7), smoothstep(0.55, 1.25, facing * 0.7 + flow * 0.6));
          }
          gl_FragColor = vec4(c * vS.w * (0.35 + 0.95 * facing * facing + 0.5 * flow + fibre * close), 1.0);
        }
      `,
    }), 0);
    this.uniforms = uniforms;
    this.index = index;
  }

  setDetail(fine) { this.geometry.setIndex(fine ? this.index.fine : this.index.coarse); }

  // shape: [a0, a1, a2, a3], type 0 arc | 1 line | 2 lane
  push(type, a0, a1, a2, a3, z, { seed = 0, spin = 0, helix = 0, phase = 0, turns = 0, r = 0.1, hue = 0.5, gain = 1, r0 = 1, r1 = 1, cx = 0, cy = 0, tint = 0, root = 0 } = {}) {
    const o = this.slot();
    if (o < 0) return;
    const d = this.data;
    d[o] = a0; d[o + 1] = a1; d[o + 2] = a2; d[o + 3] = a3;
    d[o + 4] = z; d[o + 5] = type; d[o + 6] = seed; d[o + 7] = spin;
    d[o + 8] = helix; d[o + 9] = phase; d[o + 10] = turns; d[o + 11] = r;
    d[o + 12] = hue; d[o + 13] = gain; d[o + 14] = r0; d[o + 15] = r1;
    d[o + 16] = cx; d[o + 17] = cy; d[o + 18] = tint; d[o + 19] = root;
  }
}

// Soft light around the threads. Premultiplied blending lets one ribbon both
// darken what lies behind it and add its own glow, so hazards stand out against
// a dark sky and against the blazing surface alike.
export class GlowBatch extends Batch {
  constructor(shared, look, capacity = 160) {
    const S = 48;
    const g = new InstancedBufferGeometry();
    const pos = new Float32Array((S + 1) * 2 * 3), idx = [];
    for (let i = 0; i <= S; i++) {
      pos.set([i / S, -1, 0, i / S, 1, 0], i * 6);
      if (i < S) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    const uniforms = { ...shared, uBend: bendUniform, uTime: { value: 0 }, uHue: look.uHue, uAccent: look.uAccent };
    super(g, STRAND_LAYOUT, capacity, new ShaderMaterial({
      uniforms, side: DoubleSide, ...SMOKE,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        ${ribbonGLSL}
        ${curveGLSL}
        attribute vec4 iA, iB, iC, iD, iE;
        uniform float uTime, uHue;
        varying vec4 vS; varying vec2 vT;
        float ramp(float edge, float x) { return edge > 0.0 ? smoothstep(0.0, edge, x) : 1.0; }
        vec3 lane(float t) {
          vec3 p, n, k; float len;
          curve(iA, iB, iE.xy, t, p, n, k, len);
          float h = iC.y + iC.z * t * 6.2831853 + uTime * iE.w;
          return applyBend(p + (cos(h) * n + sin(h) * k) * iC.x * (1.0 - iB.z * (1.0 - t)));
        }
        void main() {
          vec3 p, n, k; float len, dim = 1.0, ends;
          float t = position.x;
          if (iB.y > 1.5) {
            p = lane(t);
            gl_Position = ribbonPoint(p, lane(t + 0.008), position.y, iC.w, dim);
            // Lanes fade into the distance and beside the camera.
            ends = dim * smoothstep(iD.z, iD.z + 20.0, length(p - cameraPosition)) * (1.0 - smoothstep(0.75, 1.0, t));
          } else {
            curve(iA, iB, iE.xy, t, p, n, k, len);
            float dist = length(p - cameraPosition);
            float w = max(iC.w, 2.0 * uMinPx * uPxWorld * dist);
            gl_Position = projectionMatrix * viewMatrix * vec4(applyBend(p + n * position.y * w), 1.0);
            ends = iC.w / w * ramp(iD.z, t) * ramp(iD.w, 1.0 - t) * (0.3 + 0.7 * smoothstep(1.0, 12.0, dist));
          }
          vS = vec4(position.y, iD.x + uHue, iD.y * ends, iB.w * ends);
          vT = vec2(iE.z, t);
        }
      `,
      fragmentShader: /* glsl */ `
        ${rampGLSL}
        uniform vec3 uAccent;
        varying vec4 vS; varying vec2 vT;
        void main() {
          float x2 = vS.x * vS.x;
          float soft = max(exp(-x2 * 4.2) - 0.015, 0.0);
          float tight = exp(-x2 * 26.0);
          vec3 c = plasmaRamp(vS.y);
          if (vT.x > 0.5) c = vT.x < 1.5 ? vec3(0.08, 0.85, 0.45) : vT.x < 2.5 ? vec3(0.1, 0.5, 1.0) : uAccent;
          gl_FragColor = vec4(c * (soft * 0.55 + tight * 0.75) * vS.z, min(soft * vS.w, 1.0));
        }
      `,
    }), 1020);
    this.uniforms = uniforms;
  }

  // Lanes may coil (helix, phase, turns, spin); `funnel` narrows the coil
  // toward the near end and e0 is the distance at which they start to show.
  push(type, a0, a1, a2, a3, z, { width = 1, hue = 0.45, gain = 1, dark = 0.5, e0 = 0.02, e1 = 0.02, cx = 0, cy = 0, tint = 0, helix = 0, phase = 0, turns = 0, spin = 0, funnel = 0 } = {}) {
    const o = this.slot();
    if (o < 0) return;
    const d = this.data;
    d[o] = a0; d[o + 1] = a1; d[o + 2] = a2; d[o + 3] = a3;
    d[o + 4] = z; d[o + 5] = type; d[o + 6] = funnel; d[o + 7] = dark;
    d[o + 8] = helix; d[o + 9] = phase; d[o + 10] = turns; d[o + 11] = width;
    d[o + 12] = hue; d[o + 13] = gain; d[o + 14] = e0; d[o + 15] = e1;
    d[o + 16] = cx; d[o + 17] = cy; d[o + 18] = tint; d[o + 19] = spin;
  }
}

// Plasmoids: churning balls of plasma, veined like tiny suns.
export class BlobBatch extends Batch {
  constructor(shared, noise, capacity = 64) {
    const ico = new IcosahedronGeometry(1, 6);
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', ico.getAttribute('position'));
    const uniforms = { ...shared, uBend: bendUniform, uTime: { value: 0 }, tNoise: { value: noise } };
    super(g, { iPos: 4, iLook: 4 }, capacity, new ShaderMaterial({
      uniforms, side: FrontSide,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        ${simplexGLSL}
        attribute vec4 iPos;    // x, y, z, radius
        attribute vec4 iLook;   // seed, hue, gain, roughness
        uniform float uTime, uPxWorld;
        varying vec3 vP, vV, vN; varying vec4 vL; varying float vDetail;
        void main() {
          vec3 s = normalize(position);
          float a = uTime * (0.5 + 0.4 * fract(iLook.x * 7.0)) * (fract(iLook.x * 3.0) < 0.5 ? 1.0 : -1.0) + iLook.x * 20.0;
          float ca = cos(a), sa = sin(a);
          vec3 o = vec3(s.x * ca - s.z * sa, s.y, s.x * sa + s.z * ca);
          float n = snoise(o * 1.7 + vec3(iLook.x * 31.0, uTime * 0.7, 0.0));
          float m = snoise(o * 4.1 - vec3(0.0, uTime * 1.1, iLook.x * 17.0));
          float bump = n * 0.75 + m * 0.3;
          vec3 p = iPos.xyz + s * iPos.w * (1.0 + bump * iLook.w);
          p = applyBend(p);
          vP = o; vN = s; vV = cameraPosition - p;
          vL = vec4(bump, iLook.y, iLook.z, iLook.x);
          // Veins only show once the ball is big enough on screen to hold them.
          vDetail = smoothstep(7.0, 30.0, iPos.w / (uPxWorld * length(vV)));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${rampGLSL}
        uniform sampler2D tNoise; uniform float uTime;
        varying vec3 vP, vV, vN; varying vec4 vL; varying float vDetail;
        void main() {
          vec3 w = vP * vP;
          vec2 drift = vec2(uTime * 0.05, vL.w);
          float v = texture2D(tNoise, vP.yz * 0.33 + drift).g * w.x
                  + texture2D(tNoise, vP.zx * 0.33 + drift).g * w.y
                  + texture2D(tNoise, vP.xy * 0.33 + drift).g * w.z;
          float facing = max(dot(normalize(vN), normalize(vV)), 0.0);
          float hot = mix(0.74, smoothstep(0.3, 0.95, v + vL.x * 0.28), vDetail);
          vec3 c = plasmaRamp(vL.y - 0.2 + 0.62 * hot) * (0.3 + 1.9 * hot * hot);
          c += plasmaRamp(vL.y + 0.1) * pow(1.0 - facing, 2.5) * 1.4;
          gl_FragColor = vec4(c * vL.z, 1.0);
        }
      `,
    }), 0);
    this.uniforms = uniforms;
  }

  push(x, y, z, r, seed = 0, hue = 0.5, gain = 1, rough = 0.3) {
    const o = this.slot();
    if (o < 0) return;
    this.data.set([x, y, z, r, seed, hue, gain, rough], o);
  }
}

// Camera-facing sprites: halos, orbs, sparkles, target rings.
//   kind 0 soft glow · 1 orb (bright core + halo) · 2 thin ring · 3 four-point star
export class SpriteBatch extends Batch {
  constructor(capacity = 300) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const uniforms = { uBend: bendUniform };
    super(g, { iPos: 4, iCol: 4, iKind: 2 }, capacity, new ShaderMaterial({
      uniforms, ...SMOKE,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        attribute vec4 iPos, iCol; attribute vec2 iKind;   // kind, angle
        varying vec2 vP; varying vec4 vC; varying float vK;
        void main() {
          vec4 mv = viewMatrix * vec4(applyBend(iPos.xyz), 1.0);
          float c = cos(iKind.y), s = sin(iKind.y);
          mv.xy += mat2(c, s, -s, c) * position.xy * iPos.w;
          vP = position.xy; vC = iCol; vK = iKind.x;
          vC.rgb *= smoothstep(0.6, 3.0, -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vP; varying vec4 vC; varying float vK;
        void main() {
          float r = length(vP), a = 0.0;
          vec3 c = vC.rgb;
          if (vK < 0.5) a = max(exp(-r * r * 4.0) - 0.018, 0.0);
          else if (vK < 1.5) {
            float core = smoothstep(0.24, 0.12, r);
            a = max(exp(-r * r * 6.0) - 0.0025, 0.0) * 0.5 + core * 1.6;
            c = mix(c, vec3(1.0), core * 0.55);
          } else if (vK < 2.5) a = smoothstep(0.09, 0.0, abs(r - 0.86));
          else a = max(exp(-abs(vP.x * vP.y) * 90.0) * (1.0 - r), 0.0);
          a *= smoothstep(1.0, 0.9, r);
          gl_FragColor = vec4(c * a, min(a * vC.a, 1.0));
        }
      `,
    }), 1030);
    this.uniforms = uniforms;
  }

  // dark: how much the sprite dims what is behind it.
  push(kind, x, y, z, size, r, g, b, dark = 0, angle = 0) {
    const o = this.slot();
    if (o < 0) return;
    this.data.set([x, y, z, size, r, g, b, dark, kind, angle], o);
  }
}

// Plasma curtains: a wall across the corridor with one clean opening.
export class CurtainBatch extends Batch {
  constructor(noise, capacity = 10) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const uniforms = { uBend: bendUniform, uTime: { value: 0 }, tNoise: { value: noise } };
    super(g, { iHole: 4, iPlace: 4 }, capacity, new ShaderMaterial({
      uniforms, side: DoubleSide, ...SMOKE,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        attribute vec4 iHole;    // x, y, radius, seed
        attribute vec4 iPlace;   // z, fade, –, –
        varying vec2 vP; varying vec4 vH; varying float vF;
        void main() {
          vP = position.xy * 9.0; vH = iHole; vF = iPlace.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(applyBend(vec3(vP, iPlace.x)), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${rampGLSL}
        uniform sampler2D tNoise; uniform float uTime;
        varying vec2 vP; varying vec4 vH; varying float vF;
        void main() {
          vec2 e = vP - vH.xy;
          float r = length(e), d = r - vH.z;
          float a = atan(e.y, e.x) / 6.2831853;
          // Fire combed outward from the opening's rim.
          float n1 = textureLod(tNoise, vec2(a * 5.0, r * 0.055 - uTime * 0.22 + vH.w), 1.0).g;
          float n2 = textureLod(tNoise, vec2(a * 14.0 + n1 * 0.1, r * 0.09 - uTime * 0.38), 0.0).a;
          float lick = d + (n1 - 0.5) * 0.28;
          float body = smoothstep(0.0, 0.4, lick) * (1.0 - smoothstep(5.9, 8.8, length(vP)));
          float fire = clamp(n1 * 0.75 + n2 * 0.45, 0.0, 1.0);
          float rim = exp(-d * d * 26.0) + 0.45 * exp(-abs(d) * 2.2);
          vec3 c = plasmaRamp(0.1 + 0.62 * fire * exp(-max(d, 0.0) * 0.16)) * (0.16 + 1.15 * fire * fire) * body;
          c += plasmaRamp(0.82) * rim * 1.5 * step(-0.55, d);
          float alpha = body * (0.7 + 0.3 * fire);
          gl_FragColor = vec4(c, alpha) * vF;
        }
      `,
    }), 1015);
    this.uniforms = uniforms;
  }

  push(z, cx, cy, radius, seed, fade) {
    const o = this.slot();
    if (o < 0) return;
    this.data.set([cx, cy, radius, seed, z, fade, 0, 0], o);
  }
}

// Coolant crystals and energy cells: faceted gems lit by their own core.
export class GemBatch extends Batch {
  constructor(geometry, color, capacity = 24) {
    const src = geometry.index ? geometry.toNonIndexed() : geometry;
    src.computeVertexNormals();
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    g.setAttribute('normal', src.getAttribute('normal'));
    const uniforms = { uBend: bendUniform, uTime: { value: 0 }, uColor: { value: color } };
    super(g, { iPos: 4 }, capacity, new ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        attribute vec4 iPos; uniform float uTime;
        varying vec3 vN, vV; varying float vS;
        void main() {
          float a = uTime * 2.1 + iPos.x * 3.0, b = 0.5 + 0.3 * sin(uTime * 1.3 + iPos.y);
          mat3 ry = mat3(cos(a), 0.0, -sin(a), 0.0, 1.0, 0.0, sin(a), 0.0, cos(a));
          mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cos(b), sin(b), 0.0, -sin(b), cos(b));
          vec3 q = applyBend(iPos.xyz + rx * ry * position * iPos.w);
          vN = rx * ry * normal; vV = cameraPosition - q; vS = uTime + iPos.x * 5.0;
          gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec3 vN, vV; varying float vS;
        void main() {
          vec3 n = normalize(vN), v = normalize(vV);
          float f = abs(dot(n, v));
          float glint = pow(max(dot(reflect(-v, n), normalize(vec3(0.3, 0.7, 0.4))), 0.0), 12.0);
          vec3 c = uColor * (0.35 + 0.9 * f * f) + mix(uColor, vec3(1.0), 0.7) * (pow(1.0 - f, 3.0) * 0.9 + glint * 2.2);
          gl_FragColor = vec4(c * (1.15 + 0.15 * sin(vS * 5.0)), 1.0);
        }
      `,
    }), 0);
    this.uniforms = uniforms;
  }

  push(x, y, z, s) {
    const o = this.slot();
    if (o < 0) return;
    this.data[o] = x; this.data[o + 1] = y; this.data[o + 2] = z; this.data[o + 3] = s;
  }
}
