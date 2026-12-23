import { Mesh, ShaderMaterial, Vector3 } from 'three';
import { fullscreenTriangle } from '../render/bake.js';

// Everything beyond the corridor, resolved analytically in one full-screen
// pass: the Sun as a true sphere (exact limb at any distance, no geometry),
// its chromospheric rim with prominences, the corona's streamers and the dark
// sky behind them. The only costs are a few texture fetches per pixel.
export class Sky {
  constructor(scene, noise, sunMap) {
    this.uniforms = {
      tNoise: { value: noise },
      tSun: { value: sunMap },
      uSunDir: { value: new Vector3(0, 0, -1) },
      uDist: { value: 9 },
      uTheta: { value: 0.11 },
      uNear: { value: 0 },
      uSpin: { value: 0 },
      uTime: { value: 0 },
      uStorm: { value: 0 },
      uSpaceA: { value: null }, uSpaceB: { value: null },
      uCoronaA: { value: null }, uCoronaB: { value: null }, uCoronaGain: { value: 1 },
      uSunDark: { value: null }, uSunMid: { value: null }, uSunHot: { value: null }, uSunGain: { value: 1 },
      uRim: { value: null },
      uMilky: { value: 1 },
    };
    const mat = new ShaderMaterial({
      uniforms: this.uniforms,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
          vDir = (inverse(viewMatrix) * vec4(v.xyz / v.w, 0.0)).xyz;
          gl_Position = vec4(position.xy, 0.99999, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        #define PI 3.14159265
        uniform sampler2D tNoise;
        uniform samplerCube tSun;
        uniform vec3 uSunDir;
        uniform float uDist, uTheta, uNear, uSpin, uTime, uStorm;
        uniform vec3 uSpaceA, uSpaceB, uCoronaA, uCoronaB, uSunDark, uSunMid, uSunHot, uRim;
        uniform float uCoronaGain, uSunGain, uMilky;
        varying vec3 vDir;

        void main() {
          vec3 d = normalize(vDir);
          vec3 s = uSunDir;
          float c = dot(d, s);
          float ang = acos(clamp(c, -1.0, 1.0)) - uTheta;      // angle above the limb
          float px = max(fwidth(ang), 1e-5);
          float inside = smoothstep(px, -px, ang);

          // Polar frame around the Sun, for everything that radiates from it.
          vec3 ex = normalize(cross(vec3(0.0, 1.0, 0.02), s));
          vec3 ey = cross(s, ex);
          float al = atan(dot(d, ey), dot(d, ex)) / (2.0 * PI);

          // --- sky -------------------------------------------------------
          float up = max(ang, 0.0);
          float reach = up / (0.34 + uTheta * 0.55);
          vec3 col = mix(uSpaceB, uSpaceA, smoothstep(0.0, 1.5, reach));

          // Streamers: long radial rays, slowly breathing.
          float v = log(1.0 + up * (6.0 / (0.35 + uTheta * 2.0)));
          float s1 = textureLod(tNoise, vec2(al * 2.0 + 0.13, v * 0.045 - uTime * 0.0016), 1.0).r;
          float s2 = textureLod(tNoise, vec2(al * 5.0, v * 0.07 - uTime * 0.0035), 1.0).a;
          float s3 = textureLod(tNoise, vec2(al * 13.0 + s1 * 0.05, v * 0.05 - uTime * 0.005), 0.0).g;
          float broad = smoothstep(0.36, 0.86, s1);
          float rays = 0.35 + 1.25 * broad * (0.45 + 0.75 * s2) + 0.35 * (s3 - 0.35) * broad;
          float fall = 1.0 / (1.0 + pow(reach * 3.4, 1.85));
          float glow = exp(-up * (4.0 + 5.0 * uNear) / (0.18 + uTheta * 0.5));
          vec3 cor = mix(uCoronaB, uCoronaA, clamp(fall * 1.25, 0.0, 1.0));
          col += cor * (rays * fall * 0.6 + glow * (0.75 - 0.3 * uNear)) * uCoronaGain * (1.0 + 0.7 * uStorm);

          // A faint band of galaxy, visible before the corona drowns it out.
          if (uMilky > 0.01) {
            vec3 gn = normalize(vec3(0.45, 0.8, 0.28));
            vec3 gx = normalize(cross(gn, vec3(0.0, 0.0, 1.0)));
            float band = dot(d, gn);
            vec2 guv = vec2(atan(dot(d, cross(gn, gx)), dot(d, gx)) * 0.4775, band * 0.8);
            float cloud = textureLod(tNoise, guv, 1.5).r;
            float dust = textureLod(tNoise, guv * vec2(2.0, 1.6) + 0.37, 1.5).r;
            float mw = exp(-band * band * 16.0) * (0.25 + 1.1 * smoothstep(0.3, 0.85, cloud));
            mw *= 1.0 - 0.8 * exp(-band * band * 260.0) * smoothstep(0.35, 0.7, dust);
            col += vec3(0.055, 0.068, 0.13) * mw * uMilky * (1.0 - fall);
          }

          // Chromospheric rim and prominences licking off the limb.
          float hN = textureLod(tNoise, vec2(al * 7.0, 0.31 + uTime * 0.0012), 0.0).g;
          float hF = textureLod(tNoise, vec2(al * 40.0, 0.7 + uTime * 0.01), 0.0).a;
          float rimH = (0.010 + 0.05 * uTheta) * (0.55 + 0.5 * hF);
          float promH = rimH + (0.012 + 0.085 * uTheta) * smoothstep(0.62, 1.0, hN);
          float tongue = textureLod(tNoise, vec2(al * 26.0 + ang * 2.0, ang * (3.0 / (0.1 + uTheta)) - uTime * 0.02), 0.0).g;
          float prom = smoothstep(promH, promH * 0.2, up) * smoothstep(0.25, 0.8, tongue + (1.0 - up / promH) * 0.35);
          float rim = exp(-up / rimH * 1.6);
          col += uRim * (rim * 1.5 + prom * 1.1) * (1.0 - inside);

          // --- photosphere ------------------------------------------------
          if (ang < px * 1.5) {
            float b2 = min(uDist * uDist * (1.0 - c * c), 0.99999);
            float mu = sqrt(1.0 - b2);
            vec3 n = d * (uDist * c - mu) - s * uDist;           // unit normal
            float cs = cos(uSpin), sn = sin(uSpin);
            vec3 q = vec3(n.x, n.y * cs - n.z * sn, n.y * sn + n.z * cs);
            // Lean the activity belts so they cross the disc on a diagonal.
            q = vec3(q.x * 0.891 - q.y * 0.454, q.x * 0.454 + q.y * 0.891, q.z);
            vec4 T = texture(tSun, q);

            // Close up, granulation and combed fibrils add the missing scale.
            vec2 g = vec2(asin(clamp(n.x, -1.0, 1.0)), atan(n.y, n.z) + uSpin);
            float drift = uTime * 0.004;
            float d1 = texture(tNoise, g * 1.9 + vec2(drift, 0.0) + T.xy * 0.03).g;
            float d2 = texture(tNoise, g * 7.0 - vec2(0.0, drift * 2.0) + d1 * 0.03).b;
            float d3 = texture(tNoise, vec2(g.x * 34.0, g.y * 9.0) + d1 * 0.4).a;
            float detail = mix(1.0, 0.42 + 0.62 * d1 + 0.34 * (d2 - 0.4) + 0.5 * (d3 - 0.5), 0.35 + 0.65 * uNear);

            float lum = T.r * detail;
            float hot = T.g * (0.35 + 0.8 * d1);
            float spot = T.b;
            vec3 surf = mix(uSunDark, uSunMid, smoothstep(0.12, 0.72, lum));
            surf = mix(surf, uSunHot, smoothstep(0.5, 1.25, lum * 0.62 + hot * 0.9));
            surf *= 1.0 + 1.3 * hot * hot;
            surf *= (1.0 - 0.86 * smoothstep(0.35, 0.95, spot)) * (1.0 - 0.3 * smoothstep(0.1, 0.5, spot));
            surf *= 1.0 - 0.62 * T.a;

            // Limb darkening, then the hot rim that extreme-UV images show.
            float limb = 0.38 + 0.62 * pow(mu, 0.55);
            surf *= limb * uSunGain;
            surf += uRim * pow(1.0 - mu, 5.0) * 0.55;
            col = mix(col, surf, inside);
          }

          gl_FragColor = vec4(col, 0.0);        // not solid: see render/blend.js
        }
      `,
    });
    this.mesh = new Mesh(fullscreenTriangle(), mat);
    this.mesh.frustumCulled = false;
    // Drawn after opaque objects (so they reject its pixels) and before
    // anything transparent.
    this.mesh.renderOrder = 1000;
    scene.add(this.mesh);
  }

  update(time, spin, dir, atmos, storm) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uSpin.value = spin;
    u.uSunDir.value.copy(dir);
    u.uDist.value = atmos.distance;
    u.uTheta.value = atmos.angular;
    u.uNear.value = atmos.near;
    u.uStorm.value = storm;
    u.uSpaceA.value = atmos.spaceA; u.uSpaceB.value = atmos.spaceB;
    u.uCoronaA.value = atmos.coronaA; u.uCoronaB.value = atmos.coronaB; u.uCoronaGain.value = atmos.coronaGain;
    u.uSunDark.value = atmos.sunDark; u.uSunMid.value = atmos.sunMid; u.uSunHot.value = atmos.sunHot;
    u.uSunGain.value = atmos.sunGain;
    u.uRim.value = atmos.rim;
    u.uMilky.value = Math.max(0, atmos.stars - 0.35) * 1.5;
  }
}
