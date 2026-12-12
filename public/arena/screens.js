// Everything with live text in the hall is a canvas drawn in the page and used as a texture: the main LED wall,
// the two angled side screens, table nameboards and paddles. Screens only redraw when what they show changes
// (or while one of their short animations is playing), so they cost almost nothing between events.
import * as THREE from 'three';

const FONT = 'Inter, "Segoe UI", system-ui, sans-serif';
const imgCache = new Map();

// Team logos are on Wikimedia (CORS-enabled) and player photos are local. A logo that can't be read as a texture
// falls back to the team code on its colours.
export function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (!imgCache.has(url)) imgCache.set(url, new Promise(res => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; img.referrerPolicy = 'no-referrer'; img.decoding = 'async';
    img.onload = () => res(img); img.onerror = () => res(null);
    img.src = url;
  }));
  return imgCache.get(url);
}
// Remember resolved images synchronously so draw calls can use them.
const resolved = new Map();
export function img(url, onLoad) {
  if (!url) return null;
  if (resolved.has(url)) return resolved.get(url);
  resolved.set(url, null);
  loadImage(url).then(i => { resolved.set(url, i); if (i && onLoad) onLoad(); });
  return null;
}

export function ink(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#0B1230' : '#FFFFFF';
}
const initials = n => n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function fitText(ctx, text, maxW, size, weight = 800) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${FONT}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 10);
  return s + 2;
}
const ease = k => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;

// A team crest: the logo if it loaded, otherwise the code on the team's colours.
export function drawBadge(ctx, t, cx, cy, r, redraw) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.09); ctx.strokeStyle = t.alt || t.color; ctx.stroke();
  const logo = img(t.logo, redraw);
  if (logo) {
    ctx.clip();
    const s = r * 1.5, k = Math.min(s / logo.width, s / logo.height);
    ctx.drawImage(logo, cx - (logo.width * k) / 2, cy - (logo.height * k) / 2, logo.width * k, logo.height * k);
  } else {
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2); ctx.fillStyle = t.color; ctx.fill();
    ctx.fillStyle = ink(t.color); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fitText(ctx, t.id, r * 1.5, r * 0.8, 900); ctx.fillText(t.id, cx, cy + r * 0.04);
  }
  ctx.restore();
}

// A canvas-backed texture with a dirty flag.
export class Screen {
  constructor(w, h, { emissive = true } = {}) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = w; this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.w = w; this.h = h; this.emissive = emissive;
    this.sig = ''; this.animUntil = 0;
  }
  // Redraw when the signature changes, or every frame while an animation is running (capped at ~30 fps).
  maybeDraw(sig, now, fn) {
    const animating = now < this.animUntil;
    if (sig === this.sig && !animating && !this.dirty) return;
    if (animating && sig === this.sig && !this.dirty && now - (this.last || 0) < 33) return;
    this.sig = sig; this.dirty = false; this.last = now;
    fn(this.ctx, this.w, this.h, now);
    this.texture.needsUpdate = true;
  }
  invalidate() { this.dirty = true; }
}

// The LED look: a faint pixel grid and scanline sheen over everything drawn on the big screens.
let gridPattern = null;
function ledGrid(ctx, w, h) {
  if (!gridPattern) {
    const c = document.createElement('canvas'); c.width = c.height = 4;
    const g = c.getContext('2d'); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(3, 0, 1, 4); g.fillRect(0, 3, 4, 1);
    gridPattern = ctx.createPattern(c, 'repeat');
  }
  ctx.fillStyle = gridPattern; ctx.fillRect(0, 0, w, h);
}
function ledBackground(ctx, w, h, c1 = '#0B1638', c2 = '#050A1C') {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = '#9CC4FF';
  for (let i = -2; i < 8; i++) { ctx.beginPath(); ctx.moveTo(i * 220, 0); ctx.lineTo(i * 220 + 120, 0); ctx.lineTo(i * 220 - 180, h); ctx.lineTo(i * 220 - 300, h); ctx.fill(); }
  ctx.restore();
}

// ---------- main LED wall ----------
// v: { kind: 'lot'|'sold'|'unsold'|'paused'|'wait', lot, lotNo, set, base, bid, nextBid, leader, time, timeMax, urgent,
//      sold: {team, price, rtm, record}, rtm: {team, winner, step, price}, money(fn), roleName, country, stats, revealAt, resultAt }
export function drawLED(ctx, W, H, now, v, redraw) {
  ledBackground(ctx, W, H);
  if (v.kind === 'wait' || !v.lot) {
    ctx.fillStyle = '#F5B841'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 92px ${FONT}`; ctx.fillText('PLAYER AUCTION', W / 2, H / 2 - 30);
    ctx.fillStyle = '#C8D2EA'; ctx.font = `600 34px ${FONT}`; ctx.fillText(v.note || 'Next player coming up', W / 2, H / 2 + 50);
    ledGrid(ctx, W, H); return;
  }
  const L = v.lot, reveal = v.reduced ? 1 : ease((now - v.revealAt) / 1100);
  // top band
  ctx.fillStyle = 'rgba(245,184,65,0.95)'; ctx.fillRect(0, 0, W, 64);
  ctx.fillStyle = '#1E1405'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = `900 30px ${FONT}`; ctx.fillText('PLAYER AUCTION', 36, 33);
  ctx.textAlign = 'center'; ctx.font = `800 28px ${FONT}`; ctx.fillText((v.set || '').toUpperCase(), W / 2, 33);
  ctx.textAlign = 'right'; ctx.fillText(`PLAYER NO. ${v.lotNo}`, W - 36, 33);

  // photo
  const px = 48 - (1 - reveal) * 420, py = 96, pw = 330, ph = 400;
  ctx.save(); ctx.globalAlpha = reveal;
  rr(ctx, px, py, pw, ph, 18); ctx.fillStyle = '#16244A'; ctx.fill(); ctx.clip();
  const photo = img(L.img, redraw);
  if (photo) {
    const k = Math.max(pw / photo.width, ph / photo.height);
    ctx.drawImage(photo, px + (pw - photo.width * k) / 2, py + (ph - photo.height * k) * 0.2, photo.width * k, photo.height * k);
  } else {
    ctx.fillStyle = '#2A3D72'; ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#E9EDF6'; ctx.textAlign = 'center'; ctx.font = `900 140px ${FONT}`; ctx.fillText(initials(L.name), px + pw / 2, py + ph / 2);
  }
  const fade = ctx.createLinearGradient(0, py + ph * 0.6, 0, py + ph);
  fade.addColorStop(0, 'rgba(5,10,28,0)'); fade.addColorStop(1, 'rgba(5,10,28,0.85)');
  ctx.fillStyle = fade; ctx.fillRect(px, py, pw, ph);
  ctx.restore();

  // name and details
  const tx = 420, a2 = ease((now - v.revealAt - 250) / 900);
  ctx.save(); ctx.globalAlpha = v.reduced ? 1 : a2; ctx.translate(v.reduced ? 0 : (1 - a2) * 60, 0);
  ctx.textAlign = 'left'; ctx.fillStyle = '#FFFFFF';
  const ns = fitText(ctx, L.name.toUpperCase(), W - tx - 40, 76, 900);
  ctx.font = `900 ${ns}px ${FONT}`; ctx.fillText(L.name.toUpperCase(), tx, 140);
  // tags
  let x = tx; ctx.font = `700 26px ${FONT}`;
  for (const [label, hot] of v.tags) {
    const w = ctx.measureText(label).width + 32;
    rr(ctx, x, 182, w, 44, 22); ctx.fillStyle = hot ? 'rgba(245,184,65,0.22)' : 'rgba(255,255,255,0.10)'; ctx.fill();
    ctx.strokeStyle = hot ? '#F5B841' : 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = hot ? '#F5B841' : '#DDE4F4'; ctx.fillText(label, x + 16, 205);
    x += w + 12; if (x > W - 120) break;
  }
  // stats boxes
  const stats = v.stats.slice(0, 4), bw = (W - tx - 40 - (stats.length - 1) * 14) / Math.max(1, stats.length);
  stats.forEach(([k, val], i) => {
    const bx = tx + i * (bw + 14);
    rr(ctx, bx, 250, bw, 104, 14); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    ctx.fillStyle = '#8E99B3'; ctx.font = `700 20px ${FONT}`; ctx.fillText(k.toUpperCase(), bx + 18, 282);
    ctx.fillStyle = '#FFFFFF'; ctx.font = `800 ${fitText(ctx, String(val), bw - 36, 40)}px ${FONT}`; ctx.fillText(String(val), bx + 18, 328);
  });
  ctx.restore();
  ctx.textAlign = 'left'; // (restore() brings back the band's right alignment)

  // bid bar
  const by = 392;
  rr(ctx, tx, by, W - tx - 40, 168, 18);
  const lead = v.leader;
  const g = ctx.createLinearGradient(tx, 0, W, 0);
  g.addColorStop(0, lead ? lead.color : '#1A2A55'); g.addColorStop(1, lead ? (lead.alt || lead.color) : '#0F1A3A');
  ctx.fillStyle = g; ctx.fill();
  const fg = lead ? ink(lead.color) : '#FFFFFF';
  ctx.fillStyle = fg; ctx.globalAlpha = 0.8; ctx.font = `800 24px ${FONT}`;
  ctx.fillText(v.bid == null ? 'BASE PRICE' : 'CURRENT BID', tx + 28, by + 38); ctx.globalAlpha = 1;
  const bump = v.reduced ? 1 : ease((now - v.bidAt) / 380);
  ctx.save(); ctx.translate(tx + 28, by + 112); ctx.scale(0.86 + 0.14 * bump, 0.86 + 0.14 * bump);
  ctx.font = `900 92px ${FONT}`; ctx.fillText(v.money(v.bid ?? v.base), 0, 0); ctx.restore();
  if (lead) {
    ctx.font = `800 28px ${FONT}`; ctx.fillText(`${lead.name.toUpperCase()}`, tx + 28, by + 148);
  } else {
    ctx.globalAlpha = 0.7; ctx.font = `700 26px ${FONT}`; ctx.fillText('WAITING FOR A PADDLE', tx + 28, by + 148); ctx.globalAlpha = 1;
  }
  if (lead) drawBadge(ctx, lead, W - 40 - 230, by + 84, 54, redraw);
  // timer ring
  const cx = W - 40 - 88, cy = by + 84, r = 56;
  ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = v.urgent ? '#F04452' : fg; ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, v.time / v.timeMax))); ctx.stroke();
  ctx.fillStyle = v.urgent ? '#F04452' : fg; ctx.textAlign = 'center'; ctx.font = `900 52px ${FONT}`;
  ctx.fillText(v.paused ? '❚❚' : String(Math.max(0, v.time)), cx, cy + 4);
  ctx.textAlign = 'left';
  if (v.bid != null && v.kind === 'lot' && !v.rtm) {
    ctx.fillStyle = '#C8D2EA'; ctx.font = `700 26px ${FONT}`;
    ctx.fillText(`NEXT BID ${v.money(v.nextBid)}`, tx + 4, by + 204);
  }
  // footer: base price
  ctx.fillStyle = '#C8D2EA'; ctx.font = `700 26px ${FONT}`;
  ctx.fillText(`BASE ${v.money(v.base)}`, 52, 540);
  ctx.fillText(`${v.left} PLAYERS LEFT`, 52, 580);

  // the wipe that reveals a new player
  if (!v.reduced && now - v.revealAt < 900) {
    const k = (now - v.revealAt) / 900, wx = -300 + k * (W + 600);
    const wg = ctx.createLinearGradient(wx - 260, 0, wx + 60, 0);
    wg.addColorStop(0, 'rgba(245,184,65,0)'); wg.addColorStop(0.8, 'rgba(245,184,65,0.85)'); wg.addColorStop(1, 'rgba(255,255,255,0.95)');
    ctx.fillStyle = wg; ctx.fillRect(wx - 260, 64, 320, H - 64);
  }

  // Right to Match card
  if (v.rtm) {
    const R = v.rtm, t = R.team, k = v.reduced ? 1 : ease((now - v.rtmAt) / 500);
    ctx.save(); ctx.translate(0, (1 - k) * 160); ctx.globalAlpha = k;
    rr(ctx, 40, H - 150, W - 80, 120, 18); ctx.fillStyle = t.color; ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = t.alt || '#F5B841'; ctx.stroke();
    drawBadge(ctx, t, 112, H - 90, 44, redraw);
    ctx.fillStyle = ink(t.color); ctx.font = `900 40px ${FONT}`; ctx.fillText('RIGHT TO MATCH · DECISION', 176, H - 104);
    ctx.font = `700 26px ${FONT}`; ctx.fillText(R.text, 176, H - 62);
    ctx.textAlign = 'right'; ctx.font = `900 54px ${FONT}`; ctx.fillText(v.money(R.price), W - 70, H - 82);
    ctx.restore(); ctx.textAlign = 'left';
  }

  // paused
  if (v.paused) {
    ctx.fillStyle = 'rgba(5,10,28,0.72)'; ctx.fillRect(0, 64, W, H - 64);
    ctx.fillStyle = '#F5B841'; ctx.textAlign = 'center'; ctx.font = `900 96px ${FONT}`; ctx.fillText('AUCTION PAUSED', W / 2, H / 2 + 20);
    ctx.textAlign = 'left';
  }

  // SOLD / UNSOLD
  if (v.kind === 'sold') {
    const S = v.sold, t = S.team, k = v.reduced ? 1 : ease((now - v.resultAt) / 380);
    ctx.save(); ctx.globalAlpha = Math.min(1, k * 1.4);
    const sg = ctx.createLinearGradient(0, 0, W, H); sg.addColorStop(0, t.color); sg.addColorStop(1, t.alt || t.color);
    ctx.fillStyle = sg; ctx.fillRect(0, 64, W, H - 64);
    const fl = 1 - Math.min(1, (now - v.resultAt) / 260);
    if (fl > 0 && !v.reduced) { ctx.fillStyle = `rgba(255,255,255,${fl})`; ctx.fillRect(0, 0, W, H); }
    const fg2 = ink(t.color);
    ctx.translate(W / 2, 0); const sc = v.reduced ? 1 : 1 + (1 - k) * 1.4; ctx.scale(sc, sc);
    ctx.textAlign = 'center'; ctx.fillStyle = fg2; ctx.font = `900 168px ${FONT}`; ctx.fillText('SOLD', 0, 250);
    ctx.restore();
    const k2 = v.reduced ? 1 : ease((now - v.resultAt - 300) / 600);
    ctx.save(); ctx.globalAlpha = k2; ctx.textAlign = 'center'; ctx.fillStyle = ink(t.color);
    drawBadge(ctx, t, W / 2 - 300, 420, 70, redraw);
    ctx.textAlign = 'left'; ctx.font = `800 40px ${FONT}`; ctx.fillText(`TO ${t.name.toUpperCase()}`, W / 2 - 200, 400);
    const price = v.reduced ? S.price : Math.round((v.base + (S.price - v.base) * ease((now - v.resultAt - 350) / 900)) / v.unit) * v.unit;
    ctx.font = `900 84px ${FONT}`; ctx.fillText(v.money(price), W / 2 - 200, 486);
    ctx.font = `700 30px ${FONT}`; ctx.fillText(L.name.toUpperCase() + (S.rtm ? ' · RIGHT TO MATCH' : ''), W / 2 - 200, 548);
    if (S.record) {
      rr(ctx, W / 2 - 220, 590, 440, 54, 27); ctx.fillStyle = '#F5B841'; ctx.fill();
      ctx.fillStyle = '#1E1405'; ctx.textAlign = 'center'; ctx.font = `900 26px ${FONT}`; ctx.fillText('MOST EXPENSIVE BUY SO FAR', W / 2, 618);
    }
    ctx.restore();
  } else if (v.kind === 'unsold') {
    const k = v.reduced ? 1 : ease((now - v.resultAt) / 420);
    ctx.fillStyle = `rgba(10,12,20,${0.62 * k})`; ctx.fillRect(0, 64, W, H - 64);
    ctx.save(); ctx.translate(W / 2, H / 2 + 20); ctx.rotate(-0.16); const sc = v.reduced ? 1 : 1 + (1 - k) * 1.2; ctx.scale(sc, sc);
    ctx.globalAlpha = k; ctx.lineWidth = 12; ctx.strokeStyle = '#F04452'; rr(ctx, -380, -100, 760, 200, 20); ctx.stroke();
    ctx.fillStyle = '#F04452'; ctx.textAlign = 'center'; ctx.font = `900 150px ${FONT}`; ctx.fillText('UNSOLD', 0, 56);
    ctx.restore();
  }
  ledGrid(ctx, W, H);
}

// ---------- left side screen: purse remaining, squad and overseas slots ----------
export function drawPurses(ctx, W, H, now, v, redraw) {
  ledBackground(ctx, W, H, '#0A1534', '#050A1C');
  ctx.fillStyle = '#F5B841'; ctx.fillRect(0, 0, W, 58);
  ctx.fillStyle = '#1E1405'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = `900 28px ${FONT}`;
  ctx.fillText('PURSE REMAINING', 24, 30);
  ctx.textAlign = 'right'; ctx.font = `800 20px ${FONT}`;
  ctx.fillText(v.overseas ? 'PLAYERS · OVERSEAS' : 'PLAYERS', W - 24, 30);
  const rows = v.teams, rh = Math.min(64, (H - 70) / Math.max(1, rows.length));
  rows.forEach((t, i) => {
    const y = 64 + i * rh;
    if (t.lead) { ctx.fillStyle = 'rgba(245,184,65,0.18)'; ctx.fillRect(0, y, W, rh - 2); }
    if (t.spentAt && now - t.spentAt < 1600) { ctx.fillStyle = `rgba(255,255,255,${0.35 * (1 - (now - t.spentAt) / 1600)})`; ctx.fillRect(0, y, W, rh - 2); }
    ctx.fillStyle = t.color; ctx.fillRect(0, y, 8, rh - 4);
    drawBadge(ctx, t, 44, y + rh / 2 - 1, rh * 0.36, redraw);
    ctx.textAlign = 'left'; ctx.fillStyle = '#FFFFFF'; ctx.font = `800 ${Math.round(rh * 0.42)}px ${FONT}`; ctx.fillText(t.id, 84, y + rh / 2);
    ctx.fillStyle = t.lead ? '#F5B841' : '#FFFFFF'; ctx.font = `800 ${Math.round(rh * 0.44)}px ${FONT}`;
    ctx.fillText(v.money(t.shownPurse), 200, y + rh / 2);
    ctx.textAlign = 'right'; ctx.fillStyle = '#C8D2EA'; ctx.font = `700 ${Math.round(rh * 0.36)}px ${FONT}`;
    ctx.fillText(`${t.n}/${v.max}${v.overseas ? `  ·  ${t.os}/${v.maxOs}` : ''}${t.rtm != null ? `  ·  RTM ${t.rtm}` : ''}`, W - 24, y + rh / 2);
  });
  if (!rows.length) { ctx.textAlign = 'center'; ctx.fillStyle = '#8E99B3'; ctx.font = `700 30px ${FONT}`; ctx.fillText('No franchises yet', W / 2, H / 2); }
  ledGrid(ctx, W, H);
}

// ---------- right side screen: the bidding ladder ----------
export function drawLadder(ctx, W, H, now, v, redraw) {
  ledBackground(ctx, W, H, '#0A1534', '#050A1C');
  ctx.fillStyle = '#F5B841'; ctx.fillRect(0, 0, W, 58);
  ctx.fillStyle = '#1E1405'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = `900 28px ${FONT}`;
  ctx.fillText(v.title, 24, 30);
  ctx.textAlign = 'right'; ctx.font = `800 22px ${FONT}`; ctx.fillText(`${v.left} LEFT`, W - 24, 30);
  ctx.textAlign = 'left';
  if (v.lot) {
    ctx.fillStyle = '#FFFFFF'; ctx.font = `900 ${fitText(ctx, v.lot.name.toUpperCase(), W - 48, 40, 900)}px ${FONT}`;
    ctx.fillText(v.lot.name.toUpperCase(), 24, 96);
    ctx.fillStyle = '#8E99B3'; ctx.font = `700 22px ${FONT}`; ctx.fillText(v.sub, 24, 132);
  }
  const list = v.bids;
  list.forEach((b, i) => {
    const y = 158 + i * 64, t = b.team, k = i === 0 && !v.reduced ? ease((now - v.bidAt) / 400) : 1;
    ctx.save(); ctx.globalAlpha = i === 0 ? k : 0.85 - i * 0.12; ctx.translate((1 - k) * 80, 0);
    rr(ctx, 16, y, W - 32, 56, 12); ctx.fillStyle = i === 0 ? t.color : 'rgba(255,255,255,0.06)'; ctx.fill();
    drawBadge(ctx, t, 50, y + 28, 20, redraw);
    ctx.fillStyle = i === 0 ? ink(t.color) : '#E9EDF6'; ctx.font = `800 26px ${FONT}`; ctx.fillText(t.id, 82, y + 29);
    ctx.textAlign = 'right'; ctx.font = `900 30px ${FONT}`; ctx.fillText(v.money(b.amount), W - 34, y + 29); ctx.textAlign = 'left';
    ctx.restore();
  });
  if (!list.length) { ctx.fillStyle = '#8E99B3'; ctx.font = `700 26px ${FONT}`; ctx.fillText(v.empty, 24, 196); }
  ledGrid(ctx, W, H);
}

// ---------- table nameboard, paddle and podium fascia ----------
export function drawNameboard(ctx, W, H, t, owner, mine, redraw) {
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, t.color); g.addColorStop(1, t.alt || t.color);
  ctx.fillStyle = owner ? g : '#2A3146'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(0, H - 14, W, 14);
  drawBadge(ctx, t, H / 2, H / 2 - 4, H * 0.36, redraw);
  const fg = owner ? ink(t.color) : '#C8D2EA';
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = `900 ${fitText(ctx, t.name.toUpperCase(), W - H - 24, 40, 900)}px ${FONT}`; ctx.fillText(t.name.toUpperCase(), H + 4, H * 0.36);
  ctx.globalAlpha = 0.85; ctx.font = `700 26px ${FONT}`;
  ctx.fillText(owner ? `${owner}${mine ? '  (YOU)' : ''}` : 'VACANT', H + 4, H * 0.7); ctx.globalAlpha = 1;
}

export function drawPaddle(ctx, W, H, t, redraw) {
  ctx.clearRect(0, 0, W, H);
  ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2 - 4, 0, Math.PI * 2); ctx.fillStyle = t.color; ctx.fill();
  ctx.lineWidth = 10; ctx.strokeStyle = t.alt || '#FFFFFF'; ctx.stroke();
  drawBadge(ctx, t, W / 2, H / 2 - 18, W * 0.27, redraw);
  ctx.fillStyle = ink(t.color); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `900 ${fitText(ctx, t.id, W * 0.6, 50, 900)}px ${FONT}`; ctx.fillText(t.id, W / 2, H * 0.82);
}

export function drawFascia(ctx, W, H, text, sub) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0F1C44'); g.addColorStop(1, '#070D22');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#F5B841'; ctx.lineWidth = 6; ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.fillStyle = '#F5B841'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(H * 0.32)}px ${FONT}`; ctx.fillText(text, W / 2, H * 0.44);
  if (sub) { ctx.fillStyle = '#C8D2EA'; ctx.font = `700 ${Math.round(H * 0.14)}px ${FONT}`; ctx.fillText(sub, W / 2, H * 0.76); }
}

// A one-off texture (laptop screens, banners): draw once.
export function staticTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
