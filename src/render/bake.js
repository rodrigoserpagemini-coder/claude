import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CubeCamera, LinearFilter,
  LinearMipmapLinearFilter, Mesh, OrthographicCamera, RGBAFormat, RepeatWrapping, Scene,
  ShaderMaterial, UnsignedByteType, WebGLCubeRenderTarget, WebGLRenderTarget,
} from 'three';
import { simplexGLSL } from './glsl.js';

// A single triangle that covers the screen: cheaper than a quad and free of the
// diagonal seam.
export function fullscreenTriangle() {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  return g;
}

// Heavy noise is evaluated once, on the GPU, into textures. At run time the
// shaders only fetch: that is what lets the scene run on integrated graphics.
//
// Each function returns a job: `texture` can be handed to materials right away,
// `compile()` issues its shader, and running `steps` in order fills the texture
// in, a piece at a time so a slow card never stalls the page.

// Tiling noise, 512², mipmapped:
//   R  soft fbm            (clouds, streamers)
//   G  ridged fbm          (filaments, veins)
//   B  cellular            (granulation: bright cells, dark lanes)
//   A  fine fbm            (grain, flow)
export function bakeNoise(renderer, size = 512) {
  const rt = new WebGLRenderTarget(size, size, {
    format: RGBAFormat, type: UnsignedByteType, depthBuffer: false,
    wrapS: RepeatWrapping, wrapT: RepeatWrapping,
    generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  });
  const mat = new ShaderMaterial({
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      precision highp int;
      varying vec2 vUv;
      uint pcg(uint v) {
        uint s = v * 747796405u + 2891336453u;
        uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
        return (w >> 22u) ^ w;
      }
      float hash(ivec2 p, int per, uint seed) {
        p = ((p % per) + per) % per;
        return float(pcg(uint(p.x) + pcg(uint(p.y) + seed))) / 4294967295.0;
      }
      vec2 grad(ivec2 p, int per, uint seed) {
        float a = hash(p, per, seed) * 6.28318530718;
        return vec2(cos(a), sin(a));
      }
      float gnoise(vec2 x, int per, uint seed) {
        ivec2 i = ivec2(floor(x));
        vec2 f = fract(x);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        float a = dot(grad(i, per, seed), f);
        float b = dot(grad(i + ivec2(1, 0), per, seed), f - vec2(1.0, 0.0));
        float c = dot(grad(i + ivec2(0, 1), per, seed), f - vec2(0.0, 1.0));
        float d = dot(grad(i + ivec2(1, 1), per, seed), f - vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.5;
      }
      float fbm(vec2 p, int per, uint seed) {
        float f = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) {
          f += a * gnoise(p * float(per), per, seed + uint(i));
          per *= 2; a *= 0.5;
        }
        return f;
      }
      float ridged(vec2 p, int per, uint seed) {
        float f = 0.0, a = 0.55, prev = 1.0;
        for (int i = 0; i < 5; i++) {
          float n = 1.0 - abs(gnoise(p * float(per), per, seed + uint(i)));
          n *= n;
          f += a * n * prev;
          prev = n; per *= 2; a *= 0.5;
        }
        return f;
      }
      float cells(vec2 p, int per, uint seed) {
        vec2 x = p * float(per);
        ivec2 i = ivec2(floor(x));
        vec2 f = fract(x);
        float d1 = 8.0, d2 = 8.0;
        for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
          ivec2 g = ivec2(z, y);
          vec2 o = vec2(hash(i + g, per, seed), hash(i + g, per, seed + 7u));
          float d = length(vec2(g) + o - f);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        return smoothstep(0.02, 0.38, d2 - d1);
      }
      void main() {
        vec2 w = vec2(fbm(vUv, 4, 11u), fbm(vUv, 4, 23u)) * 0.12;
        float r = fbm(vUv + w * 0.6, 4, 3u) * 0.5 + 0.5;
        float g = ridged(vUv + w * 0.5, 4, 41u);
        float b = cells(vUv + w * 0.12, 18, 59u) * (0.72 + 0.28 * hash(ivec2(vUv * 18.0), 18, 5u));
        float a = fbm(vUv + w * 0.2, 16, 71u) * 0.5 + 0.5;
        gl_FragColor = vec4(clamp((r - 0.5) * 1.5 + 0.5, 0.0, 1.0), clamp(g * 1.05, 0.0, 1.0), b, clamp((a - 0.5) * 1.5 + 0.5, 0.0, 1.0));
      }
    `,
  });
  const mesh = new Mesh(fullscreenTriangle(), mat);
  mesh.frustumCulled = false;
  return job(renderer, rt, mesh, [new OrthographicCamera()]);
}

// One camera per face to draw; mipmaps are built once, after the last.
function job(renderer, rt, mesh, cams) {
  const scene = new Scene();
  scene.add(mesh);
  return {
    texture: rt.texture,
    compile() {
      renderer.setRenderTarget(rt);
      renderer.compile(scene, cams[0]);
      renderer.setRenderTarget(null);
    },
    steps: cams.map((cam, face) => () => {
      const last = face === cams.length - 1;
      rt.texture.generateMipmaps = last;
      renderer.setRenderTarget(rt, face);
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      if (last) { mesh.material.dispose(); mesh.geometry.dispose(); }
    }),
  };
}

// The Sun's surface as a cube map of data, not colour, so each region of the
// dive can develop it with its own filter palette:
//   R  chromospheric mottling and fibrils
//   G  plage: the bright network around active regions
//   B  sunspots (1 = umbra, ~0.5 = penumbra)
//   A  dark filament channels
export function bakeSun(renderer, size = 1024) {
  const rt = new WebGLCubeRenderTarget(size, {
    format: RGBAFormat, type: UnsignedByteType,
    generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  });
  const mat = new ShaderMaterial({
    side: BackSide, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      ${simplexGLSL}
      varying vec3 vDir;
      float fbm(vec3 p, int oct) {
        float f = 0.0, a = 0.5;
        for (int i = 0; i < 6; i++) {
          if (i >= oct) break;
          f += a * snoise(p);
          p = p * 2.03 + vec3(1.7, 9.2, 3.1);
          a *= 0.5;
        }
        return f;
      }
      float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      void main() {
        vec3 p = normalize(vDir);
        vec3 w = vec3(fbm(p * 2.1 + 3.0, 4), fbm(p * 2.1 + 17.0, 4), fbm(p * 2.1 + 31.0, 4));

        // Activity gathers in two belts either side of the equator.
        float belt = exp(-pow((abs(p.x + w.x * 0.12) - 0.33) / 0.17, 2.0));
        float act = smoothstep(0.05, 0.75, snoise(p * 2.7 + 5.0) + 0.35 * fbm(p * 7.0, 3)) * belt;

        // Sunspots, each with a filamentary penumbra.
        float spot = 0.0, near = 0.0;
        for (int i = 0; i < 14; i++) {
          float k = float(i);
          float lon = hash1(k + 1.0) * 6.28318;
          float lat = (0.2 + 0.24 * hash1(k + 40.0)) * (mod(k, 2.0) < 0.5 ? 1.0 : -1.0);
          vec3 c = vec3(lat, cos(lon) * sqrt(1.0 - lat * lat), sin(lon) * sqrt(1.0 - lat * lat));
          float size = 0.022 + 0.034 * hash1(k + 77.0);
          vec3 d = p - c + w * 0.012;
          float r = length(d) / size;
          float ang = atan(dot(d, vec3(1.0, 0.0, 0.0)), dot(d, normalize(cross(c, vec3(1.0, 0.0, 0.0)))));
          float ragged = r + 0.16 * snoise(vec3(ang * 1.5, k, r * 0.6)) + 0.1 * snoise(p * 60.0);
          float fil = 0.5 + 0.5 * snoise(vec3(cos(ang) * 7.0, sin(ang) * 7.0, k * 3.0));
          float umbra = smoothstep(0.62, 0.46, ragged);
          float pen = smoothstep(1.12, 0.92, ragged) * (0.38 + 0.28 * fil);
          spot = max(spot, max(umbra, pen));
          near = max(near, exp(-r * r * 0.055));
        }
        act = max(act, near * 0.9);

        // Mottling: swirling supergranules plus fibrils combed around activity.
        vec3 q = p * 8.0 + w * (3.0 + 3.0 * act);
        float mott = fbm(q, 6);
        float fib = 1.0 - abs(snoise(p * 21.0 + w * 9.0));
        fib = fib * fib * fib;
        float fine = snoise(p * 64.0 + w * 14.0);
        float R = 0.42 + 0.3 * mott + 0.2 * (fib - 0.4) + 0.08 * fine;

        float net = 1.0 - abs(fbm(p * 13.0 + w * 5.0, 4)) * 1.9;
        float plage = act * (0.25 + 0.95 * pow(clamp(net, 0.0, 1.0), 2.2)) + 0.12 * pow(clamp(net, 0.0, 1.0), 6.0);

        // Filaments: long, thin, dark threads lying between active regions.
        float ch = abs(snoise(p * 2.3 + w * 0.9 + 11.0));
        float filament = smoothstep(0.055, 0.012, ch) * smoothstep(-0.1, 0.45, snoise(p * 3.4 + 23.0));
        filament *= 0.75 + 0.25 * snoise(p * 46.0);

        gl_FragColor = vec4(clamp(R, 0.0, 1.0), clamp(plage, 0.0, 1.0), clamp(spot, 0.0, 1.0), clamp(filament, 0.0, 1.0));
      }
    `,
  });
  const cube = new CubeCamera(0.1, 10, rt);
  cube.coordinateSystem = renderer.coordinateSystem;
  cube.updateCoordinateSystem();
  cube.updateMatrixWorld();
  return job(renderer, rt, new Mesh(new BoxGeometry(2, 2, 2, 1, 1, 1), mat), cube.children);
}
