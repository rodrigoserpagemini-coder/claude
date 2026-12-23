import { Euler, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { bendOffset } from '../core/bend.js';
import { clamp, damp, easeInOut, lerp, noise1, smoothstep } from '../core/math.js';

const A = new Vector3(), B = new Vector3(), UP = new Vector3(0, 1, 0);
const M = new PerspectiveCamera(), Q = new Quaternion(), E = new Euler();

// The camera. Every view is a pose (position, look-at point, roll, field of
// view); the rig blends between poses, so changing seats, opening a menu or
// losing the ship is always one continuous move.
export class Rig {
  constructor() {
    this.cam = new PerspectiveCamera(68, 1, 0.05, 700);
    this.aspect = 1;
    this.shake = 0;
    this.kick = new Vector3();
    this.pos = new Vector3(0, 1.6, 6);
    this.quat = new Quaternion();
    this.fov = 68;
    this.roll = 0;
    this.from = { pos: new Vector3(), quat: new Quaternion(), fov: 68 };
    this.blend = 1; this.blendTime = 1;
    this.follow = { x: 0, y: 0 };
    this.boost = 0;
    this.orbit = { yaw: 0.7, pitch: 0.22, vy: 0, vp: 0 };
    this.still = { yaw: 0.6, pitch: 0.2, dist: 6, vy: 0, vp: 0, d: 6 };
    this.calm = false;
  }

  // Start gliding from wherever the camera is now to the next pose.
  glide(seconds) {
    this.from.pos.copy(this.pos); this.from.quat.copy(this.quat); this.from.fov = this.fov;
    this.blend = seconds > 0 ? 0 : 1; this.blendTime = Math.max(seconds, 0.001);
  }

  // Portrait screens need a wider, more distant view to show the corridor.
  get tall() { return smoothstep(1.25, 0.5, this.aspect); }

  // s: { view, x, y, vx, vy, speed, boost, time, menu }
  update(dt, s) {
    const f = this.follow, t = this.tall;
    this.boost = damp(this.boost, s.boost ? 1 : 0, 4, dt);
    f.x = damp(f.x, s.x, 9, dt);
    f.y = damp(f.y, s.y, 9, dt);
    let roll = 0, fov = 68;
    const bend = bendOffset(-26);

    if (s.view === 'chase') {
      A.set(f.x * 0.7, f.y * 0.7 + lerp(1.5, 1.7, t), lerp(5.3, 7.4, t) + this.boost * 0.7);
      B.set(f.x * 0.52 + bend[0] * 0.8, f.y * 0.5 + 0.35 + bend[1] * 0.8, -20);
      roll = clamp(-s.vx * 0.012, -0.14, 0.14);
      fov = lerp(66, 82, t) + s.speed * 7 + this.boost * 9;
    } else if (s.view === 'cockpit') {
      A.set(s.x, s.y + 0.12, 0.25);
      B.set(s.x * 0.94 + bend[0] * 0.7, s.y * 0.94 - lerp(1.5, 0.6, t) + bend[1] * 0.7, -20);
      roll = clamp(-s.vx * 0.045, -0.5, 0.5);
      fov = lerp(74, 84, t) + s.speed * 5 + this.boost * 8;
    } else if (s.view === 'orbit') {
      // The hangar: drag to turn around the ship.
      const o = this.orbit, d = lerp(5.2, 11, t);
      if (!s.dragging) { o.yaw += (o.vy + 0.12) * dt; o.pitch += o.vp * dt; }
      o.vy = damp(o.vy, 0, 2.5, dt); o.vp = damp(o.vp, 0, 4, dt);
      o.pitch = clamp(o.pitch, -0.5, 1.1);
      A.set(Math.sin(o.yaw) * Math.cos(o.pitch) * d, Math.sin(o.pitch) * d, Math.cos(o.yaw) * Math.cos(o.pitch) * d);
      B.set(0, 0, -0.1);
      // Slide the subject away from the panel instead of centring it.
      M.position.copy(A); M.up.copy(UP); M.lookAt(B); M.updateMatrix();
      const side = new Vector3().setFromMatrixColumn(M.matrix, 0), up = new Vector3().setFromMatrixColumn(M.matrix, 1);
      const shift = side.multiplyScalar(-lerp(1.55, 0, t)).add(up.multiplyScalar(-lerp(0, 2.35, t)));
      A.add(shift); B.add(shift);
      fov = 42;
    } else if (s.view === 'photo') {
      // Photo mode: circle the frozen ship, always from the side facing the Sun.
      const o = this.still;
      if (!s.dragging) { o.yaw += o.vy * dt; o.pitch += o.vp * dt; }
      o.vy = damp(o.vy, 0, 3, dt); o.vp = damp(o.vp, 0, 4, dt);
      o.yaw = clamp(o.yaw, -1.3, 1.3); o.pitch = clamp(o.pitch, -0.8, 1.1); o.dist = clamp(o.dist, 2.4, 16);
      o.d = damp(o.d, o.dist, 8, dt);
      const d = o.d * lerp(1, 1.35, t);
      A.set(s.x + Math.sin(o.yaw) * Math.cos(o.pitch) * d, s.y + Math.sin(o.pitch) * d, Math.cos(o.yaw) * Math.cos(o.pitch) * d);
      B.set(s.x, s.y, -0.6);
      fov = 58;
    } else {
      const p = s.pose;                       // fixed poses used by menus
      A.fromArray(t > 0.5 ? p.tallAt ?? p.at : p.at); B.fromArray(t > 0.5 ? p.tallTo ?? p.to : p.to);
      A.x += Math.sin(s.time * 0.21) * 0.12; A.y += Math.sin(s.time * 0.17) * 0.08;
      fov = t > 0.5 ? p.tallFov ?? p.fov : p.fov;
    }

    M.position.copy(A); M.up.copy(UP); M.lookAt(B);
    // PerspectiveCamera.lookAt points -z at the target; roll about that axis.
    Q.copy(M.quaternion).multiply(TMP.setFromEuler(E.set(0, 0, roll)));

    this.blend = Math.min(this.blend + dt / this.blendTime, 1);
    const k = easeInOut(this.blend);
    if (k < 1) {
      this.pos.lerpVectors(this.from.pos, A, k);
      this.quat.slerpQuaternions(this.from.quat, Q, k);
      this.fov = lerp(this.from.fov, fov, k);
    } else {
      this.pos.copy(A);
      this.quat.copy(Q);
      this.fov = damp(this.fov, fov, 5, dt);
    }

    // Shake adds on top and never feeds back into the pose.
    this.shake = damp(this.shake, 0, 3.2, dt);
    this.kick.multiplyScalar(Math.exp(-9 * dt));
    const amp = (this.shake * 0.16 + this.boost * 0.012) * (this.calm ? 0.15 : 1) * (s.view === 'cockpit' ? 0.45 : 1);
    const n = (seed) => noise1(s.time * 17, seed) * amp;
    this.cam.position.copy(this.pos).add(this.kick);
    this.cam.position.x += n(1); this.cam.position.y += n(2);
    this.cam.quaternion.copy(this.quat).multiply(TMP.setFromEuler(E.set(n(3) * 0.12, n(4) * 0.12, n(5) * 0.2)));
    if (this.cam.fov !== this.fov || this.cam.aspect !== this.aspect) {
      this.cam.fov = this.fov; this.cam.aspect = this.aspect;
      this.cam.updateProjectionMatrix();
    }
    this.cam.updateMatrixWorld();
    this.viewRoll = roll * k;
  }

  jolt(x, y, strength) {
    if (this.calm) return;
    this.kick.x += x * strength; this.kick.y += y * strength; this.kick.z += Math.abs(strength) * 0.4;
  }
}
const TMP = new Quaternion();
