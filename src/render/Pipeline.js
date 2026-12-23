import {
  AddEquation, Color, CustomBlending, HalfFloatType, LinearFilter, Mesh, NoBlending, OneFactor,
  OrthographicCamera, RGBAFormat, Scene, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderTarget,
} from 'three';
import { fullscreenTriangle } from './bake.js';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const MAX_WAVES = 4;
const BLOOM_LEVELS = 6;

// HDR post-processing in as few passes as possible:
//
//   scene (half float, dynamic resolution, MSAA when affordable)
//     → bloom: 13-tap downsample chain, then tent upsample
//     → one composite straight to the canvas: anti-aliasing of solid outlines,
//       lens flare, shock waves, heat haze, alarm tints, ACES tone mapping,
//       sRGB and a 1/255 dither against banding
//     → overlay scenes (the cockpit) drawn on top at full canvas resolution
//
// The world's resolution can drop under load without the cockpit or its
// instruments losing sharpness. Nothing here uses per-pixel random sampling.
export class Pipeline {
  constructor(renderer, noise) {
    this.renderer = renderer;
    this.scene = new Scene();
    this.cam = new OrthographicCamera();
    this.tri = new Mesh(fullscreenTriangle());
    this.tri.frustumCulled = false;
    this.scene.add(this.tri);
    this.samples = 4;
    this.levels = BLOOM_LEVELS;
    this.size = new Vector2(1, 1);
    this.canvasSize = new Vector2(1, 1);

    this.target = this.makeTarget(1, 1, { samples: this.samples, depthBuffer: true });
    this.mips = Array.from({ length: BLOOM_LEVELS }, () => this.makeTarget(1, 1));

    const base = { depthTest: false, depthWrite: false, vertexShader: VERT };
    this.downMat = new ShaderMaterial({
      ...base, blending: NoBlending,
      uniforms: { tSrc: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: 0 }, uThreshold: { value: 1 } },
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst, uThreshold;
        varying vec2 vUv;
        vec3 tap(vec2 o) { return min(texture2D(tSrc, vUv + o * uTexel).rgb, vec3(24.0)); }
        // Weighing each block by its brightness stops lone hot pixels from
        // flickering in the bloom as they move (Karis average).
        vec3 kavg(vec3 a, vec3 b, vec3 c, vec3 d) {
          float wa = 1.0 / (1.0 + max(a.r, max(a.g, a.b)));
          float wb = 1.0 / (1.0 + max(b.r, max(b.g, b.b)));
          float wc = 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
          float wd = 1.0 / (1.0 + max(d.r, max(d.g, d.b)));
          return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
        }
        void main() {
          vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
          vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
          vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
          vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
          vec3 col;
          if (uFirst > 0.5) {
            col = kavg(j, k, l, m) * 0.5 + (kavg(a, b, d, e) + kavg(b, c, e, f) + kavg(d, e, g, h) + kavg(e, f, h, i)) * 0.125;
            float lum = max(col.r, max(col.g, col.b));
            float knee = clamp(lum - uThreshold * 0.6, 0.0, uThreshold * 0.8);
            knee = knee * knee / (uThreshold * 1.6);
            col *= max(knee, lum - uThreshold) / max(lum, 1e-4);
          } else {
            col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
          }
          gl_FragColor = vec4(max(col, 0.0), 1.0);
        }
      `,
    });
    this.upMat = new ShaderMaterial({
      ...base,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor,
      uniforms: { tSrc: { value: null }, uTexel: { value: new Vector2() }, uGain: { value: 1 } },
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
        varying vec2 vUv;
        void main() {
          vec2 t = uTexel;
          vec3 c = texture2D(tSrc, vUv).rgb * 4.0;
          c += (texture2D(tSrc, vUv + vec2(-t.x, 0.0)).rgb + texture2D(tSrc, vUv + vec2(t.x, 0.0)).rgb
              + texture2D(tSrc, vUv + vec2(0.0, -t.y)).rgb + texture2D(tSrc, vUv + vec2(0.0, t.y)).rgb) * 2.0;
          c += texture2D(tSrc, vUv + vec2(-t.x, -t.y)).rgb + texture2D(tSrc, vUv + vec2(t.x, -t.y)).rgb
             + texture2D(tSrc, vUv + vec2(-t.x, t.y)).rgb + texture2D(tSrc, vUv + vec2(t.x, t.y)).rgb;
          gl_FragColor = vec4(c * (uGain / 16.0), 1.0);
        }
      `,
    });

    this.uniforms = {
      tScene: { value: null }, tBloom: { value: null }, tGlare: { value: null }, tNoise: { value: noise },
      uTexel: { value: new Vector2() }, uAspect: { value: 1 }, uTime: { value: 0 },
      uExposure: { value: 1 }, uBloom: { value: 0.6 }, uFXAA: { value: 0.03 }, uSharp: { value: 0 },
      uAberration: { value: 0 }, uVignette: { value: 0.32 }, uHaze: { value: 0 },
      uSun: { value: new Vector3(0.5, 0.5, 0) }, uSunColor: { value: new Color(1, 0.8, 0.5) },
      uWaves: { value: Array.from({ length: MAX_WAVES }, () => new Vector4(0, 0, 0, 0)) },
      uFlash: { value: new Vector4(1, 1, 1, 0) }, uEdge: { value: new Vector4(1, 0.1, 0.05, 0) },
      uFade: { value: 0 }, uTint: { value: new Vector3(1, 1, 1) },
    };
    this.compositeMat = new ShaderMaterial({
      ...base, blending: NoBlending, uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform sampler2D tGlare; uniform vec3 uSun;
        varying vec2 vUv; varying vec3 vGlare;
        void main() {
          vUv = uv;
          // How much sunlight actually reaches the lens: whatever crosses in
          // front of the Sun dims the flare by itself.
          vGlare = uSun.z > 0.0 ? textureLod(tGlare, clamp(uSun.xy, 0.0, 1.0), 0.0).rgb : vec3(0.0);
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene, tBloom, tNoise;
        uniform vec2 uTexel; uniform vec3 uSun, uSunColor, uTint; uniform vec4 uWaves[${MAX_WAVES}], uFlash, uEdge;
        uniform float uAspect, uTime, uExposure, uBloom, uFXAA, uSharp, uAberration, uVignette, uHaze, uFade;
        varying vec2 vUv; varying vec3 vGlare;

        // Explicit level of detail, so branches below are real branches everywhere.
        vec4 raw(vec2 p) { return textureLod(tScene, p, 0.0); }
        vec3 tex(vec2 p) { return textureLod(tScene, p, 0.0).rgb; }
        // Colours are compared and averaged with their range compressed, close to
        // how they end up on screen. Averaged as raw light, the bright side of an
        // edge always wins and the steps stay.
        vec3 pack(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
        vec3 unpack(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
        float luma(vec3 c) { return dot(pack(c), vec3(0.299, 0.587, 0.114)); }

        // Compact FXAA, judged on tone-mapped brightness so HDR edges count. It
        // only touches the outline of solid geometry, marked in the alpha channel.
        vec3 sceneAA(vec2 p) {
          vec4 M = raw(p);
          vec4 A = raw(p + vec2(-1.0, 1.0) * uTexel), B = raw(p + uTexel);
          vec4 C = raw(p - uTexel), D = raw(p + vec2(1.0, -1.0) * uTexel);
          vec3 m = M.rgb;
          float lm = luma(m), a = luma(A.rgb), b = luma(B.rgb), c = luma(C.rgb), d = luma(D.rgb);
          float lo = min(lm, min(min(a, b), min(c, d))), hi = max(lm, max(max(a, b), max(c, d)));
          // Flat areas get a touch of sharpening instead, to recover upscaling.
          if (hi - lo < max(uFXAA, hi * 0.11)) return max(m + (m - (A.rgb + B.rgb + C.rgb + D.rgb) * 0.25) * uSharp, 0.0);
          if (max(M.a, max(max(A.a, B.a), max(C.a, D.a))) < 0.4) return m;
          vec2 dir = vec2((c + d) - (a + b), (a + c) - (b + d));
          float red = max((a + b + c + d) * 0.03125, 0.0078);
          dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0) * uTexel;
          vec3 r1 = 0.5 * (pack(tex(p + dir * (1.0 / 3.0 - 0.5))) + pack(tex(p + dir * (2.0 / 3.0 - 0.5))));
          vec3 r2 = r1 * 0.5 + 0.25 * (pack(tex(p - dir * 0.5)) + pack(tex(p + dir * 0.5)));
          float l2 = dot(r2, vec3(0.299, 0.587, 0.114));
          return unpack((l2 < lo || l2 > hi) ? r1 : r2);
        }

        // ACES filmic fit (Stephen Hill), matching three.js.
        vec3 aces(vec3 c) {
          c *= 1.0 / 0.6;
          c = vec3(dot(c, vec3(0.59719, 0.35458, 0.04823)), dot(c, vec3(0.07600, 0.90834, 0.01566)), dot(c, vec3(0.02840, 0.13383, 0.83777)));
          c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
          c = vec3(dot(c, vec3(1.60475, -0.53108, -0.07367)), dot(c, vec3(-0.10208, 1.10813, -0.00605)), dot(c, vec3(-0.00327, -0.07276, 1.07602)));
          return clamp(c, 0.0, 1.0);
        }

        void main() {
          vec2 uv = vUv;
          vec2 asp = vec2(uAspect, 1.0);
          vec2 q = (uv - 0.5) * asp;
          float r = length(q);

          // Shock waves push the image outward in a thin ring.
          float crest = 0.0;
          for (int i = 0; i < ${MAX_WAVES}; i++) {
            vec4 w = uWaves[i];
            if (w.w <= 0.0) continue;
            vec2 e = (vUv - w.xy) * asp;
            float l = length(e);
            float k = (l - w.z) / 0.055;
            float ring = exp(-k * k) * w.w;
            uv -= (e / max(l, 1e-4)) / asp * ring * 0.035;
            crest += ring;
          }

          // Heat haze: slow, smooth refraction, strongest at the frame's edge.
          if (uHaze > 0.002) {
            vec2 h = textureLod(tNoise, vUv * asp * 0.55 + vec2(0.0, -uTime * 0.09), 0.0).ra - 0.5;
            uv += h * uHaze * 0.011 * smoothstep(0.12, 0.75, r);
          }

          vec3 col = sceneAA(uv);
          if (uAberration > 0.0004) {
            vec2 o = (uv - 0.5) * r * uAberration;
            col.r = mix(col.r, tex(uv + o).r, 0.85);
            col.b = mix(col.b, tex(uv - o).b, 0.85);
          }
          col += texture2D(tBloom, uv).rgb * uBloom;

          // Lens flare: a soft veil, an anamorphic streak and two faint ghosts.
          if (uSun.z > 0.0) {
            vec2 e = (vUv - uSun.xy) * asp;
            vec3 g = min(vGlare, vec3(3.0)) * uSun.z;
            float streak = exp(-abs(e.y) * 90.0) * exp(-abs(e.x) * 2.6);
            float veil = exp(-length(e) * 3.2);
            vec2 ax = (0.5 - uSun.xy) * asp;
            float g1 = smoothstep(0.075, 0.0, abs(length(q - ax * 0.55) - 0.09)) * 0.5;
            float g2 = smoothstep(0.05, 0.02, length(q - ax * 1.25));
            col += g * (streak * 0.34 + veil * 0.075) + g * uSunColor * (g1 + g2) * 0.028 * smoothstep(0.02, 0.3, length(ax));
          }

          col += crest * vec3(0.022, 0.019, 0.016);
          col *= 1.0 - uVignette * smoothstep(0.35, 1.15, r);
          // Alarms glow in the corners only, never over the flight path.
          float edge = smoothstep(0.72, 1.4, length(vUv * 2.0 - 1.0));
          col += uEdge.rgb * uEdge.a * edge * edge * 0.36;
          // A flash is light, not fog: it adds, and deepens in colour as it dies.
          float f = uFlash.a * uFlash.a;
          col = col * (1.0 - 0.75 * f) + mix(uFlash.rgb * uFlash.rgb, uFlash.rgb, uFlash.a) * f * 2.0;

          col = aces(col * uTint * uExposure);
          col = mix(12.92 * col, 1.055 * pow(max(col, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
          col *= 1.0 - uFade;
          // Interleaved gradient dither: invisible, but keeps dark skies smooth.
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          gl_FragColor = vec4(col + (ign - 0.5) / 255.0, 1.0);
        }
      `,
    });

    this.waves = Array.from({ length: MAX_WAVES }, () => ({ t: 1, life: 1, x: 0.5, y: 0.5, reach: 1, strength: 0 }));
  }

  makeTarget(w, h, opts = {}) {
    return new WebGLRenderTarget(w, h, {
      format: RGBAFormat, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter,
      depthBuffer: false, generateMipmaps: false, ...opts,
    });
  }

  configure({ samples, levels }) {
    this.levels = Math.min(levels, BLOOM_LEVELS);
    if (samples !== this.samples) {
      this.samples = samples;
      const { width, height } = this.target;
      this.target.dispose();
      this.target = this.makeTarget(width, height, { samples, depthBuffer: true });
    }
  }

  // w, h in CSS pixels; `scale` is the world's resolution scale.
  setSize(w, h, scale, canvasScale) {
    const sw = Math.max(2, Math.round(w * scale)), sh = Math.max(2, Math.round(h * scale));
    this.size.set(sw, sh);
    this.canvasSize.set(Math.round(w * canvasScale), Math.round(h * canvasScale));
    this.target.setSize(sw, sh);
    let mw = sw, mh = sh;
    for (const m of this.mips) {
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
      m.setSize(mw, mh);
    }
    this.uniforms.uTexel.value.set(1 / sw, 1 / sh);
    this.uniforms.uAspect.value = w / h;
  }

  // A ring of refraction spreading from a point on screen (0–1 coordinates).
  shockwave(x, y, strength = 1, life = 0.8, reach = 1.1) {
    const slot = this.waves.reduce((a, b) => (b.t / b.life > a.t / a.life ? b : a));
    Object.assign(slot, { t: 0, life, x, y, reach, strength });
  }

  tick(dt) {
    this.waves.forEach((w, i) => {
      w.t = Math.min(w.t + dt, w.life);
      const k = w.t / w.life;
      this.uniforms.uWaves.value[i].set(w.x, w.y, 0.03 + (1 - (1 - k) ** 2) * w.reach, k >= 1 ? 0 : w.strength * (1 - k) ** 1.5);
    });
  }

  pass(mat, target) {
    this.tri.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  // Issue every pass's shader ahead of time, for the target it will draw to.
  compile() {
    const r = this.renderer;
    for (const [mat, target] of [[this.compositeMat, null], [this.downMat, this.mips[0]], [this.upMat, this.mips[0]]]) {
      this.tri.material = mat;
      r.setRenderTarget(target);
      r.compile(this.scene, this.cam);
    }
    r.setRenderTarget(null);
  }

  render(scene, camera, overlays = []) {
    const r = this.renderer;
    const prevAuto = r.autoClear;
    r.setRenderTarget(this.target);
    r.autoClear = true;
    r.render(scene, camera);
    r.autoClear = false;

    // Downsample.
    const d = this.downMat.uniforms;
    let src = this.target;
    for (let i = 0; i < this.levels; i++) {
      d.tSrc.value = src.texture;
      d.uTexel.value.set(1 / src.width, 1 / src.height);
      d.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.downMat, this.mips[i]);
      src = this.mips[i];
    }
    // Upsample, each level adding the wider blur below it.
    const u = this.upMat.uniforms;
    for (let i = this.levels - 1; i > 0; i--) {
      u.tSrc.value = this.mips[i].texture;
      u.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      u.uGain.value = 0.92;
      this.pass(this.upMat, this.mips[i - 1]);
    }

    const c = this.uniforms;
    c.tScene.value = this.target.texture;
    c.tBloom.value = this.mips[0].texture;
    c.tGlare.value = this.mips[Math.min(3, this.levels - 1)].texture;
    // With MSAA only the very bright edges are left to smooth.
    c.uFXAA.value = this.samples > 0 ? 0.16 : 0.03;
    this.pass(this.compositeMat, null);

    for (const o of overlays) {
      r.clearDepth();
      r.render(o.scene, o.camera);
    }
    r.autoClear = prevAuto;
  }

  dispose() {
    this.target.dispose();
    for (const m of this.mips) m.dispose();
  }
}
