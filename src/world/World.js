import { Vector3 } from 'three';
import { bendUniform } from '../core/bend.js';
import { damp } from '../core/math.js';
import { bakeNoise, bakeSun } from '../render/bake.js';
import { Atmosphere } from './Atmosphere.js';
import { FieldLines } from './FieldLines.js';
import { Arcades, SpiculeField, Stars, Streaks } from './Scenery.js';
import { Sky } from './Sky.js';

// Owns everything that is not gameplay: sky, corridor and scenery.
export class World {
  constructor(renderer, scene, { sunSize = 1024 } = {}) {
    this.bakes = [bakeNoise(renderer), bakeSun(renderer, sunSize)];
    [this.noise, this.sunMap] = this.bakes.map((b) => b.texture);
    this.atmos = new Atmosphere();
    // Uniforms every ribbon shader shares (world units per pixel, thinnest line).
    this.shared = { uPxWorld: { value: 0.001 }, uMinPx: { value: 1.25 } };
    this.sky = new Sky(scene, this.noise, this.sunMap);
    this.stars = new Stars(scene);
    this.arcades = new Arcades(scene, this.shared);
    this.spicules = new SpiculeField(scene, this.shared);
    this.lines = new FieldLines(scene, this.shared);
    this.streaks = new Streaks(scene, this.shared);
    this.sunDir = new Vector3(0, 0, -1);
    this.spin = 0.4;
    this.yaw = 0;            // menus slide the Sun aside to make room for text
    this.lift = 0;
    this.storm = 0;
    this.quiet = 0;
  }

  setDensity(f) {
    this.lines.setDensity(f);
    this.arcades.setDensity(f);
    this.spicules.setDensity(f);
    this.streaks.setDensity(f);
  }

  setView(fovDeg, heightPx, scale) {
    this.shared.uPxWorld.value = (2 * Math.tan((fovDeg * Math.PI) / 360)) / heightPx;
    this.px = scale;
  }

  // step: units travelled this frame.
  update(dt, { time, travel, step, speed, zone, radii, boost = 0, surge = 0, storm = 0, quiet = 0, snap = false }) {
    const a = this.atmos;
    a.update(dt, zone, radii, snap);
    this.storm = damp(this.storm, storm, 2.5, dt);
    this.quiet = snap ? quiet : damp(this.quiet, quiet, 2.5, dt);     // thins the lines behind menus
    // The surface streams by faster the closer the ship skims it.
    this.spin += step * (0.00006 + 0.0011 * a.near * a.near);
    if (this.spin > Math.PI * 200) this.spin -= Math.PI * 200;
    // The route winds, so the Sun sways gently against it.
    const yaw = this.yaw - bendUniform.value.x * 110;
    const pitch = a.pitch - this.lift + bendUniform.value.y * 90;
    this.sunDir.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    this.sky.update(time, this.spin, this.sunDir, a, this.storm);
    this.stars.update(a, this.sunDir, this.px ?? 1);
    this.arcades.update(dt, time, travel, a, this.quiet);
    this.spicules.update(dt, time, this.spin, this.sunDir, a);
    this.lines.update(dt, time, travel, step, a, Math.max(boost, surge), this.storm, this.quiet);
    this.streaks.update(travel, speed, boost, a);
  }
}
