const app = document.getElementById('app');
const socket = io();
const KEY = 'auction-session';

let state = null;
let session = load();
let view = 'board';       // board | squads | xi | xi-edit | summary
let lastKey = '';
let meta = null;          // { teams, rules, modes, players } sent on connect
let catalog = new Map();  // player id -> player, from meta
let draft = null;         // Playing XI being edited: { xi: [ids in batting order], impact }
let homeTab = 'create';
let homeSport = 'cricket'; // sport picked on the home screen's Create tab
let boardTab = 'upcoming'; // upcoming | sold | unsold | leaders
let showAllUpcoming = false;
let feedFilter = 'all';   // all | chat
const openTeams = new Set(); // teams expanded in the Teams panel
let tradeDraft = null;     // offer being built: { to, give: [ids], get: [ids], giveCash, getCash }
let lastSold = '';
let lastBid = null;
let lastLotId = null;   // a new player on the block plays the entrance animation once
let lastRtmStep = '';   // a new Right to Match step flips the RTM card in once
let lastHallResult = ''; // the hall plays its SOLD / UNSOLD sequence once per lot
let lastLedRtm = '';     // and its Right to Match graphic once per decision
let shownRanking = 0;   // the rankings page animates in once per ranking
// How the auction is shown: the 3D arena, the 2D auction hall, or the classic two-card layout. Each browser remembers
// its choice; the 3D arena is the default wherever WebGL works.
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} }
};
const canWebGL = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
let stageMode = store.get('auction-stage', null) || (store.get('auction-hall', 'on') === 'off' ? 'classic' : canWebGL ? '3d' : 'hall');
if (stageMode === '3d' && !canWebGL) stageMode = 'hall';
const hallMode = () => stageMode !== 'classic';

function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save(s) { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch {} }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sportNow = () => state?.sport || homeSport;
const isFootball = () => sportNow() === 'football';
// Money: lakhs for cricket (100 = ₹1 cr), €M for football.
const fmt = l => (isFootball() ? `€${l || 0}M` : l >= 100 ? `₹${+(l / 100).toFixed(2)} cr` : l ? `₹${l} L` : '₹0');
const ROLE = {
  BAT: 'Batter', BOWL: 'Bowler', AR: 'All-rounder', WK: 'Wicket-keeper',
  GK: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', FWD: 'Forward'
};
const ROLE_GROUPS_BY = {
  cricket: [['BAT', 'Batters'], ['WK', 'Wicket-keepers'], ['AR', 'All-rounders'], ['BOWL', 'Bowlers']],
  football: [['GK', 'Goalkeepers'], ['DEF', 'Defenders'], ['MID', 'Midfielders'], ['FWD', 'Forwards']]
};
const roleGroups = () => ROLE_GROUPS_BY[sportNow()];
const XI = () => (isFootball() ? 'Starting XI' : 'Playing XI');
const TEAM_WORD = () => (isFootball() ? 'club' : 'franchise');
const hasOverseas = () => state?.rules.maxOverseas != null;
// Modes with previous-team data (Mega, Mock) support Right to Match.
const rtmMode = () => !!meta?.modes[state?.mode]?.rtm;
// Short line under a player's name: "Batter · AUS" or "RW · 89 rated".
const playerSub = p => p.position
  ? `${esc(p.position)} · <span class="rating">${p.rating ?? '–'}</span>`
  : `${ROLE[p.role]}${p.overseas ? ` · <span class="os-text">${esc(p.country)}</span>` : ''}`;
const MODE_ICON = { mega: '🏆', legendsUpgraded: '⭐', legends: '👑', mock: '📋', football: '⚽' };
const P = id => catalog.get(id);
const me =() => state?.members.find(m => m.id === session?.memberId);
const team = id => state?.teams.find(t => t.id === id);
const isHost = () => state && session && state.hostId === session.memberId;
const initials = n => n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

const ICON = {
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>',
  soundOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
  exit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  voiceOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  voiceOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/></svg>'
};
const inviteUrl = () => `${location.origin}/?room=${state.code}`;
const inviteText = () => `Join my IPL auction! Tap the link and enter your name: ${inviteUrl()}`;

// Dark or light text, whichever reads better on the team colour.
function ink(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#0B1230' : '#FFFFFF';
}
const teamVars = t => `--c:${t.color};--c2:${t.alt || t.color};--ink:${ink(t.color)}`;
const badge = (t, size = '') => `<span class="badge ${size}" style="${teamVars(t)}">${esc(t.id)}${t.logo
  ? `<img src="${esc(t.logo)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : ''}</span>`;

// ---------- player photos ----------
// The server sends each player's photo as a small local file (/players/<name>.jpg); players without one
// show their initials. Everyone in the room sees the same picture.
function avatar(p, size = '') {
  return `<span class="avatar ${size} ${p.img ? 'has-img' : ''}"><span>${esc(initials(p.name))}</span>${p.img
    ? `<img src="${esc(p.img)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
}
// Earlier versions cached Wikipedia lookups in the browser; clear that out.
try { localStorage.removeItem('player-img-v1'); } catch {}

// Broken logos fall back to the team code; broken photos fall back to initials.
document.addEventListener('error', e => {
  if (e.target.matches?.('.badge img')) e.target.remove();
  if (e.target.matches?.('.avatar img')) { e.target.parentElement.classList.remove('has-img'); e.target.remove(); }
}, true);

// ---------- sound (Web Audio, no files needed) ----------
const sfx = {
  on: (() => { try { return localStorage.getItem('auction-sound') !== 'off'; } catch { return true; } })(),
  ctx: null,
  // Mixer levels (0–1): master, the auctioneer's voice, hall ambience, and effects. Saved per browser.
  mix: (() => { try { return { master: 1, voice: 1, ambient: 0.6, sfx: 1, ...JSON.parse(localStorage.getItem('auction-mix') || '{}') }; } catch { return { master: 1, voice: 1, ambient: 0.6, sfx: 1 }; } })(),
  buses: null,
  unlock() { // browsers only allow audio after the first tap or key press
    if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ctx = new AC(); }
    if (this.ctx?.state === 'suspended') this.ctx.resume();
    if (this.ctx) arena.api?.unlockAudio?.();
  },
  // Gain stages: every effect goes through 'sfx' (or 'ambient') and then 'master'.
  bus(name) {
    const ctx = this.ctx;
    if (!this.buses) {
      const master = ctx.createGain(); master.connect(ctx.destination);
      this.buses = { master, sfx: ctx.createGain(), ambient: ctx.createGain() };
      this.buses.sfx.connect(master); this.buses.ambient.connect(master);
      this.applyMix();
    }
    return this.buses[name] || this.buses.sfx;
  },
  applyMix() {
    if (!this.buses) return;
    const t = this.ctx.currentTime;
    this.buses.master.gain.setTargetAtTime(this.on ? this.mix.master : 0, t, 0.05);
    this.buses.sfx.gain.setTargetAtTime(this.mix.sfx, t, 0.05);
    this.buses.ambient.gain.setTargetAtTime(this.mix.ambient, t, 0.05);
  },
  setMix(k, v) { this.mix[k] = v; try { localStorage.setItem('auction-mix', JSON.stringify(this.mix)); } catch {} this.applyMix(); },
  toggle() {
    this.on = !this.on;
    try { localStorage.setItem('auction-sound', this.on ? 'on' : 'off'); } catch {}
    this.applyMix();
    if (this.on) { this.unlock(); this.bid(); }
  },
  tone(freq, start = 0, dur = 0.12, type = 'sine', vol = 0.15) {
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + start, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.bus('sfx'));
    o.start(t); o.stop(t + dur + 0.02);
  },
  tick() { this.tone(740, 0, 0.06, 'square', 0.04); },
  beep() { this.tone(1175, 0, 0.14, 'square', 0.07); },
  bid() { this.tone(587, 0, 0.07, 'triangle', 0.14); this.tone(880, 0.06, 0.1, 'triangle', 0.14); },
  sold(at = 0) { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, at + i * 0.08, 0.28, 'triangle', 0.13)); },
  unsold() { this.tone(330, 0, 0.16, 'sine', 0.12); this.tone(247, 0.14, 0.3, 'sine', 0.12); },
  // The auctioneer's hammer: a low wooden thud plus a short click of filtered noise.
  gavel() {
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
    this.tone(140, 0, 0.2, 'sine', 0.4); this.tone(85, 0, 0.28, 'sine', 0.3);
    const ctx = this.ctx, len = Math.floor(0.05 * ctx.sampleRate), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 1.1; g.gain.value = 0.7;
    src.connect(bp).connect(g).connect(this.bus('sfx')); src.start();
  }
};
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => sfx.unlock(), { capture: true }));

// ---------- the auctioneer's voice (the browser's own speech, no files needed) ----------
// Muting sounds mutes the voice too. Each new line cuts off the one before, like a real auctioneer in a fast bidding war.
const voice = {
  on: (() => { try { return localStorage.getItem('auction-voice') !== 'off'; } catch { return true; } })(),
  ok: 'speechSynthesis' in window,
  pick() {
    const vs = speechSynthesis.getVoices(), want = isFootball() ? ['en-GB', 'en-IN'] : ['en-IN', 'en-GB'];
    for (const lang of [...want, 'en-US', 'en']) {
      const v = vs.find(x => x.lang.replace('_', '-').startsWith(lang));
      if (v) return v;
    }
    return null;
  },
  say(text) {
    if (!this.on || !sfx.on || !this.ok || document.hidden || !text) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/…/g, ', '));
    const v = this.pick(); if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 1.08; u.pitch = 0.92; u.volume = Math.max(0, Math.min(1, sfx.mix.master * sfx.mix.voice));
    // The 3D auctioneer's mouth follows the speech: word boundaries open it, the end closes it.
    u.onstart = () => this.listener?.('start');
    u.onboundary = () => this.listener?.('boundary');
    u.onend = () => this.listener?.('end');
    speechSynthesis.speak(u);
  },
  listener: null,
  stop() { if (this.ok) speechSynthesis.cancel(); },
  toggle() {
    this.on = !this.on;
    try { localStorage.setItem('auction-voice', this.on ? 'on' : 'off'); } catch {}
    if (!this.on) this.stop();
  }
};
if (voice.ok) speechSynthesis.onvoiceschanged = () => {}; // some browsers only load their voices once asked

function playSounds(prev, s) {
  if (!prev || s.phase !== 'auction') return;
  const sameLot = s.lot && prev.lot && s.lot.id === prev.lot.id;
  if (sameLot && s.bid != null && s.bid !== prev.bid) sfx.bid();
  // In the 3D arena the gavel sound is played by the arena at the moment the hammer touches the block.
  if (s.result && !prev.result) s.result.sold ? (arena.live() ? sfx.sold(0.85) : (sfx.gavel(), sfx.sold(0.2))) : sfx.unsold();
  const myTurn = x => x?.status === 'rtm' && rtmDecider(x) === me()?.teamId;
  if (myTurn(s) && (!myTurn(prev) || s.rtm.step !== prev.rtm?.step)) sfx.beep();
}

// ---------- socket ----------
socket.on('connect', () => {
  // An invite to a different room beats the room this browser was last in.
  const invite = (new URLSearchParams(location.search).get('room') || '').trim().toUpperCase();
  if (session && invite && session.code !== invite) save(null);
  if (session) socket.emit('rejoin', session, res => { if (!res?.ok) { save(null); state = null; render(true); } });
  else render(true);
});
socket.on('meta', m => {
  meta = m;
  catalog = new Map(m.players.map(p => [p.id, p]));
  // Fill in the home screen's logo row without wiping anything typed into the forms.
  const row = document.querySelector('.logo-row');
  if (row) row.innerHTML = homeLogos();
  const fp = document.getElementById('factPlayers'), fm = document.getElementById('factModes');
  if (fp) fp.textContent = m.players.length.toLocaleString();
  if (fm) fm.textContent = Object.keys(m.modes).length;
});
socket.on('state', s => {
  const prev = state; state = s;
  playSounds(prev, s); celebrate();
  const mine = me()?.teamId, seen = new Set((prev?.trades || []).map(t => t.id));
  const incoming = (s.trades || []).filter(t => t.to === mine && t.status === 'pending' && !seen.has(t.id));
  if (prev && incoming.length) { sfx.beep(); toast(`${incoming[0].from} sent you a trade offer. Open Trades to answer.`); }
  if (s.ranking && s.ranking.at !== prev?.ranking?.at) {
    view = 'ranking'; draft = null;
    const top = team(s.ranking.results[0].teamId);
    confetti([top.color, top.alt || top.color, '#F5B841', '#FFFFFF']); sfx.sold();
    toast(`${top.name} top the rankings!`);
  }
  render();
});
// The server sends just the seconds left once a second; beep in the last few seconds.
socket.on('tick', t => {
  if (!state) return;
  const prev = state.timeLeft;
  state.timeLeft = t;
  if ((state.status === 'live' || state.status === 'rtm') && !state.paused && t > 0 && t < prev) {
    if (t <= 3) sfx.beep();
    else if (t <= 5) sfx.tick();
  }
  updateClock();
});
socket.on('toast', toast);
// The host removed this player: back to the home screen.
socket.on('kicked', () => {
  voice.stop(); save(null); state = null; view = 'board'; draft = null;
  history.replaceState(null, '', '/');
  render(true);
  toast('The host removed you from the room.');
});

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- render ----------
// Full re-render only when something other than the clock changes,
// so buttons are not replaced under the pointer every second.
// The page background follows the sport (IPL artwork for cricket) and dims inside a room.
function setBackdrop() {
  document.body.dataset.sport = sportNow();
  document.body.dataset.page = state ? 'room' : 'home';
}

function render(force) {
  setBackdrop();
  if (!state) { lastKey = ''; homeView(); return arena.sync(); }
  const { timeLeft, ...rest } = state;
  const key = JSON.stringify(rest) + view + stageMode;
  if (!force && key === lastKey) return updateClock();
  lastKey = key;
  const ui = snapshotUI();
  if (state.phase === 'lobby') lobbyView();
  else if (state.phase === 'auction') auctionView();
  else resultsView();
  restoreUI(ui);
  arena.sync();
}

// Re-renders replace the page, so keep the chat draft, focus and scroll positions across them.
function snapshotUI() {
  const ci = document.getElementById('chatInput'), feed = document.getElementById('feed'), board = document.getElementById('boardBody');
  return {
    chat: ci?.value || '', focus: ci && document.activeElement === ci, sel: ci?.selectionStart ?? 0,
    feedTop: feed?.scrollTop ?? 0, feedAtBottom: !feed || feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40,
    boardTop: board?.scrollTop ?? 0,
    cashFocus: document.activeElement?.dataset?.cash || null
  };
}
function restoreUI(ui) {
  const ci = document.getElementById('chatInput');
  if (ci) {
    ci.value = ui.chat;
    if (ui.focus) { ci.focus({ preventScroll: true }); ci.setSelectionRange(ui.sel, ui.sel); }
  }
  const feed = document.getElementById('feed');
  if (feed) feed.scrollTop = ui.feedAtBottom ? feed.scrollHeight : ui.feedTop;
  const board = document.getElementById('boardBody');
  if (board) board.scrollTop = ui.boardTop;
  if (ui.cashFocus) document.querySelector(`[data-cash="${ui.cashFocus}"]`)?.focus({ preventScroll: true });
}

const brandHtml = () => `<div class="brand"><span class="brand-mark ${isFootball() ? 'ball' : ''}" aria-hidden="true"></span><span>Auction Room</span><span class="brand-tag">${isFootball() ? 'Football' : 'IPL'}</span></div>`;
// Home screen logos for the selected sport (football has 50 clubs, so show a dozen).
const homeLogos = () => (meta?.sports[homeSport].teams || []).slice(0, 12).map(t => badge(t)).join('');

function topBar() {
  const t = me()?.teamId && team(me().teamId);
  return `<header class="topbar"><div class="topbar-in">
    ${brandHtml()}
    <div class="tb-right">
      <button class="room-chip" data-act="copy" title="Copy invite link">
        <span class="muted">Room</span><b>${esc(state.code)}</b><span class="chip-act">${ICON.copy}<span>Invite</span></span>
      </button>
      ${t ? `<span class="me-chip">${badge(t, 'xs')}<span>${esc(me().name)}</span></span>` : ''}
      ${state.phase === 'auction' && voice.ok ? `<button class="icon-btn" data-act="voice" title="${voice.on ? 'Mute the auctioneer' : 'Let the auctioneer speak'}" aria-label="${voice.on ? 'Mute the auctioneer' : 'Let the auctioneer speak'}" aria-pressed="${voice.on}">${voice.on ? ICON.voiceOn : ICON.voiceOff}</button>` : ''}
      <button class="icon-btn" data-act="sound" title="${sfx.on ? 'Mute sounds' : 'Turn sounds on'}" aria-label="${sfx.on ? 'Mute sounds' : 'Turn sounds on'}">${sfx.on ? ICON.soundOn : ICON.soundOff}</button>
      <button class="icon-btn" data-act="leave" title="Leave room" aria-label="Leave room">${ICON.exit}</button>
    </div>
  </div></header>`;
}

// Invite links (/?room=CODE) slide up a small panel that only asks for a name.
function inviteSheet(code) {
  return `<div class="sheet-backdrop" id="inviteSheet">
    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="inviteTitle">
      <button class="icon-btn sm sheet-close" id="noInvite" type="button" aria-label="Close">✕</button>
      <span class="sheet-icon" aria-hidden="true">🔨</span>
      <span class="label">You’re invited</span>
      <h2 id="inviteTitle">Join room <b>${esc(code)}</b></h2>
      <p class="muted small">Enter your name to join. You’ll pick your team in the lobby.</p>
      <form id="inviteForm">
        <input id="iName" maxlength="20" required autocomplete="nickname" placeholder="Your name" aria-label="Your name" />
        <button class="btn primary block" type="submit">Join room</button>
        <div class="error" id="iErr"></div>
      </form>
    </section>
  </div>`;
}

function homeView() {
  const invite = (new URLSearchParams(location.search).get('room') || '').trim().toUpperCase().slice(0, 5);
  const r = meta?.rules;
  app.innerHTML = `<div class="home">
    <header class="topbar plain"><div class="topbar-in">${brandHtml()}</div></header>
    <main class="home-main">
      <section class="intro">
        <span class="pill"><span class="live-dot"></span>Live multiplayer auction</span>
        <h1>Run your own IPL or football auction with friends</h1>
        <p class="lede">Create a room, share the link, claim a team and bid for players in real time. IPL mega auction, legends, a 2026 mock auction or a European football auction. Last paddle up wins.</p>
        <dl class="facts">
          <div><dt>Players</dt><dd id="factPlayers">${meta ? meta.players.length.toLocaleString() : '1,300+'}</dd></div>
          <div><dt>Auction modes</dt><dd id="factModes">${meta ? Object.keys(meta.modes).length : 5}</dd></div>
          <div><dt>Players / room</dt><dd>${r ? r.maxMembers : 10}</dd></div>
        </dl>
        <div class="logo-row" aria-hidden="true">${homeLogos()}</div>
      </section>
      <section class="card entry">
        <div class="seg" role="tablist">
          <button role="tab" class="${homeTab === 'create' ? 'on' : ''}" aria-selected="${homeTab === 'create'}" data-tab="create">Create room</button>
          <button role="tab" class="${homeTab === 'join' ? 'on' : ''}" aria-selected="${homeTab === 'join'}" data-tab="join">Join room</button>
        </div>
        <form id="createForm" ${homeTab === 'create' ? '' : 'hidden'}>
          <label>Sport</label>
          <div class="sport-pick" role="radiogroup" aria-label="Sport">
            <button type="button" role="radio" class="${homeSport === 'cricket' ? 'on' : ''}" aria-checked="${homeSport === 'cricket'}" data-sport="cricket"><span aria-hidden="true">🏏</span>Cricket</button>
            <button type="button" role="radio" class="${homeSport === 'football' ? 'on' : ''}" aria-checked="${homeSport === 'football'}" data-sport="football"><span aria-hidden="true">⚽</span>Football</button>
          </div>
          <label for="cName">Your name</label>
          <input id="cName" maxlength="20" required autocomplete="nickname" placeholder="e.g. Nikhil" />
          <button class="btn primary block" type="submit">Create room</button>
          <p class="hint">You’ll be the host and get a 5-letter code to share.</p>
          <div class="error" id="cErr"></div>
        </form>
        <form id="joinForm" ${homeTab === 'join' ? '' : 'hidden'}>
          <label for="jName">Your name</label>
          <input id="jName" maxlength="20" required autocomplete="nickname" placeholder="e.g. Prudhvi" />
          <label for="jCode">Room code</label>
          <input id="jCode" class="code" maxlength="5" required placeholder="ABCDE" autocapitalize="characters" />
          <button class="btn primary block" type="submit">Join room</button>
          <div class="error" id="jErr"></div>
        </form>
      </section>
    </main>
  </div>
  ${invite ? inviteSheet(invite) : ''}`;
  if (invite) {
    const sheet = document.getElementById('inviteSheet');
    const close = () => {
      history.replaceState(null, '', '/');
      document.removeEventListener('keydown', onKey);
      sheet.classList.add('closing');
      setTimeout(() => sheet.remove(), 200);
    };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    inviteForm.onsubmit = e => {
      e.preventDefault();
      socket.emit('join', { name: iName.value, code: invite }, res => {
        if (!res.ok) return (iErr.textContent = res.error);
        document.removeEventListener('keydown', onKey);
        save(res);
      });
    };
    noInvite.onclick = close;
    sheet.onclick = e => { if (e.target === sheet) close(); };
    setTimeout(() => iName.focus(), 250);
  }
  app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    homeTab = b.dataset.tab;
    app.querySelectorAll('[data-tab]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
    createForm.hidden = homeTab !== 'create'; joinForm.hidden = homeTab !== 'join';
  });
  app.querySelectorAll('[data-sport]').forEach(b => b.onclick = () => {
    homeSport = b.dataset.sport;
    app.querySelectorAll('[data-sport]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
    app.querySelector('.logo-row').innerHTML = homeLogos();
    setBackdrop();
    app.querySelector('.topbar.plain .topbar-in').innerHTML = brandHtml();
  });
  createForm.onsubmit = e => {
    e.preventDefault();
    socket.emit('create', { name: cName.value, sport: homeSport }, res => res.ok ? save(res) : (cErr.textContent = res.error));
  };
  joinForm.onsubmit = e => {
    e.preventDefault();
    socket.emit('join', { name: jName.value, code: jCode.value }, res => res.ok ? save(res) : (jErr.textContent = res.error));
  };
}

function timerControl(compact) {
  const r = state.rules;
  if (!isHost()) return `<span class="value">${r.bidSeconds} s</span>`;
  return `<div class="seg ${compact ? 'sm' : ''}" role="group" aria-label="Bid timer">
    ${r.timerOptions.map(s => `<button class="${s === r.bidSeconds ? 'on' : ''}" data-act="timer" data-s="${s}" aria-pressed="${s === r.bidSeconds}">${s}s</button>`).join('')}
  </div>`;
}

function lobbyView() {
  const mine = me()?.teamId;
  const claimed = state.teams.filter(t => t.owner).length;
  const r = state.rules;
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head">
      <div>
        <h1>Set up the auction</h1>
        <p class="muted">${isHost() ? `Pick the auction mode, then everyone claims a ${TEAM_WORD()}.` : `The host picks the auction mode. Claim your ${TEAM_WORD()} below.`}</p>
      </div>
    </div>
    <div class="lobby">
      <div class="lobby-main">
      <div class="section-head"><h2>Auction mode</h2>${isHost() ? '' : '<span class="muted small">Chosen by the host</span>'}</div>
      ${modePicker()}
      <div class="section-head"><h2>Choose your ${TEAM_WORD()}</h2><span class="pill">${claimed}/${Math.min(state.teams.length, r.maxMembers)} claimed</span></div>
      ${teamPicker(mine)}
      </div>
      <aside class="side">
        <section class="card invite-card">
          <div class="card-head"><h2>Invite friends</h2><span class="muted small">${r.maxMembers - state.members.length} spots left</span></div>
          <div class="pad">
            <div class="invite-link" title="${esc(inviteUrl())}">${esc(inviteUrl().replace(/^https?:\/\//, ''))}</div>
            <div class="invite-actions">
              <button class="btn sm primary" data-act="copy">${ICON.copy}Copy link</button>
              <a class="btn sm" href="https://wa.me/?text=${encodeURIComponent(inviteText())}" target="_blank" rel="noopener">WhatsApp</a>
              ${navigator.share ? `<button class="btn sm" data-act="share">${ICON.share}Share</button>` : ''}
            </div>
            <p class="hint">Friends who open the link just type their name to join.</p>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><h2>Players</h2><span class="muted small">${state.members.length}/${r.maxMembers}</span></div>
          ${peopleList()}
        </section>
        <section class="card">
          <div class="card-head"><h2>Auction rules</h2></div>
          <dl class="rules">
            <div><dt>Mode</dt><dd>${esc(meta.modes[state.mode].name)}</dd></div>
            <div><dt>Players in pool</dt><dd>${meta.modes[state.mode].size}</dd></div>
            <div><dt>Purse</dt><dd class="purse-dd">${purseSummary()}${isHost() ? '<button class="link accent" data-act="purses">Edit</button>' : ''}</dd></div>
            <div><dt>Squad size</dt><dd>Up to ${r.maxSquad}</dd></div>
            ${hasOverseas() ? `<div><dt>Overseas</dt><dd>Up to ${r.maxOverseas}</dd></div>` : ''}
            ${meta.modes[state.mode].rtm ? `<div class="stack"><dt>Right to Match <span class="muted small">cards per team</span></dt><dd>${rtmControl()}</dd></div>` : ''}
            <div class="stack"><dt>Bid timer</dt><dd>${timerControl(false)}</dd></div>
          </dl>
          ${isHost()
            ? `<button class="btn primary block" data-act="start" ${claimed ? '' : 'disabled'}>Start auction</button>
               ${claimed ? '' : '<p class="hint">At least one team must be claimed to start.</p>'}
               ${claimed && !mine ? '<p class="hint warn">You haven’t picked a team yourself. Pick one if you want to bid.</p>' : ''}`
            : '<p class="hint center">Waiting for the host to start the auction…</p>'}
        </section>
        ${activityCard()}
      </aside>
    </div>
  </main>`;
}

// Team cards; football clubs are grouped by country.
function teamPicker(mine) {
  const card = t => {
    const taken = t.owner && t.id !== mine;
    const status = t.id === mine ? 'Your team' : t.owner ? esc(t.owner) : 'Available';
    return `<button class="team-card ${t.id === mine ? 'mine' : ''}" style="${teamVars(t)}"
      data-act="pick" data-team="${t.id}" ${taken ? 'disabled' : ''} title="${t.id === mine ? 'Tap to release' : esc(t.name)}">
      ${badge(t, 'md')}
      <span class="tc-text"><strong>${esc(t.name)}</strong><span class="tc-status ${t.owner ? 'taken' : ''}">${status}</span>
        ${t.squad.length ? `<span class="tc-kept">${t.squad.length} retained · ${fmt(t.purse)} left</span>` : ''}</span>
    </button>`;
  };
  const leagues = [...new Set(state.teams.map(t => t.league).filter(Boolean))];
  if (!leagues.length) return `<section class="team-grid">${state.teams.map(card).join('')}</section>`;
  return leagues.map(l => `<div class="league">
    <h3 class="league-name">${esc(l)}</h3>
    <section class="team-grid compact">${state.teams.filter(t => t.league === l).map(card).join('')}</section>
  </div>`).join('');
}

// Everyone in the room; the host gets a Remove button next to each other player.
function peopleList() {
  return `<ul class="people">
    ${state.members.map(m => {
      const t = m.teamId && team(m.teamId);
      const canKick = isHost() && m.id !== session?.memberId && !m.kicked;
      return `<li class="${m.kicked ? 'kicked' : ''}"><span class="dot ${m.online ? '' : 'off'}"></span>
        <span class="who">${esc(m.name)}${m.id === state.hostId ? '<span class="tag">Host</span>' : ''}${m.kicked ? '<span class="tag out">Removed</span>' : ''}</span>
        ${t ? `<span class="team-mini">${badge(t, 'xs')}${esc(t.id)}</span>` : '<span class="muted small">No team</span>'}
        ${canKick ? `<button class="kick" data-act="kick" data-id="${esc(m.id)}" data-name="${esc(m.name)}" title="Remove ${esc(m.name)}" aria-label="Remove ${esc(m.name)}">Remove</button>` : ''}</li>`;
    }).join('')}
  </ul>`;
}

function peopleCard() {
  return `<section class="card">
    <div class="card-head"><h2>Players</h2><span class="muted small">${state.members.filter(m => !m.kicked).length}/${state.rules.maxMembers}</span></div>
    ${peopleList()}
  </section>`;
}

function modePicker() {
  const host = isHost();
  return `<section class="modes">
    ${Object.entries(meta.modes).filter(([, m]) => m.sport === state.sport).map(([k, m]) => `<button class="mode-card ${state.mode === k ? 'on' : ''}" data-act="mode" data-mode="${k}"
        ${host ? '' : 'disabled'} aria-pressed="${state.mode === k}">
      <span class="mode-icon" aria-hidden="true">${MODE_ICON[k] || '🏏'}</span>
      <span class="mode-text">
        <strong>${esc(m.name)}</strong>
        <span class="mode-desc">${esc(m.desc)}</span>
        <span class="mode-facts">${m.size} players · ${m.retentions ? 'real retentions' : `${fmt(m.purse)} purse`} · ${m.maxSquad}-player squads</span>
      </span>
    </button>`).join('')}
  </section>`;
}

// ---------- activity feed + chat ----------
const FEED_ICON = { bid: '↑', sold: '✓', unsold: '✕', join: '+', team: '★', host: '•', info: '•', rtm: '⇄' };
function feedItem(l) {
  const t = l.teamId && team(l.teamId);
  const time = new Date(l.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (l.kind === 'chat') {
    return `<li class="chat ${l.memberId === session?.memberId ? 'mine' : ''}" title="${time}">
      <span class="chat-who">${t ? badge(t, 'xs') : ''}${esc(l.name)}</span><span class="chat-msg">${esc(l.text)}</span></li>`;
  }
  return `<li class="ev ${l.kind}" title="${time}"><span class="ic">${FEED_ICON[l.kind] || '•'}</span>
    ${t && (l.kind === 'bid' || l.kind === 'sold' || l.kind === 'team') ? badge(t, 'xs') : ''}<span>${esc(l.text)}</span></li>`;
}

function activityCard() {
  const items = state.log.filter(l => feedFilter === 'all' || l.kind === 'chat');
  const chats = state.log.filter(l => l.kind === 'chat').length;
  return `<section class="card activity">
    <div class="card-head"><h2>Activity</h2>
      <div class="seg sm" role="group" aria-label="Filter activity">
        <button class="${feedFilter === 'all' ? 'on' : ''}" data-act="feed" data-f="all">All</button>
        <button class="${feedFilter === 'chat' ? 'on' : ''}" data-act="feed" data-f="chat">Chat${chats ? ` (${chats})` : ''}</button>
      </div>
    </div>
    <ul class="feed" id="feed">${items.length ? items.map(feedItem).join('') : `<li class="empty">${feedFilter === 'chat' ? 'No messages yet. Say hi!' : 'Nothing yet.'}</li>`}</ul>
    <form class="chat-form" id="chatForm" autocomplete="off">
      <input id="chatInput" maxlength="200" placeholder="Message the room…" aria-label="Chat message" />
      <button class="btn sm primary" type="submit">Send</button>
    </form>
  </section>`;
}

// Shown on the auction board to anyone without a team, so late joiners can still play.
function joinStrip() {
  const free = state.teams.filter(t => !t.owner);
  return `<div class="join-strip">
    <div><strong>You don’t have a team yet</strong>
    <p class="muted small">${free.length ? `Pick a free ${TEAM_WORD()} to start bidding with its purse.` : `Every ${TEAM_WORD()} is taken, so you’re watching this one.`}</p></div>
    ${free.length ? `<div class="join-teams">${free.map(t => `<button class="join-team" data-act="pick" data-team="${t.id}" title="${esc(t.name)}">${badge(t, 'sm')}<span>${esc(t.id)}</span></button>`).join('')}</div>` : ''}
  </div>`;
}

// ---------- Right to Match ----------
// The team whose decision it is right now.
const rtmDecider = s => (s.rtm.step === 'raise' ? s.rtm.winner : s.rtm.team);

// The team that could use RTM on this player: its previous team, owned by someone, with cards left.
function rtmHolder(p) {
  if (!rtmMode() || !p.prevTeam) return null;
  const t = team(p.prevTeam);
  return t && t.owner && t.rtmLeft > 0 ? t : null;
}

function rtmControl() {
  const r = state.rules;
  if (!isHost()) return `<span class="value">${r.rtmCards ? `${r.rtmCards} per team` : 'Off'}</span>`;
  return `<div class="seg" role="group" aria-label="Right to Match cards">
    ${r.rtmOptions.map(n => `<button class="${n === r.rtmCards ? 'on' : ''}" data-act="rtmcards" data-n="${n}" aria-pressed="${n === r.rtmCards}">${n || 'Off'}</button>`).join('')}
  </div>`;
}

// Bid steps, matching the server: used for the final-raise buttons.
const stepFrom = l => (isFootball() ? (l < 20 ? 1 : l < 50 ? 2 : l < 100 ? 5 : 10) : (l < 100 ? 5 : l < 200 ? 10 : l < 500 ? 20 : 25));
function raiseOptions(price, purse) {
  const out = [];
  let v = price;
  for (const n of [1, 2, 3, 5, 10]) {
    while (out.length < n) { v += stepFrom(v); out.push(v); }
  }
  return [1, 3, 5, 10].map(n => out[n - 1]).filter(a => a <= purse);
}

function rtmPanel() {
  const r = state.rtm, prev = team(r.team), win = team(r.winner), mine = me()?.teamId;
  const lot = state.lot.name;
  let title, body, actions = '';
  if (r.step === 'offer') {
    title = `${prev.name} can use Right to Match`;
    const link = state.lot.teamIsMain ? `played most of their IPL matches for ${esc(r.team)}` : `played for ${esc(r.team)} last season`;
    body = `${esc(lot)} ${link}. ${esc(r.winner)} won the bidding at <b>${fmt(r.price)}</b>.`;
    if (mine === r.team) actions = `<button class="btn primary" data-act="rtm" data-a="use">Use RTM at ${fmt(r.price)}</button>
      <button class="btn" data-act="rtm" data-a="decline">Decline</button>`;
  } else if (r.step === 'raise') {
    title = `${win.name} gets one final raise`;
    body = `${esc(r.team)} used RTM at <b>${fmt(r.price)}</b>. ${esc(r.winner)} can raise once, or let ${esc(r.team)} have ${esc(lot)}.`;
    if (mine === r.winner) {
      const opts = raiseOptions(r.price, win.purse);
      actions = `${opts.map(a => `<button class="btn primary" data-act="rtm" data-a="raise" data-amt="${a}">Raise to ${fmt(a)}</button>`).join('')}
        <button class="btn" data-act="rtm" data-a="noraise">No raise</button>`;
    }
  } else {
    title = `${prev.name} can match ${fmt(r.price)}`;
    body = `${esc(r.winner)} raised to <b>${fmt(r.price)}</b>. ${esc(r.team)} can match and take ${esc(lot)}, or let it go.`;
    if (mine === r.team) actions = `<button class="btn primary" data-act="rtm" data-a="match">Match ${fmt(r.price)}</button>
      <button class="btn" data-act="rtm" data-a="decline">Decline</button>`;
  }
  const waiting = team(rtmDecider(state));
  const stepKey = `${state.lot.id}-${r.step}-${r.price}`, flip = stepKey !== lastRtmStep;
  lastRtmStep = stepKey;
  return `<div class="rtm-panel ${flip ? 'flip' : ''}" style="${teamVars(prev)}">
    <div class="rtm-head">${badge(prev, 'sm')}<span class="rtm-label">Right to Match</span><span class="muted small">${esc(r.team)} has ${prev.rtmLeft} card${prev.rtmLeft === 1 ? '' : 's'} left</span></div>
    <strong class="rtm-title">${esc(title)}</strong>
    <p class="muted small">${body}</p>
    ${actions ? `<div class="rtm-actions">${actions}</div>` : `<p class="hint">Waiting for ${esc(waiting.name)}…</p>`}
  </div>`;
}

function bidState() {
  const m = me(), t = m?.teamId && team(m.teamId);
  if (!t) return { ok: false, hint: `Pick a free ${TEAM_WORD()} to start bidding.` };
  if (state.paused) return { ok: false, hint: 'The host has paused the auction.' };
  if (state.status === 'rtm') return { ok: false, hint: 'Right to Match in progress.' };
  if (state.status !== 'live') return { ok: false, hint: 'Next player coming up…' };
  if (state.leader === t.id) return { ok: false, hint: 'You hold the highest bid.' };
  if (t.purse < state.nextBid) return { ok: false, hint: 'Not enough left in your purse.' };
  if (t.squad.length >= state.rules.maxSquad) return { ok: false, hint: 'Your squad is full.' };
  if (hasOverseas() && state.lot.overseas && t.squad.filter(p => p.overseas).length >= state.rules.maxOverseas) return { ok: false, hint: 'You’ve reached the overseas limit.' };
  return { ok: true, hint: `${fmt(t.purse)} left · press Space to bid` };
}

function auctionView() {
  if (view === 'squads') return squadsPage(false);
  if (view === 'xi') return xiPage();
  if (view === 'xi-edit') return xiEditPage();
  if (view === 'summary') return summaryPage();
  const lot = state.lot, lead = team(state.leader), b = bidState(), r = state.result;
  const soldTo = r?.sold && team(r.teamId);
  const bump = state.bid != null && state.bid !== lastBid, prevBid = lastBid;
  lastBid = state.bid;
  // One-shot animations: the page re-renders on every update (chat too), so only flag them when something changed.
  const fresh = lot && lot.id !== lastLotId;
  lastLotId = lot?.id ?? null;
  if (lot && stageMode === '3d' && canWebGL && !arena.failed) return arenaView({ lot, lead, b, r, soldTo, bump });
  if (hallMode() && lot) return hallView({ lot, lead, b, r, soldTo, bump, fresh, prevBid });
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="auction">
      <section class="stage">
        ${lot ? `
        <article class="card lot-card ${fresh ? 'enter' : ''}" ${lead ? `style="${teamVars(lead)}"` : ''}>
          <div class="lot-photo">${avatar(lot, 'photo')}</div>
          <div class="lot-body">
            <div class="lot-top">
              <span class="pill live"><span class="live-dot"></span>${esc(lot.set || 'Auction')}</span>
              <span class="lot-top-right"><span class="muted small">${state.remaining} players left</span>${stageLinks()}</span>
            </div>
            <h1 class="lot-name">${esc(lot.name)}</h1>
            <div class="tags">
              <span class="tag">${ROLE[lot.role]}</span>
              ${lot.position ? `<span class="tag">${esc(lot.position)}</span><span class="tag rating-tag">★ ${lot.rating ?? '–'}</span>` : ''}
              ${lot.country ? `<span class="tag ${lot.overseas ? 'os' : ''}">${esc(lot.country)}${lot.overseas ? ' · Overseas' : ''}</span>` : ''}
              ${lot.capped === false ? '<span class="tag">Uncapped</span>' : ''}
              ${lot.prevTeam ? `<span class="tag">${lot.teamIsMain ? 'IPL team' : 'Last IPL team'}: ${esc(lot.prevTeam)}</span>` : ''}
              ${rtmHolder(lot) ? `<span class="tag rtm-chip" title="${esc(rtmHolder(lot).id)} can use Right to Match on this player">RTM: ${esc(rtmHolder(lot).id)}</span>` : ''}
            </div>
            <dl class="lot-stats">
              <div><dt>Base price</dt><dd>${fmt(lot.base)}</dd></div>
              ${lotStats(lot)}
            </dl>
          </div>
        </article>

        <article class="card bid-card ${bump && lead ? 'flash' : ''}" id="bidCard" ${lead ? `style="${teamVars(lead)}"` : ''}>
          ${state.paused ? '<div class="banner paused">Auction paused by the host</div>' : ''}
          ${r ? (r.sold
            ? `<div class="banner sold" style="${teamVars(soldTo)}">${badge(soldTo, 'sm')}<span><b>Sold</b> to ${esc(soldTo.name)}${r.rtm ? ' <span class="rtm-tag">using RTM</span>' : ''}</span><b class="banner-amt">${fmt(r.price)}</b></div>`
            : '<div class="banner unsold"><b>Unsold</b><span>No bids. The player goes to the unsold list.</span></div>') : ''}
          <div class="bid-main">
            <div class="bid-info">
              <span class="label">${state.bid == null ? 'Opening bid' : 'Current bid'}</span>
              <div class="amount ${bump ? 'bump' : ''}">${state.bid == null ? fmt(lot.base) : fmt(state.bid)}</div>
              <div class="leader">${lead ? `${badge(lead, 'xs')}<span><b>${esc(lead.name)}</b> leading</span>` : '<span class="muted">No bids yet</span>'}</div>
            </div>
            <div class="clock" id="clock" role="timer" aria-label="Seconds left"><span id="clockNum"></span><small>sec</small></div>
          </div>
          ${bidAction(b, `Bid ${fmt(state.nextBid)}`)}
          ${hostBar(false)}
        </article>
        ` : '<article class="card empty-state">Loading next player…</article>'}
        ${auctionBoard()}
      </section>
      ${auctionSide()}
    </div>
  </main>`;
  updateClock();
}

const auctionSide = () => `<aside class="side">${teamsCard()}${peopleCard()}${activityCard()}</aside>`;

// The Right to Match decision, the bid button, or (without a team) the free teams to pick from.
function bidAction(b, label, hall) {
  if (state.status === 'rtm') return rtmPanel();
  if (!me()?.teamId) return joinStrip();
  return `<button class="bid-btn ${hall ? 'paddle-btn' : ''}" id="bidBtn" data-act="bid" ${b.ok ? '' : 'disabled'}>${label}</button>
    <p class="bid-hint" id="bidHint">${esc(b.hint)}</p>`;
}

function hostBar(hall) {
  if (!isHost()) return '';
  const open = state.status === 'live' || state.status === 'rtm';
  return `<div class="host-bar">
    <span class="host-label">Host</span>
    <button class="btn sm" data-act="pause">${state.paused ? 'Resume' : 'Pause'}</button>
    <button class="btn sm" data-act="skip" ${open ? '' : 'disabled'}>${state.status === 'rtm' ? 'Skip RTM' : hall ? 'Bring the hammer down' : 'Close lot'}</button>
    <button class="btn sm danger" data-act="end">End auction</button>
    <span class="host-timer"><span class="muted small">Timer</span>${timerControl(true)}</span>
  </div>`;
}

// ---------- the auction hall ----------
// An auctioneer at a lectern in front of two big screens (the player, the bidding), and a table with a paddle for
// every franchise on the floor. The auctioneer's lines come from the shared state and clock, so everyone in the room
// sees (and hears) the same call at the same moment.
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const COUNTRY = { AUS: 'Australia', ENG: 'England', SA: 'South Africa', NZ: 'New Zealand', WI: 'the West Indies', AFG: 'Afghanistan',
  SL: 'Sri Lanka', BAN: 'Bangladesh', IRE: 'Ireland', NET: 'the Netherlands', PAK: 'Pakistan' };
const POSITION = { GK: 'goalkeeper', CB: 'centre-back', LB: 'left-back', RB: 'right-back', DEF: 'defender', CDM: 'defensive midfielder',
  CM: 'central midfielder', CAM: 'attacking midfielder', LW: 'left winger', RW: 'right winger', ST: 'striker' };
// How each name and amount is written on screen and how the auctioneer says it. Like the real auctioneer, teams are
// called by their city ("Against you, Delhi") and amounts are spoken in crore and lakh ("two crore forty lakh").
const CITY = { CSK: 'Chennai', MI: 'Mumbai', RCB: 'Bengaluru', KKR: 'Kolkata', SRH: 'Hyderabad', DC: 'Delhi', RR: 'Rajasthan', PBKS: 'Punjab', GT: 'Gujarat', LSG: 'Lucknow' };
const SHOW = { M: fmt, N: t => (isFootball() ? t.name : CITY[t.id] || t.id), F: t => t.name };
const SAY = {
  M: l => {
    if (isFootball()) return `${l} million euros`;
    const cr = Math.floor(l / 100), lk = l % 100;
    return cr ? `${cr} crore${lk ? ` ${lk} lakh` : ''}` : `${l} lakh`;
  },
  N: t => SHOW.N(t), F: t => t.name
};

function lotIntro(p) {
  if (p.position) return `${POSITION[p.position] || ROLE[p.role].toLowerCase()}${p.rating ? `, rated ${p.rating}` : ''}`;
  const role = ROLE[p.role].toLowerCase();
  const uncapped = p.capped === false ? 'uncapped ' : '';
  return p.overseas ? `${uncapped}${role} from ${COUNTRY[p.country] || p.country}` : `${uncapped}Indian ${role}`;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

// A team the auctioneer can turn to: owned, not already on top, and able to pay the next bid.
function couldBid(t) {
  if (!t.owner || t.removed || t.id === state.leader) return false;
  if (t.purse < state.nextBid || t.squad.length >= state.rules.maxSquad) return false;
  return !(hasOverseas() && state.lot.overseas && t.squad.filter(p => p.overseas).length >= state.rules.maxOverseas);
}

// What the auctioneer is saying right now: { key, text, say, pose, ask }. `ask` is the team being asked to bid.
// The key changes whenever the line does, which is when the auctioneer animates and speaks.
function auctioneerLine() {
  const s = state, p = s?.lot;
  if (!p || s.phase !== 'auction') return null;
  const lead = team(s.leader), base = p.base, bid = s.bid, next = s.nextBid;
  const seed = hash(`${p.id}|${bid}|${s.leader}`);
  const pick = arr => arr[seed % arr.length];
  const line = (stage, pose, ask, build) => ({
    key: `${p.id}|${bid}|${s.leader}|${stage}`, pose, ask: ask?.id || null,
    text: build(SHOW.M, SHOW.N, SHOW.F), say: build(SAY.M, SAY.N, SAY.F)
  });

  if (s.result?.sold) {
    const t = team(s.result.teamId);
    return line('sold', 'sold', null, (M, N, F) => `Sold! To ${F(t)}, ${M(s.result.price)}${s.result.rtm ? ', on a Right to Match card' : ''}.`);
  }
  if (s.result) return line('unsold', 'unsold', null, M => pick([`No bids at ${M(base)}. ${p.name}, unsold.`, `No interest. ${p.name} goes unsold.`]));
  if (s.paused) return line('paused', 'idle', null, () => 'We’ll take a short break, ladies and gentlemen. Paddles down, please.');

  if (s.status === 'rtm') {
    const r = s.rtm, prev = team(r.team), win = team(r.winner);
    if (r.step === 'offer') return line(`rtm-offer-${r.price}`, 'ask', prev, (M, N) => `Right to Match! ${N(prev)}, ${p.name} played for you. Will you use your card at ${M(r.price)}?`);
    if (r.step === 'raise') return line(`rtm-raise-${r.price}`, 'ask', win, (M, N) => `${N(prev)} use the card! ${N(win)}, one final bid, or let ${p.name} go?`);
    return line(`rtm-match-${r.price}`, 'ask', prev, (M, N) => `${N(win)} go to ${M(r.price)}. ${N(prev)}, will you match?`);
  }
  if (s.status !== 'live') return null;

  // The last three seconds: going once, going twice, fair warning.
  const t = s.timeLeft, elapsed = s.rules.bidSeconds - t;
  if (t === 3) return line('call3', 'call', null, (M, N) => (bid == null ? `${M(base)}, anywhere? Going once…` : `At ${M(bid)}, with ${N(lead)}. Going once…`));
  if (t === 2) return line('call2', 'call', null, () => 'Going twice…');
  if (t === 1) return line('call1', 'call', null, () => pick(['Fair warning… last chance…', 'All done? Last call…']));

  const others = s.teams.filter(couldBid);
  const nudgeAt = Math.max(2, Math.round(s.rules.bidSeconds * 0.4)); // after this long the auctioneer turns to a team
  if (bid == null) {
    if (elapsed < nudgeAt) {
      const set = !s.newSet ? '' : p.set === 'Unsold round' ? 'Back for a second round. ' : `Next set: ${p.set}. `;
      return line('intro', 'intro', null, M => `${set}Player number ${s.lotNo}: ${p.name}. ${cap(lotIntro(p))}. Base price ${M(base)}.`);
    }
    const old = p.prevTeam && others.find(x => x.id === p.prevTeam); // the player's old team gets asked first
    const ask = old || others[seed % others.length];
    if (!ask) return line('nudge', 'call', null, M => `${M(base)}, anywhere? Anyone at all?`);
    return line('nudge', 'ask', ask, (M, N) => old
      ? `${N(ask)}, your former player. Will you open at ${M(base)}?`
      : pick([`Who’ll start me at ${M(base)}? ${N(ask)}?`, `${N(ask)}, will you open at ${M(base)}?`, `${M(base)}, anywhere? ${N(ask)}, any interest?`]));
  }

  if (elapsed < nudgeAt) {
    const before = (s.bids || []).slice(0, -1);
    const big = bid >= (isFootball() ? 100 : 1000);
    return line('ack', 'point', null, (M, N) => big ? `${M(bid)}! ${N(lead)} go big. ${M(next)}, anywhere?`
      : !before.length ? `${M(bid)}, ${N(lead)} open the bidding. ${M(next)}, anywhere?`
      : before.some(x => x.teamId === s.leader) ? pick([`${M(bid)}, back with ${N(lead)}. ${M(next)}?`, `${N(lead)}, ${M(bid)}. ${M(next)}, anywhere?`])
      : `New bidder! ${N(lead)}, ${M(bid)}. ${M(next)}?`);
  }
  // Turn to the team that was just outbid, or any other team that could still bid.
  const under = [...(s.bids || [])].reverse().map(x => team(x.teamId)).find(x => x && x.id !== s.leader);
  const ask = under && others.includes(under) ? under : others[seed % others.length];
  if (!ask) return line('nudge', 'call', null, (M, N) => `${M(bid)}, with ${N(lead)}. Any advance?`);
  return line('nudge', 'ask', ask, (M, N) => ask === under
    ? pick([`Against you, ${N(ask)}. ${M(next)}?`, `${N(ask)}, ${M(next)} to stay in?`, `${M(bid)} with ${N(lead)}… ${N(ask)}, ${M(next)}?`])
    : pick([`${M(bid)} with ${N(lead)}. ${M(next)}, anywhere? ${N(ask)}?`, `${N(ask)}, any interest at ${M(next)}?`]));
}

const auct = { key: '', talkUntil: 0, talkTimer: null };
// Runs after every render and every clock tick: updates the speech bubble, the team being asked and the pose,
// and only animates and speaks when the line itself changes.
function updateAuctioneer() {
  const box = document.getElementById('auct');
  const line = box && auctioneerLine();
  if (!line) return;
  if (box.dataset.key !== line.key) { // a clock tick changed the line without a re-render
    box.dataset.key = line.key;
    document.getElementById('auctLine').textContent = line.text;
    box.className = box.className.replace(/\bpose-\w+/, `pose-${line.pose}`);
  }
  document.querySelectorAll('[data-tbl]').forEach(el => el.classList.toggle('asked', el.dataset.tbl === line.ask));
  const btn = document.getElementById('bidBtn'), hint = document.getElementById('bidHint');
  const mineAsked = !!line.ask && line.ask === me()?.teamId && btn && !btn.disabled;
  btn?.classList.toggle('asked', mineAsked);
  if (hint) {
    hint.dataset.base ??= hint.textContent;
    hint.textContent = mineAsked ? 'The auctioneer is looking at you. Raise your paddle? (Space)' : hint.dataset.base;
  }
  if (line.key === auct.key) return;
  auct.key = line.key;
  box.classList.remove('fresh'); void box.offsetWidth; box.classList.add('fresh', 'talking');
  auct.talkUntil = Date.now() + Math.min(4200, 500 + line.text.length * 48);
  clearTimeout(auct.talkTimer);
  auct.talkTimer = setTimeout(() => document.getElementById('auct')?.classList.remove('talking'), auct.talkUntil - Date.now());
  if (line.pose === 'sold') setTimeout(() => voice.say(line.say), 350); // after the hammer
  else voice.say(line.say);
}

// The auctioneer: an original drawing of a man in a suit at a wooden lectern, with a gavel in one hand.
// Poses: idle, intro (gestures to the screens), point and ask (points to the floor), call (gavel raised), sold (strike), unsold.
const AUCTIONEER = `<svg class="auct-fig" viewBox="0 0 160 180" aria-hidden="true">
  <defs>
    <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8A5527"/><stop offset="1" stop-color="#4E2E12"/></linearGradient>
    <linearGradient id="brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7D488"/><stop offset="1" stop-color="#B9862F"/></linearGradient>
    <linearGradient id="suit" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26355C"/><stop offset="1" stop-color="#172240"/></linearGradient>
  </defs>
  <g class="body">
    <path d="M50 84 Q80 74 110 84 L118 114 L42 114 Z" fill="url(#suit)"/>
    <path d="M71 80 L89 80 L80 104 Z" fill="#F2F4F8"/>
    <path d="M78 83 L82 83 L84 98 L80 104 L76 98 Z" fill="#C8102E"/>
    <path d="M70 80 L80 104 L64 90 Z M90 80 L80 104 L96 90 Z" fill="#1A2647"/>
    <rect x="74" y="70" width="12" height="13" rx="3" fill="#C98D63"/>
    <g class="head">
      <ellipse cx="63.5" cy="57" rx="3.5" ry="5" fill="#C98D63"/><ellipse cx="96.5" cy="57" rx="3.5" ry="5" fill="#C98D63"/>
      <ellipse cx="80" cy="55" rx="17" ry="19.5" fill="#D9A274"/>
      <path d="M62.5 53 Q61 33 80 33 Q99 33 97.5 53 Q96 42 88 40 Q80 44 70 41 Q64 44 62.5 53 Z" fill="#2B211B"/>
      <path d="M62.6 50 Q62 56 64 60 M97.4 50 Q98 56 96 60" stroke="#9FA5AE" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path d="M68 48.5 Q73 46 77 48.5 M83 48.5 Q87 46 92 48.5" stroke="#2B211B" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      <circle cx="73" cy="55" r="1.6" fill="#1B1410"/><circle cx="87" cy="55" r="1.6" fill="#1B1410"/>
      <circle cx="73" cy="55" r="5.4" fill="rgba(255,255,255,.12)" stroke="#2A2A2A" stroke-width="1.3"/>
      <circle cx="87" cy="55" r="5.4" fill="rgba(255,255,255,.12)" stroke="#2A2A2A" stroke-width="1.3"/>
      <path d="M78.4 55 L81.6 55" stroke="#2A2A2A" stroke-width="1.3"/>
      <path d="M73 64.5 Q80 61 87 64.5 Q80 66.5 73 64.5 Z" fill="#2B211B"/>
      <ellipse class="mouth" cx="80" cy="68.2" rx="3.4" ry="1.3" fill="#7A2E2E"/>
    </g>
    <g class="arm-l rest"><path d="M52 88 Q38 100 50 108" stroke="url(#suit)" stroke-width="10" fill="none" stroke-linecap="round"/><circle cx="53" cy="108" r="5" fill="#D9A274"/></g>
    <g class="arm-l point"><path d="M52 88 L26 99" stroke="url(#suit)" stroke-width="10" fill="none" stroke-linecap="round"/>
      <circle cx="21" cy="101" r="5" fill="#D9A274"/><path d="M18 102 L10 105" stroke="#D9A274" stroke-width="3" stroke-linecap="round"/></g>
    <g class="arm-r"><path d="M108 88 Q124 100 112 107" stroke="url(#suit)" stroke-width="10" fill="none" stroke-linecap="round"/>
      <circle cx="109" cy="107" r="5" fill="#D9A274"/>
      <g class="gavel"><path d="M109 107 L121 89" stroke="#6E431B" stroke-width="3.4" stroke-linecap="round"/>
        <rect x="114" y="80" width="17" height="9" rx="2.5" fill="#9A6630" stroke="#4E2E12" stroke-width="1.2" transform="rotate(34 122.5 84.5)"/></g>
    </g>
  </g>
  <circle class="bang" cx="112" cy="110" r="10" fill="none" stroke="#F7D488" stroke-width="3"/>
  <rect x="22" y="106" width="116" height="10" rx="3" fill="#6B401B"/>
  <path d="M30 116 L130 116 L123 180 L37 180 Z" fill="url(#wood)"/>
  <path d="M36 122 L124 122" stroke="rgba(255,255,255,.08)" stroke-width="2"/>
  <rect x="56" y="130" width="48" height="20" rx="3" fill="url(#brass)"/>
  <text x="80" y="143.5" text-anchor="middle" font-size="7" font-weight="800" letter-spacing="0.6" fill="#4A3410" font-family="Inter, sans-serif">AUCTION</text>
</svg>`;

// A franchise table on the floor, seen from behind like the TV wide shot: the team-coloured table with its logo
// standee and laptops, three people seated in team colours, and the paddle that goes up when they bid.
function teamTable(t, raised) {
  const owned = !!t.owner, mine = t.id === me()?.teamId;
  const won = state.result?.sold && state.result.teamId === t.id;
  const cls = ['tbl', owned ? '' : 'vacant', t.id === state.leader ? 'lead' : '', mine ? 'me' : '', won ? 'won' : '', raised ? 'raise' : ''].filter(Boolean).join(' ');
  const seat = i => `<i class="person p${i}"><i class="head"></i><i class="torso"></i></i>`;
  return `<div class="${cls}" data-tbl="${t.id}" style="${teamVars(t)}" title="${esc(t.name)}${owned ? ` · ${esc(t.owner)}` : ''}">
    <span class="spot" aria-hidden="true"></span>
    ${raised ? `<span class="tbl-call">${fmt(state.bid)}</span>` : ''}
    <span class="ask-mark" aria-hidden="true">?</span>
    <div class="tbl-top" aria-hidden="true">${owned ? `<span class="standee">${badge(t, 'sm')}</span><i class="laptop a"></i><i class="laptop b"></i>` : ''}</div>
    ${owned ? `<span class="paddle" aria-hidden="true"><span class="paddle-head">${badge(t, 'sm')}</span><span class="paddle-stick"></span></span>` : ''}
    <div class="seats" aria-hidden="true">${owned ? [0, 1, 2].map(seat).join('') : '<i class="chair"></i><i class="chair"></i><i class="chair"></i>'}</div>
    <div class="plate"><b>${esc(t.id)}</b>${mine ? '<span class="you">You</span>' : ''}<span class="own">${owned ? esc(t.owner) : 'Empty'}</span></div>
  </div>`;
}

// The broadcast's purse-remaining board: money, squad and overseas slots (and RTM cards) for every team in the room.
// Right after a sale the buyer's purse counts down from what it was.
function purseBoard(sale) {
  const teams = state.teams.filter(t => t.owner), r = state.rules;
  if (!teams.length) return '';
  return `<div class="purse-board">
    <span class="pb-title">Purse remaining</span>
    <div class="pb-list">${teams.map(t => {
      const spent = sale && sale.teamId === t.id;
      return `<div class="pb-cell ${t.id === state.leader && !sale ? 'lead' : ''} ${t.id === me()?.teamId ? 'me' : ''} ${spent ? 'spent' : ''}" style="${teamVars(t)}">
        ${badge(t, 'xs')}<b>${esc(t.id)}</b><span class="pb-money" ${spent ? `data-roll-from="${t.purse + sale.price}" data-roll-to="${t.purse}" data-roll-ms="1100" data-roll-delay="700"` : ''}>${fmt(t.purse)}</span>
        <span class="pb-sub">${t.squad.length}/${r.maxSquad} players${hasOverseas() ? ` · OS ${t.squad.filter(p => p.overseas).length}/${r.maxOverseas}` : ''}${rtmMode() && (r.rtmCards || t.rtmLeft) ? ` · RTM ${t.rtmLeft}` : ''}</span>
      </div>`;
    }).join('')}</div>
  </div>`;
}

// Amounts that tick up or down like a broadcast graphic: any element with data-roll-from / data-roll-to.
function runRolls() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  app.querySelectorAll('[data-roll-to]').forEach(el => {
    const from = +el.dataset.rollFrom, to = +el.dataset.rollTo, ms = +(el.dataset.rollMs || 450), delay = +(el.dataset.rollDelay || 0);
    if (!(from >= 0) || from === to) return;
    const unit = isFootball() ? 1 : 5;
    el.textContent = fmt(from);
    setTimeout(() => {
      const start = performance.now();
      const step = now => {
        if (!el.isConnected) return;
        const k = Math.min(1, (now - start) / ms), e = 1 - (1 - k) ** 3;
        el.textContent = fmt(Math.round((from + (to - from) * e) / unit) * unit);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, delay);
  });
}

// The TV close-up: when a paddle goes up (or the hammer falls) the camera cuts to that table for a moment.
function cameraCut(t, kind) {
  return `<div class="cam-cut ${kind}" aria-hidden="true">
    <span class="cam-tag"><i></i>Live · ${esc(t.name)}</span>
    <div class="cam-view" style="${teamVars(t)}">${teamTable(t, kind === 'bid')}</div>
    <div class="cam-lower" style="${teamVars(t)}">${badge(t, 'xs')}<b>${kind === 'won' ? 'Sold' : 'Bid'}</b><span>${fmt(kind === 'won' ? state.result.price : state.bid)}</span></div>
  </div>`;
}

function hallView({ lot, lead, b, r, soldTo, bump, fresh, prevBid }) {
  const line = auctioneerLine();
  // Cricket has 10 franchises, so every table is on the floor; football only seats the clubs someone owns.
  const tables = state.teams.length <= 12 ? state.teams : state.teams.filter(t => t.owner);
  const half = Math.ceil(tables.length / 2);
  const rows = tables.length > 5 ? [tables.slice(0, half), tables.slice(half)] : [tables];
  const ladder = (state.bids || []).slice(-4).reverse();
  const talking = Date.now() < auct.talkUntil;
  const label = r ? (r.sold ? 'Sold' : 'Unsold') : state.status === 'rtm' ? 'Right to Match' : state.bid == null ? 'Base price' : 'Current bid';
  const holder = rtmHolder(lot);
  // One-shot sequences: the hammer (SOLD / UNSOLD) and the Right to Match graphic play once, not on every re-render.
  const resultKey = r ? `${lot.id}-${r.sold ? r.teamId : 'unsold'}` : '';
  const hammer = !!r && resultKey !== lastHallResult;
  lastHallResult = resultKey;
  const rtmKey = state.status === 'rtm' ? `${lot.id}-${state.rtm.step}-${state.rtm.price}` : '';
  const rtmFresh = !!rtmKey && rtmKey !== lastLedRtm;
  lastLedRtm = rtmKey;
  const earlier = state.sold.filter(x => x.id !== lot.id).map(x => x.price);
  const record = r?.sold && earlier.length && r.price > Math.max(...earlier);
  const rtmTeam = state.status === 'rtm' && team(state.rtm.team);
  const cut = bump && lead && !r ? cameraCut(lead, 'bid') : hammer && soldTo ? cameraCut(soldTo, 'won') : '';
  app.innerHTML = `${topBar()}
  <main class="page">
    <article class="card hall ${state.paused ? 'paused' : ''}" ${lead ? `style="${teamVars(lead)}"` : ''}>
      <header class="hall-top">
        <span class="pill live"><span class="live-dot"></span>${esc(lot.set || 'Auction')}</span>
        <span class="lot-no">Player ${state.lotNo}</span>
        <span class="hall-top-right"><span class="muted small">${state.remaining} players left</span>${stageLinks()}</span>
      </header>

      <div class="arena ${hammer && r.sold ? 'shake' : ''}">
        <div class="rig" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="stage-set auct pose-${line?.pose || 'idle'} ${talking ? 'talking' : ''}" id="auct" data-key="${esc(line?.key || '')}">
          <div class="podium"><div class="auctioneer">${AUCTIONEER}</div></div>

          <div class="led ${fresh ? 'enter' : ''} ${r ? (r.sold ? 'is-sold' : 'is-unsold') : ''} ${hammer ? 'hammer' : ''}" ${soldTo ? `style="${teamVars(soldTo)}"` : ''}>
            ${fresh ? '<span class="led-wipe" aria-hidden="true"></span>' : ''}
            <div class="led-brand"><span>Player auction · No. ${state.lotNo}</span><span>${esc(lot.set || '')}</span></div>
            <div class="led-body">
              <div class="led-photo">${avatar(lot, 'photo')}</div>
              <div class="led-info">
                <h1 class="lot-name">${esc(lot.name)}</h1>
                <div class="tags">
                  <span class="tag">${ROLE[lot.role]}</span>
                  ${lot.position ? `<span class="tag">${esc(lot.position)}</span><span class="tag rating-tag">★ ${lot.rating ?? '–'}</span>` : ''}
                  ${lot.country ? `<span class="tag ${lot.overseas ? 'os' : ''}">${esc(lot.country === 'IND' ? 'India' : (COUNTRY[lot.country] || lot.country).replace(/^the /, ''))}${lot.overseas ? ' · Overseas' : ''}</span>` : ''}
                  ${lot.capped === false ? '<span class="tag">Uncapped</span>' : ''}
                  ${lot.prevTeam ? `<span class="tag">${lot.teamIsMain ? 'IPL team' : 'Last IPL team'}: ${esc(lot.prevTeam)}</span>` : ''}
                  ${holder ? `<span class="tag rtm-chip" title="${esc(holder.id)} can use Right to Match on this player">RTM: ${esc(holder.id)}</span>` : ''}
                </div>
                <dl class="lot-stats"><div><dt>Base price</dt><dd>${fmt(lot.base)}</dd></div>${lotStats(lot)}</dl>
              </div>
            </div>
            ${rtmTeam ? `<div class="led-rtm ${rtmFresh ? 'flip' : ''}" style="${teamVars(rtmTeam)}">${badge(rtmTeam, 'sm')}<span><b>Right to Match</b>${esc(rtmTeam.name)}${state.rtm.step === 'raise' ? ` · ${esc(state.rtm.winner)} to make a final bid` : ''}</span><b class="led-rtm-price">${fmt(state.rtm.price)}</b></div>` : ''}
            ${r ? `<div class="led-result">${r.sold
              ? `<span class="lr-word">Sold</span>
                 <span class="lr-logo">${badge(soldTo, 'md')}</span>
                 <span class="lr-team">to ${esc(soldTo.name)}${r.rtm ? ' <span class="rtm-tag">RTM</span>' : ''}</span>
                 <span class="lr-price" ${hammer ? `data-roll-from="${lot.base}" data-roll-to="${r.price}" data-roll-ms="900" data-roll-delay="350"` : ''}>${fmt(r.price)}</span>
                 ${record ? '<span class="lr-record">Most expensive buy so far</span>' : ''}`
              : '<span class="lr-word">Unsold</span>'}</div>` : ''}
          </div>

          <div class="side-screen ${bump && lead ? 'flash' : ''} ${r ? (r.sold ? 'is-sold' : 'is-unsold') : ''}" id="bidCard" ${(soldTo || lead) ? `style="${teamVars(soldTo || lead)}"` : ''}>
            <div class="bs-top"><span class="label">${label}</span><div class="clock" id="clock" role="timer" aria-label="Seconds left"><span id="clockNum"></span><small>sec</small></div></div>
            <div class="amount ${bump ? 'bump' : ''}" ${bump && !r ? `data-roll-from="${prevBid ?? lot.base}" data-roll-to="${state.bid}"` : ''}>${r?.sold ? fmt(r.price) : state.bid == null ? fmt(lot.base) : fmt(state.bid)}</div>
            <div class="leader ${bump ? 'swap' : ''}">${soldTo ? `${badge(soldTo, 'xs')}<span><b>${esc(soldTo.name)}</b></span>`
              : r ? '<span class="muted">No bids</span>'
              : lead ? `${badge(lead, 'xs')}<span><b>${esc(lead.name)}</b></span>` : '<span class="muted">Waiting for a paddle</span>'}</div>
            ${ladder.length ? `<ol class="ladder">${ladder.map((x, i) => { const t = team(x.teamId); return t ? `<li class="${i === 0 ? 'top' : ''} ${i === 0 && bump ? 'new' : ''}">${badge(t, 'xs')}<span>${esc(t.id)}</span><b>${fmt(x.amount)}</b></li>` : ''; }).join('')}</ol>` : ''}
          </div>

          <div class="caption" role="status" aria-live="polite"><span class="caption-who">Auctioneer</span><p id="auctLine">${esc(line?.text || '')}</p></div>
          <div class="deck" aria-hidden="true"></div>
        </div>

        <div class="floor">
          ${rows.map((row, i) => `<div class="tbl-row ${rows.length > 1 && i === 0 ? 'back' : 'front'}">${row.map(t => teamTable(t, bump && t.id === state.leader && !r)).join('')}</div>`).join('')}
        </div>
        ${cut}
      </div>

      ${purseBoard(hammer && r.sold ? { teamId: r.teamId, price: r.price } : null)}
      <div class="hall-action">
        ${state.paused ? '<div class="banner paused">Auction paused by the host</div>' : ''}
        ${bidAction(b, `<span class="pb-icon" aria-hidden="true"></span>Raise paddle · ${fmt(state.nextBid)}`, true)}
      </div>
      ${isHost() ? `<div class="hall-host">${hostBar(true)}</div>` : ''}
    </article>

    <div class="auction below">
      <section class="stage">${auctionBoard()}</section>
      ${auctionSide()}
    </div>
  </main>`;
  updateClock();
  runRolls();
}

// ---------- the 3D arena ----------
// public/arena/*.js is loaded only when the 3D view is first shown. It watches `state` through the bridge below and
// animates it; it never talks to the server. If WebGL or the module fails, the 2D hall takes over.
let arenaDrawer = null;   // the HUD drawer that is open: board | teams | activity | host | settings
let camMode = store.get('auction-cam', 'broadcast'); // broadcast | owner | free
const STAGES = [['3d', '3D arena'], ['hall', '2D hall'], ['classic', 'Classic']];
const stageLinks = () => STAGES.filter(([k]) => k !== stageMode && (k !== '3d' || canWebGL))
  .map(([k, l], i) => `<button class="link ${i === 0 ? 'accent' : ''}" data-act="stage" data-m="${k}">${l}</button>`).join('');

function setStage(m) {
  if (m === '3d' && !canWebGL) return toast('The 3D arena needs WebGL, which this browser does not have.');
  stageMode = m; store.set('auction-stage', m); auct.key = '';
  if (m === '3d') arena.failed = false;
  if (m === 'classic') voice.stop();
  render(true);
}
function setCam(m) {
  if (!arena.api) return;
  if (!arena.api.setMode(m)) return toast(`Pick a ${TEAM_WORD()} first, then you can sit at its table.`);
  camMode = m; store.set('auction-cam', m); render(true);
}

const arena = {
  api: null, mod: null, loading: null, failed: false, visible: false, label: 'Wide',
  quality: store.get('auction-quality', 'auto'),
  showFps: store.get('auction-fps', 'off') === 'on',
  wanted() { return !!(state && state.phase === 'auction' && view === 'board' && stageMode === '3d' && canWebGL && state.lot && !this.failed); },
  live() { return !!this.api && this.visible; },
  // Called after every render and clock tick.
  sync() {
    const want = this.wanted();
    document.body.classList.toggle('arena-on', want);
    if (!want) {
      if (this.api && this.visible) { this.api.hide(); this.visible = false; }
      return;
    }
    if (!this.api) return this.ensure();
    if (!this.visible) { this.api.show(); this.visible = true; }
    this.api.sync();
  },
  setQuality(q) { this.quality = q; store.set('auction-quality', q); this.api?.setQuality(q === 'auto' ? this.mod.autoQuality() : q); },
  setFps(v) { this.showFps = v; store.set('auction-fps', v ? 'on' : 'off'); this.api?.setShowFps(v); },
  ensure() {
    if (this.api || this.loading || this.failed) return;
    arenaLoading('Loading the 3D engine', 0.05);
    const t0 = performance.now();
    this.loading = (async () => {
      try {
        const mod = await import('/arena/arena.js');
        this.mod = mod;
        const api = await mod.createArena(document.getElementById('arena3d'), arenaBridge, { quality: this.quality === 'auto' ? null : this.quality, showFps: this.showFps });
        this.api = api; this.visible = true; this.loadMs = Math.round(performance.now() - t0);
        if (camMode !== 'broadcast' && !api.setMode(camMode)) camMode = 'broadcast';
        arenaLoading(null);
        this.sync(); render(true);
      } catch (err) {
        console.error('3D arena failed to start', err);
        this.failed = true; arenaLoading(null);
        toast('The 3D arena could not start here, so you are in the 2D hall.');
        render(true);
      } finally { this.loading = null; }
    })();
  }
};

// What the arena may read. Everything is derived from the server state; nothing here changes it.
const arenaBridge = {
  state: () => state, me, fmt, sfx, voice, rtmMode,
  line: () => auctioneerLine(),
  unit: () => (isFootball() ? 1 : 5),
  lotInfo(p) {
    const holder = rtmHolder(p);
    const tags = [[ROLE[p.role], false]];
    if (p.position) tags.push([`${p.position} · ★ ${p.rating ?? '–'}`, false]);
    if (p.country) tags.push([`${p.country === 'IND' ? 'India' : (COUNTRY[p.country] || p.country).replace(/^the /, '')}${p.overseas ? ' · Overseas' : ''}`, !!p.overseas]);
    if (p.capped === false) tags.push(['Uncapped', false]);
    if (p.prevTeam) tags.push([`${p.teamIsMain ? 'IPL team' : 'Last team'}: ${p.prevTeam}`, false]);
    if (holder) tags.push([`RTM: ${holder.id}`, true]);
    return { tags, stats: lotStatPairs(p) };
  },
  rtmText() {
    const r = state.rtm; if (!r) return '';
    const prev = team(r.team), win = team(r.winner);
    return r.step === 'offer' ? `${prev.name} can use a card · ${win.id} won the bidding`
      : r.step === 'raise' ? `${win.name} gets one final raise` : `${prev.name} can match ${win.id}'s raise`;
  },
  progress: (step, pct) => arenaLoading(step, pct),
  camera(label) { arena.label = label; const el = document.getElementById('camLabel'); if (el) el.textContent = label; }
};

// "Entering the auction arena" while the 3D module loads, with a way out to the 2D views.
function arenaLoading(step, pct) {
  let el = document.getElementById('arenaLoading');
  if (step == null) {
    if (el) { el.classList.add('done'); setTimeout(() => el.remove(), 650); el.id = ''; }
    return;
  }
  if (!el) {
    el = document.createElement('div'); el.id = 'arenaLoading'; el.className = 'arena-loading';
    el.innerHTML = `<div class="al-box" role="status" aria-live="polite">
      <span class="al-kicker">Player auction · Live</span>
      <h1 class="al-title">Entering ${isFootball() ? 'the Transfer Auction' : 'IPL Auction'} Arena</h1>
      <div class="al-bar"><i></i></div><p class="al-step"></p>
      <div class="al-actions"><button class="btn" data-al="classic">Classic mode</button><button class="btn" data-al="hall">2D hall</button></div>
    </div>`;
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-al]'); if (!b) return;
      arenaLoading(null); setStage(b.dataset.al);
    });
    document.body.appendChild(el);
  }
  el.querySelector('.al-step').textContent = step;
  if (pct != null) el.querySelector('.al-bar i').style.width = `${Math.round(pct * 100)}%`;
}

function arenaDrawerBody() {
  const head = title => `<div class="ah-drawer-head"><h2>${title}</h2><button class="link" data-act="drawer" data-d="${arenaDrawer}">Close</button></div>`;
  if (arenaDrawer === 'board') return head('Auction board') + auctionBoard();
  if (arenaDrawer === 'teams') return head('Teams & purses') + teamsCard();
  if (arenaDrawer === 'activity') return head('Activity & chat') + activityCard() + peopleCard();
  if (arenaDrawer === 'host' && isHost()) return head('Host controls') + `<section class="card">${hostBar(true)}</section>`;
  const st = arena.api?.stats();
  const slider = (k, label) => `<label><span>${label}</span><input type="range" min="0" max="100" step="5" value="${Math.round(sfx.mix[k] * 100)}" data-mix="${k}" aria-label="${label} volume"><span data-mixv="${k}">${Math.round(sfx.mix[k] * 100)}</span></label>`;
  return head('Settings') + `<section class="card ah-settings">
    <div class="ah-row"><span class="ah-label">Graphics</span>
      <span class="ah-seg seg">${['auto', 'ultra', 'high', 'medium', 'low'].map(q => `<button class="${arena.quality === q ? 'on' : ''}" data-act="quality" data-q="${q}">${cap(q)}</button>`).join('')}</span></div>
    <div class="ah-row"><span class="ah-label">View</span>
      <span class="ah-seg seg">${STAGES.map(([k, l]) => `<button class="${stageMode === k ? 'on' : ''}" data-act="stage" data-m="${k}">${l}</button>`).join('')}</span></div>
    <div class="ah-row"><span class="ah-label">Frame rate counter</span><button class="btn sm" data-act="fps">${arena.showFps ? 'Hide' : 'Show'}</button></div>
    ${st ? `<p class="ah-note">Measured here: ${st.fps} fps at ${st.dpr.toFixed(2)}× resolution (${cap(st.quality)}), ${st.calls} draw calls, ${st.humans} characters.${arena.loadMs ? ` Loaded in ${(arena.loadMs / 1000).toFixed(1)} s.` : ''}</p>` : ''}
    <span class="ah-label">Sound mix</span>
    ${slider('master', 'Master')}${slider('voice', 'Auctioneer')}${slider('ambient', 'Hall ambience')}${slider('sfx', 'Effects')}
    <p class="ah-note">The auctioneer uses your browser's built-in speech voice. The characters are stylised 3D figures built in code, not scanned people.</p>
  </section>`;
}

function arenaView({ lot, lead, b, r, soldTo, bump }) {
  const line = auctioneerLine();
  const mt = me()?.teamId && team(me().teamId), rules = state.rules;
  const talking = Date.now() < auct.talkUntil;
  const label = r ? (r.sold ? 'Sold' : 'Unsold') : state.status === 'rtm' ? 'Right to Match' : state.bid == null ? 'Base price' : 'Current bid';
  const who = soldTo || (r ? null : lead);
  const tabs = [['board', 'Board'], ['teams', 'Teams'], ['activity', 'Activity'], ...(isHost() ? [['host', 'Host']] : []), ['settings', 'Settings']];
  if (arenaDrawer === 'host' && !isHost()) arenaDrawer = null;
  const os = mt ? mt.squad.filter(p => p.overseas).length : 0;
  const iconBtn = (act, title, icon, pressed) => `<button class="icon-btn" data-act="${act}" title="${title}" aria-label="${title}" ${pressed != null ? `aria-pressed="${pressed}"` : ''}>${icon}</button>`;
  app.innerHTML = `<div class="arena-hud">
    <header class="ah-top">
      <span class="hud-panel ah-chip ah-live"><i></i>Live</span>
      <span class="hud-panel ah-chip ah-set">${esc(lot.set || 'Auction')} · <b>Player ${state.lotNo}</b></span>
      <button class="hud-panel ah-chip ah-room" data-act="copy" title="Copy invite link"><span class="muted">Room</span><b>${esc(state.code)}</b></button>
      <span class="hud-panel ah-chip ah-cam">Camera · <b id="camLabel">${esc(camMode === 'owner' ? 'Your seat' : camMode === 'free' ? 'Free camera' : arena.label)}</b></span>
      <span class="ah-spacer"></span>
      ${arena.showFps ? '<span class="hud-panel ah-fps" id="arenaFps">measuring…</span>' : ''}
      <span class="hud-panel ah-seg" role="group" aria-label="Camera">${[['broadcast', 'Broadcast'], ['owner', 'Owner'], ['free', 'Free']].map(([k, l]) =>
        `<button class="${camMode === k ? 'on' : ''}" data-act="cam" data-m="${k}" aria-pressed="${camMode === k}" ${k === 'owner' && !mt ? 'disabled title="Pick a team to sit at its table"' : ''}>${l}</button>`).join('')}</span>
      <span class="hud-panel ah-seg ah-stage" role="group" aria-label="View">${STAGES.map(([k, l]) => `<button class="${stageMode === k ? 'on' : ''}" data-act="stage" data-m="${k}" aria-pressed="${stageMode === k}">${l}</button>`).join('')}</span>
      <span class="hud-panel ah-icons">
        ${iconBtn('fullscreen', 'Fullscreen', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>')}
        ${voice.ok ? iconBtn('voice', voice.on ? 'Mute the auctioneer' : 'Let the auctioneer speak', voice.on ? ICON.voiceOn : ICON.voiceOff, voice.on) : ''}
        ${iconBtn('sound', sfx.on ? 'Mute sounds' : 'Turn sounds on', sfx.on ? ICON.soundOn : ICON.soundOff)}
        ${iconBtn('leave', 'Leave room', ICON.exit)}
      </span>
    </header>
    <div class="ah-mid">
      ${camMode === 'free' ? '<span class="hud-panel ah-hint">Drag to orbit · scroll to zoom · right-drag to pan</span>' : ''}
      <nav class="ah-tabs" aria-label="Panels">${tabs.map(([k, l]) => `<button class="hud-panel ${arenaDrawer === k ? 'on' : ''}" data-act="drawer" data-d="${k}" aria-expanded="${arenaDrawer === k}">${l}</button>`).join('')}</nav>
      ${arenaDrawer ? `<aside class="hud-panel ah-drawer">${arenaDrawerBody()}</aside>` : ''}
      <div class="hud-panel ah-caption auct pose-${line?.pose || 'idle'} ${talking ? 'talking' : ''}" id="auct" data-key="${esc(line?.key || '')}" role="status" aria-live="polite">
        <span class="caption-who">Auctioneer</span><p id="auctLine">${esc(line?.text || '')}</p>
      </div>
    </div>
    <footer class="ah-console">
      <div class="hud-panel ah-box ah-team">${mt ? `${badge(mt, 'sm')}<div class="ah-tinfo"><b>${esc(mt.name)}</b><span class="ah-money">${fmt(mt.purse)}</span>
        <span class="ah-sub">${mt.squad.length}/${rules.maxSquad} players${hasOverseas() ? ` · OS ${os}/${rules.maxOverseas}` : ''}${rtmMode() ? ` · RTM ${mt.rtmLeft}` : ''}</span></div>`
        : `<div class="ah-tinfo"><span class="ah-label">Watching</span><b>No ${TEAM_WORD()} yet</b></div>`}</div>
      <div class="hud-panel ah-box ah-bid" id="bidCard" ${who ? `style="${teamVars(who)}"` : ''}>
        <span class="ah-label">${label}</span>
        <div class="amount ${bump ? 'bump' : ''}">${r?.sold ? fmt(r.price) : fmt(state.bid ?? lot.base)}</div>
        <div class="leader">${who ? `${badge(who, 'xs')}<span><b>${esc(who.name)}</b></span>` : `<span class="muted">${r ? 'No bids' : 'Waiting for a paddle'}</span>`}</div>
        ${!r && state.status === 'live' && state.bid != null ? `<span class="ah-next">Next bid ${fmt(state.nextBid)}</span>` : ''}
      </div>
      <div class="hud-panel ah-clock"><div class="clock" id="clock" role="timer" aria-label="Seconds left"><span id="clockNum"></span><small>sec</small></div></div>
      <div class="hud-panel ah-act">
        ${state.paused ? '<div class="banner paused">Auction paused by the host</div>' : ''}
        ${bidAction(b, `<span class="pb-icon" aria-hidden="true"></span>Raise paddle · ${fmt(state.nextBid)}`, true)}
      </div>
    </footer>
  </div>`;
  updateClock();
}

// IPL career numbers from the player lists: batting for batters, bowling for bowlers, a mix for all-rounders.
function lotStats(p) {
  return lotStatPairs(p).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
}
function lotStatPairs(p) {
  const s = p.stats;
  if (p.position) return [['Position', p.position], ['Rating', p.rating ?? '–']];
  if (!s) return [['Role', ROLE[p.role]], ['Nationality', p.overseas ? 'Overseas' : 'Indian']];
  const items = [];
  if (s.m != null) items.push(['IPL matches', s.m]);
  const bowl = s.wkts != null && (p.role === 'BOWL' || s.runs == null);
  if (bowl) {
    items.push(['Wickets', s.wkts]);
    if (s.econ != null) items.push(['Economy', s.econ]);
    if (s.best) items.push(['Best', s.best]);
  } else {
    if (s.runs != null) items.push(['Runs', s.runs]);
    if (s.sr != null) items.push(['Strike rate', s.sr]);
    if (p.role === 'AR' && s.wkts != null) items.push(['Wickets', s.wkts]);
    else if (s.avg != null) items.push(['Average', s.avg]);
    else if (s.hs) items.push(['Highest', s.hs]);
  }
  if (items.length === 1) items.push(['Role', ROLE[p.role]]);
  return items.slice(0, 3);
}

// "₹120 cr" when every team has the same purse, otherwise a note that it varies.
function purseSummary() {
  const purses = state.teams.map(t => t.purse);
  return purses.every(p => p === purses[0]) ? fmt(purses[0]) : 'Varies by team';
}

// ---------- purse editor (host) ----------
// Lives outside #app so state updates don't wipe what the host is typing.
function openPurseEditor() {
  const modal = document.getElementById('modal');
  // Cricket purses are edited in crore (stored as lakhs); football in €M as stored.
  const fb = isFootball();
  const U = fb ? { factor: 1, max: 10000, step: 1, pre: '€', post: 'M', unit: '€M', chips: [500, 750, 1000, 1500], eg: 1000 }
               : { factor: 100, max: 1000, step: 0.05, pre: '₹', post: 'cr', unit: 'crore', chips: [80, 100, 120, 150], eg: 120 };
  const cr = l => +(l / U.factor).toFixed(2);
  const rtm = rtmMode(), rtmMax = Math.max(...state.rules.rtmOptions);
  // 50 football clubs is too many to list; only clubs someone owns matter there.
  const teams = fb ? state.teams.filter(t => t.owner) : state.teams;
  modal.innerHTML = `<div class="sheet-backdrop" id="purseSheet">
    <section class="sheet wide" role="dialog" aria-modal="true" aria-labelledby="purseTitle">
      <button class="icon-btn sm sheet-close" data-close type="button" aria-label="Close">✕</button>
      <h2 id="purseTitle">${rtm ? 'Edit purses & RTM' : 'Edit purses'}</h2>
      <p class="muted small">Amounts in ${U.unit}. ${state.phase === 'auction' ? 'Changes apply straight away and are shown in the activity feed. Money already spent stays spent.' : 'Applies to this auction only.'}</p>
      <div class="purse-all">
        <label for="pAll">Set every team to</label>
        <div class="purse-all-row">
          <input id="pAll" type="number" min="0" max="${U.max}" step="${U.step}" inputmode="decimal" placeholder="e.g. ${U.eg}" />
          <button class="btn sm" type="button" id="pAllBtn">Fill all</button>
        </div>
        <div class="purse-chips">${U.chips.map(v => `<button class="chip" type="button" data-v="${v}">${U.pre}${v}${fb ? 'M' : ' cr'}</button>`).join('')}</div>
      </div>
      <div class="purse-list">
        ${teams.length ? '' : `<p class="empty">No ${TEAM_WORD()}s claimed yet.</p>`}
        ${teams.map(t => `<label class="purse-row">
          ${badge(t, 'sm')}
          <span class="pr-name"><b>${esc(t.name)}</b><span class="muted small">${t.owner ? esc(t.owner) : 'No owner'}${t.squad.length ? ` · ${t.squad.length} players` : ''}</span></span>
          <span class="pr-input"><span class="muted">${U.pre}</span><input type="number" min="0" max="${U.max}" step="${U.step}" inputmode="decimal" data-team="${t.id}" value="${cr(t.purse)}" aria-label="${esc(t.name)} purse in ${U.unit}" /><span class="muted">${U.post}</span></span>
          ${rtm ? `<span class="pr-input rtm-in"><span class="muted">RTM</span><input type="number" min="0" max="${rtmMax}" step="1" inputmode="numeric" data-rtm="${t.id}" value="${t.rtmLeft}" aria-label="${esc(t.name)} Right to Match cards" /></span>` : ''}
        </label>`).join('')}
      </div>
      <div class="error" id="pErr"></div>
      <div class="xi-actions"><button class="btn primary" type="button" id="pSave">Save purses</button><button class="btn" type="button" data-close>Cancel</button></div>
    </section>
  </div>`;
  const sheet = document.getElementById('purseSheet');
  const inputs = [...sheet.querySelectorAll('input[data-team]')];
  const fillAll = v => { if (v === '' || isNaN(v)) return; inputs.forEach(i => (i.value = v)); pAll.value = v; };
  const close = () => { document.removeEventListener('keydown', onKey); sheet.classList.add('closing'); setTimeout(() => (modal.innerHTML = ''), 200); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  sheet.addEventListener('click', e => {
    if (e.target === sheet || e.target.closest('[data-close]')) return close();
    const chip = e.target.closest('[data-v]'); if (chip) fillAll(chip.dataset.v);
  });
  pAllBtn.onclick = () => fillAll(pAll.value);
  pAll.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); fillAll(pAll.value); } };
  pSave.onclick = () => {
    const purses = {}, rtmCards = {};
    for (const i of sheet.querySelectorAll('input[data-rtm]')) {
      if (i.value === '') continue;
      const n = Number(i.value);
      if (!Number.isInteger(n) || n < 0 || n > rtmMax) return (pErr.textContent = `RTM cards must be a whole number from 0 to ${rtmMax}.`);
      rtmCards[i.dataset.rtm] = n;
    }
    for (const i of inputs) {
      if (i.value === '') continue;
      const v = Number(i.value);
      if (!(v >= 0 && v <= U.max)) return (pErr.textContent = `Each purse must be between ${U.pre}0 and ${U.pre}${U.max}${fb ? 'M' : ' cr'}.`);
      purses[i.dataset.team] = Math.round(v * U.factor);
    }
    socket.emit('setPurses', { purses, rtm: rtm ? rtmCards : undefined }, res => {
      if (!res?.ok) return (pErr.textContent = res?.error || 'Could not save purses.');
      close(); toast(rtm ? 'Purses and RTM cards updated.' : 'Purses updated.');
    });
  };
  setTimeout(() => pAll.focus(), 200);
}

// ---------- teams panel (tap a team to see its squad by role) ----------
function squadGroups(t) {
  if (!t.squad.length) return '<p class="sg-empty">No players bought yet.</p>';
  return roleGroups().map(([role, label]) => {
    const ps = t.squad.filter(p => p.role === role).sort((a, b) => b.price - a.price);
    return `<div class="sg">
      <div class="sg-head"><span>${label}</span><span>${ps.length}</span></div>
      ${ps.length ? ps.map(p => `<div class="sg-row"><span>${esc(p.name)}${p.overseas ? '<span class="os-mark" title="Overseas">OS</span>' : ''}${p.retained ? '<span class="os-mark rt" title="Retained">R</span>' : ''}${p.rtm ? '<span class="os-mark rtm" title="Bought using Right to Match">RTM</span>' : ''}${p.tradedFrom ? `<span class="os-mark tr" title="Traded from ${esc(p.tradedFrom)}">⇄ ${esc(p.tradedFrom)}</span>` : ''}</span><b>${fmt(p.price)}</b></div>`).join('')
        : '<div class="sg-row none">None yet</div>'}
    </div>`;
  }).join('');
}

// Host only: remove a team during or after the auction (the owner stays in the room).
const removeTeamBtn = t => (isHost() && state.phase !== 'lobby' && t.owner && !t.removed
  ? `<button class="btn sm danger remove-team" data-act="remove-team" data-team="${t.id}">Remove ${esc(t.id)}</button>` : '');

function teamsCard() {
  const r = state.rules;
  return `<section class="card">
    <div class="card-head"><h2>Teams</h2>
      <div class="head-links">${isHost() ? `<button class="link accent" data-act="purses">${rtmMode() ? 'Edit purses & RTM' : 'Edit purses'}</button>` : ''}<button class="link" data-act="squads">Squads</button><button class="link" data-act="xi">${XI()}s</button></div>
    </div>
    <ul class="purses">
      ${state.teams.filter(t => t.owner).map(t => {
        const open = openTeams.has(t.id);
        return `<li class="${t.id === state.leader ? 'lead' : ''} ${open ? 'open' : ''}" style="${teamVars(t)}">
          <button class="p-row" data-act="tteam" data-team="${t.id}" aria-expanded="${open}">
            ${badge(t, 'sm')}
            <div class="p-info">
              <div class="p-top"><span class="p-name">${esc(t.owner)} <span class="muted">· ${esc(t.id)}</span>${rtmMode() && (state.rules.rtmCards || t.rtmLeft) ? `<span class="rtm-count" title="Right to Match cards left">RTM ${t.rtmLeft}</span>` : ''}</span><span class="money">${fmt(t.purse)}</span></div>
              <div class="meter"><span style="width:${(t.purse / (t.startPurse || 1)) * 100}%"></span></div>
              <div class="p-sub">${t.squad.length}/${r.maxSquad} players${hasOverseas() ? ` · ${t.squad.filter(p => p.overseas).length}/${r.maxOverseas} overseas` : ''}</div>
            </div>
            <span class="chev" aria-hidden="true">${ICON.back}</span>
          </button>
          ${open ? `<div class="squad-groups">${squadGroups(t)}${removeTeamBtn(t)}</div>` : ''}
        </li>`;
      }).join('')}
    </ul>
  </section>`;
}

// ---------- auction board: upcoming / sold / unsold / leaderboard ----------
function miniPlayer(p, right) {
  return `<li class="mp">${avatar(p, 'sm')}
    <span class="r-name">${esc(p.name)}<span class="r-sub">${playerSub(p)}</span></span>
    ${right}</li>`;
}

function boardBody() {
  if (boardTab === 'upcoming') {
    if (!state.upcoming.length) return '<p class="empty">No players left in the queue.</p>';
    let budget = showAllUpcoming ? Infinity : 30, shown = 0;
    const html = state.upcoming.map((s, i) => {
      if (budget <= 0) return '';
      const ids = s.ids.slice(0, budget); budget -= ids.length; shown += ids.length;
      return `<div class="set-block">
        <div class="set-head"><span class="set-name">${esc(s.name)}</span><span class="muted small">${s.ids.length} players</span>${isHost() && i > 0 && state.phase === 'auction' ? `<button class="link accent" data-act="next-set" data-set="${esc(s.name)}">Bring up next</button>` : ''}</div>
        <ul class="mp-grid">${ids.map(id => { const p = P(id); return p ? miniPlayer(p, `<b class="price">${fmt(p.base)}</b>`) : ''; }).join('')}</ul>
      </div>`;
    }).join('');
    return `<p class="board-note">Players come up set by set. Marquee sets go first, then the other sets in a random order, with players shuffled inside each set.${isHost() ? ' As host, you can bring any set up next.' : ''}</p>${html}
      ${shown < state.remaining ? `<button class="btn sm block-sm" data-act="upall">Show all ${state.remaining} upcoming players</button>` : ''}`;
  }
  if (boardTab === 'sold') {
    if (!state.sold.length) return '<p class="empty">Nobody has been sold yet.</p>';
    return `<ul class="mp-list">${state.sold.slice().reverse().map(s => {
      const p = P(s.id), t = team(s.teamId);
      return p ? miniPlayer(p, `<span class="sold-to">${badge(t, 'xs')}${esc(t.id)}${s.rtm ? '<span class="os-mark rtm">RTM</span>' : ''}</span><b class="price">${fmt(s.price)}</b>`) : '';
    }).join('')}</ul>`;
  }
  if (boardTab === 'unsold') {
    if (!state.unsold.length) return '<p class="empty">No unsold players.</p>';
    const note = state.phase === 'auction' && !state.unsoldRound ? '<p class="board-note">Unsold players come back for a second round at the end.</p>' : '';
    return `${note}<ul class="mp-list">${state.unsold.map(id => { const p = P(id); return p ? miniPlayer(p, `<span class="muted small">Base ${fmt(p.base)}</span>`) : ''; }).join('')}</ul>`;
  }
  return leaderboard();
}

const avgRating = t => {
  const r = t.squad.filter(p => p.rating != null);
  return r.length ? (r.reduce((s, p) => s + p.rating, 0) / r.length).toFixed(1) : '–';
};

function leaderboard() {
  const teams = state.teams.filter(t => t.owner);
  if (!teams.length) return '<p class="empty">No teams yet.</p>';
  const value = t => t.squad.reduce((s, p) => s + p.price, 0);
  const ranked = teams.slice().sort((a, b) => value(b) - value(a) || b.squad.length - a.squad.length);
  const top = state.sold.slice().sort((a, b) => b.price - a.price).slice(0, 5);
  return `<table class="lb">
      <thead><tr><th>#</th><th>Team</th><th>Players</th><th>${hasOverseas() ? 'OS' : 'Avg rating'}</th><th>Squad value</th><th>Purse left</th></tr></thead>
      <tbody>${ranked.map((t, i) => `<tr class="${t.id === me()?.teamId ? 'me' : ''}">
        <td class="rank">${i + 1}</td>
        <td><span class="lb-team">${badge(t, 'xs')}<b>${esc(t.id)}</b><span class="muted">${esc(t.owner)}</span></span></td>
        <td>${t.squad.length}/${state.rules.maxSquad}</td>
        <td>${hasOverseas() ? t.squad.filter(p => p.overseas).length : avgRating(t)}</td>
        <td><b>${fmt(value(t))}</b></td>
        <td>${fmt(t.purse)}</td>
      </tr>`).join('')}</tbody>
    </table>
    ${top.length ? `<div class="set-head top-buys"><span class="set-name">Biggest buys</span></div>
      <ul class="mp-list">${top.map(s => { const p = P(s.id), t = team(s.teamId); return p ? miniPlayer(p, `<span class="sold-to">${badge(t, 'xs')}${esc(t.id)}</span><b class="price">${fmt(s.price)}</b>`) : ''; }).join('')}</ul>` : ''}`;
}

function auctionBoard() {
  const counts = { upcoming: state.remaining, sold: state.sold.length, unsold: state.unsold.length, leaders: state.teams.filter(t => t.owner).length };
  const tab = (k, label) => `<button class="${boardTab === k ? 'on' : ''}" data-act="btab" data-b="${k}">${label}<span class="cnt">${counts[k]}</span></button>`;
  return `<section class="card board-card">
    <div class="board-tabs seg">${tab('upcoming', 'Upcoming')}${tab('sold', 'Sold')}${tab('unsold', 'Unsold')}${tab('leaders', 'Leaderboard')}</div>
    <div class="board-body" id="boardBody">${boardBody()}</div>
  </section>`;
}

function updateClock() {
  const c = document.getElementById('clock'); if (!c || !state) return;
  const rtm = state.status === 'rtm';
  const t = Math.max(0, state.timeLeft), live = (state.status === 'live' || rtm) && !state.paused;
  c.style.setProperty('--p', (t / (rtm ? state.rules.rtmSeconds : state.rules.bidSeconds)) * 100);
  c.classList.toggle('urgent', live && t <= 3);
  c.classList.toggle('warn', live && t > 3 && t <= 5);
  document.getElementById('bidCard')?.classList.toggle('urgent', live && t <= 3);
  document.getElementById('clockNum').textContent = live || state.paused && (state.status === 'live' || rtm) ? t : '–';
  updateAuctioneer();
  if (arena.api && arena.visible) arena.api.sync(); // the arena's LED clock and the auctioneer's calls follow the ticks
}

function subNav() {
  const cur = view === 'board' ? 'squads' : view === 'xi-edit' ? 'xi' : view; // after the auction, 'board' shows squads
  const tab = (v, label) => `<button class="${cur === v ? 'on' : ''}" data-act="${v}">${label}</button>`;
  return `<nav class="subnav">
    ${state.phase === 'auction' ? `<button class="btn sm" data-act="board">${ICON.back}Back to auction</button>` : ''}
    <div class="seg">${tab('squads', 'Squads')}${tab('xi', `${XI()}s`)}${tab('summary', 'Summary')}${state.phase === 'finished' ? tab('trades', `Trades${pendingForMe() ? ` (${pendingForMe()})` : ''}`) : ''}${state.ranking ? tab('ranking', 'Rankings') : ''}</div>
  </nav>`;
}

function summaryPage() {
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head"><div><h1>Auction summary</h1>
      <p class="muted">${esc(meta.modes[state.mode].name)} · ${state.sold.length} sold · ${state.unsold.length} unsold${state.phase === 'auction' ? ` · ${state.remaining} to go` : ''}</p></div></div>
    ${subNav()}
    <div class="summary">${auctionBoard()}${activityCard()}</div>
  </main>`;
}

const playerLine = p => `${avatar(p, 'sm')}<span class="r-name">${esc(p.name)}<span class="r-sub">${playerSub(p)}</span></span>`;

function teamHead(t, action = '') {
  return `<header class="team-head" style="${teamVars(t)}">
    ${badge(t, 'md')}
    <div class="th-text"><h3>${esc(t.name)}</h3><span>${esc(t.owner)}${t.removed ? ' <span class="tag out">Removed</span>' : ''}</span></div>
    ${action}
  </header>`;
}

function squadsPage(final) {
  const teams = state.teams.filter(t => t.owner);
  const mine = me()?.teamId;
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head"><div><h1>${final ? 'Final squads' : 'Squads so far'}</h1>
      <p class="muted">${final ? `The auction is complete. Pick your ${XI()} from the ${XI()}s tab.` : 'Updated live as players are sold.'}</p></div></div>
    ${subNav()}
    ${rankBar()}
    <div class="grid-cards">
      ${teams.map(t => `<section class="card team-card-lg">
          ${teamHead(t, (t.id === mine && t.squad.length && !t.removed ? '<button class="btn sm" data-act="xi-edit">Pick XI</button>' : '') + removeTeamBtn(t))}
          <dl class="mini-stats">
            <div><dt>Players</dt><dd>${t.squad.length}</dd></div>
            <div><dt>${t.squad.some(p => p.retained) ? 'Spent at auction' : 'Spent'}</dt><dd>${fmt(t.startPurse - t.purse)}</dd></div>
            <div><dt>Left</dt><dd>${fmt(t.purse)}</dd></div>
          </dl>
          ${t.squad.length ? `<ul class="roster">${t.squad.slice().sort((a, b) => b.price - a.price).map(p =>
            `<li>${playerLine(p)}${p.retained ? '<span class="tag rt">Retained</span>' : ''}${p.tradedFrom ? `<span class="tag tr">From ${esc(p.tradedFrom)}</span>` : ''}<b class="price">${fmt(p.price)}</b></li>`).join('')}</ul>`
            : '<p class="empty">No players bought yet.</p>'}
        </section>`).join('')}
    </div>
    ${final ? '<div class="page-foot"><button class="btn primary" data-act="leave">Start a new auction</button></div>' : ''}
  </main>`;
}

// ---------- team rankings ----------
// Shown after the auction: who still has to announce an XI, and the host's "Rank teams" button.
function rankBar() {
  if (state.phase !== 'finished') return '';
  // removed players' teams don't hold the ranking up
  const removed = id => state.members.find(m => m.teamId === id)?.kicked;
  const owned = state.teams.filter(t => t.owner && !t.removed); // teams the host removed sit out the ranking
  const pending = owned.filter(t => t.xi.xi.length < state.rules.xiSize && !removed(t.id));
  const r = state.ranking;
  let text, action = '';
  if (pending.length) {
    text = `Waiting for ${pending.map(t => esc(t.id)).join(', ')} to announce a full ${XI()} before the teams can be ranked.`;
    if (isHost()) action = '<button class="btn primary" disabled>Rank teams</button>';
  } else if (r && !r.stale) {
    text = 'The teams have been ranked.';
    action = '<button class="btn primary" data-act="ranking">View rankings</button>';
  } else {
    text = r ? `Some ${XI()}s changed since the last ranking.` : `Every team has announced its ${XI()}. Ready to rank them on ${isFootball() ? 'ratings, positions' : 'IPL stats'} and balance.`;
    action = isHost() ? `<button class="btn primary" data-act="rank">${r ? 'Rank again' : 'Rank teams'}</button>`
      : `<span class="muted small">Waiting for the host to rank the teams…</span>${r ? '<button class="btn" data-act="ranking">View last ranking</button>' : ''}`;
  }
  return `<div class="rank-bar card"><span class="rank-bar-icon" aria-hidden="true">🏆</span><p>${text}</p><div class="rank-bar-actions">${action}</div></div>`;
}

const tone = score => (score >= 70 ? 'good' : score >= 45 ? 'mid' : 'low');
// Player ratings come from 100 / (1 + x) formulas and mostly fall between 40 and 90.
const rateTone = score => (score >= 78 ? 'good' : score >= 58 ? 'mid' : 'low');

// Each player's numbers behind the ranking: whole IPL career where available.
const BASIS = { form: 'IPL career', career: 'Career (player list)', estimate: 'Estimated (no IPL data)' };
const num = v => (v == null ? '–' : v);
function formTable(players) {
  return `<details class="form-details">
    <summary>Player-by-player numbers</summary>
    <div class="compare-scroll"><table class="lb form-table">
      <thead><tr><th>Player</th><th>Seasons</th><th>M</th><th>Runs</th><th>SR</th><th>Wkts</th><th>Econ</th><th>Bat</th><th>Bowl</th><th>AR</th></tr></thead>
      <tbody>${players.map(p => `<tr class="${p.basis}">
        <td class="fp-name">${esc(p.name)}${p.impact ? ' <span class="tag rt">Impact</span>' : ''}<span class="r-sub">${ROLE[p.role]} · ${BASIS[p.basis]}</span></td>
        <td>${p.span ? esc(p.span) : '–'}</td><td>${num(p.m)}</td><td>${num(p.runs)}</td><td>${num(p.sr)}</td>
        <td>${num(p.w)}</td><td>${num(p.econ)}</td>
        ${['bat', 'bowl', 'ar'].map(k => `<td><b class="${rateTone(p[k])}-text">${p[k] || '–'}</b></td>`).join('')}
      </tr>`).join('')}</tbody>
    </table></div>
  </details>`;
}

// The best batters and bowlers across every XI, side by side.
function bestPerformers(results) {
  const all = results.flatMap(r => r.players.map(p => ({ ...p, teamId: r.teamId })));
  const list = (key, label, stat) => `<div class="bp-col"><h3>${label}</h3><ol>
    ${all.filter(p => p[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 5).map(p => {
      const t = team(p.teamId);
      return `<li>${badge(t, 'xs')}<span class="r-name">${esc(p.name)}<span class="r-sub">${stat(p)}</span></span><b>${p[key]}</b></li>`;
    }).join('')}</ol></div>`;
  const batStat = p => (p.basis === 'estimate' ? 'estimated' : `${num(p.runs)} runs · SR ${num(p.sr)} · ${p.span}`);
  const bowlStat = p => (p.basis === 'estimate' ? 'estimated' : `${num(p.w)} wkts · econ ${num(p.econ)} · ${p.span}`);
  const arStat = p => (p.basis === 'estimate' ? 'estimated' : `${num(p.runs)} runs · ${num(p.w)} wkts · ${p.span}`);
  return `<section class="card best-perf">
    <div class="card-head"><h2>Best performers</h2><span class="muted small">Rated on their IPL career</span></div>
    <div class="bp-grid">${list('bat', 'Batters', batStat)}${list('bowl', 'Bowlers', bowlStat)}${list('ar', 'All-rounders', arStat)}</div>
  </section>`;
}

function rankingPage() {
  const { results, stale } = state.ranking;
  const intro = state.ranking.at !== shownRanking;
  shownRanking = state.ranking.at;
  const aspects = results[0].aspects.map(a => a.key);
  const label = k => results[0].aspects.find(a => a.key === k).label;
  const best = Object.fromEntries(aspects.map(k => [k, Math.max(...results.map(r => r.aspects.find(a => a.key === k).score))]));
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head"><div><h1>Team rankings</h1>
      <p class="muted">Every ${XI()} scored 0–100 on each aspect, then combined. ${isFootball()
        ? 'Based on player ratings, positions and formation.'
        : 'Each player is rated out of 100 on their whole IPL career from Cricsheet ball-by-ball data: batting from average × strike rate, bowling from economy, strike rate and wickets, and all-rounders from both. A full rating needs 1000 IPL runs (batting), 80 wickets (bowling), or 500 runs and 40 wickets (all-rounder); below that it is scaled down. Players with too few IPL games there use the career stats from the player list, or an estimate from their base price.'}</p></div></div>
    ${stale ? `<div class="banner paused">Some ${XI()}s changed after this ranking. ${isHost() ? '<button class="link accent" data-act="rank">Rank again</button>' : 'The host can rank again.'}</div>` : ''}
    ${subNav()}
    <section class="card compare">
      <div class="card-head"><h2>Compare every aspect</h2><span class="muted small">Best in each column highlighted</span></div>
      <div class="compare-scroll"><table class="lb compare-table">
        <thead><tr><th>#</th><th>Team</th>${aspects.map(k => `<th>${esc(label(k))}</th>`).join('')}<th>Overall</th></tr></thead>
        <tbody>${results.map(r => {
          const t = team(r.teamId);
          return `<tr class="${t.id === me()?.teamId ? 'me' : ''}">
            <td class="rank">${r.rank}</td>
            <td><span class="lb-team">${badge(t, 'xs')}<b>${esc(t.id)}</b><span class="muted">${esc(t.owner || '')}</span></span></td>
            ${r.aspects.map(a => `<td class="${a.score === best[a.key] ? 'best' : ''}">${a.score}</td>`).join('')}
            <td><b class="overall">${r.overall}</b></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </section>
    ${state.ranking.results[0].players ? bestPerformers(results) : ''}
    <div class="rank-list ${intro ? 'intro' : ''}">
      ${results.map(r => {
        const t = team(r.teamId);
        return `<section class="card rank-card ${r.rank === 1 ? 'first' : ''}" style="${teamVars(t)}">
          <div class="rank-top">
            <span class="rank-no">${r.rank === 1 ? '<span class="trophy" aria-hidden="true">🏆</span>' : ''}#${r.rank}</span>
            ${badge(t, 'md')}
            <div class="th-text"><h3>${esc(t.name)}</h3><span>${esc(t.owner || '')}</span></div>
            <div class="rank-score"><b>${r.overall}</b><span>/100</span></div>
          </div>
          <p class="rank-summary">${esc(r.summary)}</p>
          <div class="aspects">${r.aspects.map(a => `<div class="aspect">
            <span class="a-label">${esc(a.label)}</span>
            <span class="abar"><span class="${a.level || tone(a.score)}" style="width:${a.score}%"></span></span>
            <b>${a.score}</b>
          </div>`).join('')}</div>
          <div class="rank-notes">
            ${r.strengths.map(x => `<span class="note good">Strong: ${esc(x)}</span>`).join('')}
            ${r.weaknesses.map(x => `<span class="note low">Weak: ${esc(x)}</span>`).join('')}
            ${r.issues.map(x => `<span class="note mid">${esc(x)}</span>`).join('')}
            ${!r.issues.length ? '<span class="note good">Well balanced</span>' : ''}
          </div>
          <p class="muted small">Key players: ${r.key.map(esc).join(', ')}</p>
          ${r.players ? formTable(r.players) : ''}
        </section>`;
      }).join('')}
    </div>
  </main>`;
}

// ---------- trades (after the auction) ----------
const pendingForMe = () => (state.trades || []).filter(t => t.status === 'pending' && t.to === me()?.teamId).length;
const TRADE_STATUS = { pending: 'Waiting', accepted: 'Done', rejected: 'Rejected', cancelled: 'Withdrawn', expired: 'Expired' };

function tradePicker(teamObj, side, picked) {
  const sorted = teamObj.squad.slice().sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || b.price - a.price);
  return `<ul class="roster trade-pick">${sorted.map(p => {
    const on = picked.includes(p.id);
    return `<li class="${on ? 'picked' : ''}"><button class="tp-btn" data-act="trade-pick" data-side="${side}" data-id="${p.id}" aria-pressed="${on}">
      ${playerLine(p)}<b class="price">${fmt(p.price)}</b><span class="tp-check" aria-hidden="true">${on ? '✓' : '+'}</span></button></li>`;
  }).join('') || '<li class="empty">No players.</li>'}</ul>`;
}

// "You give X + ₹1.5 cr for Y": updated as players are tapped and cash is typed.
function tradeSummary() {
  const mine = team(me()?.teamId), them = team(tradeDraft.to);
  const f = isFootball() ? 1 : 100;
  const side = (tm, ids, cash) => {
    const names = ids.map(id => tm.squad.find(p => p.id === id)?.name).filter(Boolean);
    if (+cash > 0) names.push(fmt(Math.round(+cash * f)));
    return esc(names.join(' + ') || 'nothing');
  };
  if (!tradeDraft.give.length && !tradeDraft.get.length) return 'Tap players on either side to build an offer.';
  return `You give <b>${side(mine, tradeDraft.give, tradeDraft.giveCash)}</b> and get <b>${side(them, tradeDraft.get, tradeDraft.getCash)}</b>`;
}

function tradeBuilder(mine) {
  const others = state.teams.filter(t => t.owner && !t.removed && t.id !== mine.id && !state.members.find(m => m.teamId === t.id)?.kicked);
  if (!others.length) return '<p class="empty">No other teams to trade with.</p>';
  if (!tradeDraft || !others.some(t => t.id === tradeDraft.to)) {
    return `<div class="pad"><p class="muted small">Pick a team to trade with:</p>
      <div class="join-teams">${others.map(t => `<button class="join-team" data-act="trade-to" data-team="${t.id}">${badge(t, 'sm')}<span>${esc(t.id)} · ${esc(t.owner)}</span></button>`).join('')}</div></div>`;
  }
  const them = team(tradeDraft.to), unit = isFootball() ? '€M' : 'cr';
  const ready = tradeDraft.give.length || tradeDraft.get.length;
  return `<div class="trade-cols">
      <div><div class="tc-head">${badge(mine, 'xs')}<b>You give</b><span class="muted small">${esc(mine.id)}</span></div>${tradePicker(mine, 'give', tradeDraft.give)}
        <label class="cash">Add cash you pay (${unit})<input type="number" min="0" step="${isFootball() ? 1 : 0.05}" data-cash="giveCash" value="${esc(tradeDraft.giveCash)}" placeholder="0" /></label></div>
      <div><div class="tc-head">${badge(them, 'xs')}<b>You get</b><span class="muted small">${esc(them.id)} · ${esc(them.owner)}</span></div>${tradePicker(them, 'get', tradeDraft.get)}
        <label class="cash">Cash you receive (${unit})<input type="number" min="0" step="${isFootball() ? 1 : 0.05}" data-cash="getCash" value="${esc(tradeDraft.getCash)}" placeholder="0" /></label></div>
    </div>
    <div class="trade-summary">
      <p id="tradeSummary">${tradeSummary()}</p>
      <div class="xi-actions"><button class="btn primary" data-act="trade-send" ${ready ? '' : 'disabled'}>Send offer to ${esc(them.id)}</button><button class="btn" data-act="trade-clear">Start over</button></div>
    </div>`;
}

function tradeRow(t) {
  const mine = me()?.teamId, from = team(t.from), to = team(t.to);
  let actions = '';
  if (t.status === 'pending' && t.to === mine) actions = `<button class="btn sm primary" data-act="trade-accept" data-id="${t.id}">Accept</button><button class="btn sm" data-act="trade-reject" data-id="${t.id}">Reject</button>`;
  else if (t.status === 'pending' && (t.from === mine || isHost())) actions = `<button class="btn sm" data-act="trade-cancel" data-id="${t.id}">${t.from === mine ? 'Withdraw' : 'Cancel'}</button>`;
  return `<li class="trade-row ${t.status}">
    <span class="tr-teams">${badge(from, 'xs')}${esc(t.from)}<span class="muted">→</span>${badge(to, 'xs')}${esc(t.to)}</span>
    <span class="tr-text">${esc(t.from)} gives ${esc(t.text.replace(' for ', ` · ${t.to} gives `))}</span>
    <span class="tr-status ${t.status}">${TRADE_STATUS[t.status]}</span>
    ${actions ? `<span class="tr-actions">${actions}</span>` : ''}
  </li>`;
}

function tradesPage() {
  const mine = team(me()?.teamId);
  const trades = (state.trades || []).slice().reverse();
  const open = trades.filter(t => t.status === 'pending'), done = trades.filter(t => t.status !== 'pending');
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head"><div><h1>Trades</h1>
      <p class="muted">Swap players with other teams, with cash either way if you like. Traded players keep their auction price and leave both ${XI()}s, so pick your ${XI()} again afterwards.</p></div></div>
    ${subNav()}
    <div class="rank-bar card"><span class="rank-bar-icon" aria-hidden="true">⇄</span>
      <p>${state.tradeOpen ? 'The trade window is <b>open</b>.' : 'The trade window is <b>closed</b>. The host can reopen it.'}</p>
      <div class="rank-bar-actions">${isHost() ? `<button class="btn ${state.tradeOpen ? '' : 'primary'}" data-act="trade-window">${state.tradeOpen ? 'Close trade window' : 'Open trade window'}</button>` : ''}</div>
    </div>
    <div class="trades">
      ${mine && !mine.removed && state.tradeOpen ? `<section class="card"><div class="card-head"><h2>Make an offer</h2>${tradeDraft ? '<button class="link" data-act="trade-clear">Change team</button>' : ''}</div>${tradeBuilder(mine)}</section>` : ''}
      <section class="card"><div class="card-head"><h2>Open offers</h2><span class="muted small">${open.length}</span></div>
        <ul class="trade-list">${open.map(tradeRow).join('') || '<li class="empty">No open offers.</li>'}</ul></section>
      <section class="card"><div class="card-head"><h2>Trade history</h2></div>
        <ul class="trade-list">${done.map(tradeRow).join('') || '<li class="empty">No trades yet.</li>'}</ul></section>
    </div>
  </main>`;
}

function resultsView() {
  if (view === 'xi') xiPage();
  else if (view === 'xi-edit') xiEditPage();
  else if (view === 'summary') summaryPage();
  else if (view === 'ranking' && state.ranking) rankingPage();
  else if (view === 'trades') tradesPage();
  else squadsPage(true);
}

// ---------- Playing XI ----------
const ROLE_ORDER = { WK: 0, BAT: 1, AR: 2, BOWL: 3, GK: 0, DEF: 1, MID: 2, FWD: 3 };
// Football has no Impact Player, so the slot is left out.
const impactSlot = p => (isFootball() ? '' : `<div class="impact"><span class="ip-tag">Impact Player</span>${p ? playerLine(p) : '<span class="muted small">Not chosen</span>'}</div>`);

function xiPage() {
  const mine = me()?.teamId;
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head"><div><h1>${XI()}s</h1><p class="muted">${isFootball() ? 'Each owner names a starting 11, goalkeeper first.' : 'Each owner names 11 players in batting order plus one Impact Player.'}</p></div></div>
    ${subNav()}
    ${rankBar()}
    <div class="grid-cards">
      ${state.teams.filter(t => t.owner).map(t => {
        const byId = new Map(t.squad.map(p => [p.id, p]));
        const xi = t.xi.xi.map(id => byId.get(id)).filter(Boolean);
        return `<section class="card team-card-lg">
          ${teamHead(t, t.id === mine && t.squad.length && !t.removed ? `<button class="btn sm" data-act="xi-edit">${xi.length ? 'Edit XI' : 'Pick XI'}</button>` : '')}
          ${xi.length
            ? `<ol class="roster numbered">${xi.map((p, i) => `<li><span class="no">${i + 1}</span>${playerLine(p)}</li>`).join('')}</ol>
               ${xi.length < state.rules.xiSize ? `<p class="hint warn pad">${xi.length}/${state.rules.xiSize} picked so far</p>` : ''}`
            : `<p class="empty">${t.id === mine ? 'You haven’t picked your XI yet.' : 'XI not announced yet.'}</p>`}
          ${impactSlot(byId.get(t.xi.impact))}
        </section>`;
      }).join('')}
    </div>
  </main>`;
}

function xiCheck(t, d) {
  const byId = new Map(t.squad.map(p => [p.id, p])), r = state.rules;
  const xi = d.xi.map(id => byId.get(id));
  const os = [...d.xi, d.impact].filter(id => byId.get(id)?.overseas).length;
  const errors = [], notes = [];
  if (d.xi.length < r.xiSize) notes.push(`${r.xiSize - d.xi.length} more player${r.xiSize - d.xi.length === 1 ? '' : 's'} to pick.`);
  if (isFootball()) {
    const gks = xi.filter(p => p.role === 'GK').length;
    if (d.xi.length && !gks) notes.push('No goalkeeper in the XI.');
    if (gks > 1) notes.push('More than one goalkeeper in the XI.');
    if (d.xi.length === r.xiSize && xi.filter(p => p.role === 'DEF').length < 3) notes.push('Fewer than 3 defenders.');
    return { errors, notes, os };
  }
  if (os > r.xiMaxOverseas) errors.push(`Too many overseas players: ${os} picked, ${r.xiMaxOverseas} allowed including the Impact Player.`);
  if (d.xi.length && !xi.some(p => p.role === 'WK')) notes.push('No wicket-keeper in the XI.');
  if (d.xi.length === r.xiSize && xi.filter(p => p.role === 'BOWL' || p.role === 'AR').length < 5) notes.push('Fewer than 5 bowling options.');
  if (d.impact == null) notes.push('No Impact Player chosen yet.');
  return { errors, notes, os };
}

function xiEditPage() {
  const t = team(me()?.teamId);
  if (!t) { view = 'xi'; return xiPage(); }
  const r = state.rules;
  draft ||= { xi: [...t.xi.xi], impact: t.xi.impact };
  const byId = new Map(t.squad.map(p => [p.id, p]));
  const { errors, notes, os } = xiCheck(t, draft);
  const pool = t.squad.slice().sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || b.price - a.price);
  app.innerHTML = `${topBar()}
  <main class="page">
    <div class="page-head"><div><h1>Pick your ${XI()}</h1><p class="muted">${esc(t.name)} · ${isFootball() ? 'tap <b>XI</b> to add a player to your starting line-up.' : 'tap <b>XI</b> to add to the batting order, <b>Impact</b> for your Impact Player.'}</p></div></div>
    ${subNav()}
    <div class="xi-editor">
      <section class="card">
        <div class="card-head"><h2>Squad</h2><span class="muted small">${t.squad.length} players</span></div>
        ${t.squad.length ? `<ul class="roster pool">${pool.map(p => {
          const inXI = draft.xi.includes(p.id), isIP = draft.impact === p.id;
          return `<li class="${inXI || isIP ? 'picked' : ''}">${playerLine(p)}
            <button class="chip ${inXI ? 'on' : ''}" data-act="xi-toggle" data-id="${p.id}" aria-pressed="${inXI}">XI</button>
            ${isFootball() ? '' : `<button class="chip ip ${isIP ? 'on' : ''}" data-act="xi-impact" data-id="${p.id}" aria-pressed="${isIP}">Impact</button>`}
          </li>`;
        }).join('')}</ul>` : '<p class="empty">Buy some players first.</p>'}
      </section>
      <section class="card">
        <div class="card-head"><h2>${isFootball() ? 'Line-up' : 'Batting order'}</h2>
          <span class="counts"><span>${draft.xi.length}/${r.xiSize}</span>${isFootball() ? '' : `<span class="${os > r.xiMaxOverseas ? 'bad' : ''}">${os}/${r.xiMaxOverseas} overseas</span>`}</span>
        </div>
        ${draft.xi.length ? `<ol class="roster numbered">${draft.xi.map((id, i) => {
          const p = byId.get(id);
          return `<li><span class="no">${i + 1}</span>${playerLine(p)}
            <span class="row-actions">
              <button class="icon-btn sm" data-act="xi-up" data-id="${id}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} up">↑</button>
              <button class="icon-btn sm" data-act="xi-down" data-id="${id}" ${i === draft.xi.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} down">↓</button>
              <button class="icon-btn sm" data-act="xi-toggle" data-id="${id}" aria-label="Remove ${esc(p.name)}">✕</button>
            </span>
          </li>`;
        }).join('')}</ol>` : '<p class="empty">No players picked yet.</p>'}
        ${impactSlot(byId.get(draft.impact))}
        <div class="pad">
          ${errors.map(m => `<p class="msg bad">${esc(m)}</p>`).join('')}
          ${notes.map(m => `<p class="msg">${esc(m)}</p>`).join('')}
          <div class="xi-actions">
            <button class="btn primary" data-act="xi-save" ${errors.length ? 'disabled' : ''}>Announce XI</button>
            <button class="btn" data-act="xi-cancel">Cancel</button>
          </div>
        </div>
      </section>
    </div>
  </main>`;
}

function editXI(act, id) {
  const r = state.rules;
  if (act === 'xi-toggle') {
    if (draft.xi.includes(id)) draft.xi = draft.xi.filter(x => x !== id);
    else if (draft.xi.length >= r.xiSize) return toast(`Your XI already has ${r.xiSize} players. Remove one first.`);
    else { draft.xi.push(id); if (draft.impact === id) draft.impact = null; }
  } else if (act === 'xi-impact') {
    draft.impact = draft.impact === id ? null : id;
    draft.xi = draft.xi.filter(x => x !== id);
  } else {
    const i = draft.xi.indexOf(id), j = act === 'xi-up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= draft.xi.length) return;
    [draft.xi[i], draft.xi[j]] = [draft.xi[j], draft.xi[i]];
  }
  render(true);
}

// ---------- celebrations ----------
function celebrate() {
  const r = state.result;
  const key = r ? `${state.lot?.id}-${r.sold ? r.teamId : 'unsold'}` : '';
  // In the auction hall the LED wall shows SOLD / UNSOLD itself, so the pop-up card is only for the classic view.
  const hall = hallMode() && view === 'board';
  if (key && key !== lastSold && state.phase === 'auction') {
    if (r.sold) {
      const t = team(r.teamId);
      confetti([t.color, t.alt || t.color, '#F5B841', '#FFFFFF']);
      if (!hall) stamp(`<span class="gavel">${GAVEL}</span>
        <div class="stamp-card">${badge(t, 'md')}<b class="stamp-word">Sold!</b>
          <span class="stamp-name">${esc(state.lot.name)}</span>
          <span class="stamp-to">to ${esc(t.name)}${r.rtm ? ' <span class="rtm-tag">using RTM</span>' : ''}</span>
          <span class="stamp-price">${fmt(r.price)}</span></div>`, 'sold', teamVars(t));
    } else {
      if (!hall) stamp(`<div class="stamp-card"><b class="stamp-word">Unsold</b><span class="stamp-name">${esc(state.lot.name)}</span></div>`, 'unsold');
    }
  }
  lastSold = key;
}

// The auctioneer's gavel and a "Sold!" stamp over the page, in the buying team's colours. It lives outside #app,
// so re-renders don't restart it, and it never takes clicks.
const GAVEL = `<svg viewBox="0 0 64 64" aria-hidden="true"><g transform="rotate(-35 32 32)">
  <rect x="14" y="10" width="30" height="14" rx="3" fill="#C98A3C" stroke="#5A3A12" stroke-width="2"/>
  <rect x="11" y="12" width="5" height="10" rx="1.5" fill="#E2B36A"/><rect x="42" y="12" width="5" height="10" rx="1.5" fill="#E2B36A"/>
  <rect x="26.5" y="24" width="5" height="32" rx="2.5" fill="#8C5A23" stroke="#5A3A12" stroke-width="1.5"/></g></svg>`;
let fxTimer = null;
function stamp(html, kind, style = '') {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fx = document.getElementById('fx');
  clearTimeout(fxTimer);
  fx.innerHTML = `<div class="stamp ${kind}" style="${style}">${html}</div>`;
  fxTimer = setTimeout(() => (fx.innerHTML = ''), 2600);
}

function confetti(colors) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.getElementById('confetti'), ctx = c.getContext('2d'), dpr = devicePixelRatio || 1;
  const W = (c.width = innerWidth * dpr), H = (c.height = innerHeight * dpr);
  const parts = Array.from({ length: 110 }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.25, y: H * 0.35,
    vx: (Math.random() - 0.5) * W * 0.018, vy: -(Math.random() * 0.02 + 0.006) * H,
    s: (5 + Math.random() * 6) * dpr, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3,
    c: colors[(Math.random() * colors.length) | 0]
  }));
  let frame = 0;
  cancelAnimationFrame(confetti.raf);
  (function step() {
    ctx.clearRect(0, 0, W, H);
    parts.forEach(p => {
      p.vy += H * 0.0009; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
      ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    });
    if (++frame < 170) confetti.raf = requestAnimationFrame(step);
    else ctx.clearRect(0, 0, W, H);
  })();
}

// ---------- actions (delegated) ----------
app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  if (act === 'pick') socket.emit('pickTeam', { teamId: me()?.teamId === el.dataset.team ? null : el.dataset.team });
  else if (act === 'copy') {
    const url = inviteUrl();
    navigator.clipboard?.writeText(url).then(() => toast('Invite link copied. Send it to your friends.'), () => toast(url));
  }
  else if (act === 'share') navigator.share?.({ title: 'IPL Auction Room', text: 'Join my IPL auction! Tap the link and enter your name.', url: inviteUrl() }).catch(() => {});
  else if (act === 'sound') { sfx.toggle(); if (!sfx.on) voice.stop(); render(true); toast(sfx.on ? 'Sounds on' : 'Sounds off'); }
  else if (act === 'voice') {
    voice.toggle(); render(true);
    toast(voice.on ? (sfx.on ? 'The auctioneer will speak' : 'Turn sounds on to hear the auctioneer') : 'Auctioneer muted');
  }
  else if (act === 'stage') setStage(el.dataset.m);
  else if (act === 'cam') setCam(el.dataset.m);
  else if (act === 'drawer') { arenaDrawer = arenaDrawer === el.dataset.d ? null : el.dataset.d; render(true); }
  else if (act === 'quality') { arena.setQuality(el.dataset.q); render(true); }
  else if (act === 'fps') { arena.setFps(!arena.showFps); render(true); }
  else if (act === 'fullscreen') {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => toast('Fullscreen is not available here.'));
  }
  else if (act === 'timer') socket.emit('setTimer', { seconds: Number(el.dataset.s) });
  else if (act === 'leave') { voice.stop(); socket.emit('leave'); save(null); state = null; view = 'board'; draft = null; history.replaceState(null, '', '/'); render(true); }
  else if (act === 'rank') socket.emit('rankTeams', null, res => res?.ok || toast(res?.error || 'Could not rank the teams.'));
  else if (act === 'trade-to') { tradeDraft = { to: el.dataset.team, give: [], get: [], giveCash: '', getCash: '' }; render(true); }
  else if (act === 'trade-pick') {
    const side = el.dataset.side, id = Number(el.dataset.id), list = tradeDraft[side];
    tradeDraft[side] = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
    render(true);
  }
  else if (act === 'trade-send') {
    const f = isFootball() ? 1 : 100; // cash is typed in crore / €M
    socket.emit('proposeTrade', { ...tradeDraft, giveCash: Math.round((+tradeDraft.giveCash || 0) * f), getCash: Math.round((+tradeDraft.getCash || 0) * f) }, res => {
      if (!res?.ok) return toast(res?.error || 'Could not send the offer.');
      toast(`Offer sent to ${tradeDraft.to}.`); tradeDraft = null; render(true);
    });
  }
  else if (act === 'trade-clear') { tradeDraft = null; render(true); }
  else if (act === 'trade-accept' || act === 'trade-reject') {
    socket.emit('respondTrade', { id: Number(el.dataset.id), accept: act === 'trade-accept' }, res => res?.ok
      ? toast(act === 'trade-accept' ? 'Trade done.' : 'Offer rejected.') : toast(res?.error || 'Could not answer the offer.'));
  }
  else if (act === 'trade-cancel') socket.emit('cancelTrade', { id: Number(el.dataset.id) }, res => res?.ok || toast(res?.error || 'Could not cancel.'));
  else if (act === 'trade-window') socket.emit('tradeWindow', { open: !state.tradeOpen });
  else if (['squads', 'board', 'xi', 'xi-edit', 'summary', 'ranking', 'trades'].includes(act)) { view = act; draft = null; render(true); scrollTo(0, 0); }
  else if (act === 'mode') socket.emit('setMode', { mode: el.dataset.mode });
  else if (act === 'kick') {
    const note = state.phase === 'auction' ? ' Their players go back into the auction and their team becomes free.' : '';
    if (confirm(`Remove ${el.dataset.name} from the room?${note}`)) {
      socket.emit('kick', { memberId: el.dataset.id }, res => res?.ok ? toast(`${el.dataset.name} was removed.`) : toast(res?.error || 'Could not remove that player.'));
    }
  }
  else if (act === 'rtm') socket.emit('rtm', { action: el.dataset.a, amount: el.dataset.amt ? Number(el.dataset.amt) : undefined });
  else if (act === 'rtmcards') socket.emit('setRtm', { cards: Number(el.dataset.n) });
  else if (act === 'purses') openPurseEditor();
  else if (act === 'btab') { boardTab = el.dataset.b; render(true); }
  else if (act === 'upall') { showAllUpcoming = true; render(true); }
  else if (act === 'feed') { feedFilter = el.dataset.f; render(true); }
  else if (act === 'tteam') { openTeams.has(el.dataset.team) ? openTeams.delete(el.dataset.team) : openTeams.add(el.dataset.team); render(true); }
  else if (['xi-toggle', 'xi-impact', 'xi-up', 'xi-down'].includes(act)) editXI(act, Number(el.dataset.id));
  else if (act === 'xi-cancel') { view = 'xi'; draft = null; render(true); }
  else if (act === 'xi-save') {
    socket.emit('setXI', draft, res => {
      if (!res?.ok) return toast(res?.error || 'Could not save your XI.');
      toast(`${XI()} announced.`); view = 'xi'; draft = null; render(true);
    });
  }
  else if (act === 'remove-team') {
    const t = team(el.dataset.team);
    const note = state.phase === 'auction'
      ? ' Their bought players go back into the auction and the purse is refunded. The owner stays in the room and can pick a free team.'
      : ' The squad stays, but the team is left out of the rankings and trades.';
    if (confirm(`Remove ${t.name} (${t.owner})?${note}`)) {
      socket.emit('removeTeam', { teamId: t.id }, res => res?.ok ? toast(`${t.id} was removed.`) : toast(res?.error || 'Could not remove that team.'));
    }
  }
  else if (act === 'next-set') socket.emit('nextSet', { name: el.dataset.set }, res => res?.ok ? toast(`${el.dataset.set} is up next.`) : toast(res?.error || 'Could not change the order.'));
  else if (act === 'end') {
    const left = state.remaining + (state.status === 'live' ? 1 : 0);
    if (confirm(`End the auction now?${left ? ` The ${left} player${left === 1 ? '' : 's'} not yet sold will be marked unsold.` : ''} This can't be undone.`)) socket.emit('end');
  }
  else socket.emit(act); // start, bid, pause, skip
});

// Trade cash boxes keep their value in the draft across re-renders.
app.addEventListener('input', e => {
  const mix = e.target.dataset.mix;
  if (mix) {
    sfx.unlock(); sfx.setMix(mix, Number(e.target.value) / 100);
    const out = app.querySelector(`[data-mixv="${mix}"]`); if (out) out.textContent = e.target.value;
    return;
  }
  if (e.target.dataset.cash && tradeDraft) {
    tradeDraft[e.target.dataset.cash] = e.target.value;
    const out = document.getElementById('tradeSummary');
    if (out) out.innerHTML = tradeSummary();
  }
});

// Chat
app.addEventListener('submit', e => {
  if (e.target.id !== 'chatForm') return;
  e.preventDefault();
  const input = document.getElementById('chatInput');
  const text = input.value.trim();
  if (!text) return;
  socket.emit('chat', { text });
  input.value = '';
});

// Spacebar bids during the auction
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && state?.phase === 'auction' && view === 'board' && !['INPUT', 'BUTTON'].includes(document.activeElement.tagName)) {
    e.preventDefault(); if (bidState().ok) socket.emit('bid');
  }
  // C cycles the 3D camera: broadcast, your seat, free
  if (e.key.toLowerCase() === 'c' && arena.live() && !e.ctrlKey && !e.metaKey && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
    const modes = ['broadcast', 'owner', 'free'].filter(m => m !== 'owner' || me()?.teamId);
    setCam(modes[(modes.indexOf(camMode) + 1) % modes.length]);
  }
});
