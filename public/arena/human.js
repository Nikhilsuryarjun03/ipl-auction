// Procedurally built human characters with a real bone skeleton (THREE.SkinnedMesh + THREE.Skeleton).
// Every body part is rigidly skinned to one bone and all parts are merged into a single mesh, so each person is one
// draw call. Animation is done on the bones: a base pose (seated or standing), one-shot gestures made of timed key
// poses that the bones blend towards (critically damped, so there are no sudden pose changes), plus additive layers
// for breathing, head/neck look-at, blinking and mouth movement.
//
// These are stylised characters, not photoreal scans. To use licensed rigged models instead, see docs in README
// ("3D arena: assets"); the Human API (setBase, gesture, lookAt, talk, attach) is what the rest of the arena uses.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const geoCache = new Map();
const cached = (key, make) => (geoCache.has(key) ? geoCache.get(key) : (geoCache.set(key, make()), geoCache.get(key)));
const G = {
  cap: (r, len) => cached(`c${r}|${len}`, () => new THREE.CapsuleGeometry(r, len, 5, 12)),
  sph: (r, ws = 14, hs = 10) => cached(`s${r}|${ws}`, () => new THREE.SphereGeometry(r, ws, hs)),
  box: (x, y, z) => cached(`b${x}|${y}|${z}`, () => new THREE.BoxGeometry(x, y, z)),
  cyl: (rt, rb, h) => cached(`y${rt}|${rb}|${h}`, () => new THREE.CylinderGeometry(rt, rb, h, 12)),
  hair: (r, cut) => cached(`h${r}|${cut}`, () => new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, cut)),
  torus: (r, t) => cached(`t${r}|${t}`, () => new THREE.TorusGeometry(r, t, 6, 16))
};

// One material for every person: colours come from the vertices.
export const humanMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.02 });

export const SKINS = ['#EAC09A', '#DDA77C', '#C98E62', '#B07A52', '#946243', '#7A4F35'];
export const HAIRS = ['#16100C', '#251B15', '#33261D', '#463324', '#5A5A5C', '#9C968E'];
const rnd = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647);

// Bones: [name, parent, x, y, z]. x > 0 is the character's left; the character faces +z.
function skeletonSpec(f) {
  const sw = f.female ? 0.9 : 1;
  return [
    ['hips', null, 0, f.standing ? 0.98 : 0.12, 0],
    ['spine', 'hips', 0, 0.08, 0], ['chest', 'spine', 0, 0.18, 0], ['neck', 'chest', 0, 0.2, 0], ['head', 'neck', 0, 0.1, 0],
    ['eyes', 'head', 0, 0.1, 0.088], ['mouth', 'head', 0, 0.042, 0.093],
    ['shoulderL', 'chest', 0.19 * sw, 0.14, 0], ['elbowL', 'shoulderL', 0, -0.28, 0], ['handL', 'elbowL', 0, -0.26, 0],
    ['shoulderR', 'chest', -0.19 * sw, 0.14, 0], ['elbowR', 'shoulderR', 0, -0.28, 0], ['handR', 'elbowR', 0, -0.26, 0],
    ['hipL', 'hips', 0.09, -0.02, 0], ['kneeL', 'hipL', 0, -0.42, 0], ['footL', 'kneeL', 0, -0.44, 0],
    ['hipR', 'hips', -0.09, -0.02, 0], ['kneeR', 'hipR', 0, -0.42, 0], ['footR', 'kneeR', 0, -0.44, 0]
  ];
}

// Body parts: [bone, geometry, colour, [x,y,z], [rx,ry,rz], [sx,sy,sz]]
function partsSpec(f) {
  const { skin, hair, jacket, shirt, pants, tie, shoes } = f;
  const sw = f.female ? 0.9 : 1, P = [];
  const add = (bone, geo, color, pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) => P.push([bone, geo, color, pos, rot, scl]);
  // torso
  add('hips', G.cap(0.13, 0.12), pants, [0, 0, 0], [0, 0, Math.PI / 2], [1, 1, 0.85]);
  add('spine', G.cap(0.125, 0.1), f.jacketOpen ? shirt : jacket, [0, 0.06, 0], [0, 0, 0], [1.12 * sw, 1, 0.78]);
  add('chest', G.cap(0.16, 0.16), jacket, [0, 0.07, 0], [0, 0, 0], [1.2 * sw, 1, 0.74]);
  add('chest', G.box(0.075, 0.15, 0.02), shirt, [0, 0.14, 0.112], [-0.12, 0, 0]);               // shirt / blouse at the collar
  add('chest', G.box(0.05, 0.05, 0.02), shirt, [0, 0.22, 0.1], [-0.12, 0, Math.PI / 4]);         // collar
  if (tie) add('chest', G.box(0.032, 0.17, 0.016), tie, [0, 0.085, 0.124], [-0.12, 0, 0]);     // tie
  if (f.lanyard) add('chest', G.box(0.05, 0.07, 0.01), '#F4F6FB', [0.04, -0.02, 0.125], [-0.1, 0, 0]); // ID badge
  add('chest', G.cap(0.06, 0.22), jacket, [0, 0.17, 0], [0, 0, Math.PI / 2], [1, 1.05 * sw, 0.9]); // shoulder line
  // neck and head
  add('neck', G.cyl(0.048, 0.055, 0.12), skin, [0, 0.03, 0]);
  add('head', G.sph(0.105, 18, 14), skin, [0, 0.085, 0.005], [0, 0, 0], [0.9, 1.1, 1]);
  add('head', G.sph(0.03), skin, [0, 0.02, 0.06], [0, 0, 0], [1.3, 0.8, 1]);                    // jaw/chin
  add('head', G.box(0.02, 0.036, 0.03), skin, [0, 0.083, 0.1], [0.25, 0, 0]);                     // nose
  add('head', G.sph(0.022), skin, [0.098, 0.085, 0], [0, 0, 0], [0.5, 1, 0.8]);                    // ears
  add('head', G.sph(0.022), skin, [-0.098, 0.085, 0], [0, 0, 0], [0.5, 1, 0.8]);
  add('head', G.box(0.036, 0.007, 0.012), hair, [0.037, 0.128, 0.092], [0, 0, -0.1]);             // brows
  add('head', G.box(0.036, 0.007, 0.012), hair, [-0.037, 0.128, 0.092], [0, 0, 0.1]);
  // hair styles
  if (f.hairStyle === 'bald') {
    add('head', G.hair(0.108, 1.0), hair, [0, 0.06, -0.012], [0.9, 0, 0], [0.95, 1, 1]);
  } else {
    add('head', G.hair(0.112, f.hairStyle === 'long' ? 1.45 : 1.2), hair, [0, 0.09, -0.006], [-0.15, 0, 0], [0.95, 1.08, 1.05]);
  }
  if (f.hairStyle === 'bun') add('head', G.sph(0.05), hair, [0, 0.14, -0.1]);
  if (f.hairStyle === 'long') add('head', G.cap(0.085, 0.12), hair, [0, 0.0, -0.06], [0.1, 0, 0], [1.15, 1, 0.6]);
  if (f.beard) add('head', G.sph(0.075), hair, [0, 0.03, 0.045], [0, 0, 0], [1.05, 0.75, 0.75]);
  if (f.glasses) {
    add('head', G.torus(0.023, 0.0035), '#1A1A1A', [0.037, 0.1, 0.097]);
    add('head', G.torus(0.023, 0.0035), '#1A1A1A', [-0.037, 0.1, 0.097]);
    add('head', G.box(0.02, 0.004, 0.004), '#1A1A1A', [0, 0.1, 0.1]);
  }
  if (f.earrings) {
    add('head', G.sph(0.009), '#E9C46A', [0.1, 0.05, 0.005]);
    add('head', G.sph(0.009), '#E9C46A', [-0.1, 0.05, 0.005]);
  }
  if (f.headset) add('head', G.torus(0.11, 0.008), '#222', [0, 0.1, 0], [0, Math.PI / 2, 0], [1, 1.05, 1]);
  // eyes (blink by scaling the eyes bone) and mouth (opens by scaling the mouth bone)
  for (const x of [0.037, -0.037]) {
    add('eyes', G.sph(0.017, 10, 8), '#F4F1EC', [x, 0, 0], [0, 0, 0], [1, 0.75, 0.5]);
    add('eyes', G.sph(0.009, 8, 6), '#1E140E', [x, 0, 0.008]);
  }
  add('mouth', G.box(0.042, 0.01, 0.012), '#7C3B33');
  // arms
  for (const s of ['L', 'R']) {
    add(`shoulder${s}`, G.cap(0.05, 0.2), jacket, [0, -0.14, 0]);
    add(`elbow${s}`, G.cap(0.044, 0.18), jacket, [0, -0.12, 0]);
    add(`elbow${s}`, G.cyl(0.04, 0.04, 0.025), shirt, [0, -0.235, 0]); // cuff
    add(`hand${s}`, G.cap(0.034, 0.05), skin, [0, -0.055, 0.004], [0, 0, 0], [1.05, 1, 0.62]);
    add(`hand${s}`, G.cap(0.013, 0.03), skin, [s === 'L' ? -0.03 : 0.03, -0.03, 0.02], [0.5, 0, 0]); // thumb
  }
  // legs
  for (const s of ['L', 'R']) {
    add(`hip${s}`, G.cap(0.068, 0.3), pants, [0, -0.2, 0]);
    add(`knee${s}`, G.cap(0.055, 0.32), pants, [0, -0.2, 0]);
    add(`foot${s}`, G.box(0.09, 0.06, 0.25), shoes, [0, -0.03, 0.07]);
  }
  return P;
}

const tmpColor = new THREE.Color();
function buildSkinnedMesh(f) {
  const bones = [], byName = {};
  for (const [name, parent, x, y, z] of skeletonSpec(f)) {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z);
    if (parent) byName[parent].add(b);
    bones.push(b); byName[name] = b;
  }
  byName.hips.updateMatrixWorld(true);
  const index = new Map(bones.map((b, i) => [b.name, i]));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pieces = partsSpec(f).map(([bone, geo, color, pos, rot, scl]) => {
    const g = geo.clone();
    g.deleteAttribute('uv');
    m.compose(new THREE.Vector3(...pos), q.setFromEuler(e.set(...rot)), new THREE.Vector3(...scl));
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(byName[bone].matrixWorld, m));
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    tmpColor.set(color).convertSRGBToLinear();
    const bi = index.get(bone);
    for (let i = 0; i < n; i++) { col.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3); si[i * 4] = bi; sw[i * 4] = 1; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    return g;
  });
  const geometry = mergeGeometries(pieces);
  pieces.forEach(p => p.dispose());
  const mesh = new THREE.SkinnedMesh(geometry, humanMaterial);
  mesh.add(byName.hips);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  // Arms move well outside the bind pose, so give culling a generous bound.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, f.standing ? 1.1 : 0.4, 0.1), 1.5);
  mesh.castShadow = true; mesh.receiveShadow = false;
  return { mesh, bones: byName };
}

// ---------- poses ----------
// A pose maps bone names to [x, y, z] Euler angles. mirror() turns a left-arm pose into the matching right-arm one.
export const mirror = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k.replace(/L$/, 'R'), [v[0], -v[1], -v[2]]]));
const SEATED_LEGS = { hipL: [-1.52, 0.06, 0.05], kneeL: [1.5, 0, 0], footL: [0.05, 0, 0], hipR: [-1.52, -0.06, -0.05], kneeR: [1.5, 0, 0], footR: [0.05, 0, 0] };
export const POSES = {
  seated: { ...SEATED_LEGS, spine: [0.04, 0, 0], chest: [0.05, 0, 0],
    shoulderL: [-0.42, 0, 0.12], elbowL: [-1.15, 0, 0], handL: [0.1, 0, 0], shoulderR: [-0.42, 0, -0.12], elbowR: [-1.15, 0, 0], handR: [0.1, 0, 0] },
  seatedLean: { ...SEATED_LEGS, spine: [0.12, 0, 0], chest: [0.12, 0, 0],
    shoulderL: [-0.55, 0, 0.1], elbowL: [-1.05, 0, 0], shoulderR: [-0.55, 0, -0.1], elbowR: [-1.05, 0, 0] },
  seatedBack: { ...SEATED_LEGS, spine: [-0.08, 0, 0], chest: [-0.04, 0, 0],
    shoulderL: [-0.2, 0, 0.12], elbowL: [-1.4, 0, 0], shoulderR: [-0.2, 0, -0.12], elbowR: [-1.4, 0, 0] },
  seatedArmsCrossed: { ...SEATED_LEGS, spine: [-0.03, 0, 0], chest: [0, 0, 0],
    shoulderL: [-0.55, 0, -0.42], elbowL: [-1.95, 0.2, 0], shoulderR: [-0.55, 0, 0.42], elbowR: [-1.95, -0.2, 0] },
  seatedLaptop: { ...SEATED_LEGS, spine: [0.1, 0, 0], chest: [0.08, 0, 0],
    shoulderL: [-0.62, 0, 0.18], elbowL: [-0.95, 0, 0], shoulderR: [-0.62, 0, -0.18], elbowR: [-0.95, 0, 0] },
  standing: { spine: [0, 0, 0], chest: [0.02, 0, 0],
    shoulderL: [-0.05, 0, 0.08], elbowL: [-0.12, 0, 0], shoulderR: [-0.05, 0, -0.08], elbowR: [-0.12, 0, 0] },
  // auctioneer behind the podium: both forearms forward on the lectern, gavel in the right hand
  podium: { spine: [0.04, 0, 0], chest: [0.04, 0, 0],
    shoulderL: [-0.55, 0, 0.1], elbowL: [-0.95, 0, 0], handL: [0.1, 0, 0],
    shoulderR: [-0.5, 0, -0.12], elbowR: [-1.0, 0, 0], handR: [0.25, 0, 0] }
};

const QI = new THREE.Quaternion();
const toQuat = (v, out = new THREE.Quaternion()) => (v ? out.setFromEuler(new THREE.Euler(v[0], v[1], v[2])) : out.copy(QI));
const ANIM_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulderL', 'elbowL', 'handL', 'shoulderR', 'elbowR', 'handR', 'hipL', 'kneeL', 'footL', 'hipR', 'kneeR', 'footR'];

export class Human {
  // f: { standing, female, skin, hair, hairStyle, jacket, shirt, pants, tie, shoes, glasses, beard, earrings, lanyard, headset, height, seed }
  constructor(f) {
    this.f = f;
    const { mesh, bones } = buildSkinnedMesh(f);
    this.mesh = mesh; this.bones = bones;
    this.root = new THREE.Group();
    this.root.add(mesh);
    this.root.scale.setScalar(f.height || 1);
    const r = rnd(f.seed || 7);
    this.phase = r() * 100;
    this.pq = Object.fromEntries(ANIM_BONES.map(n => [n, new THREE.Quaternion()]));
    this.base = POSES[f.standing ? 'standing' : 'seated'];
    this.gestures = [];       // active one-shot gestures: { frames, t, end, k }
    this.look = { target: null, yaw: 0, pitch: 0, wander: 0, wy: 0, wp: 0 };
    this.blink = { next: 1 + r() * 4, t: 0 };
    this.talk = { until: 0, level: 0, pulse: 0 };
    this.smile = 0; this.smileTarget = 0;
    this.k = 7;               // default blend speed
    this.rand = r;
    this.applyPoseNow(this.base);
  }

  // Snap to a pose (used when building and on reconnect, so late joiners never see an animation that already happened).
  applyPoseNow(pose) { for (const n of ANIM_BONES) toQuat(pose[n], this.pq[n]); this.writeBones(0); }

  setBase(name, k) { this.base = typeof name === 'string' ? POSES[name] : name; if (k) this.k = k; }

  // A gesture is a list of { t, pose, k } key poses. The latest key whose time has passed is the target; after `end`
  // seconds the gesture is dropped and the bones blend back to the base pose. Later gestures override earlier ones per bone,
  // so a rapid second bid simply redirects the arm from wherever it is.
  gesture(frames, end, tag) {
    if (tag) this.gestures = this.gestures.filter(g => g.tag !== tag);
    this.gestures.push({ frames, end, t: 0, tag });
  }
  stopGesture(tag) { this.gestures = this.gestures.filter(g => g.tag !== tag); }

  lookAt(v) { this.look.target = v ? v.clone() : null; }
  say(seconds) { this.talk.until = performance.now() / 1000 + seconds; }
  syllable() { this.talk.pulse = 1; }
  attach(boneName, obj) { this.bones[boneName].add(obj); return obj; }

  update(dt, time) {
    // 1. target pose: base, then active gestures in order
    const target = { ...this.base };
    let k = this.k;
    this.gestures = this.gestures.filter(g => (g.t += dt) < g.end);
    for (const g of this.gestures) {
      let cur = null;
      for (const fr of g.frames) if (fr.t <= g.t) cur = fr;
      if (cur) { Object.assign(target, cur.pose); k = cur.k || k; }
    }
    // 2. blend each bone towards its target (exponential smoothing on quaternions)
    const a = 1 - Math.exp(-k * dt), tq = new THREE.Quaternion();
    for (const n of ANIM_BONES) this.pq[n].slerp(toQuat(target[n], tq), a);
    // 3. look-at (yaw/pitch relative to the chest), smoothed; wander around the room when there is no target
    const L = this.look;
    let yaw = 0, pitch = 0;
    if (L.target) {
      const p = this.bones.chest.worldToLocal(L.target.clone());
      yaw = THREE.MathUtils.clamp(Math.atan2(p.x, p.z), -1.25, 1.25);
      pitch = THREE.MathUtils.clamp(Math.atan2(p.y - 0.32, Math.hypot(p.x, p.z)), -0.6, 0.45);
    }
    L.wander -= dt;
    if (L.wander <= 0) { L.wander = 1.5 + this.rand() * 4; L.wy = (this.rand() - 0.5) * 0.5; L.wp = (this.rand() - 0.5) * 0.18; }
    const s = 1 - Math.exp(-5 * dt);
    L.yaw += (yaw + L.wy * (L.target ? 0.25 : 1) - L.yaw) * s;
    L.pitch += (pitch + L.wp - L.pitch) * s;
    this.time = time;
    this.writeBones(dt);
  }

  writeBones(dt) {
    const b = this.bones, t = (this.time || 0) + this.phase, L = this.look;
    for (const n of ANIM_BONES) b[n].quaternion.copy(this.pq[n]);
    // breathing and a little posture movement
    const breathe = Math.sin(t * 1.5) * 0.012;
    b.chest.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-breathe, Math.sin(t * 0.21) * 0.02, Math.sin(t * 0.33) * 0.01)));
    if (this.f.standing) b.hips.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.sin(t * 0.17) * 0.03, Math.sin(t * 0.13) * 0.015)));
    // head and neck share the look rotation
    b.neck.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-L.pitch * 0.4, L.yaw * 0.45, 0)));
    b.head.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-L.pitch * 0.6 - this.talk.level * 0.03, L.yaw * 0.55, 0)));
    // blinking
    const B = this.blink;
    B.next -= dt;
    if (B.next <= 0) { B.t = 0.13; B.next = 2 + this.rand() * 4.5; }
    B.t -= dt;
    b.eyes.scale.y = B.t > 0 ? 0.12 : 1;
    // mouth: opens with syllable pulses while speaking, smiles on a win
    const T = this.talk, now = performance.now() / 1000;
    const speaking = now < T.until;
    const wobble = speaking ? 0.35 + 0.35 * Math.abs(Math.sin(now * 11.3 + Math.sin(now * 3.7) * 2)) : 0;
    T.pulse = Math.max(0, T.pulse - dt * 6);
    const open = Math.max(wobble, T.pulse * 0.9);
    T.level += (open - T.level) * (1 - Math.exp(-22 * (dt || 0.016)));
    this.smile += (this.smileTarget - this.smile) * (1 - Math.exp(-4 * (dt || 0.016)));
    b.mouth.scale.set(1 + this.smile * 0.35, 1 + T.level * 3.2, 1);
  }
}

// ---------- character presets ----------
export function representative(seed, teamColor, role) {
  const r = rnd(seed * 97 + 13);
  const pick = a => a[Math.floor(r() * a.length)];
  const female = r() < 0.3;
  const suit = role === 'owner' || role === 'bidder';
  const jackets = suit ? ['#1C2438', '#23262E', '#2F3440', '#162036', '#3B3F4A'] : [teamColor, teamColor, '#1C2438', '#E9ECF2'];
  const jacket = pick(jackets);
  return {
    seed, female, skin: pick(SKINS), hair: pick(HAIRS),
    hairStyle: female ? pick(['long', 'bun', 'long']) : pick(['short', 'short', 'bald', 'short']),
    jacket, shirt: suit ? pick(['#F4F6FB', '#DCE8F7', '#F4F6FB']) : jacket === teamColor ? '#F4F6FB' : teamColor,
    pants: pick(['#1B1F2A', '#2A2E38', '#3A3328', '#1E2433']), shoes: '#141414',
    tie: suit && !female && r() < 0.55 ? pick([teamColor, '#7A1E2B', '#1E3A7A']) : null,
    jacketOpen: !suit, glasses: r() < 0.3, beard: !female && r() < 0.3, earrings: female && r() < 0.6,
    lanyard: true, height: 0.96 + r() * 0.08
  };
}

export function auctioneerLook() {
  return { standing: true, female: true, seed: 4242, skin: '#D9A07A', hair: '#1E1510', hairStyle: 'bun', jacket: '#141C33',
    shirt: '#D9D4CB', pants: '#141C33', shoes: '#111', tie: null, earrings: true, glasses: false, height: 1.0 };
}
