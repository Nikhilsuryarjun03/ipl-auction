const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { RULES, PLAYERS, MODES, SPORTS } = require('./data');
const { rankTeams } = require('./rank');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { perMessageDeflate: { threshold: 2048 } }); // the player catalogue is large; compress it
// Player photos never change for a given name, so browsers may keep them for a week.
app.use('/players', express.static(path.join(__dirname, 'public', 'players'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public')));
// Three.js for the 3D auction arena (public/arena), served from the installed package; the browser only loads it in 3D mode.
app.use('/vendor/three/build', express.static(path.join(__dirname, 'node_modules', 'three', 'build'), { maxAge: '7d' }));
app.use('/vendor/three/addons', express.static(path.join(__dirname, 'node_modules', 'three', 'examples', 'jsm'), { maxAge: '7d' }));

const rooms = new Map();

// ---------- helpers ----------
// Money: lakhs for cricket (100 = ₹1 cr), €M for football.
const fmtINR = l => (l >= 100 ? `₹${+(l / 100).toFixed(2)} cr` : l ? `₹${l} L` : '₹0');
const fmtEUR = m => `€${m}M`;
const money = room => (room.sport === 'football' ? fmtEUR : fmtINR);
const increment = (l, sport) => sport === 'football'
  ? (l < 20 ? 1 : l < 50 ? 2 : l < 100 ? 5 : 10)
  : (l < 100 ? 5 : l < 200 ? 10 : l < 500 ? 20 : 25);
const nextBid = room => (room.bid == null ? room.lot.base : room.bid + increment(room.bid, room.sport));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clean = (s, n = 20) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);
const teamsOf = room => SPORTS[room.sport].teams;
const teamName = (room, id) => teamsOf(room).find(t => t.id === id).name;

// Sent once per connection: everything the client needs that never changes during a room.
const META = {
  rules: RULES, players: PLAYERS,
  sports: Object.fromEntries(Object.entries(SPORTS).map(([k, s]) => [k, { name: s.name, tag: s.tag, teams: s.teams, defaultMode: s.defaultMode }])),
  modes: Object.fromEntries(Object.entries(MODES).map(([k, m]) => [k, { name: m.name, desc: m.desc, purse: m.purse, maxSquad: m.maxSquad, maxOverseas: m.maxOverseas, size: m.size, retentions: !!m.retentions, sport: m.sport, rtm: m.rtm != null }]))
};

function newCode() {
  let c;
  do { c = crypto.randomBytes(3).toString('hex').slice(0, 5).toUpperCase(); } while (rooms.has(c));
  return c;
}

function rulesFor(room) {
  const m = MODES[room.mode];
  return { ...RULES, mode: room.mode, purse: m.purse, maxSquad: m.maxSquad, maxOverseas: m.maxOverseas, bidSeconds: room.bidSeconds, rtmCards: room.rtmCards };
}

function createRoom(sport) {
  const room = {
    code: newCode(), hostId: null, phase: 'lobby', // lobby | auction | finished
    sport, mode: SPORTS[sport].defaultMode, bidSeconds: RULES.bidSeconds,
    members: new Map(), purse: {}, startPurse: {}, squads: {}, xi: {},
    queue: [], unsold: [], unsoldFinal: [], unsoldRound: false, soldLog: [],
    ranking: null, // team rankings from the XIs, once the host reveals them
    trades: [], tradeOpen: true, nextTradeId: 1, // player trades after the auction
    removedTeams: [], // teams the host removed after the auction: they keep their squads but sit out rankings and trades
    rtmCards: 0, rtmLeft: {}, rtm: null, // Right to Match: cards per team, cards left, decision in progress
    lot: null, bid: null, leader: null, timeLeft: 0, status: 'idle', // live | rtm | closed
    bids: [], lotNo: 0, newSet: false, // this lot's bids in order, its number, and whether it opens a new set (for the auctioneer)
    result: null, paused: false, log: [], interval: null, nextTimer: null, cleanupTimer: null
  };
  resetTeams(room);
  rooms.set(room.code, room);
  return room;
}

// Fresh purses and squads for the room's mode. In the mock auction teams start with their real retentions.
function resetTeams(room) {
  const mode = MODES[room.mode];
  room.purse = {}; room.startPurse = {}; room.squads = {}; room.xi = {}; room.rtmLeft = {};
  room.rtmCards = mode.rtm || 0;
  teamsOf(room).forEach(t => {
    const kept = mode.retentions?.[t.id];
    room.purse[t.id] = room.startPurse[t.id] = kept ? kept.purse : mode.purse;
    room.squads[t.id] = kept ? kept.players.map(p => ({ ...p })) : [];
    room.xi[t.id] = { xi: [], impact: null };
    room.rtmLeft[t.id] = room.rtmCards;
  });
}

// kind: info | join | team | bid | sold | unsold | rtm | chat | host
function addLog(room, text, kind = 'info', extra = {}) {
  room.log.push({ text, kind, t: Date.now(), ...extra });
  if (room.log.length > 300) room.log.shift();
}

// The remaining queue grouped into its sets, in auction order.
function upcomingSets(room) {
  const sets = [];
  room.queue.forEach(p => {
    const last = sets[sets.length - 1];
    if (last && last.name === p.set) last.ids.push(p.id);
    else sets.push({ name: p.set, ids: [p.id] });
  });
  return sets;
}

function publicState(room) {
  const owners = {};
  room.members.forEach(m => { if (m.teamId) owners[m.teamId] = m.name; });
  return {
    code: room.code, hostId: room.hostId, phase: room.phase, sport: room.sport, mode: room.mode, rules: rulesFor(room),
    members: [...room.members.values()].map(({ id, name, teamId, online, kicked }) => ({ id, name, teamId, online, ...(kicked ? { kicked } : {}) })),
    teams: teamsOf(room).map(t => ({
      ...t, owner: owners[t.id] || null, purse: room.purse[t.id], startPurse: room.startPurse[t.id], squad: room.squads[t.id],
      xi: room.xi[t.id], rtmLeft: room.rtmLeft[t.id], ...(room.removedTeams.includes(t.id) ? { removed: true } : {})
    })),
    lot: room.lot, bid: room.bid, leader: room.leader, timeLeft: room.timeLeft,
    bids: room.bids.slice(-8), lotNo: room.lotNo, newSet: room.newSet,
    status: room.status, result: room.result, paused: room.paused, rtm: room.rtm, ranking: room.ranking,
    trades: room.trades.slice(-40), tradeOpen: room.tradeOpen,
    nextBid: room.lot ? nextBid(room) : null,
    remaining: room.queue.length, unsoldRound: room.unsoldRound,
    upcoming: upcomingSets(room),
    sold: room.soldLog,
    unsold: [...room.unsold.map(p => p.id), ...room.unsoldFinal],
    log: room.log.slice(-150)
  };
}

const broadcast = room => io.to(room.code).emit('state', publicState(room));

// ---------- auction flow ----------
// Sets come from the player lists. Marquee sets go first in list order; every other set comes up in a random
// order, and the order inside each set is random too. The server builds the queue once, so everyone sees the same
// order, and the host can bring any set forward (see 'nextSet').
const isMarquee = name => /^(marquee|mega stars)/i.test(name);
function buildQueue(pool) {
  const sets = new Map();
  pool.forEach(p => { if (!sets.has(p.set)) sets.set(p.set, []); sets.get(p.set).push({ ...p }); });
  const names = [...sets.keys()];
  const order = [...names.filter(isMarquee), ...shuffle(names.filter(n => !isMarquee(n)))];
  return order.flatMap(n => shuffle(sets.get(n)));
}

function startAuction(room) {
  room.phase = 'auction';
  room.queue = buildQueue(MODES[room.mode].pool());
  addLog(room, `${MODES[room.mode].name} started with ${room.queue.length} players.`, 'host');
  room.interval = setInterval(() => tick(room), 1000);
  nextLot(room);
}

function nextLot(room) {
  clearTimeout(room.nextTimer);
  if (!room.queue.length && room.unsold.length && !room.unsoldRound) {
    room.unsoldRound = true;
    room.queue = room.unsold.splice(0).map(p => ({ ...p, set: 'Unsold round' }));
    addLog(room, 'Unsold players are back for a second round.', 'host');
  }
  if (!room.queue.length) return finish(room);
  const prevSet = room.lot?.set;
  room.lot = room.queue.shift();
  room.lotNo += 1; room.newSet = room.lot.set !== prevSet;
  room.bid = null; room.leader = null; room.result = null; room.bids = [];
  room.timeLeft = room.bidSeconds; room.status = 'live';
  broadcast(room);
}

// The clock only sends the seconds left; everything else goes out with full state updates.
function tick(room) {
  if (room.phase !== 'auction' || room.paused || (room.status !== 'live' && room.status !== 'rtm')) return;
  room.timeLeft -= 1;
  if (room.timeLeft > 0) return io.to(room.code).emit('tick', room.timeLeft);
  if (room.status === 'live') closeLot(room);
  else rtmTimeout(room);
}

function closeLot(room) {
  const p = room.lot;
  if (room.leader) {
    const rtmTeam = rtmTeamFor(room);
    return rtmTeam ? startRtm(room, rtmTeam) : sell(room, room.leader, room.bid);
  }
  if (room.unsoldRound) room.unsoldFinal.push(p.id);
  else room.unsold.push(p);
  room.result = { sold: false };
  addLog(room, `${p.name} went unsold`, 'unsold');
  endLot(room);
}

function sell(room, teamId, price, viaRtm = false) {
  const p = room.lot;
  room.squads[teamId].push({ ...p, price, ...(viaRtm ? { rtm: true } : {}) });
  room.purse[teamId] -= price;
  room.soldLog.push({ id: p.id, teamId, price, ...(viaRtm ? { rtm: true } : {}) });
  room.result = { sold: true, teamId, price, rtm: viaRtm };
  room.bid = price; room.leader = teamId;
  addLog(room, `${p.name} sold to ${teamName(room, teamId)} for ${money(room)(price)}${viaRtm ? ' using RTM' : ''}`, 'sold', { teamId });
  endLot(room);
}

function endLot(room) {
  room.rtm = null; room.status = 'closed'; room.timeLeft = 0;
  broadcast(room);
  room.nextTimer = setTimeout(() => nextLot(room), RULES.breakSeconds * 1000);
}

// ---------- Right to Match ----------
// The player's previous team (from the latest season data) may match the winning bid if a person owns that
// team, it has RTM cards left and it could afford the player. The winner then gets one final raise, and the
// previous team can match that too. A card is only used when the previous team actually takes the player.
function cannotBuy(room, teamId, amount) {
  const rules = rulesFor(room), squad = room.squads[teamId];
  if (room.purse[teamId] < amount) return 'Not enough left in your purse.';
  if (squad.length >= rules.maxSquad) return 'Your squad is full.';
  if (rules.maxOverseas != null && room.lot.overseas && squad.filter(p => p.overseas).length >= rules.maxOverseas) return 'Overseas limit reached.';
  return null;
}
const ownerOf = (room, teamId) => [...room.members.values()].find(m => m.teamId === teamId);

function rtmTeamFor(room) {
  const prev = room.lot.prevTeam;
  if (MODES[room.mode].rtm == null || !prev || prev === room.leader || !room.rtmLeft[prev]) return null;
  if (!ownerOf(room, prev) || cannotBuy(room, prev, room.bid)) return null;
  return prev;
}

function startRtm(room, team) {
  room.rtm = { team, winner: room.leader, price: room.bid, step: 'offer' };
  room.status = 'rtm'; room.timeLeft = RULES.rtmSeconds;
  addLog(room, `${team} can use Right to Match on ${room.lot.name} (${room.leader} won at ${money(room)(room.bid)})`, 'rtm', { teamId: team });
  broadcast(room);
}

// Time ran out (or the host closed the lot): the previous team declines, or the winner doesn't raise.
function rtmTimeout(room) {
  const { step, team, winner, price } = room.rtm;
  if (step === 'raise') {
    addLog(room, `${winner} didn't raise in time`, 'rtm', { teamId: winner });
    return rtmTake(room);
  }
  addLog(room, `${team} didn't use RTM in time`, 'rtm', { teamId: team });
  sell(room, winner, price);
}

// The previous team takes the player at the current RTM price, using a card.
function rtmTake(room) {
  const { team, price } = room.rtm;
  room.rtmLeft[team] -= 1;
  sell(room, team, price, true);
}

// Returns an error message, or null when the action went through.
function rtmAction(room, member, action, amount) {
  const r = room.rtm, f = money(room);
  if (!r || room.status !== 'rtm') return 'There is no Right to Match decision right now.';
  if (room.paused) return 'The auction is paused.';
  const mine = member.teamId;
  if (r.step === 'offer' || r.step === 'match') {
    if (mine !== r.team) return `Waiting for ${r.team} to decide.`;
    if (action === 'decline') {
      addLog(room, `${r.team} declined RTM`, 'rtm', { teamId: r.team });
      sell(room, r.winner, r.price);
      return null;
    }
    if (r.step === 'match' && action === 'match') {
      addLog(room, `${r.team} matched ${f(r.price)}`, 'rtm', { teamId: r.team });
      rtmTake(room);
      return null;
    }
    if (r.step === 'offer' && action === 'use') {
      r.step = 'raise'; room.timeLeft = RULES.rtmSeconds;
      addLog(room, `${r.team} used RTM. ${r.winner} gets one final raise.`, 'rtm', { teamId: r.team });
      broadcast(room);
      return null;
    }
    return 'That option is not available now.';
  }
  // step 'raise': the winning bidder raises once, or lets the previous team have the player.
  if (mine !== r.winner) return `Waiting for ${r.winner} to decide.`;
  if (action === 'noraise') {
    addLog(room, `${r.winner} won't raise, so ${r.team} gets ${room.lot.name}`, 'rtm', { teamId: r.winner });
    rtmTake(room);
    return null;
  }
  if (action !== 'raise') return 'That option is not available now.';
  amount = Number(amount);
  if (!Number.isFinite(amount) || amount <= r.price || amount % SPORTS[room.sport].purseStep) return `Raise above ${f(r.price)}.`;
  const blocked = cannotBuy(room, r.winner, amount);
  if (blocked) return blocked;
  r.price = amount;
  addLog(room, `${r.winner} raised to ${f(amount)} for ${room.lot.name}`, 'rtm', { teamId: r.winner });
  if (cannotBuy(room, r.team, amount)) {
    addLog(room, `${r.team} can't afford to match`, 'rtm', { teamId: r.team });
    sell(room, r.winner, amount);
    return null;
  }
  r.step = 'match'; room.timeLeft = RULES.rtmSeconds;
  broadcast(room);
  return null;
}

// ---------- players leaving mid-auction ----------
// Everything the team bought goes back into the auction (retained players stay) and the money is refunded.
// `why` starts the log line "<why>, so ...", e.g. "Asha left".
function releaseTeam(room, teamId, why) {
  const bought = room.squads[teamId].filter(p => !p.retained);
  if (bought.length) {
    room.squads[teamId] = room.squads[teamId].filter(p => p.retained);
    room.purse[teamId] += bought.reduce((sum, p) => sum + p.price, 0);
    const ids = new Set(bought.map(p => p.id));
    room.soldLog = room.soldLog.filter(s => !ids.has(s.id));
    room.queue.push(...bought.map(({ price, rtm, ...p }) => ({ ...p, set: 'Returned players' })));
    addLog(room, `${why}, so ${bought.length} player${bought.length === 1 ? '' : 's'} from ${teamName(room, teamId)} ${bought.length === 1 ? 'is' : 'are'} back in the auction`, 'host');
  }
  room.xi[teamId] = { xi: [], impact: null };
  room.rtmLeft[teamId] = room.rtmCards;
  if (room.status === 'live' && room.leader === teamId) {
    room.bid = null; room.leader = null; room.bids = []; room.timeLeft = room.bidSeconds;
    addLog(room, `Bidding on ${room.lot.name} restarts because ${teamId} is out`, 'host');
  } else if (room.status === 'rtm' && room.rtm.team === teamId) {
    addLog(room, `${teamId} is out, so RTM is off`, 'rtm');
    sell(room, room.rtm.winner, room.rtm.price);
  } else if (room.status === 'rtm' && room.rtm.winner === teamId) {
    room.rtm = null; room.status = 'live'; room.bid = null; room.leader = null; room.bids = []; room.timeLeft = room.bidSeconds;
    addLog(room, `Bidding on ${room.lot.name} restarts because ${teamId} is out`, 'host');
  }
}

function finish(room) {
  clearInterval(room.interval);
  if (room.lot && room.status === 'live') room.unsoldFinal.push(room.lot.id);
  room.unsoldFinal.push(...room.queue.map(p => p.id), ...room.unsold.map(p => p.id));
  room.queue = []; room.unsold = [];
  room.phase = 'finished'; room.lot = null; room.status = 'idle';
  addLog(room, 'Auction finished.', 'host');
  broadcast(room);
}

// Returns an error message, or null if the Playing XI is allowed.
function checkXI(squad, xi, impact, maxOverseas) {
  const byId = new Map(squad.map(p => [p.id, p]));
  if (xi.length > RULES.xiSize) return `Pick at most ${RULES.xiSize} players.`;
  if (xi.some(id => !byId.has(id))) return 'You can only pick players from your squad.';
  if (impact != null && !byId.has(impact)) return 'The Impact Player must be in your squad.';
  if (impact != null && xi.includes(impact)) return 'The Impact Player can’t also be in the XI.';
  const overseas = [...xi, impact].filter(id => byId.get(id)?.overseas).length;
  if (maxOverseas != null && overseas > maxOverseas) return `Only ${maxOverseas} overseas players allowed, counting the Impact Player.`;
  return null;
}

function canBid(room, teamId) {
  if (room.phase !== 'auction' || room.status !== 'live' || room.paused) return 'Bidding is closed right now.';
  if (!teamId) return 'Pick a team to bid.';
  if (room.leader === teamId) return 'You already hold the top bid.';
  return cannotBuy(room, teamId, nextBid(room));
}

// ---------- trades (after the auction) ----------
// An offer: team `from` gives players `give` (+ `giveCash`) to team `to` for players `get` (+ `getCash`).
// Everything is checked again when the other team accepts, because squads and purses may have changed.
const activeOwner = (room, teamId) => [...room.members.values()].find(m => m.teamId === teamId && !m.kicked);

function tradeProblem(room, t) {
  if (room.phase !== 'finished') return 'Trades open after the auction ends.';
  if (!room.tradeOpen) return 'The host has closed the trade window.';
  if (t.from === t.to) return 'Pick another team to trade with.';
  const out = [t.from, t.to].find(id => room.removedTeams.includes(id));
  if (out) return `${out} has been removed from the auction.`;
  if (!activeOwner(room, t.from) || !activeOwner(room, t.to)) return 'Both teams need an owner in the room.';
  if (!t.give.length && !t.get.length) return 'Add at least one player to the trade.';
  const own = (team, ids) => ids.every(id => room.squads[team].some(p => p.id === id));
  if (!own(t.from, t.give)) return `${t.from} no longer has every player in this offer.`;
  if (!own(t.to, t.get)) return `${t.to} no longer has every player in this offer.`;
  if (t.giveCash > room.purse[t.from]) return `${t.from} can't afford ${money(room)(t.giveCash)}.`;
  if (t.getCash > room.purse[t.to]) return `${t.to} can't afford ${money(room)(t.getCash)}.`;
  const rules = rulesFor(room);
  const after = (team, out, inn) => {
    const sq = room.squads[team].filter(p => !out.includes(p.id)).concat(room.squads[inn.team].filter(p => inn.ids.includes(p.id)));
    if (sq.length > rules.maxSquad) return `${team} would have ${sq.length} players (max ${rules.maxSquad}).`;
    if (rules.maxOverseas != null && sq.filter(p => p.overseas).length > rules.maxOverseas) return `${team} would have too many overseas players (max ${rules.maxOverseas}).`;
    return null;
  };
  return after(t.from, t.give, { team: t.to, ids: t.get }) || after(t.to, t.get, { team: t.from, ids: t.give });
}

function describeTrade(room, t) {
  const name = (team, id) => room.squads[team].find(p => p.id === id)?.name || 'a player';
  const side = (team, ids, cash) => [...ids.map(id => name(team, id)), ...(cash ? [money(room)(cash)] : [])].join(' + ') || 'nothing';
  return `${side(t.from, t.give, t.giveCash)} for ${side(t.to, t.get, t.getCash)}`;
}

function executeTrade(room, t) {
  const move = (fromTeam, toTeam, ids) => {
    const moving = room.squads[fromTeam].filter(p => ids.includes(p.id));
    room.squads[fromTeam] = room.squads[fromTeam].filter(p => !ids.includes(p.id));
    room.squads[toTeam].push(...moving.map(p => ({ ...p, tradedFrom: fromTeam, retained: false })));
    for (const team of [fromTeam, toTeam]) { // traded players leave both XIs
      const x = room.xi[team];
      x.xi = x.xi.filter(id => !ids.includes(id));
      if (ids.includes(x.impact)) x.impact = null;
    }
  };
  const summary = describeTrade(room, t); // before the players move
  move(t.from, t.to, t.give);
  move(t.to, t.from, t.get);
  // cash changes hands; starting purses move too so "spent at auction" stays the same
  for (const [team, delta] of [[t.from, t.getCash - t.giveCash], [t.to, t.giveCash - t.getCash]]) {
    room.purse[team] += delta;
    room.startPurse[team] += delta;
  }
  t.status = 'accepted'; t.done = Date.now();
  if (room.ranking) room.ranking.stale = true;
  addLog(room, `Trade done: ${t.from} sends ${summary.replace(' for ', ` to ${t.to} for `)}`, 'team', { teamId: t.from });
}

// ---------- sockets ----------
io.on('connection', socket => {
  const room = () => rooms.get(socket.data.code);
  const member = () => room()?.members.get(socket.data.memberId);
  const isHost = () => room() && room().hostId === socket.data.memberId;
  socket.emit('meta', META);

  function enter(r, m, cb) {
    m.online = true; m.socketId = socket.id;
    socket.data.code = r.code; socket.data.memberId = m.id;
    socket.join(r.code);
    clearTimeout(r.cleanupTimer);
    cb?.({ ok: true, code: r.code, memberId: m.id });
    broadcast(r);
  }

  socket.on('create', ({ name, sport } = {}, cb) => {
    name = clean(name); if (!name) return cb?.({ ok: false, error: 'Enter your name.' });
    const r = createRoom(SPORTS[sport] ? sport : 'cricket');
    const m = { id: crypto.randomUUID(), name, teamId: null };
    r.members.set(m.id, m); r.hostId = m.id;
    addLog(r, `${name} created the room`, 'join', { name });
    enter(r, m, cb);
  });

  socket.on('join', ({ code, name } = {}, cb) => {
    name = clean(name); const r = rooms.get(clean(code, 8).toUpperCase());
    if (!name) return cb?.({ ok: false, error: 'Enter your name.' });
    if (!r) return cb?.({ ok: false, error: 'No room with that code. Check it and try again.' });
    if (r.members.size >= RULES.maxMembers) return cb?.({ ok: false, error: `This room is full (max ${RULES.maxMembers} players).` });
    const m = { id: crypto.randomUUID(), name, teamId: null };
    r.members.set(m.id, m);
    addLog(r, `${name} joined the room`, 'join', { name });
    enter(r, m, cb);
  });

  socket.on('rejoin', ({ code, memberId } = {}, cb) => {
    const r = rooms.get(code); const m = r?.members.get(memberId);
    if (!m || m.kicked) return cb?.({ ok: false });
    enter(r, m, cb);
  });

  socket.on('pickTeam', ({ teamId } = {}) => {
    const r = room(), m = member(); if (!r || !m) return;
    if (r.phase === 'finished') return;
    if (teamId === null) {
      if (r.phase !== 'lobby') return socket.emit('toast', 'Teams are locked once the auction starts.');
      if (m.teamId) addLog(r, `${m.name} released ${teamName(r, m.teamId)}`, 'team', { name: m.name });
      m.teamId = null; return broadcast(r);
    }
    if (!teamsOf(r).some(t => t.id === teamId)) return;
    if ([...r.members.values()].some(x => x.teamId === teamId && x.id !== m.id)) return socket.emit('toast', 'That team is taken.');
    if (r.phase !== 'lobby' && m.teamId) return socket.emit('toast', 'Teams are locked once the auction starts.');
    m.teamId = teamId;
    addLog(r, r.phase === 'auction' ? `${m.name} joined the auction as ${teamName(r, teamId)}` : `${m.name} picked ${teamName(r, teamId)}`, 'team', { name: m.name, teamId });
    broadcast(r);
  });

  socket.on('setMode', ({ mode } = {}) => {
    const r = room(); if (!r || !isHost() || r.phase !== 'lobby' || !MODES[mode] || MODES[mode].sport !== r.sport || mode === r.mode) return;
    r.mode = mode;
    resetTeams(r);
    addLog(r, `Auction mode set to ${MODES[mode].name}`, 'host');
    broadcast(r);
  });

  socket.on('start', () => {
    const r = room(); if (!r || !isHost() || r.phase !== 'lobby') return;
    if (![...r.members.values()].some(m => m.teamId)) return socket.emit('toast', 'At least one team needs an owner.');
    startAuction(r);
  });

  socket.on('bid', () => {
    const r = room(), m = member(); if (!r || !m) return;
    const err = canBid(r, m.teamId); if (err) return socket.emit('toast', err);
    r.bid = nextBid(r);
    r.leader = m.teamId; r.timeLeft = r.bidSeconds;
    r.bids.push({ teamId: m.teamId, amount: r.bid });
    addLog(r, `${m.teamId} bid ${money(r)(r.bid)} for ${r.lot.name}`, 'bid', { teamId: m.teamId, name: m.name });
    broadcast(r);
  });

  socket.on('rtm', ({ action, amount } = {}) => {
    const r = room(), m = member(); if (!r || !m) return;
    const err = rtmAction(r, m, action, amount);
    if (err) socket.emit('toast', err);
  });

  socket.on('setRtm', ({ cards } = {}) => {
    const r = room(); if (!r || !isHost() || r.phase !== 'lobby' || MODES[r.mode].rtm == null) return;
    const n = Number(cards);
    if (!RULES.rtmOptions.includes(n) || n === r.rtmCards) return;
    r.rtmCards = n;
    Object.keys(r.rtmLeft).forEach(id => (r.rtmLeft[id] = n));
    addLog(r, n ? `Right to Match: ${n} card${n === 1 ? '' : 's'} per team` : 'Right to Match turned off', 'host');
    broadcast(r);
  });

  socket.on('chat', ({ text } = {}) => {
    const r = room(), m = member(); if (!r || !m) return;
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) return;
    const now = Date.now();
    if (now - (m.lastChat || 0) < 700) return socket.emit('toast', 'Slow down a little.');
    m.lastChat = now;
    addLog(r, text, 'chat', { name: m.name, teamId: m.teamId, memberId: m.id });
    broadcast(r);
  });

  socket.on('setXI', ({ xi, impact } = {}, cb) => {
    const r = room(), m = member();
    if (!r || !m?.teamId || r.phase === 'lobby') return cb?.({ ok: false, error: 'You need a team to pick a Playing XI.' });
    xi = Array.isArray(xi) ? [...new Set(xi.map(Number))] : [];
    impact = impact == null ? null : Number(impact);
    if (r.removedTeams.includes(m.teamId)) return cb?.({ ok: false, error: 'The host removed your team.' });
    if (r.sport === 'football') impact = null; // football has no Impact Player or overseas limit
    const err = checkXI(r.squads[m.teamId], xi, impact, r.sport === 'football' ? null : RULES.xiMaxOverseas);
    if (err) return cb?.({ ok: false, error: err });
    r.xi[m.teamId] = { xi, impact };
    if (r.ranking) r.ranking.stale = true; // the ranking no longer matches this XI
    addLog(r, `${teamName(r, m.teamId)} announced their ${r.sport === 'football' ? 'Starting' : 'Playing'} XI`, 'team', { teamId: m.teamId });
    broadcast(r);
    cb?.({ ok: true });
  });

  socket.on('setTimer', ({ seconds } = {}) => {
    const r = room(); if (!r || !isHost() || r.phase === 'finished') return;
    const s = Number(seconds);
    if (!RULES.timerOptions.includes(s) || s === r.bidSeconds) return;
    r.bidSeconds = s;
    if (r.status === 'live' && r.timeLeft > s) r.timeLeft = s;
    addLog(r, `Bid timer set to ${s} seconds`, 'host');
    broadcast(r);
  });

  // Host edits purses: { purses: { CSK: 12000, ... } } in lakhs. Works in the lobby and mid-auction;
  // the starting purse moves by the same amount so "spent" stays correct.
  socket.on('setPurses', ({ purses, rtm } = {}, cb) => {
    const r = room(); if (!r || !isHost() || r.phase === 'finished') return cb?.({ ok: false, error: 'Only the host can edit purses.' });
    const rtmChanges = [];
    if (rtm && MODES[r.mode].rtm != null) {
      const max = Math.max(...RULES.rtmOptions);
      for (const t of teamsOf(r)) {
        if (rtm[t.id] == null) continue;
        const n = Number(rtm[t.id]);
        if (!Number.isInteger(n) || n < 0 || n > max) return cb?.({ ok: false, error: `RTM cards must be between 0 and ${max}.` });
        if (n !== r.rtmLeft[t.id]) { r.rtmLeft[t.id] = n; rtmChanges.push(`${t.id} ${n}`); }
      }
      if (rtmChanges.length) addLog(r, `Host changed RTM cards: ${rtmChanges.join(', ')}`, 'host');
    }
    const changes = [];
    const step = SPORTS[r.sport].purseStep;
    for (const t of teamsOf(r)) {
      const v = Number(purses?.[t.id]);
      if (purses?.[t.id] == null || !Number.isFinite(v)) continue;
      const amount = Math.round(v / step) * step; // cricket bids move in ₹5 L steps
      if (amount < 0 || amount > 100000) return cb?.({ ok: false, error: 'That purse is out of range.' });
      if (amount === r.purse[t.id]) continue;
      r.startPurse[t.id] += amount - r.purse[t.id];
      r.purse[t.id] = amount;
      changes.push([t.id, amount]);
    }
    if (!changes.length) { if (rtmChanges.length) broadcast(r); return cb?.({ ok: true }); }
    const same = changes.length === teamsOf(r).length && changes.every(([, a]) => a === changes[0][1]);
    const f = money(r);
    addLog(r, same ? `Host set every team's purse to ${f(changes[0][1])}` : `Host changed purses: ${changes.map(([id, a]) => `${id} ${f(a)}`).join(', ')}`, 'host');
    broadcast(r);
    cb?.({ ok: true });
  });

  // After the auction, the host ranks the teams from their announced XIs.
  socket.on('rankTeams', (_, cb) => {
    const r = room(); if (!r || !isHost()) return cb?.({ ok: false, error: 'Only the host can rank the teams.' });
    if (r.phase !== 'finished') return cb?.({ ok: false, error: 'Rank the teams after the auction ends.' });
    // Teams of players the host removed after the auction only count if they had already announced a full XI.
    const full = id => r.xi[id].xi.length >= RULES.xiSize;
    // Teams the host removed never count.
    const owned = new Set([...r.members.values()].filter(m => m.teamId && !r.removedTeams.includes(m.teamId) && (!m.kicked || full(m.teamId))).map(m => m.teamId));
    const teams = teamsOf(r).filter(t => owned.has(t.id));
    const pending = teams.filter(t => r.xi[t.id].xi.length < RULES.xiSize).map(t => t.id);
    if (!teams.length) return cb?.({ ok: false, error: 'No teams to rank.' });
    if (pending.length) return cb?.({ ok: false, error: `Waiting for ${pending.join(', ')} to announce a full XI.` });
    r.ranking = { at: Date.now(), stale: false, results: rankTeams(r.sport, teams.map(t => ({ id: t.id, squad: r.squads[t.id], xi: r.xi[t.id] }))) };
    const top = r.ranking.results[0];
    addLog(r, `Team rankings are out: ${teamName(r, top.teamId)} top the table with ${top.overall}/100`, 'host');
    broadcast(r);
    cb?.({ ok: true });
  });

  socket.on('proposeTrade', ({ to, give, get, giveCash, getCash } = {}, cb) => {
    const r = room(), m = member(); if (!r || !m?.teamId) return cb?.({ ok: false, error: 'You need a team to trade.' });
    const ids = a => (Array.isArray(a) ? [...new Set(a.map(Number))].slice(0, 25) : []);
    const step = SPORTS[r.sport].purseStep;
    const cash = v => Math.max(0, Math.round((Number(v) || 0) / step) * step);
    const t = { id: r.nextTradeId++, from: m.teamId, to: String(to || ''), give: ids(give), get: ids(get), giveCash: cash(giveCash), getCash: cash(getCash), status: 'pending', at: Date.now() };
    if (!teamsOf(r).some(x => x.id === t.to)) return cb?.({ ok: false, error: 'Pick a team to trade with.' });
    const err = tradeProblem(r, t); if (err) return cb?.({ ok: false, error: err });
    t.text = describeTrade(r, t);
    r.trades.push(t);
    addLog(r, `${t.from} offered ${t.to} a trade: ${t.text}`, 'team', { teamId: t.from });
    broadcast(r);
    cb?.({ ok: true });
  });

  socket.on('respondTrade', ({ id, accept } = {}, cb) => {
    const r = room(), m = member(); if (!r || !m) return;
    const t = r.trades.find(x => x.id === Number(id) && x.status === 'pending');
    if (!t) return cb?.({ ok: false, error: 'That offer is no longer open.' });
    if (m.teamId !== t.to) return cb?.({ ok: false, error: `Only ${t.to} can answer this offer.` });
    if (!accept) {
      t.status = 'rejected'; t.done = Date.now();
      addLog(r, `${t.to} rejected ${t.from}'s trade offer`, 'team', { teamId: t.to });
      broadcast(r); return cb?.({ ok: true });
    }
    const err = tradeProblem(r, t);
    if (err) { t.status = 'expired'; t.done = Date.now(); broadcast(r); return cb?.({ ok: false, error: `This trade can't go through: ${err}` }); }
    executeTrade(r, t);
    broadcast(r);
    cb?.({ ok: true });
  });

  socket.on('cancelTrade', ({ id } = {}, cb) => {
    const r = room(), m = member(); if (!r || !m) return;
    const t = r.trades.find(x => x.id === Number(id) && x.status === 'pending');
    if (!t || (m.teamId !== t.from && !isHost())) return cb?.({ ok: false, error: 'You can only cancel your own offers.' });
    t.status = 'cancelled'; t.done = Date.now();
    addLog(r, `${t.from} withdrew a trade offer to ${t.to}`, 'team', { teamId: t.from });
    broadcast(r);
    cb?.({ ok: true });
  });

  socket.on('tradeWindow', ({ open } = {}) => {
    const r = room(); if (!r || !isHost() || r.phase !== 'finished') return;
    r.tradeOpen = !!open;
    if (!r.tradeOpen) r.trades.filter(t => t.status === 'pending').forEach(t => { t.status = 'expired'; t.done = Date.now(); });
    addLog(r, r.tradeOpen ? 'The host opened the trade window' : 'The host closed the trade window', 'host');
    broadcast(r);
  });

  socket.on('pause', () => {
    const r = room(); if (!r || !isHost() || r.phase !== 'auction') return;
    r.paused = !r.paused;
    addLog(r, r.paused ? 'Auction paused by the host' : 'Auction resumed', 'host');
    broadcast(r);
  });
  // "Close lot" ends bidding, or settles a Right to Match decision with its default.
  socket.on('skip', () => {
    const r = room(); if (!r || !isHost()) return;
    if (r.status === 'live') closeLot(r);
    else if (r.status === 'rtm') rtmTimeout(r);
  });
  socket.on('end', () => {
    const r = room(); if (!r || !isHost() || r.phase !== 'auction') return;
    if (r.status === 'rtm') sell(r, r.rtm.winner, r.rtm.price);
    clearTimeout(r.nextTimer); finish(r);
  });

  // The host brings a set forward: it comes up right after the current player.
  socket.on('nextSet', ({ name } = {}, cb) => {
    const r = room(); if (!r || !isHost() || r.phase !== 'auction') return cb?.({ ok: false, error: 'Only the host can choose the next set.' });
    const moving = r.queue.filter(p => p.set === name);
    if (!moving.length) return cb?.({ ok: false, error: 'That set has no players left.' });
    r.queue = [...moving, ...r.queue.filter(p => p.set !== name)];
    addLog(r, `Host chose ${name} as the next set`, 'host');
    broadcast(r);
    cb?.({ ok: true });
  });

  // The host removes a team; its owner stays in the room. Mid-auction the team's bought players go back into the
  // auction, its purse is refunded and the owner can pick a free team. After the auction the team keeps its squad
  // but is left out of rankings and trades.
  socket.on('removeTeam', ({ teamId } = {}, cb) => {
    const r = room(); if (!r || !isHost()) return cb?.({ ok: false, error: 'Only the host can remove teams.' });
    const owner = [...r.members.values()].find(m => m.teamId === teamId);
    if (!owner || r.removedTeams.includes(teamId)) return cb?.({ ok: false, error: 'That team is not in the auction.' });
    if (r.phase === 'auction') {
      addLog(r, `Host removed ${teamName(r, teamId)} (${owner.name})`, 'host', { teamId });
      releaseTeam(r, teamId, `${teamId} was removed`);
      owner.teamId = null;
    } else if (r.phase === 'finished') {
      r.removedTeams.push(teamId);
      r.trades.filter(t => t.status === 'pending' && (t.from === teamId || t.to === teamId)).forEach(t => { t.status = 'expired'; t.done = Date.now(); });
      if (r.ranking?.results.some(x => x.teamId === teamId)) r.ranking.stale = true;
      addLog(r, `Host removed ${teamName(r, teamId)} (${owner.name}). The squad stays but sits out rankings and trades.`, 'host', { teamId });
    } else return cb?.({ ok: false, error: 'Teams can be removed once the auction starts.' });
    broadcast(r);
    cb?.({ ok: true });
  });

  // The host removes someone from the room. Mid-auction their team is freed and its players return to the auction.
  socket.on('kick', ({ memberId } = {}, cb) => {
    const r = room(); if (!r || !isHost()) return cb?.({ ok: false, error: 'Only the host can remove players.' });
    const target = r.members.get(memberId);
    if (!target) return cb?.({ ok: false, error: 'That player has already left.' });
    if (target.id === r.hostId) return cb?.({ ok: false, error: 'You can’t remove yourself. Use Leave instead.' });
    addLog(r, `Host removed ${target.name} from the room`, 'host');
    if (r.phase === 'auction' && target.teamId) releaseTeam(r, target.teamId, `${target.name} left`);
    // After the auction the record stays so results keep the owner's name; they just can't rejoin.
    if (r.phase === 'finished') { target.online = false; target.kicked = true; } else r.members.delete(target.id);
    const s = target.socketId && io.sockets.sockets.get(target.socketId);
    if (s) { s.emit('kicked'); s.leave(r.code); s.data = {}; }
    broadcast(r);
    cb?.({ ok: true });
  });

  socket.on('leave', () => {
    const r = room(), m = member(); if (!r || !m) return;
    socket.leave(r.code);
    addLog(r, `${m.name} left the room`, 'join', { name: m.name });
    // Mid-auction, a leaving player's team is freed and its players go back into the auction.
    if (r.phase === 'auction' && m.teamId) releaseTeam(r, m.teamId, `${m.name} left`);
    if (r.phase === 'finished') m.online = false; else r.members.delete(m.id);
    if (!r.members.size) { clearInterval(r.interval); clearTimeout(r.nextTimer); rooms.delete(r.code); socket.data = {}; return; }
    if (r.hostId === m.id) {
      const next = [...r.members.values()].find(x => x.online);
      if (next) { r.hostId = next.id; addLog(r, `${next.name} is now the host`, 'host'); }
    }
    socket.data = {}; broadcast(r);
  });

  socket.on('disconnect', () => {
    const r = room(), m = member(); if (!r || !m || m.socketId !== socket.id) return;
    m.online = false; broadcast(r);
    if (![...r.members.values()].some(x => x.online)) {
      r.cleanupTimer = setTimeout(() => { clearInterval(r.interval); clearTimeout(r.nextTimer); rooms.delete(r.code); }, 30 * 60 * 1000);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Auction game running on http://localhost:${PORT}`));
