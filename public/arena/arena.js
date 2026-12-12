// The 3D auction arena. app.js stays the source of truth: it owns the socket, the server state and the HUD. This module
// only *watches* that state (sync() after every update) and turns changes into animation, camera work and sound.
// It never sends anything to the server, and nothing here decides an outcome: a paddle only goes up after the server
// has accepted the bid, and the gavel only falls once the server has already sold the player.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildHall, Table, tableLayout, STAGE_LOOK, SEAT_X, LED } from './hall.js';
import { POSES } from './human.js';
import { drawLED, drawPurses, drawLadder } from './screens.js';
import { Director } from './director.js';
import { HallSound } from './sound.js';

export const QUALITY = {
  ultra: { dpr: 2, shadows: 2048, bloom: true, reps: 5, label: 'Ultra' },
  high: { dpr: 1.5, shadows: 0, bloom: false, reps: 4, label: 'High' },
  medium: { dpr: 1.25, shadows: 0, bloom: false, reps: 3, label: 'Medium' },
  low: { dpr: 1, shadows: 0, bloom: false, reps: 2, label: 'Low' }
};
export function autoQuality() {
  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;
  const mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 4;
  if (mobile) return mem >= 6 && cores >= 8 ? 'medium' : 'low';
  return mem >= 8 && cores >= 8 ? 'high' : 'medium';
}
export function webglOk() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const nowS = () => performance.now() / 1000;
const quatToArr = q => { const e = new THREE.Euler().setFromQuaternion(q); return [e.x, e.y, e.z]; };

export async function createArena(container, api, settings) {
  const loadSteps = [], tStart = performance.now();
  const progress = (step, pct) => { loadSteps.push([step, Math.round(performance.now() - tStart)]); api.progress?.(step, pct); };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let quality = QUALITY[settings.quality] ? settings.quality : autoQuality();
  let Q = QUALITY[quality];

  progress('Starting the renderer', 0.2);
  const renderer = new THREE.WebGLRenderer({ antialias: quality !== 'low', powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFShadowMap; // real-time shadows are Ultra only; every tier has baked contact shadows
  renderer.info.autoReset = false; // count every pass of a frame, not just the last
  container.appendChild(renderer.domElement);
  renderer.domElement.className = 'arena-canvas';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#03050C');
  scene.fog = new THREE.Fog('#03050C', 26, 60);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;
  const camera = new THREE.PerspectiveCamera(46, innerWidth / innerHeight, 0.05, 120);
  camera.position.set(0, 9, 30);

  await frame(); progress('Building the hall', 0.4);
  const hall = buildHall(scene, Q);
  const auc = hall.auctioneer;

  await frame(); progress('Setting up the cameras', 0.6);
  const director = new Director(camera, renderer.domElement, hall, { reduced });
  const sound = new HallSound(api.sfx);

  // ---- post-processing ----
  let composer = null, bloom = null;
  function setupComposer() {
    composer?.dispose?.(); composer = null; bloom = null;
    if (!Q.bloom) return;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: quality === 'ultra' ? 4 : 0 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.45, 0.9);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }

  // ---- quality and size ----
  let dprScale = 1, adaptive = true, shadowsOn = null, repsShown = null;
  function applyQuality() {
    Q = QUALITY[quality];
    // Switching shadows on or off recompiles every shader, so only do it when that setting actually changes.
    if (shadowsOn !== !!Q.shadows) {
      shadowsOn = !!Q.shadows;
      renderer.shadowMap.enabled = shadowsOn; hall.lights.key.castShadow = shadowsOn;
      if (shadowsOn) { hall.lights.key.shadow.mapSize.set(Q.shadows, Q.shadows); hall.lights.key.shadow.map?.dispose(); hall.lights.key.shadow.map = null; }
      scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    }
    setupComposer(); resize();
    if (repsShown !== Q.reps) { repsShown = Q.reps; seatTables(true); }
  }
  function resize() {
    const w = container.clientWidth || innerWidth, h = container.clientHeight || innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, Q.dpr) * dprScale;
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    composer?.setPixelRatio(dpr); composer?.setSize(w, h);
    if (bloom) bloom.setSize(Math.round(w * dpr * 0.5), Math.round(h * dpr * 0.5)); // the glow is soft anyway: half resolution
    camera.aspect = w / h;
    // keep the stage in frame on portrait screens
    camera.filmGauge = 35; camera.zoom = w / h < 1 ? Math.max(0.55, w / h * 1.05) : 1;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  // ---- tables ----
  const tables = new Map();
  let tableSig = '';
  function layoutTables(s) {
    const shown = s.teams.length <= 12 ? s.teams : s.teams.filter(t => t.owner && !t.removed).slice(0, 12);
    const sig = shown.map(t => t.id).join(',');
    if (sig === tableSig) return;
    tableSig = sig;
    tables.forEach(t => scene.remove(t.group)); tables.clear();
    const spots = tableLayout(shown.length);
    shown.forEach((t, i) => {
      const tb = new Table(t, Q, api);
      tb.place(spots[i], STAGE_LOOK);
      scene.add(tb.group); tables.set(t.id, tb);
    });
    seatTables(true);
  }
  function seatTables(force) {
    const s = api.state(); if (!s) return;
    const myTeam = api.me()?.teamId;
    let chairs = 0;
    const m = new THREE.Matrix4();
    tables.forEach((tb, id) => {
      const t = s.teams.find(x => x.id === id);
      const owner = t?.owner && !t.removed ? t.owner : null;
      if (force) tb.sig = '';
      tb.setOwner(owner, id === myTeam, Q.reps);
      for (let i = 0; i < Math.max(Q.reps, 3); i++) {
        if (chairs >= hall.chairMesh.instanceMatrix.count) break;
        m.makeTranslation(SEAT_X[i], 0, -0.62).premultiply(tb.group.matrixWorld);
        hall.chairMesh.setMatrixAt(chairs++, m);
      }
    });
    hall.chairMesh.count = chairs; hall.chairMesh.instanceMatrix.needsUpdate = true;
    applyOwnerHead();
  }
  const ownedTables = () => [...tables.values()].filter(t => t.reps.length);

  // In the owner's first-person seat, the primary bidder is "you": hide their head so the camera can sit there.
  let hiddenHead = null;
  function applyOwnerHead() {
    if (hiddenHead) { hiddenHead.bones.head.scale.setScalar(1); hiddenHead = null; }
    if (director.mode !== 'owner') return;
    const tb = tables.get(api.me()?.teamId);
    const p = tb?.reps[0]; if (!p) return;
    p.bones.head.scale.setScalar(0.001); hiddenHead = p;
    director.ownerTable = tb;
  }

  // ---- the auctioneer's gestures ----
  const POD = { shoulderR: [-0.5, 0, -0.12], elbowR: [-1.0, 0, 0], handR: [0.25, 0, 0] };
  // The strike pose (solved offline against this skeleton): the hammer head meets the top of the sound block.
  const CONTACT = { shoulderR: [-0.7, 0, -0.12], elbowR: [-0.85, 0, 0], handR: [1.0, 0, 0], chest: [0.08, 0, 0] };
  (function placeSoundBlock() {
    scene.updateMatrixWorld(true);
    auc.applyPoseNow({ ...POSES.podium, ...CONTACT }); auc.root.updateMatrixWorld(true);
    const head = V(); hall.gavel.getWorldPosition(head);
    const local = hall.podium.worldToLocal(head);
    hall.soundBlock.position.x = local.x; hall.soundBlock.position.z = local.z;
    hall.soundBlock.getWorldPosition(hall.soundBlockWorld);
    auc.applyPoseNow(POSES.podium);
  })();
  // Point the left arm at a world position (an approximate IK: aim the upper arm, slight bend at the elbow).
  function pointAt(world) {
    const chest = auc.bones.chest, sh = auc.bones.shoulderL;
    chest.updateWorldMatrix(true, false);
    const local = chest.worldToLocal(world.clone()).sub(sh.position).normalize();
    local.y = Math.max(local.y, -0.25); local.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), local);
    return { shoulderL: quatToArr(q), elbowL: [-0.18, 0, 0], handL: [0, 0, 0] };
  }
  function tableHead(tb) { return tb ? tb.local(0, 1.25, -0.6) : V(0, 1.2, 4); }
  function aucPoint(tb, hold = 1.8, tag = 'point') {
    if (!tb) return;
    const p = pointAt(tableHead(tb));
    auc.gesture([{ t: 0, k: 9, pose: { ...p, chest: [0.02, 0.12, 0] } }], hold, tag);
    auc.lookAt(tableHead(tb)); lookUntil = nowS() + hold + 0.8;
  }
  function aucIntro() {
    const toLed = pointAt(LED.pos.clone().add(V(0, -0.8, 0)));
    auc.gesture([
      { t: 0, k: 6, pose: { ...toLed, elbowL: [-0.35, 0, 0], chest: [0, 0.25, 0] } },
      { t: 1.4, k: 5, pose: { shoulderL: [-0.9, -0.3, 0.6], elbowL: [-0.6, 0, 0], chest: [0, 0, 0] } }
    ], 2.6, 'point');
    auc.lookAt(LED.pos.clone()); lookUntil = nowS() + 1.4;
  }
  function aucGavelReady() {
    auc.gesture([{ t: 0, k: 7, pose: { shoulderR: [-1.1, 0, -0.15], elbowR: [-1.3, 0, 0], handR: [0.5, 0, 0] } }], 1.4, 'gavel');
  }
  // The strike: wind up, then a fast drop onto the sound block. Returns the time of contact (seconds from now).
  function aucStrike() {
    const contact = reduced ? 0.12 : 0.5;
    auc.gesture([
      { t: 0, k: 12, pose: { shoulderR: [-1.6, 0, -0.2], elbowR: [-1.5, 0, 0], handR: [-0.2, 0, 0], chest: [-0.04, 0, 0] } },
      { t: contact - 0.09, k: 45, pose: CONTACT },
      { t: contact + 0.4, k: 6, pose: POD }
    ], contact + 1.2, 'gavel');
    return contact;
  }
  function aucShake() {
    auc.gesture([
      { t: 0, k: 8, pose: { neck: [0, 0.22, 0], shoulderL: [-0.6, 0, 0.35], elbowL: [-0.9, 0, 0] } },
      { t: 0.3, k: 8, pose: { neck: [0, -0.22, 0] } }, { t: 0.6, k: 8, pose: { neck: [0, 0.18, 0] } }, { t: 0.9, k: 6, pose: { neck: [0, 0, 0] } }
    ], 1.4, 'point');
  }
  let lookUntil = 0;

  // ---- reps looking around ----
  const aucHead = V();
  function updateLooks(time) {
    auc.bones.head.getWorldPosition(aucHead);
    const s = api.state();
    const leadT = tables.get(s?.leader), winT = s?.result?.sold && tables.get(s.result.teamId);
    tables.forEach(tb => tb.reps.forEach((h, i) => {
      if (time < (h.nextLook || 0)) return;
      h.nextLook = time + 2 + Math.random() * 4;
      const r = Math.random();
      if (winT && winT !== tb) h.lookAt(tableHead(winT));
      else if (r < 0.65 || i === 0) h.lookAt(aucHead);
      else if (r < 0.85) h.lookAt(LED.pos);
      else if (leadT && leadT !== tb) h.lookAt(tableHead(leadT));
      else h.lookAt(null);
    }));
    hall.staff.forEach(h => { if (time > (h.nextLook || 0)) { h.nextLook = time + 3 + Math.random() * 5; h.lookAt(Math.random() < 0.6 ? aucHead : null); } });
    if (time > lookUntil) {
      lookUntil = time + 2.5 + Math.random() * 2;
      const own = ownedTables();
      const ask = seen.askTeam && tables.get(seen.askTeam);
      auc.lookAt(ask ? tableHead(ask) : leadT && Math.random() < 0.5 ? tableHead(leadT) : own.length && Math.random() < 0.6 ? tableHead(own[Math.floor(Math.random() * own.length)]) : V(0, 1.4, 6));
    }
  }

  // ---- the event bridge: server state -> animation ----
  const seen = { first: true, lot: null, bidKey: '', resultKey: '', rtmKey: '', lineKey: '', paused: false, lastBidAt: 0, askTeam: null };
  const anim = { revealAt: -99, bidAt: -99, resultAt: -99, rtmAt: -99, spent: null, strikeAt: 0 };
  const timers = new Set();
  const later = (sec, fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, sec * 1000); timers.add(id); };
  let visible = true;

  function sync() {
    const s = api.state();
    if (!s || s.phase !== 'auction') return;
    layoutTables(s); seatTables(false);
    const lot = s.lot;
    const now = nowS(), msNow = performance.now();
    const first = seen.first; seen.first = false;
    if (!lot) { renderScreens(); return; }

    // a new player on the block
    if (lot.id !== seen.lot) {
      seen.lot = lot.id; seen.bidKey = ''; seen.resultKey = ''; seen.rtmKey = '';
      tables.forEach(tb => tb.reps.forEach(h => { h.stopGesture('paddle'); h.stopGesture('react'); h.smileTarget = 0; }));
      if (first) anim.revealAt = msNow - 5000;
      else {
        anim.revealAt = msNow;
        aucIntro();
        director.sequence([['led', null, { kind: 'cut', hold: 2.6, priority: 2 }], ['auctioneer', null, { dur: 1.4, hold: 2.6, priority: 1 }]]);
      }
    }

    // an accepted bid (the server has already moved the leader)
    const bidKey = s.bid != null ? `${lot.id}|${s.bid}|${s.leader}` : '';
    if (bidKey && bidKey !== seen.bidKey) {
      const prevLeader = seen.leader;
      seen.bidKey = bidKey; seen.leader = s.leader;
      const tb = tables.get(s.leader);
      anim.bidAt = msNow;
      if (!first && tb) {
        tb.raisePaddle(1, director.mode === 'owner' && tb === director.ownerTable);
        const pp = V(); (tb.paddleHead || tb.group).getWorldPosition(pp); later(0.15, () => sound.whoosh(pp));
        if (prevLeader && prevLeader !== s.leader) tables.get(prevLeader)?.outbid();
        later(0.35, () => aucPoint(tb, 1.6));
        const rapid = now - seen.lastBidAt < 1.4;
        seen.lastBidAt = now;
        const mine = s.leader === api.me()?.teamId && director.mode === 'owner';
        if (!mine) {
          if (rapid) director.go('table', tb, { kind: 'move', dur: 0.55, hold: 1.7, priority: 2 });
          else director.sequence([[Math.random() < 0.5 ? 'paddle' : 'table', tb, { kind: 'cut', hold: 1.9, priority: 2 }], ['auctioneer', null, { kind: 'cut', hold: 2.2, priority: 1 }]]);
        }
        sound.excite(Math.min(1, (s.bids?.length || 1) / 6), 1.5);
        focusUntil = now + 1.8; focusTable = tb;
      }
    } else if (!bidKey) seen.leader = null;

    // Right to Match decisions
    const rtmKey = s.status === 'rtm' ? `${lot.id}|${s.rtm.step}|${s.rtm.price}` : '';
    if (rtmKey && rtmKey !== seen.rtmKey) {
      seen.rtmKey = rtmKey; anim.rtmAt = first ? msNow - 5000 : msNow;
      const decider = tables.get(s.rtm.step === 'raise' ? s.rtm.winner : s.rtm.team);
      if (!first && decider) { aucPoint(decider, 2.5); director.sequence([['led', null, { kind: 'cut', hold: 2, priority: 2 }], ['table', decider, { dur: 1.2, hold: 3, priority: 2 }]]); }
    }

    // the result: SOLD (gavel strike) or UNSOLD
    const r = s.result;
    const resultKey = r ? `${lot.id}|${r.sold ? r.teamId : 'unsold'}` : '';
    if (resultKey && resultKey !== seen.resultKey) {
      seen.resultKey = resultKey;
      if (first) { anim.resultAt = msNow - 5000; }
      else if (r.sold) {
        const contact = aucStrike();
        anim.resultAt = msNow + contact * 1000; // the LED flips to SOLD on contact
        director.sequence([['gavel', null, { kind: 'cut', hold: contact + 1.1, priority: 3 }],
          ['winner', tables.get(r.teamId), { kind: 'cut', hold: 2.8, priority: 3 }],
          ['led', null, { kind: 'move', dur: 1.3, hold: 2.6, priority: 2 }]]);
        later(contact, () => {
          api.sfx.gavel(); director.punch(0.06);
          const wt = tables.get(r.teamId);
          const wp = wt ? wt.local(0, 1.2, 0) : V();
          sound.applause(wp, 3.4, 1);
          wt?.celebrate();
          const bidders = new Set((s.bids || []).map(b => b.teamId));
          bidders.forEach(id => { if (id !== r.teamId) tables.get(id)?.disappointed(); });
          anim.spent = { id: r.teamId, from: (s.teams.find(t => t.id === r.teamId)?.purse || 0) + r.price, at: performance.now() };
          later(0.5, () => aucPoint(wt, 2.2));
        });
      } else {
        anim.resultAt = msNow;
        aucShake(); sound.groan();
        director.sequence([['led', null, { kind: 'cut', hold: 2.4, priority: 3 }], ['auctioneer', null, { dur: 1.2, hold: 2.4, priority: 1 }]]);
      }
    }

    // paused / resumed
    if (!!s.paused !== seen.paused) {
      seen.paused = !!s.paused;
      auc.setBase(s.paused ? { ...auc.base, shoulderL: [-0.35, 0, -0.3], elbowL: [-1.4, 0.3, 0], shoulderR: [-0.35, 0, 0.3], elbowR: [-1.4, -0.3, 0] } : 'podium');
      if (s.paused && !first) director.go('wide', null, { dur: 2, hold: 6, priority: 2 });
    }

    // the auctioneer's current line (the same deterministic line the HUD caption shows)
    const line = api.line();
    if (line && line.key !== seen.lineKey) {
      seen.lineKey = line.key;
      seen.askTeam = line.ask;
      if (!first) {
        auc.say(Math.min(4.5, 0.4 + line.text.length * 0.055));
        if (line.pose === 'ask' && line.ask && s.status !== 'rtm') {
          const tb = tables.get(line.ask);
          aucPoint(tb, 2.2);
          director.go(Math.random() < 0.5 ? 'table' : 'shoulder', tb, { kind: 'cut', hold: 2.6, priority: 1 });
        } else if (line.pose === 'call') {
          aucGavelReady();
          const stage = line.key.endsWith('call3') ? 'auctioneerClose' : line.key.endsWith('call2') ? 'wide' : 'gavel';
          director.go(stage, null, { kind: 'cut', hold: 1.2, priority: 1 });
        }
      }
    }
    renderScreens();
  }
  let focusUntil = 0, focusTable = null;

  // ---- live screens ----
  function renderScreens() {
    const s = api.state(); if (!s) return;
    const msNow = performance.now();
    const lot = s.lot, money = api.fmt;
    const L = hall.screens.led;
    if (!lot) {
      L.maybeDraw('wait', msNow, (c, w, h) => drawLED(c, w, h, msNow, { kind: 'wait', note: s.paused ? 'Auction paused' : 'Next player coming up' }));
    } else {
      const r = s.result;
      const lead = s.teams.find(t => t.id === s.leader);
      const info = api.lotInfo(lot);
      const showResult = r && msNow >= anim.resultAt;
      const earlier = s.sold.filter(x => x.id !== lot.id).map(x => x.price);
      const rtmT = s.status === 'rtm' ? s.teams.find(t => t.id === (s.rtm.step === 'raise' ? s.rtm.winner : s.rtm.team)) : null;
      const v = {
        kind: showResult ? (r.sold ? 'sold' : 'unsold') : 'lot', lot, lotNo: s.lotNo, set: lot.set, base: lot.base,
        bid: s.bid, nextBid: s.nextBid, leader: lead, time: Math.max(0, s.timeLeft), timeMax: s.status === 'rtm' ? s.rules.rtmSeconds : s.rules.bidSeconds,
        urgent: s.timeLeft <= 3 && (s.status === 'live' || s.status === 'rtm') && !s.paused, paused: s.paused, left: s.remaining,
        tags: info.tags, stats: info.stats, money, unit: api.unit(), reduced,
        revealAt: anim.revealAt, bidAt: anim.bidAt, resultAt: anim.resultAt, rtmAt: anim.rtmAt,
        sold: showResult && r.sold ? { team: s.teams.find(t => t.id === r.teamId), price: r.price, rtm: r.rtm, record: earlier.length && r.price > Math.max(...earlier) } : null,
        rtm: rtmT ? { team: rtmT, price: s.rtm.price, text: api.rtmText() } : null
      };
      const sig = JSON.stringify([v.kind, lot.id, s.bid, s.leader, v.time, v.urgent, v.paused, s.status, s.rtm?.step, s.rtm?.price, v.left]);
      if (msNow - anim.revealAt < 1400 || msNow - anim.bidAt < 450 || (msNow - anim.resultAt < 1500 && msNow >= anim.resultAt) || msNow - anim.rtmAt < 600) L.animUntil = msNow + 50;
      L.maybeDraw(sig, msNow, (c, w, h, t) => drawLED(c, w, h, t, v, () => L.invalidate()));
    }
    // purses (with the buyer's purse counting down after a sale)
    const owned = s.teams.filter(t => t.owner && !t.removed);
    const sp = anim.spent, rollK = sp ? Math.min(1, (msNow - sp.at - 300) / 1100) : 1;
    const pv = {
      teams: owned.map(t => ({ ...t, n: t.squad.length, os: t.squad.filter(p => p.overseas).length, rtm: api.rtmMode() ? t.rtmLeft : null, lead: t.id === s.leader && !s.result,
        shownPurse: sp && sp.id === t.id && rollK < 1 ? Math.round((sp.from + (t.purse - sp.from) * Math.max(0, 1 - (1 - Math.max(0, rollK)) ** 3)) / api.unit()) * api.unit() : t.purse,
        spentAt: sp && sp.id === t.id ? sp.at : 0 })),
      max: s.rules.maxSquad, overseas: s.rules.maxOverseas != null, maxOs: s.rules.maxOverseas, money
    };
    const P = hall.screens.left;
    if (sp && msNow - sp.at < 1800) P.animUntil = msNow + 50;
    P.maybeDraw(JSON.stringify(pv.teams.map(t => [t.id, t.shownPurse, t.n, t.os, t.rtm, t.lead])), msNow, (c, w, h, t) => drawPurses(c, w, h, t, pv, () => P.invalidate()));
    const R = hall.screens.right;
    const bids = (s.bids || []).slice(-6).reverse().map(b => ({ team: s.teams.find(t => t.id === b.teamId), amount: b.amount })).filter(b => b.team);
    const lv = {
      title: s.status === 'rtm' ? 'RIGHT TO MATCH' : s.result ? (s.result.sold ? 'SOLD' : 'UNSOLD') : 'BIDDING', left: s.remaining, lot,
      sub: lot ? `${api.lotInfo(lot).tags.map(x => x[0]).slice(0, 2).join(' · ')} · BASE ${money(lot.base)}` : '',
      bids, empty: lot ? 'No bids yet' : 'Waiting for the next player', bidAt: anim.bidAt, money, reduced
    };
    if (msNow - anim.bidAt < 450) R.animUntil = msNow + 50;
    R.maybeDraw(JSON.stringify([lv.title, lot?.id, bids.map(b => b.amount), lv.left]), msNow, (c, w, h, t) => drawLadder(c, w, h, t, lv, () => R.invalidate()));
  }

  // ---- lip sync from the browser voice (word boundaries), with an amplitude-style fallback ----
  api.voice.listener = (type) => {
    if (type === 'start') auc.say(20);
    else if (type === 'boundary') auc.syllable();
    else if (type === 'end') auc.talk.until = 0;
  };

  // ---- loop, adaptive resolution, stats ----
  const clock = new THREE.Clock();
  const stats = { fps: 0, frames: 0, acc: 0, samples: [], dpr: 1, calls: 0, tris: 0, cpuUpdate: 0, cpuRender: 0 };
  let showFps = !!settings.showFps, fpsEl = null, camLabel = '';
  function loop() {
    const dt = Math.min(0.05, clock.getDelta()), time = clock.elapsedTime;
    renderer.info.reset();
    const tA = performance.now();
    stats.frames++; stats.acc += dt;
    if (stats.acc >= 1) {
      stats.fps = Math.round(stats.frames / stats.acc); stats.samples.push(stats.fps); if (stats.samples.length > 60) stats.samples.shift();
      stats.frames = 0; stats.acc = 0;
      // adaptive resolution: drop the render scale when frames are slow, raise it back when there is headroom
      const avg = stats.samples.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, stats.samples.length);
      // Only when the frames are genuinely heavy: a 30 Hz screen or a capped browser is not a reason to blur.
      const work = stats.cpuUpdate + stats.cpuRender;
      if (adaptive && stats.samples.length >= 3 && dprScale > 0.55 && (avg < 24 || (avg < 42 && work > 14))) { dprScale = Math.max(0.55, dprScale - 0.1); resize(); }
      else if (adaptive && dprScale < 1 && (avg > 57 || work < 7)) { dprScale = Math.min(1, dprScale + 0.05); resize(); }
      stats.dpr = renderer.getPixelRatio();
      if (showFps) { fpsEl ||= document.getElementById('arenaFps'); if (fpsEl?.isConnected) fpsEl.textContent = `${stats.fps} fps · ${stats.dpr.toFixed(2)}x · ${stats.calls} draws`; else fpsEl = null; }
    }
    auc.update(dt, time);
    tables.forEach(tb => {
      tb.reps.forEach(h => h.update(dt, time));
      // glow on the leading / winning table
      const s = api.state();
      const lead = s?.leader === tb.t.id && !s.result, won = s?.result?.sold && s.result.teamId === tb.t.id && performance.now() >= anim.resultAt;
      const asked = seen.askTeam === tb.t.id && !s?.result;
      const target = won ? 0.55 + Math.sin(time * 6) * 0.12 : lead ? 0.3 + Math.sin(time * 3) * 0.06 : asked ? 0.12 + Math.sin(time * 5) * 0.08 : 0;
      tb.glow.material.opacity += (target - tb.glow.material.opacity) * (1 - Math.exp(-6 * dt));
      tb.glow.visible = tb.glow.material.opacity > 0.01;
    });
    hall.staff.forEach(h => h.update(dt, time));
    hall.anim.forEach(f => f(time));
    updateLooks(time);
    // the team spotlight follows the leader, then the winner
    const s = api.state();
    const spotT = tables.get(s?.result?.sold ? s.result.teamId : s?.leader);
    const ts = hall.lights.teamSpot;
    if (spotT) { const p = spotT.local(0, 0.8, -0.2); ts.target.position.lerp(p, 1 - Math.exp(-5 * dt)); ts.position.set(p.x * 0.5, 9.2, p.z - 3); ts.color.set(spotT.t.color).lerp(new THREE.Color('#ffffff'), 0.6); }
    ts.intensity += ((spotT ? (s.result ? 140 : 90) : 0) - ts.intensity) * (1 - Math.exp(-4 * dt));
    director.update(dt, time, { ownedTables, focus: () => (time < focusUntil && focusTable ? tableHead(focusTable) : null) });
    sound.update(camera);
    if (director.label !== camLabel) { camLabel = director.label; api.camera?.(camLabel, director.mode); }
    if (time % 0.25 < dt) renderScreens(); // screen animations and the purse roll
    const tB = performance.now();
    if (composer) composer.render(); else renderer.render(scene, camera);
    const tC = performance.now();
    stats.cpuUpdate = stats.cpuUpdate * 0.95 + (tB - tA) * 0.05; stats.cpuRender = stats.cpuRender * 0.95 + (tC - tB) * 0.05;
    stats.calls = renderer.info.render.calls; stats.tris = renderer.info.render.triangles;
  }

  // ?arenadebug exposes the internals in the console, for profiling.
  if (/[?&]arenadebug\b/.test(location.search)) window.__arena = { renderer, scene, camera, hall, director, tables, get composer() { return composer; }, setAdaptive: v => (adaptive = v), setScale: v => { dprScale = v; resize(); } };

  applyQuality();
  await frame(); progress('Seating the franchises', 0.85);
  sync();
  // Compile every shader before the first frame, without freezing the page where the browser can compile in parallel.
  try { await (renderer.compileAsync ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera)); } catch {}
  progress('Lights up', 1);

  // entrance: from the back of the hall to the wide shot
  if (!reduced) { director.go('entrance', null, { kind: 'cut', hold: 0.2, priority: 3 }); director.queue = [['wide', null, { dur: 3.4, hold: 4.5, priority: 2 }]]; }
  else director.go('wide', null, { kind: 'cut', hold: 4, priority: 2 });
  renderer.setAnimationLoop(loop);
  if (api.sfx.ctx) sound.start();

  const onVis = () => { if (document.hidden) renderer.setAnimationLoop(null); else if (visible) { clock.getDelta(); renderer.setAnimationLoop(loop); } };
  document.addEventListener('visibilitychange', onVis);

  return {
    sync,
    show() {
      if (visible) return;
      visible = true; container.classList.remove('off'); clock.getDelta(); renderer.setAnimationLoop(loop);
      seen.first = true; sync(); if (api.sfx.ctx) sound.start();
    },
    hide() {
      if (!visible) return;
      visible = false; container.classList.add('off'); renderer.setAnimationLoop(null); sound.stop();
      timers.forEach(clearTimeout); timers.clear();
    },
    unlockAudio() { if (visible && api.sfx.ctx) sound.start(); },
    setMode(mode) {
      const mine = tables.get(api.me()?.teamId);
      if (mode === 'owner' && !mine?.reps.length) return false;
      director.setMode(mode, mine); applyOwnerHead();
      return true;
    },
    get mode() { return director.mode; },
    setQuality(q) { if (!QUALITY[q]) return; quality = q; dprScale = 1; stats.samples = []; applyQuality(); },
    get quality() { return quality; },
    setShowFps(v) { showFps = v; fpsEl = null; },
    stats: () => ({ ...stats, loadSteps, samples: [...stats.samples], quality, dprScale, mode: director.mode, label: director.label, humans: 1 + hall.staff.length + [...tables.values()].reduce((a, t) => a + t.reps.length, 0) }),
    dispose() {
      renderer.setAnimationLoop(null); sound.stop(); removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
      timers.forEach(clearTimeout); renderer.dispose(); renderer.domElement.remove();
    }
  };
}

const frame = () => new Promise(r => requestAnimationFrame(() => r()));
