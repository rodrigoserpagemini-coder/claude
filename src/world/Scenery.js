import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferAttribute, Mesh, Points, ShaderMaterial, Vector3,
} from 'three';
import { bendGLSL, bendUniform } from '../core/bend.js';
import { damp, rand } from '../core/math.js';
import { ribbonGLSL } from '../render/glsl.js';
import { ribbonStrip } from './FieldLines.js';

// Scenery outside the corridor. Every piece is one instanced draw call whose
// instances recycle themselves on the GPU: nothing is uploaded per frame.

// Coronal loops: arcades of thin plasma threads arching over the route, with
// coronal rain sliding down their legs. How many show depends on the region.
const ARCADES = [
  { amount: 0.12, scale: 2.1, drop: 8 },
  { amount: 0.4, scale: 1.6, drop: 4 },
  { amount: 1, scale: 1, drop: 0 },
  { amount: 0.9, scale: 0.92, drop: 0 },
  { amount: 0.5, scale: 1.05, drop: 1 },
];

export class Arcades {
  constructor(scene, shared, { arches = 15, strands = 13 } = {}) {
    this.arches = arches; this.strands = strands;
    const n = arches * strands;
    const geo = ribbonStrip(56);
    const a = new Float32Array(n * 4), b = new Float32Array(n * 4);
    for (let i = 0; i < arches; i++) {
      const slot = (i + rand(-0.3, 0.3)) / arches;
      const seed = Math.random();
      for (let j = 0; j < strands; j++) {
        const k = i * strands + j;
        // Threads spread across the arcade's width and thickness.
        const depth = rand(-1, 1), thick = rand(-1, 1) * (0.4 + 0.6 * Math.random());
        a.set([slot, seed, depth, thick], k * 4);
        b.set([Math.random(), rand(0.035, 0.1) * (Math.random() < 0.18 ? 2 : 1), rand(0.35, 1), i / arches], k * 4);
      }
    }
    geo.setAttribute('iArch', new InstancedBufferAttribute(a, 4));
    geo.setAttribute('iThread', new InstancedBufferAttribute(b, 4));
    geo.instanceCount = n;
    this.uniforms = {
      ...shared, uBend: bendUniform, uTravel: { value: 0 }, uTime: { value: 0 },
      uAmount: { value: 0.2 }, uScale: { value: 1.6 }, uDrop: { value: 0 }, uGain: { value: 1 },
      uA: { value: null }, uB: { value: null },
    };
    const SPAN = 340;
    this.wrap = SPAN * 16;
    const mat = new ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        ${ribbonGLSL}
        attribute vec4 iArch;    // slot, seed, along-arcade, thickness
        attribute vec4 iThread;  // seed, width, brightness, rank
        uniform float uTravel, uTime, uAmount, uScale, uDrop;
        varying vec3 vInfo;
        float h1(float n) { return fract(sin(n * 91.7) * 43758.5453); }
        vec3 at(float t, float z0, float id) {
          float side = h1(id + 1.0) < 0.5 ? -1.0 : 1.0;
          float rx = mix(17.0, 34.0, h1(id + 2.0)) * uScale;
          float ry = mix(24.0, 46.0, h1(id + 3.0)) * uScale;
          float yaw = side * mix(0.1, 0.85, h1(id + 4.0));
          float a = 3.14159265 * mix(0.03, 0.97, t);
          float swell = 1.0 + iArch.w * 0.11 * (0.35 + sin(a));   // threads fan out at the apex
          vec2 e = vec2(-cos(a) * rx, sin(a) * ry) * swell;
          float d = iArch.z * 10.0 * uScale + sin(t * 5.0 + iThread.x * 40.0) * 0.5;
          float x = e.x * cos(yaw) + d * sin(yaw) + side * mix(0.0, 12.0, h1(id + 5.0));
          float z = z0 - e.x * sin(yaw) + d * cos(yaw);
          return applyBend(vec3(x, e.y - 17.0 - uDrop, z));
        }
        void main() {
          float run = iArch.x * ${SPAN.toFixed(1)} + uTravel;
          float cycle = floor(run / ${SPAN.toFixed(1)});
          float id = iArch.y * 61.0 + mod(cycle, 16.0) * 7.31;
          float z0 = run - cycle * ${SPAN.toFixed(1)} - ${(SPAN - 34).toFixed(1)};
          float t = position.x;
          vec3 p = at(t, z0, id), q = at(t + 0.012, z0, id);
          float dim;
          gl_Position = ribbonPoint(p, q, position.y, iThread.y, dim);
          float leg = abs(t - 0.5) * 2.0;                     // 0 apex → 1 footpoint
          float rain = pow(fract(leg * 1.6 - uTime * (0.16 + 0.12 * iThread.x) + iThread.x * 9.0), 9.0);
          float feet = smoothstep(1.0, 0.72, leg);
          float far = smoothstep(-300.0, -170.0, z0) * smoothstep(34.0, 6.0, z0);
          float shown = step(iThread.w, uAmount);
          float near = smoothstep(5.0, 16.0, length(p - cameraPosition));
          vInfo = vec3((0.32 + 1.9 * rain) * iThread.z * dim * feet * far * near * shown, position.y, 0.35 + 0.65 * rain);
          if (shown < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uA, uB; uniform float uGain;
        varying vec3 vInfo;
        void main() {
          float e = 1.0 - vInfo.y * vInfo.y;
          gl_FragColor = vec4(mix(uA, uB, vInfo.z * e) * vInfo.x * e * uGain, 1.0);
        }
      `,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1005;
    scene.add(this.mesh);
  }

  setDensity(f) { this.mesh.geometry.instanceCount = Math.round(this.arches * this.strands); this.density = f; }

  update(dt, time, travel, atmos) {
    const u = this.uniforms, s = ARCADES[atmos.zone];
    u.uTravel.value = travel % this.wrap;
    u.uTime.value = time;
    u.uAmount.value = damp(u.uAmount.value, s.amount * (this.density ?? 1), 1.2, dt);
    u.uScale.value = damp(u.uScale.value, s.scale, 1, dt);
    u.uDrop.value = damp(u.uDrop.value, s.drop, 1, dt);
    u.uGain.value = atmos.arcadeGain;
    u.uA.value = atmos.arcadeA; u.uB.value = atmos.arcadeB;
  }
}

// The chromosphere's burning prairie: hundreds of jets rooted on the same
// sphere the sky draws, so they turn with the surface and stand on the limb.
export class SpiculeField {
  constructor(scene, shared, count = 1300) {
    this.max = count;
    const geo = ribbonStrip(6);
    const a = new Float32Array(count * 4), b = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      // Latitude crowds toward the track, where the jets pass closest.
      const lat = (Math.random() < 0.5 ? -1 : 1) * Math.random() ** 1.35 * 0.72;
      a.set([lat, Math.random(), rand(0.35, 1) ** 1.6, Math.random()], i * 4);
      b.set([rand(0.45, 1.1), rand(-0.5, 0.5), rand(0.3, 1), rand(-0.4, 0.4)], i * 4);
    }
    geo.setAttribute('iJet', new InstancedBufferAttribute(a, 4));
    geo.setAttribute('iStyle', new InstancedBufferAttribute(b, 4));
    geo.instanceCount = count;
    this.uniforms = {
      ...shared, uTime: { value: 0 }, uGrow: { value: 0 }, uSpin: { value: 0 },
      uSunDir: { value: new Vector3() }, uDist: { value: 2 }, uRadius: { value: 100 }, uTheta: { value: 1 },
      uA: { value: null }, uB: { value: null },
    };
    const mat = new ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      vertexShader: /* glsl */ `
        ${ribbonGLSL}
        attribute vec4 iJet;    // latitude, slot, height, seed
        attribute vec4 iStyle;  // width, lean x, brightness, lean z
        uniform float uTime, uGrow, uSpin, uDist, uRadius;
        uniform vec3 uSunDir;
        varying vec4 vInfo;
        const float SPAN = 1.5;
        void main() {
          float ahead = mod(iJet.y * SPAN - uSpin, SPAN) - 0.34;
          float lon = atan(-uSunDir.y, -uSunDir.z) + ahead;
          float cl = cos(iJet.x);
          vec3 n = vec3(sin(iJet.x), cl * sin(lon), cl * cos(lon));
          float alt = uRadius * (uDist - 1.0);                 // height of the ship over the surface
          float beat = 0.55 + 0.45 * sin(uTime * (0.5 + iJet.w * 0.6) + iJet.w * 80.0);
          float h = alt * 0.42 * iJet.z * uGrow * beat;
          vec3 root = cameraPosition + uSunDir * uDist * uRadius + n * uRadius;
          vec3 lean = vec3(iStyle.y, 0.0, iStyle.w) * h * 0.5;
          float t = position.x;
          float sway = sin(uTime * 0.8 + iJet.w * 40.0 + t * 2.0) * 0.05 * h;
          vec3 p = root + n * h * t + lean * t * t + vec3(sway * t, 0.0, 0.0);
          float t2 = t + 0.06;
          vec3 q = root + n * h * t2 + lean * t2 * t2 + vec3(sway * t2, 0.0, 0.0);
          float dim;
          gl_Position = ribbonPoint(p, q, position.y, h * 0.075 * iStyle.x * (1.0 - t * 0.88), dim);
          // Keep only the visible cap and melt into the limb's glow.
          float facing = dot(n, normalize(cameraPosition - root));
          float edge = smoothstep(-0.03, 0.10, facing) * smoothstep(SPAN - 0.34, SPAN - 0.6, ahead) * smoothstep(-0.34, -0.2, ahead);
          vInfo = vec4(iStyle.z * dim * edge * uGrow, position.y, t, iJet.w);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uA, uB; uniform float uTime;
        varying vec4 vInfo;
        void main() {
          float e = 1.0 - vInfo.y * vInfo.y;
          float body = smoothstep(0.0, 0.18, vInfo.z) * (1.0 - vInfo.z);
          float flow = 0.7 + 0.3 * sin(vInfo.z * 14.0 - uTime * 6.0 + vInfo.w * 30.0);
          vec3 c = mix(uA, uB, e * e * (0.2 + 0.4 * vInfo.z));
          gl_FragColor = vec4(c * e * body * flow * vInfo.x * 0.8, 1.0);
        }
      `,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1004;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setDensity(f) { this.mesh.geometry.instanceCount = Math.round(this.max * f); }

  update(dt, time, spin, sunDir, atmos) {
    const u = this.uniforms;
    u.uGrow.value = damp(u.uGrow.value, atmos.zone === 4 ? 1 : 0, 0.9, dt);
    this.mesh.visible = u.uGrow.value > 0.01;
    u.uTime.value = time;
    u.uSpin.value = spin % 1.5;
    u.uSunDir.value.copy(sunDir);
    u.uDist.value = atmos.distance;
    // Scale the sphere so the ship always rides about 60 units above it.
    u.uRadius.value = 60 / Math.max(atmos.distance - 1, 0.02);
    u.uA.value = atmos.arcadeA; u.uB.value = atmos.arcadeB;
  }
}

// Solar-wind grains rushing past, stretched by speed.
export class Streaks {
  constructor(scene, shared, count = 260) {
    this.max = count;
    const geo = ribbonStrip(1);
    const a = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const th = Math.random() * Math.PI * 2;
      const r = 1.6 + Math.sqrt(Math.random()) * 15;
      a.set([Math.cos(th) * r, Math.sin(th) * r, Math.random(), Math.random()], i * 4);
    }
    geo.setAttribute('iSeed', new InstancedBufferAttribute(a, 4));
    geo.instanceCount = count;
    this.uniforms = {
      ...shared, uBend: bendUniform, uTravel: { value: 0 }, uLen: { value: 1 }, uGain: { value: 1 }, uC: { value: null },
    };
    const SPAN = 240;
    this.wrap = SPAN * 20;
    const mat = new ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      vertexShader: /* glsl */ `
        ${bendGLSL}
        ${ribbonGLSL}
        attribute vec4 iSeed;
        uniform float uTravel, uLen;
        varying vec3 vInfo;
        void main() {
          float speed = 1.0 + floor(iSeed.w * 3.0) * 0.5;       // whole multiples keep the loop seamless
          float z = mod(iSeed.z * ${SPAN.toFixed(1)} + uTravel * speed, ${SPAN.toFixed(1)}) - ${(SPAN - 12).toFixed(1)};
          float len = uLen * (0.5 + iSeed.w);
          float zz = z - position.x * len;
          float dim;
          gl_Position = ribbonPoint(applyBend(vec3(iSeed.xy, zz)), applyBend(vec3(iSeed.xy, zz - 0.5)), position.y, 0.012, dim);
          float d = length(vec3(iSeed.xy, z) - cameraPosition);
          float far = smoothstep(${(-SPAN + 12).toFixed(1)}, -110.0, z);
          vInfo = vec3(dim * far * smoothstep(4.0, 16.0, d), position.y, position.x);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uC; uniform float uGain;
        varying vec3 vInfo;
        void main() {
          float e = 1.0 - vInfo.y * vInfo.y;
          gl_FragColor = vec4(uC * vInfo.x * e * (1.0 - vInfo.z) * uGain, 1.0);
        }
      `,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1011;
    scene.add(this.mesh);
  }

  setDensity(f) { this.mesh.geometry.instanceCount = Math.round(this.max * f); }

  update(travel, speed, boost, atmos) {
    const u = this.uniforms;
    u.uTravel.value = travel % this.wrap;
    u.uLen.value = 0.5 + speed * 0.055 * (1 + boost * 2.2);
    u.uGain.value = 0.6 + boost * 2.4;
    u.uC.value = atmos.lineB;
  }
}

// Background stars: directions only, so they sit at infinity.
export class Stars {
  constructor(scene, count = 1500) {
    const pos = new Float32Array(count * 3), info = new Float32Array(count * 2), v = new Vector3();
    for (let i = 0; i < count; i++) {
      v.randomDirection();
      // Crowd a share of them along the galactic band drawn by the sky.
      if (i % 3 === 0) {
        const n = new Vector3(0.45, 0.8, 0.28).normalize();
        v.addScaledVector(n, -v.dot(n) * rand(0.72, 0.98)).normalize();
      }
      pos.set([v.x * 400, v.y * 400, v.z * 400], i * 3);
      info.set([Math.random() ** 7 * 2.4 + 0.16, Math.random()], i * 2);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('aInfo', new BufferAttribute(info, 2));
    this.uniforms = { uPx: { value: 1 }, uGain: { value: 1 }, uSunDir: { value: new Vector3(0, 0, -1) }, uTheta: { value: 0.1 } };
    this.points = new Points(geo, new ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec2 aInfo; uniform float uPx, uGain, uTheta; uniform vec3 uSunDir;
        varying vec3 vC;
        void main() {
          gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
          gl_PointSize = uPx * (2.8 + aInfo.x * 1.4);
          // Hidden by the Sun's disc and drowned out in the glare around it.
          float up = acos(clamp(dot(normalize(position), uSunDir), -1.0, 1.0)) - uTheta;
          float dark = smoothstep(0.02, 0.35 + uTheta * 0.4, up);
          vC = mix(vec3(0.62, 0.76, 1.0), vec3(1.0, 0.84, 0.66), aInfo.y) * aInfo.x * uGain * dark;
          if (up < 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vC;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          gl_FragColor = vec4(vC * exp(-dot(d, d) * 15.0) * 1.2, 1.0);
        }
      `,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 1001;
    scene.add(this.points);
  }

  update(atmos, sunDir, px) {
    this.uniforms.uGain.value = atmos.stars;
    this.uniforms.uSunDir.value.copy(sunDir);
    this.uniforms.uTheta.value = atmos.angular;
    this.uniforms.uPx.value = px;
    this.points.visible = atmos.stars > 0.05;
  }
}
