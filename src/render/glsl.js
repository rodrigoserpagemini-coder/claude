// Shared GLSL snippets.

// 3D simplex noise by Ian McEwan / Ashima Arts (MIT). Only used when baking
// textures and in a few vertex shaders; per-pixel effects sample baked noise.
export const simplexGLSL = /* glsl */ `
vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + 2.0 * C.xxx;
  vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 1.0 / 7.0;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

// Hot plasma ramp in linear light: ember → crimson → orange → gold → white.
export const rampGLSL = /* glsl */ `
vec3 plasmaRamp(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c = mix(vec3(0.09, 0.004, 0.008), vec3(0.78, 0.045, 0.02), smoothstep(0.0, 0.28, t));
  c = mix(c, vec3(1.0, 0.27, 0.03), smoothstep(0.2, 0.52, t));
  c = mix(c, vec3(1.0, 0.68, 0.22), smoothstep(0.46, 0.76, t));
  return mix(c, vec3(1.0, 0.95, 0.84), smoothstep(0.72, 1.0, t));
}
`;

// Expands a polyline into a ribbon that always faces the viewer. Works in view
// space, so points behind the camera need no special case. Ribbons that would be
// thinner than uMinPx are widened to it and dimmed to match. With the soft profile
// below that keeps a line's light even wherever it falls between pixels, so thin
// lines stay lines instead of breaking up into dashes.
export const ribbonGLSL = /* glsl */ `
uniform float uPxWorld;   // world units per pixel at distance 1
uniform float uMinPx;
vec4 ribbonPoint(vec3 p0, vec3 p1, float side, float halfWidth, out float dim) {
  vec3 v0 = (viewMatrix * vec4(p0, 1.0)).xyz;
  vec3 v1 = (viewMatrix * vec4(p1, 1.0)).xyz;
  vec3 s = cross(v1 - v0, v0);
  s /= max(length(s), 1e-5);
  float w = max(halfWidth, uMinPx * uPxWorld * max(-v0.z, 0.0));
  dim = halfWidth / w;
  return projectionMatrix * vec4(v0 + s * side * w, 1.0);
}
`;

// Brightness across a ribbon, x from -1 to 1. Clamped because multisampling can
// shade a pixel whose centre lies just outside the ribbon.
export const ribbonEdgeGLSL = /* glsl */ `
float ribbonEdge(float x) { return max(1.0 - x * x, 0.0); }
`;
