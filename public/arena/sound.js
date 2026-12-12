// Hall sound, synthesised with Web Audio (no audio files): a room-tone and crowd murmur bed, applause, paddle
// whooshes and the gavel, placed in 3D with PannerNodes that follow the camera. Everything goes through the
// game's mixer (master / voice / ambience / effects), which the classic view shares.
import * as THREE from 'three';

function noiseBuffer(ctx, seconds, color = 'pink') {
  const len = Math.floor(seconds * ctx.sampleRate), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (color === 'pink') { b0 = 0.997 * b0 + w * 0.029; b1 = 0.985 * b1 + w * 0.032; b2 = 0.95 * b2 + w * 0.048; d[i] = (b0 + b1 + b2 + w * 0.02) * 0.9; }
      else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } // brown
    }
  }
  return buf;
}

export class HallSound {
  constructor(sfx) {
    this.sfx = sfx; this.started = false; this.tmp = new THREE.Vector3();
  }
  get ctx() { return this.sfx.ctx; }
  ready() { return this.sfx.on && this.ctx && this.ctx.state === 'running'; }

  start() {
    if (this.started || !this.ctx) return;
    const ctx = this.ctx;
    this.started = true;
    this.amb = ctx.createGain(); this.amb.gain.value = 0; this.amb.connect(this.sfx.bus('ambient'));
    // room tone: low brown noise
    const room = ctx.createBufferSource(); room.buffer = noiseBuffer(ctx, 4, 'brown'); room.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
    const rg = ctx.createGain(); rg.gain.value = 0.35;
    room.connect(lp).connect(rg).connect(this.amb); room.start();
    // crowd murmur: band-limited pink noise with a slow, uneven swell, like many quiet conversations
    const mur = ctx.createBufferSource(); mur.buffer = noiseBuffer(ctx, 6, 'pink'); mur.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 0.7;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'peaking'; bp2.frequency.value = 1400; bp2.gain.value = 4;
    this.murmur = ctx.createGain(); this.murmur.gain.value = 0.16;
    const lfo = ctx.createOscillator(), lfoG = ctx.createGain(); lfo.frequency.value = 0.13; lfoG.gain.value = 0.05;
    lfo.connect(lfoG).connect(this.murmur.gain); lfo.start();
    mur.connect(bp).connect(bp2).connect(this.murmur).connect(this.amb); mur.start();
    this.amb.gain.setTargetAtTime(1, ctx.currentTime, 1.2);
    this.nodes = [room, mur, lfo];
  }
  stop() {
    if (!this.started) return;
    const ctx = this.ctx;
    this.amb.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
    const nodes = this.nodes; setTimeout(() => nodes.forEach(n => { try { n.stop(); } catch {} }), 1500);
    this.started = false;
  }
  // The room reacts: murmur rises in bidding wars and after a sale.
  excite(level, seconds = 2) {
    if (!this.started) return;
    const g = this.murmur.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setTargetAtTime(0.16 + 0.2 * level, t, 0.15); g.setTargetAtTime(0.16, t + seconds, 1.2);
  }

  panner(pos) {
    const ctx = this.ctx, p = ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 4; p.rolloffFactor = 0.6;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
    p.connect(this.sfx.bus('sfx'));
    return p;
  }

  // Applause: many short claps (noise bursts) scattered in time, from the winning table and the room.
  applause(pos, seconds = 3.2, strength = 1) {
    if (!this.ready()) return;
    const ctx = this.ctx, out = this.panner(pos ?? new THREE.Vector3(0, 1.2, 0));
    const clap = this.clapBuf ||= (() => {
      const len = Math.floor(0.03 * ctx.sampleRate), b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.18));
      return b;
    })();
    const n = Math.floor(120 * seconds * strength), t0 = ctx.currentTime + 0.05;
    for (let i = 0; i < n; i++) {
      const at = t0 + Math.random() * seconds * (0.6 + 0.4 * Math.random());
      const fade = 1 - (at - t0) / seconds;
      const s = ctx.createBufferSource(); s.buffer = clap; s.playbackRate.value = 0.8 + Math.random() * 0.6;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900 + Math.random() * 1800; bp.Q.value = 1.4;
      const g = ctx.createGain(); g.gain.value = 0.11 * Math.max(0.1, fade) * strength;
      s.connect(bp).connect(g).connect(out); s.start(at);
    }
    this.excite(1, seconds);
  }
  // A paddle going up: a short filtered whoosh at the table.
  whoosh(pos) {
    if (!this.ready()) return;
    const ctx = this.ctx, out = this.panner(pos);
    const s = ctx.createBufferSource(); s.buffer = this.whooshBuf ||= noiseBuffer(ctx, 0.4, 'pink');
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    const t = ctx.currentTime; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2200, t + 0.25);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    s.connect(f).connect(g).connect(out); s.start(t); s.stop(t + 0.4);
  }
  // Disappointed murmur ("ohh") after an unsold call.
  groan() {
    if (!this.ready()) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(190, t); o.frequency.linearRampToValueAtTime(140, t + 0.9);
    f.type = 'lowpass'; f.frequency.value = 600;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    o.connect(f).connect(g).connect(this.sfx.bus('ambient')); o.start(t); o.stop(t + 1.2);
    this.excite(0.5, 1.2);
  }

  // Keep the listener on the camera.
  update(camera) {
    if (!this.ctx) return;
    const L = this.ctx.listener, p = camera.position, f = this.tmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
    if (L.positionX) {
      L.positionX.value = p.x; L.positionY.value = p.y; L.positionZ.value = p.z;
      L.forwardX.value = f.x; L.forwardY.value = f.y; L.forwardZ.value = f.z; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
  }
}
