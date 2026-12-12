// The auction hall itself, in metres. The audience floor is y = 0, the stage is at the back (negative z) and the
// franchise tables sit on two arcs facing it. Built entirely from primitives and canvas textures: no model files.
import * as THREE from 'three';
import { Human, POSES, representative, auctioneerLook } from './human.js';
import { Screen, drawNameboard, drawPaddle, drawFascia, staticTexture } from './screens.js';

export const STAGE = { top: 0.6, front: -7, z: -10 };
export const LED = { w: 10.4, h: 5.85, pos: new THREE.Vector3(0, 4.15, -12.55) };
export const PODIUM = new THREE.Vector3(-5.1, STAGE.top, -8.4);
const ARC_CENTER = new THREE.Vector3(0, 0, -9.5);

const M = {
  std: (color, rough = 0.6, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }),
  glow: (color, intensity = 1) => new THREE.MeshStandardMaterial({ color: '#000', emissive: color, emissiveIntensity: intensity, roughness: 1 })
};

// Only the things that matter (people, tables, the podium) cast real-time shadows (Ultra); everything receives them.
function box(w, h, d, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.receiveShadow = true;
  parent?.add(m); return m;
}
function cyl(rt, rb, h, mat, x = 0, y = 0, z = 0, parent, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z); m.receiveShadow = true;
  parent?.add(m); return m;
}

// Carpet with a subtle woven pattern and aisle markings, drawn once.
function carpetTexture() {
  const t = staticTexture(512, 512, (c, w, h) => {
    c.fillStyle = '#121A36'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.05})`; c.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    c.strokeStyle = 'rgba(245,184,65,0.07)'; c.lineWidth = 3;
    for (let i = 0; i <= 8; i++) { c.beginPath(); c.moveTo(0, i * 64); c.lineTo(w, i * 64 + 32); c.stroke(); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10);
  return t;
}

function wallTexture() {
  const t = staticTexture(512, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#060A18'); g.addColorStop(1, '#0D1530');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(120,150,220,0.10)'; c.lineWidth = 2;
    for (let x = 0; x <= w; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    for (let y = 0; y <= h; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 2);
  return t;
}

// A soft dark ellipse on the floor under tables and people: cheap contact shadows for every quality level.
let shadowTex = null;
export function contactShadow(w, d, opacity = 0.55) {
  shadowTex ||= staticTexture(128, 128, (c, W, H) => {
    const g = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.55, 'rgba(0,0,0,0.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = -1;
  return m;
}

// ---------- props ----------
function laptop(color) {
  const g = new THREE.Group();
  box(0.34, 0.015, 0.24, M.std('#2B2F38', 0.35, 0.6), 0, 0.008, 0, g);
  const lid = new THREE.Group(); lid.position.set(0, 0.015, -0.115); lid.rotation.x = -0.32; g.add(lid);
  box(0.34, 0.22, 0.01, M.std('#2B2F38', 0.35, 0.6), 0, 0.11, 0, lid);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.19), M.glow(color, 0.55));
  screen.position.set(0, 0.11, 0.006); lid.add(screen);
  return g;
}
function bottle() {
  const g = new THREE.Group();
  cyl(0.032, 0.032, 0.2, M.std('#BFE3FF', 0.08, 0, { transparent: true, opacity: 0.55 }), 0, 0.1, 0, g);
  cyl(0.016, 0.016, 0.03, M.std('#1E6FD9', 0.4), 0, 0.215, 0, g);
  return g;
}
function notepad() {
  const g = new THREE.Group();
  box(0.21, 0.012, 0.29, M.std('#F2F2EE', 0.9), 0, 0.006, 0, g);
  const pen = cyl(0.005, 0.005, 0.14, M.std('#1A1A1A', 0.3, 0.4), 0.08, 0.016, 0, g); pen.rotation.x = Math.PI / 2;
  return g;
}

// A franchise table: team-coloured front skirt (facing the stage), a cloth top, a nameboard, props, chairs and people.
const CHAIR_GEO = (() => {
  const parts = [new THREE.BoxGeometry(0.48, 0.07, 0.46).translate(0, 0.46, 0), new THREE.BoxGeometry(0.48, 0.56, 0.07).translate(0, 0.76, -0.22).rotateX(0)];
  const legs = [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]].map(([x, z]) => new THREE.CylinderGeometry(0.018, 0.018, 0.44, 8).translate(x, 0.22, z));
  const all = [...parts, ...legs].map(g => g.toNonIndexed());
  const pos = [], norm = [];
  all.forEach(g => { pos.push(...g.attributes.position.array); norm.push(...g.attributes.normal.array); });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  return geo;
})();

export const SEAT_X = [0, -0.5, 0.5, -1.0, 1.0]; // primary bidder in the middle, then outwards
const SEAT_Z = -0.62;

export class Table {
  constructor(t, quality, api) {
    this.t = t; this.api = api;
    this.group = new THREE.Group();
    this.group.name = `table-${t.id}`;
    const cloth = M.std('#0E1428', 0.85);
    const skirtMat = M.std(t.color, 0.55);
    box(2.6, 0.05, 0.95, cloth, 0, 0.75, 0, this.group).castShadow = true;            // top
    this.skirt = box(2.6, 0.7, 0.03, skirtMat, 0, 0.37, 0.46, this.group);             // front panel, faces the stage
    this.skirt.castShadow = true;
    const cs = contactShadow(3.6, 2.4, 0.6); cs.position.set(0, 0.006, -0.25); this.group.add(cs);
    box(2.6, 0.06, 0.035, M.std(t.alt || t.color, 0.4, 0.2), 0, 0.69, 0.475, this.group); // trim
    box(0.04, 0.72, 0.9, cloth, -1.28, 0.37, 0, this.group); box(0.04, 0.72, 0.9, cloth, 1.28, 0.37, 0, this.group);
    // nameboard: a two-sided standee on the table, and a large logo panel on the skirt
    this.board = new Screen(512, 128, { emissive: false });
    const bmat = new THREE.MeshStandardMaterial({ map: this.board.texture, roughness: 0.5, emissive: '#ffffff', emissiveMap: this.board.texture, emissiveIntensity: 0.35 });
    const standee = new THREE.Group(); standee.position.set(0, 0.78, 0.3); this.group.add(standee);
    const f1 = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.22), bmat); f1.position.set(0, 0.12, 0.012); standee.add(f1);
    const f2 = f1.clone(); f2.rotation.y = Math.PI; f2.position.z = -0.012; standee.add(f2);
    box(0.88, 0.22, 0.02, M.std('#111', 0.5), 0, 0.12, 0, standee);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.475), bmat); front.position.set(0, 0.4, 0.477); this.group.add(front);
    // props
    const lap = laptop(t.color); lap.position.set(-0.65, 0.775, 0.05); lap.rotation.y = 0.15; this.group.add(lap);
    const lap2 = laptop(t.color); lap2.position.set(0.62, 0.775, 0.06); lap2.rotation.y = -0.12; this.group.add(lap2);
    const np = notepad(); np.position.set(0.05, 0.775, -0.05); np.rotation.y = 0.1; this.group.add(np);
    [-1.05, -0.22, 0.28, 1.06].forEach(x => { const b = bottle(); b.position.set(x, 0.775, 0.28); this.group.add(b); });
    // a glow under the table that lights up for the leading team
    this.glow = new THREE.Mesh(new THREE.CircleGeometry(2.2, 40), new THREE.MeshBasicMaterial({ color: t.color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.glow.rotation.x = -Math.PI / 2; this.glow.position.set(0, 0.012, -0.2); this.group.add(this.glow);
    this.reps = []; this.owner = null; this.quality = quality;
    // the bidding paddle (drawn once; it moves to whoever is the primary bidder)
    const pad = new THREE.Group();
    const tex = new Screen(256, 256, { emissive: false });
    const drawPad = () => { drawPaddle(tex.ctx, 256, 256, t); tex.texture.needsUpdate = true; };
    drawPaddle(tex.ctx, 256, 256, t, drawPad);
    const face = new THREE.MeshStandardMaterial({ map: tex.texture, transparent: true, alphaTest: 0.5, roughness: 0.45, side: THREE.DoubleSide, emissive: '#fff', emissiveMap: tex.texture, emissiveIntensity: 0.25 });
    const head = new THREE.Mesh(new THREE.CircleGeometry(0.12, 32), face);
    head.position.set(0, -0.3, 0); head.rotation.y = Math.PI / 2; head.castShadow = true;
    const stick = cyl(0.011, 0.011, 0.22, M.std('#2A1C10', 0.5), 0, -0.13, 0);
    pad.add(head, stick); pad.position.set(0, -0.06, 0.02);
    this.paddle = pad; this.paddleHead = head;
  }

  place(pos, lookTarget) {
    this.group.position.copy(pos);
    this.group.lookAt(lookTarget.x, 0, lookTarget.z);
    this.group.updateMatrixWorld(true);
    this.toStage = new THREE.Vector3(lookTarget.x - pos.x, 0, lookTarget.z - pos.z).normalize();
    this.side = new THREE.Vector3(this.toStage.z, 0, -this.toStage.x); // the table's local -x in world terms
  }
  local(x, y, z) { return this.group.localToWorld(new THREE.Vector3(x, y, z)); }

  // Seat (or clear) the franchise's people. The owner's name appears on the nameboard.
  setOwner(owner, mine, repCount) {
    const sig = `${owner}|${mine}|${repCount}`;
    if (sig === this.sig) return false;
    this.sig = sig; this.owner = owner; this.mine = mine;
    drawNameboard(this.board.ctx, 512, 128, this.t, owner, mine, () => { drawNameboard(this.board.ctx, 512, 128, this.t, owner, mine); this.board.texture.needsUpdate = true; });
    this.board.texture.needsUpdate = true;
    this.paddle.parent?.remove(this.paddle);
    this.reps.forEach(h => { this.group.remove(h.root); h.mesh.geometry.dispose(); });
    this.reps = [];
    if (!owner) return true;
    const n = Math.max(1, Math.min(5, repCount));
    for (let i = 0; i < n; i++) {
      const seed = [...this.t.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) + i * 101;
      const h = new Human(representative(seed, this.t.color, i === 0 ? 'bidder' : i === 1 ? 'owner' : 'analyst'));
      h.root.position.set(SEAT_X[i], 0.36, SEAT_Z);
      this.group.add(h.root);
      const idle = i === 0 ? 'seated' : ['seatedLaptop', 'seatedBack', 'seatedArmsCrossed', 'seatedLean'][(seed + i) % 4];
      h.idlePose = idle; h.setBase(idle); h.applyPoseNow(POSES[idle]);
      h.root.updateMatrixWorld(true);
      this.reps.push(h);
    }
    this.reps[0].attach('handR', this.paddle); // the paddle goes in the primary bidder's right hand
    return true;
  }

  // ---- reactions (visual only; the server state already decided what happened) ----
  // forward: the owner's own first-person seat, where an arm straight up would be out of view
  raisePaddle(strong = 1, forward = false) {
    const p = this.reps[0]; if (!p) return;
    p.gesture(forward ? [
      { t: 0, k: 14, pose: { shoulderR: [-1.95, 0.3, 0.05], elbowR: [-0.45, 0, 0], handR: [0.2, 0, 0] } },
      { t: 1.5, k: 5, pose: { shoulderR: [-1.7, 0.3, 0.05], elbowR: [-0.7, 0, 0] } }
    ] : [
      { t: 0, k: 14, pose: { shoulderR: [-2.75, 0.1, -0.18 * strong], elbowR: [-0.25, 0, 0], handR: [0.15, 0, 0], chest: [-0.05, 0, 0], spine: [0.02, 0, 0] } },
      { t: 1.5, k: 5, pose: { shoulderR: [-2.4, 0.1, -0.2], elbowR: [-0.6, 0, 0] } }
    ], 2.3, 'paddle');
    this.reps.slice(1).forEach((h, i) => h.gesture([{ t: 0.05 * i, k: 6, pose: { spine: [0.14, 0, 0], chest: [0.1, 0, 0] } }], 1.6, 'lean'));
  }
  celebrate() {
    this.reps.forEach((h, i) => {
      const clap = [];
      for (let k = 0; k < 10; k++) clap.push({ t: 0.1 + i * 0.04 + k * 0.2, k: 22, pose: {
        shoulderL: [-1.15, -0.1, k % 2 ? -0.35 : -0.15], elbowL: [-1.25, 0, 0], handL: [0, 0, 0],
        shoulderR: [-1.15, 0.1, k % 2 ? 0.35 : 0.15], elbowR: [-1.25, 0, 0], handR: [0, 0, 0], chest: [-0.06, 0, 0] } });
      clap.push({ t: 2.2 + i * 0.04, k: 6, pose: { neck: [0.25, 0, 0], head: [0.1, 0, 0] } }); // a nod
      clap.push({ t: 2.55 + i * 0.04, k: 6, pose: { neck: [-0.05, 0, 0] } });
      h.gesture(clap, 3.1, 'react');
      h.smileTarget = 1; setTimeout(() => (h.smileTarget = 0), 4500);
    });
  }
  disappointed() {
    this.reps.forEach((h, i) => h.gesture([
      { t: 0.15 + i * 0.07, k: 4, pose: { spine: [-0.12, 0, 0], chest: [-0.06, 0, 0], neck: [0.28, 0, 0], shoulderL: [-0.3, 0, 0.1], elbowL: [-1.3, 0, 0], shoulderR: [-0.3, 0, -0.1], elbowR: [-1.3, 0, 0] } }
    ], 2.4, 'react'));
  }
  outbid() {
    const p = this.reps[0]; if (!p) return;
    p.gesture([{ t: 0.1, k: 6, pose: { chest: [0.12, 0, 0], neck: [0.15, 0.25, 0] } }, { t: 0.6, k: 6, pose: { neck: [0.1, -0.25, 0] } }], 1.3, 'react');
    this.reps[1]?.gesture([{ t: 0.2, k: 6, pose: { neck: [0.05, -0.6, 0], spine: [0.05, -0.2, 0] } }], 1.8, 'react'); // turns to confer
  }
}

// ---------- the whole hall ----------
export function buildHall(scene, quality) {
  const out = { tables: new Map(), staff: [], lights: {}, screens: {}, anim: [] };

  // floor, walls, ceiling
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(70, 60), new THREE.MeshStandardMaterial({ map: carpetTexture(), roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.position.z = 4; scene.add(floor);
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.8 });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(40, 14), wallMat); back.position.set(0, 7, -13.4); scene.add(back);
  const sideMat = M.std('#070B1A', 0.9);
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(40, 14), sideMat); w.position.set(s * 18, 7, 4); w.rotation.y = -s * Math.PI / 2; scene.add(w);
    // vertical light strips on the side walls
    for (let i = 0; i < 6; i++) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 6), M.glow('#3D6BFF', 1.6));
      strip.position.set(s * 17.95, 4.5, -10 + i * 5.2); strip.rotation.y = -s * Math.PI / 2; scene.add(strip);
    }
  }
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(40, 14), sideMat); backWall.position.set(0, 7, 24); backWall.rotation.y = Math.PI; scene.add(backWall);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), M.std('#04060F', 1)); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 12, 4); scene.add(ceil);

  // stage: platform, glowing front edge, steps
  const stageMat = M.std('#0B1022', 0.35, 0.3);
  box(26, STAGE.top, 6.4, stageMat, 0, STAGE.top / 2, STAGE.z, scene);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(26, 0.06, 0.06), M.glow('#F5B841', 2.2)); edge.position.set(0, STAGE.top - 0.03, STAGE.front + 0.2); scene.add(edge);
  const edge2 = new THREE.Mesh(new THREE.BoxGeometry(26, 0.04, 0.04), M.glow('#3D6BFF', 2)); edge2.position.set(0, 0.03, STAGE.front + 0.25); scene.add(edge2);
  for (let i = 0; i < 2; i++) box(3.2, 0.2, 0.45, stageMat, 0, 0.1 + i * 0.2, STAGE.front + 0.6 - i * 0.4, scene);

  // the LED wall with its frame, and the fascia above
  out.screens.led = new Screen(1280, 720);
  const ledMat = new THREE.MeshBasicMaterial({ map: out.screens.led.texture, toneMapped: false });
  const led = new THREE.Mesh(new THREE.PlaneGeometry(LED.w, LED.h), ledMat); led.position.copy(LED.pos); scene.add(led);
  box(LED.w + 0.36, LED.h + 0.36, 0.3, M.std('#05070D', 0.4, 0.6), LED.pos.x, LED.pos.y, LED.pos.z - 0.17, scene);
  const fasciaTex = staticTexture(1024, 160, (c, w, h) => drawFascia(c, w, h, 'PLAYER AUCTION', 'LIVE · FRANCHISE BIDDING'));
  const fascia = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.4), new THREE.MeshBasicMaterial({ map: fasciaTex, toneMapped: false }));
  fascia.position.set(0, LED.pos.y + LED.h / 2 + 1.05, LED.pos.z + 0.05); scene.add(fascia);
  out.led = led;
  // A soft halo around the LED wall and a glow line along the stage: fake bloom that costs almost nothing.
  const haloTex = staticTexture(256, 128, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(120,160,255,0.55)'); g.addColorStop(1, 'rgba(120,160,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(LED.w * 1.9, LED.h * 1.9), new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  halo.position.set(LED.pos.x, LED.pos.y, LED.pos.z - 0.35); scene.add(halo);

  // side screens, angled towards the floor
  out.screens.left = new Screen(768, 500); out.screens.right = new Screen(768, 500);
  const sideScreens = [];
  for (const [s, scr] of [[-1, out.screens.left], [1, out.screens.right]]) {
    const g = new THREE.Group(); g.position.set(s * 9.6, 3.6, -11.2); g.rotation.y = -s * 0.5; scene.add(g);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 3.0), new THREE.MeshBasicMaterial({ map: scr.texture, toneMapped: false })); g.add(m);
    box(4.85, 3.25, 0.2, M.std('#05070D', 0.4, 0.6), 0, 0, -0.12, g);
    box(0.14, 2.2, 0.14, M.std('#222', 0.5, 0.6), 0, -2.5, -0.15, g);
    sideScreens.push(g);
  }
  out.sideScreens = sideScreens;

  // podium (lectern) with fascia, sound block, microphone; the auctioneer stands behind it
  const pod = new THREE.Group(); pod.position.copy(PODIUM); scene.add(pod);
  const wood = M.std('#5A3519', 0.45, 0.05), woodDark = M.std('#3A210E', 0.5);
  box(1.3, 1.05, 0.62, wood, 0, 0.525, 0, pod).castShadow = true;
  const pcs = contactShadow(2.4, 1.8, 0.6); pcs.position.set(0, 0.006, -0.3); pod.add(pcs);
  const topSlab = box(1.42, 0.06, 0.74, woodDark, 0, 1.08, -0.02, pod); topSlab.rotation.x = 0.06;
  const podTex = staticTexture(512, 256, (c, w, h) => drawFascia(c, w, h, 'AUCTION', ''));
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.5), new THREE.MeshStandardMaterial({ map: podTex, roughness: 0.4, emissive: '#fff', emissiveMap: podTex, emissiveIntensity: 0.5 }));
  plate.position.set(0, 0.62, 0.315); pod.add(plate);
  out.soundBlock = cyl(0.09, 0.1, 0.05, woodDark, -0.3, 1.135, 0.12, pod, 24); // placed under the gavel's strike point in arena.js
  const mic = new THREE.Group(); mic.position.set(0.34, 1.1, 0.1); pod.add(mic);
  cyl(0.05, 0.06, 0.03, M.std('#111', 0.3, 0.7), 0, 0.015, 0, mic);
  const neck = cyl(0.008, 0.008, 0.38, M.std('#222', 0.3, 0.8), 0, 0.2, 0.04, mic); neck.rotation.x = 0.35;
  cyl(0.022, 0.018, 0.08, M.std('#151515', 0.4, 0.5), 0, 0.38, 0.12, mic).rotation.x = 1.2;
  out.podium = pod;
  out.soundBlockWorld = new THREE.Vector3(); out.soundBlock.getWorldPosition(out.soundBlockWorld);

  // the auctioneer (an original character; see README for swapping in a licensed rigged model)
  const auc = new Human(auctioneerLook());
  auc.root.position.set(PODIUM.x, STAGE.top, PODIUM.z - 0.58);
  auc.root.rotation.y = 0.32; // angled a little towards the centre of the floor
  auc.setBase('podium'); auc.applyPoseNow(POSES.podium);
  scene.add(auc.root);
  // gavel in her right hand
  const gavel = new THREE.Group();
  const gh = cyl(0.045, 0.045, 0.16, M.std('#7A4A20', 0.4), 0, 0, 0, gavel, 18); gh.rotation.z = Math.PI / 2;
  [-0.08, 0.08].forEach(x => { const r = cyl(0.048, 0.048, 0.015, M.std('#C9A04A', 0.3, 0.7), x, 0, 0, gavel, 18); r.rotation.z = Math.PI / 2; });
  const handle = cyl(0.012, 0.014, 0.26, M.std('#5A3519', 0.4), 0, -0.13, 0, gavel); handle.rotation.x = 0;
  gh.position.y = 0; gavel.position.set(0, -0.08, 0.02);
  // the hammer head sits forward of the fist; the handle runs through the hand
  const gpivot = new THREE.Group(); gpivot.add(gavel); gpivot.rotation.x = Math.PI / 2; gavel.position.set(0, 0.18, 0);
  auc.attach('handR', gpivot);
  out.auctioneer = auc; out.gavel = gavel;

  // officials' table on stage right with two seated staff and laptops
  const off = new THREE.Group(); off.position.set(5.6, STAGE.top, -9.4); off.rotation.y = -0.25; scene.add(off);
  box(2.6, 0.05, 0.8, M.std('#E9ECF2', 0.6), 0, 0.75, 0, off);
  const ocs = contactShadow(3.4, 2.2, 0.55); ocs.position.set(0, 0.006, -0.25); off.add(ocs);
  box(2.6, 0.7, 0.03, M.std('#0F1C44', 0.5), 0, 0.37, 0.4, off);
  const offTex = staticTexture(512, 96, (c, w, h) => drawFascia(c, w, h, 'AUCTION OFFICIALS', ''));
  const offPlate = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.375), new THREE.MeshStandardMaterial({ map: offTex, emissive: '#fff', emissiveMap: offTex, emissiveIntensity: 0.4 }));
  offPlate.position.set(0, 0.42, 0.417); off.add(offPlate);
  [-0.6, 0.6].forEach((x, i) => {
    const l = laptop('#3D6BFF'); l.position.set(x, 0.775, 0.05); off.add(l);
    const h = new Human({ ...representative(900 + i * 7, '#0F1C44', 'owner'), jacket: '#0F1C44', lanyard: true, headset: i === 0 });
    h.root.position.set(x, 0.36, -0.62); h.idlePose = 'seatedLaptop'; h.setBase('seatedLaptop'); h.applyPoseNow(POSES.seatedLaptop);
    off.add(h.root); out.staff.push(h);
    const ch = new THREE.Mesh(CHAIR_GEO, M.std('#1A1F2E', 0.6)); ch.position.set(x, 0, -0.62); ch.castShadow = true; off.add(ch);
  });
  out.officials = off;

  // floor staff with headsets, and broadcast camera operators
  const crew = (x, z, ry, seed, headset = true) => {
    const h = new Human({ ...representative(seed, '#111', 'crew'), standing: true, jacket: '#16181F', shirt: '#16181F', pants: '#16181F', tie: null, headset, lanyard: true, jacketOpen: false });
    h.root.position.set(x, 0, z); h.root.rotation.y = ry; scene.add(h.root); out.staff.push(h);
    const sh = contactShadow(0.9, 0.9, 0.5); sh.position.set(x, 0.006, z); scene.add(sh);
    return h;
  };
  const tripodCam = (x, z, ry) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    for (let i = 0; i < 3; i++) { const leg = cyl(0.015, 0.015, 1.5, M.std('#222', 0.4, 0.6), Math.sin(i * 2.09) * 0.3, 0.72, Math.cos(i * 2.09) * 0.3, g); leg.rotation.set(Math.cos(i * 2.09) * 0.2, 0, -Math.sin(i * 2.09) * 0.2); }
    box(0.22, 0.26, 0.5, M.std('#1B1D22', 0.4, 0.4), 0, 1.55, 0, g);
    cyl(0.07, 0.08, 0.28, M.std('#0C0C0E', 0.2, 0.6), 0, 1.57, 0.36, g).rotation.x = Math.PI / 2;
    const tally = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), M.glow('#FF2B2B', 3)); tally.position.set(0, 1.72, 0.1); g.add(tally);
    return g;
  };
  out.cams = [tripodCam(-12.5, 6, 2.6), tripodCam(12.5, 6, -2.6), tripodCam(0.4, 14.5, Math.PI)];
  out.staff.push(crew(-12.5, 6.8, 2.6, 41, true), crew(12.5, 6.8, -2.6, 43, true), crew(0.4, 15.3, Math.PI, 47, true));
  out.staff.push(crew(-8.2, -6.2, 0.4, 53), crew(8.6, -6.0, -0.5, 59));
  // a camera jib by the stage
  const jib = new THREE.Group(); jib.position.set(10.5, 0, -3); scene.add(jib);
  cyl(0.12, 0.2, 1.6, M.std('#1B1D22', 0.4, 0.5), 0, 0.8, 0, jib);
  const arm = box(5.2, 0.12, 0.12, M.std('#2A2D35', 0.4, 0.6), -1.5, 1.7, 0, jib); arm.rotation.z = -0.25;
  const jcam = box(0.3, 0.25, 0.4, M.std('#111', 0.4, 0.4), -4, 2.4, 0, jib);
  out.anim.push(t => { jib.rotation.y = 0.4 + Math.sin(t * 0.13) * 0.35; arm.rotation.z = -0.25 + Math.sin(t * 0.21) * 0.06; jcam.position.y = 2.4 + Math.sin(t * 0.21) * 0.3; });

  // overhead truss with fixtures
  const truss = M.std('#30343C', 0.5, 0.7);
  for (const z of [-8.5, -2, 5]) {
    box(28, 0.3, 0.3, truss, 0, 9.5, z, scene);
    for (let x = -12; x <= 12; x += 3) {
      const fix = cyl(0.14, 0.2, 0.35, M.std('#16181D', 0.4, 0.6), x, 9.18, z, scene, 12);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.13, 16), M.glow(z === -8.5 ? '#FFE3A8' : '#BFD0FF', 2.4));
      lens.rotation.x = Math.PI / 2; lens.position.set(x, 8.99, z); scene.add(lens);
    }
  }

  // chairs: one InstancedMesh for every seat on the floor
  out.chairMesh = new THREE.InstancedMesh(CHAIR_GEO, M.std('#1A1F2E', 0.55, 0.1), 60);
  out.chairMesh.castShadow = true; out.chairMesh.receiveShadow = true; out.chairMesh.count = 0;
  scene.add(out.chairMesh);

  // audience/media seating at the back so the hall doesn't end in a void
  const rowMat = M.std('#151B30', 0.8);
  for (let r = 0; r < 3; r++) box(26, 0.45 + r * 0.45, 1.2, rowMat, 0, (0.45 + r * 0.45) / 2, 17 + r * 1.2, scene);

  // ---- lights ----
  const hemi = new THREE.HemisphereLight('#B8CAFF', '#2A1E2C', 0.9); scene.add(hemi);
  const key = new THREE.DirectionalLight('#FFF1DC', 1.6); key.position.set(-6, 14, 12); key.target.position.set(0, 0, -4);
  scene.add(key, key.target);
  key.shadow.camera.left = -18; key.shadow.camera.right = 18; key.shadow.camera.top = 16; key.shadow.camera.bottom = -14;
  key.shadow.camera.near = 2; key.shadow.camera.far = 50; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03;
  // Four lights in all (each extra light costs on every pixel): sky/ground fill, the key, a follow spot on the
  // auctioneer, and a spot that picks out the bidding team. Lights are never added or removed at runtime, because
  // that would recompile every shader; the team spot just fades its intensity.
  const aucSpot = new THREE.SpotLight('#FFE7C2', 38, 22, 0.32, 0.6, 1.4);
  aucSpot.position.set(-3, 9.2, -2.5); aucSpot.target.position.set(PODIUM.x, STAGE.top + 1.2, PODIUM.z - 0.3);
  scene.add(aucSpot, aucSpot.target);
  const teamSpot = new THREE.SpotLight('#ffffff', 0, 18, 0.22, 0.5, 1.2);
  teamSpot.position.set(0, 9.2, -2); scene.add(teamSpot, teamSpot.target);
  out.lights = { hemi, key, stageSpots: [aucSpot], teamSpot };
  return out;
}

// Where each table goes: the first half on a near arc, the rest on a far arc, all facing the stage.
export function tableLayout(n) {
  const front = Math.ceil(n / 2), backN = n - front;
  const arc = (count, r, spread) => Array.from({ length: count }, (_, i) => {
    const a = count === 1 ? 0 : -spread / 2 + (spread * i) / (count - 1);
    return new THREE.Vector3(ARC_CENTER.x + Math.sin(a) * r, 0, ARC_CENTER.z + Math.cos(a) * r);
  });
  const near = arc(front, 9.6, front > 3 ? 1.55 : 0.9), far = arc(backN, 14.2, backN > 3 ? 1.2 : 0.7);
  return [...near, ...far];
}
export const STAGE_LOOK = new THREE.Vector3(0, 0, -10.5);
