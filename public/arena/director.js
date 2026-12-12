// The camera director. Three modes:
//   broadcast — an automatic TV director: event-driven shots (paddle up, gavel, winner) with idle coverage between;
//   owner     — first person from your own franchise's bidding seat;
//   free      — orbit the hall yourself, within the hall's bounds.
// Every move is interruptible: a new shot starts from wherever the camera is right now.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LED, PODIUM, STAGE } from './hall.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = k => k * k * (3 - 2 * k);
const easeInOut = k => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

export class Director {
  constructor(camera, dom, hall, opts) {
    this.camera = camera; this.hall = hall; this.reduced = opts.reduced;
    this.mode = 'broadcast';
    this.cur = { pos: camera.position.clone(), target: V(0, 2, -8), fov: camera.fov };
    this.from = null; this.to = null; this.t = 0; this.dur = 0;
    this.shot = null; this.holdUntil = 0; this.priority = 0; this.queue = [];
    this.idleIndex = 0; this.shake = 0; this.drift = Math.random() * 100;
    this.controls = new OrbitControls(camera, dom);
    this.controls.enabled = false;
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2.5; this.controls.maxDistance = 30;
    this.controls.maxPolarAngle = Math.PI * 0.48; this.controls.minPolarAngle = 0.15;
    this.controls.target.set(0, 2, -6);
    this.controls.addEventListener('change', () => this.clampFree());
    this.ownerTable = null;
    this.label = 'Wide';
  }

  // ---- shot library ----
  auctioneerHead() { const v = V(); this.hall.auctioneer.bones.head.getWorldPosition(v); return v; }
  shots(name, arg) {
    const A = this.auctioneerHead();
    switch (name) {
      case 'entrance': return { pos: V(0, 9, 30), target: V(0, 3, -6), fov: 50, label: 'Entering the hall' };
      case 'wide': return { pos: V(0, 5.6, 14.5), target: V(0, 1.9, -5.5), fov: 48, label: 'Wide' };
      case 'wideLeft': return { pos: V(-10.5, 4.6, 9), target: V(-0.5, 1.6, -5), fov: 46, label: 'Wide' };
      case 'wideRight': return { pos: V(10.5, 4.6, 9), target: V(0.5, 1.6, -5), fov: 46, label: 'Wide' };
      case 'stage': return { pos: V(0.5, 2.6, 3.5), target: V(-0.5, 3, -10), fov: 46, label: 'Stage' };
      // framed a little low, so the whole wall stays clear of the HUD's bottom console
      case 'led': return { pos: V(0, LED.pos.y - 0.5, LED.pos.z + 11.5), target: LED.pos.clone().add(V(0, -1.0, 0)), fov: 36, label: 'LED wall' };
      case 'auctioneer': return { pos: V(PODIUM.x + 3.2, 2.15, PODIUM.z + 5.2), target: A.clone().add(V(0.15, -0.2, 0)), fov: 30, label: 'Auctioneer' };
      case 'auctioneerClose': return { pos: V(PODIUM.x + 1.9, 1.95, PODIUM.z + 3.4), target: A.clone().add(V(0, -0.02, 0)), fov: 22, label: 'Auctioneer · close' };
      case 'gavel': {
        const g = this.hall.soundBlockWorld;
        return { pos: g.clone().add(V(1.15, 0.35, 1.25)), target: g.clone().add(V(-0.05, 0.12, 0)), fov: 30, label: 'Gavel' };
      }
      case 'table': case 'winner': {
        const t = arg; if (!t) return null;
        const c = t.local(0, 1.05, -0.4), toward = t.toStage;
        const pos = c.clone().add(toward.clone().multiplyScalar(name === 'winner' ? 3.1 : 3.8)).add(V(0, 0.75, 0)).add(t.side.clone().multiplyScalar(0.6));
        return { pos, target: c, fov: name === 'winner' ? 34 : 38, label: `${t.t.name}` };
      }
      case 'paddle': {
        const t = arg; if (!t?.paddleHead) return null;
        const seat = t.local(0, 1.55, -0.5);
        const pos = seat.clone().add(t.toStage.clone().multiplyScalar(2.1)).add(t.side.clone().multiplyScalar(-0.7)).add(V(0, 0.35, 0));
        return { pos, target: seat.clone().add(V(0, 0.25, 0)), fov: 32, label: `${t.t.id} · paddle`, follow: () => { const v = V(); t.paddleHead.getWorldPosition(v); return v.lerp(seat, 0.35); } };
      }
      case 'shoulder': {
        const t = arg; if (!t) return null;
        const pos = t.local(0.75, 1.55, -1.75);
        return { pos, target: A.clone().add(V(0, -0.35, 0)), fov: 32, label: `Over the ${t.t.id} table` };
      }
      case 'owner': {
        const t = arg; if (!t) return null;
        return { pos: t.local(0, 1.24, -0.58), target: A.clone().lerp(LED.pos, 0.35), fov: 58, label: 'Your seat' };
      }
    }
    return null;
  }

  // Start a move. kind 'cut' jumps; 'move' eases from wherever the camera is now.
  go(name, arg, { kind = 'move', dur = 1.6, hold = 3, priority = 1 } = {}) {
    if (this.mode !== 'broadcast') return;
    const now = performance.now() / 1000;
    if (priority < this.priority && now < this.holdUntil) return;
    const s = this.shots(name, arg); if (!s) return;
    this.shot = s; this.label = s.label; this.priority = priority; this.holdUntil = now + hold; this.queue = [];
    if (kind === 'cut' || this.reduced) {
      this.cur = { pos: s.pos.clone(), target: s.target.clone(), fov: s.fov }; this.from = null;
    } else {
      this.from = { pos: this.cur.pos.clone(), target: this.cur.target.clone(), fov: this.cur.fov };
      this.t = 0; this.dur = dur;
    }
  }
  // A list of [name, arg, opts] played one after the other, each after the previous hold ends.
  sequence(list) {
    if (this.mode !== 'broadcast' || !list.length) return;
    const [first, ...rest] = list;
    this.go(...first);
    this.queue = rest;
  }
  punch(amount = 0.08) { if (!this.reduced) this.shake = Math.max(this.shake, amount); }

  setMode(mode, ownerTable) {
    this.mode = mode; this.ownerTable = ownerTable || null;
    this.controls.enabled = mode === 'free';
    if (mode === 'free') {
      this.controls.target.copy(this.cur.target);
      this.label = 'Free camera';
    } else if (mode === 'owner') this.label = 'Your seat';
    else { this.priority = 0; this.holdUntil = 0; this.go('wide', null, { kind: 'move', dur: 1.2, hold: 4 }); }
  }

  clampFree() {
    const p = this.camera.position, t = this.controls.target;
    p.x = THREE.MathUtils.clamp(p.x, -16.5, 16.5); p.y = THREE.MathUtils.clamp(p.y, 0.6, 11); p.z = THREE.MathUtils.clamp(p.z, -12, 22.5);
    t.x = THREE.MathUtils.clamp(t.x, -12, 12); t.y = THREE.MathUtils.clamp(t.y, 0, 8); t.z = THREE.MathUtils.clamp(t.z, -12.5, 16);
  }

  // Idle coverage when nothing is happening: wide, auctioneer, LED, a random table, over the shoulder.
  idle(ctx) {
    const order = ['wide', 'auctioneer', 'wideLeft', 'shoulder', 'led', 'wideRight', 'table', 'stage'];
    const name = order[this.idleIndex++ % order.length];
    const tables = ctx.ownedTables();
    const arg = name === 'table' || name === 'shoulder' ? tables[Math.floor(Math.random() * tables.length)] : null;
    if ((name === 'table' || name === 'shoulder') && !arg) return this.go('wide', null, { dur: 3, hold: 6, priority: 0 });
    this.go(name, arg, { kind: Math.random() < 0.5 ? 'cut' : 'move', dur: 3.2, hold: 5.5 + Math.random() * 2, priority: 0 });
  }

  update(dt, time, ctx) {
    const cam = this.camera;
    if (this.mode === 'free') {
      this.controls.update();
      this.cur.pos.copy(cam.position); this.cur.target.copy(this.controls.target);
      return;
    }
    if (this.mode === 'owner') {
      const s = this.shots('owner', this.ownerTable);
      if (!s) return this.setMode('broadcast');
      // the owner's eyes follow the action: the auctioneer, or the table that just bid
      const focus = ctx.focus?.() || s.target;
      const k = 1 - Math.exp(-3 * dt);
      this.cur.pos.lerp(s.pos, k);
      this.cur.target.lerp(focus, 1 - Math.exp(-2.2 * dt));
      this.cur.fov += (s.fov - this.cur.fov) * k;
    } else {
      const now = time;
      if (now > this.holdUntil) {
        this.priority = 0;
        if (this.queue.length) { const [n, a, o] = this.queue.shift(); const q = this.queue; this.go(n, a, o); this.queue = q; }
        else this.idle(ctx);
      }
      const s = this.shot;
      if (s) {
        let target = s.target;
        if (s.follow) target = s.follow();
        if (this.from) {
          this.t += dt / this.dur;
          const k = easeInOut(Math.min(1, this.t));
          this.cur.pos.lerpVectors(this.from.pos, s.pos, k);
          this.cur.target.lerpVectors(this.from.target, target, k);
          this.cur.fov = this.from.fov + (s.fov - this.from.fov) * k;
          if (this.t >= 1) this.from = null;
        } else {
          // settle on followed targets and add a slow push-in so held shots never look frozen
          this.cur.target.lerp(target, 1 - Math.exp(-4 * dt));
          if (!this.reduced) this.cur.pos.lerp(s.pos.clone().lerp(target, 0.06), 1 - Math.exp(-0.15 * dt));
        }
      }
    }
    // operator drift and the hammer's punch
    const d = this.reduced || this.mode === 'owner' ? 0 : 1;
    const t = time + this.drift;
    const wob = V(Math.sin(t * 0.7) * 0.025 + Math.sin(t * 1.9) * 0.01, Math.sin(t * 0.9) * 0.018, 0).multiplyScalar(d);
    this.shake *= Math.exp(-6 * dt);
    const sh = V((Math.random() - 0.5), (Math.random() - 0.5), 0).multiplyScalar(this.shake);
    cam.position.copy(this.cur.pos).add(wob).add(sh);
    cam.lookAt(this.cur.target.clone().add(wob.multiplyScalar(0.5)));
    if (Math.abs(cam.fov - this.cur.fov) > 0.01) { cam.fov = this.cur.fov; cam.updateProjectionMatrix(); }
  }
}
