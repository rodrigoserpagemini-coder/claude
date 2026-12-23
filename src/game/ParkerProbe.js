import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { distForRadii, SUN } from '../config.js';
import { clamp01, lerp, smoothstep } from '../core/math.js';
import { softenGlare } from '../render/lit.js';

const join = (list) => mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)));

// NASA's Parker Solar Probe at its record distance. The player draws level with
// it, flies alongside for a few seconds, and leaves it behind.
export class ParkerProbe {
  constructor(scene) {
    this.group = new Group();
    this.at = distForRadii(SUN.parkerRadii);
    const white = new MeshStandardMaterial({ color: '#f3efe8', roughness: 0.75 });
    const foil = new MeshStandardMaterial({ color: '#b98a3a', roughness: 0.4, metalness: 0.9 });
    const dark = new MeshStandardMaterial({ color: '#20222a', roughness: 0.45, metalness: 0.6 });
    const cell = new MeshStandardMaterial({ color: '#1d2f66', roughness: 0.3, metalness: 0.5, emissive: '#0a1536' });
    softenGlare([white, foil, dark, cell]);
    const add = (list, mat) => this.group.add(new Mesh(join(list), mat));
    // White ceramic heat shield, hexagonal bus, truss, radiators, arrays.
    const plate = new CylinderGeometry(0.62, 0.58, 0.07, 28); plate.rotateX(Math.PI / 2); plate.translate(0, 0, -0.75);
    add([plate], white);
    const bus = new CylinderGeometry(0.27, 0.27, 0.62, 6); bus.rotateX(Math.PI / 2); bus.translate(0, 0, 0.05);
    add([bus], foil);
    const parts = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const strut = new CylinderGeometry(0.012, 0.012, 0.5, 5); strut.rotateX(Math.PI / 2 - 0.35); strut.translate(0, 0.33, -0.5); strut.rotateZ(a); parts.push(strut);
    }
    const boom = new CylinderGeometry(0.012, 0.012, 1.5, 6); boom.rotateX(Math.PI / 2); boom.translate(0, 0, 1.1); parts.push(boom);
    for (const z of [1.2, 1.55, 1.84]) { const s = new SphereGeometry(0.035, 8, 6); s.translate(0, 0, z); parts.push(s); }
    for (let i = 0; i < 4; i++) { const w = new CylinderGeometry(0.007, 0.004, 1.5, 5); w.translate(0, 0.98, -0.45); w.rotateZ(Math.PI / 4 + (i * Math.PI) / 2); parts.push(w); }
    const dish = new ConeGeometry(0.16, 0.08, 20, 1, true); dish.rotateX(Math.PI / 2); dish.rotateY(Math.PI / 2); dish.translate(0.34, 0, 0.12); parts.push(dish);
    add(parts, dark);
    const arrays = [];
    for (const s of [-1, 1]) { const p = new BoxGeometry(0.62, 0.014, 0.24); p.translate(s * 0.62, 0, 0.18); p.rotateZ(s * 0.16); arrays.push(p); }
    add(arrays, cell);
    this.group.visible = false;
    scene.add(this.group);
  }

  // It hangs beside the corridor while the ship is near its record distance.
  update(travel, speed, time) {
    const eta = (this.at - travel) / Math.max(speed, 1);        // seconds to draw level
    const on = eta < 5.5 && eta > -4.5;
    this.group.visible = on;
    if (!on) return;
    const z = eta > 0 ? lerp(-7, -95, clamp01(eta / 5.5) ** 2.4) : lerp(-7, 16, smoothstep(0, -4.5, eta));
    this.group.position.set(5.2, 2.4 + Math.sin(time * 0.7) * 0.12, z);
    this.group.rotation.set(0.06 * Math.sin(time * 0.5), -0.12, 0.3 + time * 0.05);
  }

  setEnvironment(tex) { this.group.traverse((o) => { if (o.material) { o.material.envMap = tex; o.material.needsUpdate = true; } }); }
}
