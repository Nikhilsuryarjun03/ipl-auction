// Team rankings after the auction, from each team's Playing XI (cricket) or Starting XI (football).
// Every aspect is scored 0–100, then weighted into an overall score. Cricketers are rated with
//   batting     100 / (1 + 1200 / (avg × SR))
//   bowling     100 / (1 + 0.35 × econ × bowling SR / (100 + wickets))
//   all-rounder 100 / (1 + 4 × econ × bowling SR / (batting avg × batting SR))
// on their last five IPL seasons (p.form, from Cricsheet ball-by-ball data); without enough recent games, on their
// IPL career stats from the player lists; failing that, on an estimate from base price and role.

const clamp01 = x => Math.max(0, Math.min(1, x));
const scale = (x, lo, hi) => clamp01((x - lo) / (hi - lo)); // 0 at lo, 1 at hi
const avgOf = (xs, slots) => (slots ? xs.slice(0, slots).concat(Array(Math.max(0, slots - xs.length)).fill(0)) : xs)
  .reduce((s, x, _, a) => s + x / a.length, 0);
const norm = s => s.normalize('NFKD').replace(/[^\x00-\x7F]/g, '').toLowerCase().replace(/\./g, '').trim();

// ---------- cricket ----------
// The lists only say pace/spin for some sets, so well-known IPL spinners are named here.
// Other specialist bowlers count as pace.
const SPINNERS = [
  'Kuldeep Yadav', 'Yuzvendra Chahal', 'Rashid Khan', 'Ravi Bishnoi', 'Varun Chakravarthy', 'Axar Patel', 'Ravindra Jadeja',
  'Ravichandran Ashwin', 'Sunil Narine', 'Noor Ahmad', 'Washington Sundar', 'Krunal Pandya', 'Wanindu Hasaranga',
  'Maheesh Theekshana', 'Adam Zampa', 'Mitchell Santner', 'Piyush Chawla', 'Amit Mishra', 'Harbhajan Singh', 'Anil Kumble',
  'Muttiah Muralitharan', 'Shane Warne', 'Imran Tahir', 'Rahul Chahar', 'Karn Sharma', 'Mayank Markande', 'Suyash Sharma',
  'Shreyas Gopal', 'Sai Kishore', 'Allah Ghazanfar', 'Mujeeb Ur Rahman', 'Mujeeb Rahman', 'Glenn Maxwell', 'Shahbaz Ahmed',
  'Riyan Parag', 'Moeen Ali', 'Shakib Al Hasan', 'Liam Livingstone', 'Pragyan Ojha', 'Digvesh Rathi', 'Vignesh Puthur',
  'Zeeshan Ansari', 'Manav Suthar', 'Kumar Kartikeya', 'Kumar Kartikeya Singh', 'Harpreet Brar', 'Tanush Kotian',
  'Shahbaz Nadeem', 'Akeal Hosein', 'Mohammad Nabi', 'Yusuf Pathan', 'Deepak Hooda', 'Rahul Sharma', 'Murali Kartik',
  'Iqbal Abdulla', 'Shadab Jakati', 'Daniel Vettori', 'Samuel Badree', 'Ajantha Mendis', 'Ajanta Mendis', 'Brad Hogg',
  'Abhishek Sharma', 'Pravin Dubey', 'Jayant Yadav', 'Qais Ahmad', 'Rishad Hossain', 'Mohammad Waqar Salamkheil',
  'Viyaskanth Vijayakanth', 'Dunith Wellalage', 'Roston Chase', 'Liam Dawson', 'Rehan Ahmed', 'George Linde', 'Tom Moores',
  'Kamindu Mendis', 'Charith Asalanka', 'Raghu Sharma', 'Shivam Shukla', 'Prashant Solanki', 'Murugan Ashwin', 'J Suchith',
  'Jagadeesha Suchith', 'Krishnappa Gowtham', 'Parvez Rasool', 'Pawan Negi', 'Bipul Sharma', 'Ramesh Powar', 'KC Cariappa',
  'K.C. Cariappa', 'Johan Botha', 'Roelof van der Merwe', 'Mahipal Lomror', 'Sanvir Singh', 'Hrithik Shokeen', 'Hritik Shokeen'
].map(norm);
const spinSet = new Set(SPINNERS);
const spinShort = SPINNERS.map(n => n.split(' '));
function isSpinner(p) {
  const w = norm(p.name).split(' ');
  if (spinSet.has(w.join(' '))) return true;
  // short names in the legends list ("YS Chahal", "R Ashwin")
  return w[0].length <= 3 && spinShort.some(s => s[s.length - 1] === w[w.length - 1] && s[0][0] === w[0][0]);
}
const bowlTypeOf = p => p.bowlType || (isSpinner(p) ? 'spin' : p.role === 'BOWL' ? 'pace' : null);

// Player ratings. Each formula has the form 100 / (1 + x), so a rating can never reach 100.
const batFormula = (avg, sr) => 100 / (1 + 1200 / Math.max(avg * sr, 1));
const bowlFormula = (econ, sr, wkts) => 100 / (1 + (0.35 * econ * sr) / (100 + wkts));
const arFormula = (bat, bowl) => 100 / (1 + (4 * bowl.econ * bowl.sr) / Math.max(bat.avg * bat.sr, 1));

// Players without IPL stats: estimate from base price (₹30 L ≈ 42, ₹2 cr+ ≈ 70).
const estimate = base => 40 + 30 * scale(base, 20, 200);

// Enough recent games to judge: 100 balls faced / 120 balls bowled across the last five seasons.
// Fewer than that and one lucky innings or spell would decide the rating, so career stats are used instead.
const recentBat = p => p.form && p.form.balls >= 100;
const recentBowl = p => p.form && p.form.bb >= 120;

// The numbers behind the ratings: last five seasons where there are enough, else IPL career, else null.
function batNums(p) {
  const f = p.form, s = p.stats;
  if (recentBat(p)) return { avg: f.runs / Math.max(f.outs, 1), sr: (f.runs / f.balls) * 100 };
  // career lists give average and SR; runs per match stands in when the average is missing
  if (s && s.runs != null && s.m) return { avg: s.avg ?? s.runs / s.m, sr: s.sr ?? 120 };
  return null;
}
function bowlNums(p) {
  const f = p.form, s = p.stats;
  if (recentBowl(p)) return { econ: (f.rc / f.bb) * 6, sr: f.bb / Math.max(f.w, 1), wkts: f.w };
  // career lists have no balls bowled, so the strike rate assumes about 3.5 overs (21 balls) a match
  if (s && s.wkts != null && s.m && s.econ != null) return { econ: s.econ, sr: (21 * s.m) / Math.max(s.wkts, 1), wkts: s.wkts };
  return null;
}

// How good a player is with bat / ball, before the minimum IPL record below is applied.
function batSkill(p) {
  const n = batNums(p);
  if (n) return batFormula(n.avg, n.sr);
  if (p.role === 'BOWL') return 25;
  return p.role === 'AR' ? estimate(p.base) * 0.9 : estimate(p.base);
}
function bowlSkill(p) {
  const n = bowlNums(p);
  if (n) return bowlFormula(n.econ, n.sr, n.wkts);
  if (p.role === 'BOWL') return estimate(p.base);
  if (p.role === 'AR') return estimate(p.base) * 0.85;
  return 0;
}

// Minimum IPL record for a full rating: 1000 runs (batting), 80 wickets (bowling), 500 runs and 40 wickets
// (all-rounder). Whichever is higher of the last five seasons and the IPL career counts. Below the minimum the
// rating is scaled down in proportion (500 runs = half the batting rating); a player with no IPL record rates 0.
const MIN_RUNS = 1000, MIN_WKTS = 80, AR_RUNS = 500, AR_WKTS = 40;
const iplRuns = p => Math.max(p.form?.runs || 0, p.stats?.runs || 0);
const iplWkts = p => Math.max(p.form?.w || 0, p.stats?.wkts || 0);

const batRating = p => batSkill(p) * Math.min(1, iplRuns(p) / MIN_RUNS);
const bowlRating = p => bowlSkill(p) * Math.min(1, iplWkts(p) / MIN_WKTS);
// All-rounders only (role AR, with 500+ runs and 40+ wickets): batting and bowling together.
function arRating(p) {
  if (p.role !== 'AR' || iplRuns(p) < AR_RUNS || iplWkts(p) < AR_WKTS) return 0;
  const bat = batNums(p), bowl = bowlNums(p);
  return bat && bowl ? arFormula(bat, bowl) : (batSkill(p) + bowlSkill(p)) / 2;
}

// Who counts as a recognised batter / bowling option for team balance. This goes by skill, not the minimum
// record, so a young specialist still fills the role; the minimum only lowers how much they add.
const BATTER = 60, BOWLER = 45;

// One line per player for the comparison table: what the rating was based on and the headline numbers.
function playerLine(p, inXI) {
  const f = p.form, s = p.stats;
  const basis = recentBat(p) || recentBowl(p) ? 'form' : s && (s.runs != null || s.wkts != null) ? 'career' : 'estimate';
  const line = {
    name: p.name, role: p.role, impact: !inXI, basis,
    bat: Math.round(batRating(p)), bowl: Math.round(bowlRating(p)), ar: Math.round(arRating(p))
  };
  if (basis === 'form') {
    Object.assign(line, {
      span: f.from === f.to ? `${f.to}` : `${f.from}–${String(f.to).slice(2)}`, seasons: f.n, m: f.m, runs: f.runs,
      sr: f.balls ? +((f.runs / f.balls) * 100).toFixed(1) : null, avg: f.outs ? +(f.runs / f.outs).toFixed(1) : null,
      // bowling numbers only for players who bowled at least four overs
      w: f.bb >= 24 ? f.w : null, econ: f.bb >= 24 ? +((f.rc / f.bb) * 6).toFixed(2) : null
    });
  } else if (basis === 'career') {
    Object.assign(line, { span: 'career', m: s.m, runs: s.runs ?? null, sr: s.sr ?? null, avg: null, w: s.wkts ?? null, econ: s.econ ?? null });
  }
  return line;
}

function cricketTeam(team) {
  const byId = new Map(team.squad.map(p => [p.id, p]));
  const xi = team.xi.xi.map(id => byId.get(id)).filter(Boolean);
  const impact = byId.get(team.xi.impact);
  const all = impact ? [...xi, impact] : xi;
  const bat = xi.map(batRating);
  const bowlers = all.filter(p => bowlSkill(p) >= BOWLER).map(p => ({ p, r: bowlRating(p) })).sort((a, b) => b.r - a.r);
  const batters = all.filter(p => batSkill(p) >= BATTER);
  const allrounders = all.map(arRating).filter(r => r > 0).sort((a, b) => b - a);
  const types = bowlers.map(b => bowlTypeOf(b.p));
  const pace = types.filter(t => t === 'pace').length, spin = types.filter(t => t === 'spin').length;
  // matches over the last five seasons (career matches when a player has no recent IPL data)
  const matches = xi.reduce((s, p) => s + (p.form?.m || p.stats?.m || 0), 0);

  const issues = [];
  let balance = 100;
  if (xi.length < 11) { balance -= 8 * (11 - xi.length); issues.push(`Only ${xi.length} players in the XI`); }
  if (!xi.some(p => p.role === 'WK')) { balance -= 25; issues.push('No wicket-keeper'); }
  if (bowlers.length < 5) { balance -= 15 * (5 - bowlers.length); issues.push(`Only ${bowlers.length} bowling option${bowlers.length === 1 ? '' : 's'}`); }
  if (batters.length < 6) { balance -= 10 * (6 - batters.length); issues.push(`Only ${batters.length} recognised batter${batters.length === 1 ? '' : 's'}`); }
  if (bowlers.length && !pace) { balance -= 12; issues.push('No pace bowling'); }
  if (bowlers.length && !spin) { balance -= 12; issues.push('No spinner'); }
  if (!impact) { balance -= 5; issues.push('No Impact Player'); }

  // hi / lo: the score that marks an aspect a strength / weakness, set to where the player ratings actually fall
  const aspects = [
    { key: 'top', label: 'Top order (1–3)', score: avgOf(bat.slice(0, 3), 3), hi: 80, lo: 65 },
    { key: 'middle', label: 'Middle & finishing (4–7)', score: avgOf(bat.slice(3, 7), 4), hi: 75, lo: 60 },
    { key: 'bowling', label: 'Bowling attack', score: avgOf(bowlers.map(b => b.r), 5), hi: 72, lo: 58 },
    // half the best two all-rounders, half the number of batting and bowling options
    { key: 'depth', label: 'All-round depth', hi: 75, lo: 50,
      score: 0.5 * avgOf(allrounders, 2) + 50 * (0.5 * scale(bowlers.length, 4, 7) + 0.5 * scale(batters.length, 5, 8)) },
    { key: 'experience', label: 'Recent IPL experience', score: 100 * scale(matches, 150, 600) },
    { key: 'balance', label: 'Team balance', score: Math.max(0, balance) }
  ];
  const weights = { top: 0.20, middle: 0.18, bowling: 0.27, depth: 0.10, experience: 0.08, balance: 0.17 };
  const key = all.map(p => ({ p, r: Math.max(batRating(p), bowlRating(p), arRating(p)) })).sort((a, b) => b.r - a.r).slice(0, 3).map(x => x.p.name);
  const summary = `${bowlers.length} bowling options (${pace} pace, ${spin} spin) · ${batters.length} batters · ${matches} IPL matches in the last 5 seasons`;
  const result = finish(team, aspects, weights, issues, key, summary);
  result.players = all.map(p => playerLine(p, p !== impact));
  return result;
}

// ---------- football ----------
const fbRating = p => 100 * scale(p.rating ?? 70, 65, 92);

function footballTeam(team) {
  const byId = new Map(team.squad.map(p => [p.id, p]));
  const xi = team.xi.xi.map(id => byId.get(id)).filter(Boolean);
  const by = role => xi.filter(p => p.role === role).map(fbRating).sort((a, b) => b - a);
  const gk = by('GK'), def = by('DEF'), mid = by('MID'), fwd = by('FWD');
  const defenders = xi.filter(p => p.role === 'DEF');
  const pos = new Set(defenders.map(p => p.position));

  const issues = [];
  let balance = 100;
  if (xi.length < 11) { balance -= 8 * (11 - xi.length); issues.push(`Only ${xi.length} players in the XI`); }
  if (!gk.length) { balance -= 30; issues.push('No goalkeeper'); } else if (gk.length > 1) { balance -= 15 * (gk.length - 1); issues.push(`${gk.length} goalkeepers in the XI`); }
  if (def.length < 3 || def.length > 5) { balance -= 15 * (def.length < 3 ? 3 - def.length : def.length - 5); issues.push(`${def.length} defenders`); }
  if (mid.length < 2 || mid.length > 5) { balance -= 12 * (mid.length < 2 ? 2 - mid.length : mid.length - 5); issues.push(`${mid.length} midfielders`); }
  if (fwd.length < 1 || fwd.length > 3) { balance -= 12 * (fwd.length < 1 ? 1 : fwd.length - 3); issues.push(`${fwd.length} forwards`); }
  if (defenders.length && !pos.has('CB') && !pos.has('DEF')) { balance -= 10; issues.push('No centre-back'); }
  if (defenders.length >= 3 && !pos.has('LB') && !pos.has('RB') && defenders.filter(p => p.position === 'DEF').length < 2) { balance -= 8; issues.push('No full-backs'); }

  const aspects = [
    { key: 'gk', label: 'Goalkeeper', score: gk[0] || 0 },
    { key: 'def', label: 'Defence', score: avgOf(def, 4) },
    { key: 'mid', label: 'Midfield', score: avgOf(mid, 3) },
    { key: 'att', label: 'Attack', score: avgOf(fwd, 3) },
    { key: 'quality', label: 'Overall quality', score: avgOf(xi.map(fbRating), 11) },
    { key: 'balance', label: 'Team balance', score: Math.max(0, balance) }
  ];
  const weights = { gk: 0.12, def: 0.20, mid: 0.20, att: 0.22, quality: 0.11, balance: 0.15 };
  const key = xi.slice().sort((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 3).map(p => p.name);
  const avg = xi.length ? (xi.reduce((s, p) => s + (p.rating || 0), 0) / xi.length).toFixed(1) : '–';
  const summary = `Formation ${def.length}-${mid.length}-${fwd.length} · average rating ${avg}`;
  return finish(team, aspects, weights, issues, key, summary);
}

function finish(team, aspects, weights, issues, key, summary) {
  const exact = aspects.reduce((s, a) => s + a.score * weights[a.key], 0); // unrounded, to break ties
  aspects.forEach(a => {
    const hi = a.hi ?? 70, lo = a.lo ?? 45;
    a.score = Math.round(a.score);
    a.level = a.score >= hi ? 'good' : a.score >= lo ? 'mid' : 'low'; // colour of the bar on the rankings page
    delete a.hi; delete a.lo;
  });
  return {
    teamId: team.id, overall: Math.round(exact), exact, aspects, issues, key, summary,
    strengths: aspects.filter(a => a.key !== 'balance' && a.level === 'good').map(a => a.label),
    weaknesses: aspects.filter(a => a.key !== 'balance' && a.level === 'low').map(a => a.label)
  };
}

// teams: [{ id, squad, xi: { xi, impact } }] for the owned teams. Returns them ranked, best first.
function rankTeams(sport, teams) {
  const rate = sport === 'football' ? footballTeam : cricketTeam;
  const rows = teams.map(rate);
  rows.sort((a, b) => b.exact - a.exact);
  rows.forEach((r, i) => { r.rank = i + 1; delete r.exact; });
  return rows;
}

module.exports = { rankTeams, batRating, bowlRating, arRating };
