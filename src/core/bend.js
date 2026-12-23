import { Vector2 } from 'three';

// The corridor is straight in simulation space. Everything ahead of the ship is
// displaced sideways by bend * z², which reads on screen as a winding route
// while collisions stay trivial (the ship sits at z = 0, where the offset is 0).
export const bendUniform = { value: new Vector2() };

export function bendOffset(z, out = [0, 0]) {
  const d = Math.min(z, 0);
  const k = d * d;
  out[0] = bendUniform.value.x * k;
  out[1] = bendUniform.value.y * k;
  return out;
}

// Drift the curvature from the distance travelled, so the route is deterministic
// for a given run and always smooth.
export function updateBend(travel, strength = 1) {
  const s = travel * 0.0019;
  bendUniform.value.set(
    (0.0004 * Math.sin(s) + 0.00017 * Math.sin(s * 2.7 + 1.3)) * strength,
    (0.00026 * Math.sin(s * 0.83 + 2.1) + 0.00012 * Math.cos(s * 2.1)) * strength,
  );
}

export const bendGLSL = /* glsl */ `
uniform vec2 uBend;
vec3 applyBend(vec3 wp) {
  float d = min(wp.z, 0.0);
  wp.xy += uBend * d * d;
  return wp;
}
`;
