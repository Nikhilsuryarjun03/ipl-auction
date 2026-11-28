"""Build each player's IPL stats, season by season over their whole IPL career, from Cricsheet ball-by-ball data.

Usage: python -I build_form.py <match_json_dir> <people.csv> <names.csv> <catalog.txt> <out.json> [teams.json]
catalog.txt lines are "Name|ROLE" for every cricketer in the game. Output maps each matched game name to
every IPL season they played (most recent first). teams.json, if given, maps each matched name to the current IPL
franchise they played most matches for (ties go to the more recent), used as the "previous team" for Right to Match
in the legends auctions."""
import csv, glob, json, os, re, sys, unicodedata
from difflib import SequenceMatcher
from collections import defaultdict

match_dir, people_csv, names_csv, catalog_txt, out_json = sys.argv[1:6]
teams_json = sys.argv[6] if len(sys.argv) > 6 else None

# Cricsheet team names of today's ten franchises (older names included); defunct teams are left out.
FRANCHISE = {'Chennai Super Kings': 'CSK', 'Mumbai Indians': 'MI', 'Royal Challengers Bangalore': 'RCB',
             'Royal Challengers Bengaluru': 'RCB', 'Kolkata Knight Riders': 'KKR', 'Sunrisers Hyderabad': 'SRH',
             'Delhi Daredevils': 'DC', 'Delhi Capitals': 'DC', 'Rajasthan Royals': 'RR', 'Kings XI Punjab': 'PBKS',
             'Punjab Kings': 'PBKS', 'Gujarat Titans': 'GT', 'Lucknow Super Giants': 'LSG'}

NOT_BOWLER_WICKET = {'run out', 'retired hurt', 'retired out', 'obstructing the field', 'retired not out'}


def blank():
    return dict(m=0, inns=0, runs=0, balls=0, outs=0, f=0, s=0, bb=0, rc=0, w=0)


stats = defaultdict(lambda: defaultdict(blank))  # identifier -> year -> totals
team_games = defaultdict(lambda: defaultdict(lambda: [0, 0]))  # identifier -> franchise -> [matches, last year]
for path in glob.glob(os.path.join(match_dir, '*.json')):
    with open(path, encoding='utf-8') as fh:
        d = json.load(fh)
    info = d['info']
    year = int(info['dates'][0][:4])
    reg = info.get('registry', {}).get('people', {})
    pid = lambda n: reg.get(n, 'name:' + n)
    for team_name, team_players in info.get('players', {}).items():
        for n in team_players:
            stats[pid(n)][year]['m'] += 1
            if team_name in FRANCHISE:
                g = team_games[pid(n)][FRANCHISE[team_name]]
                g[0] += 1; g[1] = max(g[1], year)
    for inn_no, inn in enumerate(d.get('innings', [])):
        batted = set()
        for over in inn.get('overs', []):
            for b in over.get('deliveries', []):
                ex = b.get('extras', {})
                bat, bowl, ns = pid(b['batter']), pid(b['bowler']), pid(b['non_striker'])
                batted.update((bat, ns))
                r = b['runs']['batter']
                sb = stats[bat][year]
                sb['runs'] += r
                if 'wides' not in ex:
                    sb['balls'] += 1
                if not b['runs'].get('non_boundary'):
                    if r == 4: sb['f'] += 1
                    if r == 6: sb['s'] += 1
                bo = stats[bowl][year]
                if 'wides' not in ex and 'noballs' not in ex:
                    bo['bb'] += 1
                bo['rc'] += r + ex.get('wides', 0) + ex.get('noballs', 0)
                for wk in b.get('wickets', []):
                    if wk['kind'] not in ('retired hurt', 'retired not out'):
                        stats[pid(wk['player_out'])][year]['outs'] += 1
                    if wk['kind'] not in NOT_BOWLER_WICKET:
                        bo['w'] += 1
        for p in batted:
            stats[p][year]['inns'] += 1


def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z ]+', '', s.replace('.', ' ').replace('-', ' ')).split()


# every known name for each IPL player (full names from names.csv, short names from people.csv)
variants = defaultdict(set)
with open(people_csv, encoding='utf-8') as fh:
    for row in csv.DictReader(fh):
        if row['identifier'] in stats:
            variants[row['identifier']].update([row['name'], row['unique_name']])
with open(names_csv, encoding='utf-8') as fh:
    for row in csv.DictReader(fh):
        if row['identifier'] in stats:
            variants[row['identifier']].add(row['name'])
by_name = defaultdict(set)
for ident, names in variants.items():
    for n in names:
        by_name[' '.join(norm(n))].add(ident)
last_year = {i: max(y for y in stats[i]) for i in variants}


totals = {i: (sum(x['runs'] for x in stats[i].values()), sum(x['w'] for x in stats[i].values())) for i in variants}
ROLE = {'name': None}
NAME = {'name': None}  # the game name being matched


def pick(ids):
    # several people share a name: the one whose record fits the role (a bowler with wickets, a batter with runs),
    # then the one who played IPL most recently
    if not ids:
        return None
    role = ROLE['name']
    def fit(i):
        runs, wkts = totals[i]
        return {'BOWL': wkts * 25, 'BAT': runs, 'WK': runs}.get(role, runs + wkts * 25)
    return max(ids, key=lambda i: (fit(i) > 0, fit(i) if len(ids) > 1 and role else 0, last_year[i]))


RECENT = max(y for i in stats for y in stats[i]) - 3  # "still playing" means an IPL season in the last few years


# Players listed under a different name in Cricsheet.
ALIASES = {'Mayank Agarawal': 'Mayank Agarwal', 'Yudhvir Charak': 'Yudhvir Singh', 'Smaran Ravichandaran': 'R Smaran',
           'Sarfaraz Khan': 'SN Khan', 'Lhuan-Dre Pretorious': 'Lhuan-dre Pretorius', 'M Muralidaran': 'M Muralitharan',
           'PW Hasaranga': 'PWH de Silva', 'Srikar Bharat': 'KS Bharat', 'Kamindu Mendis': 'PHKD Mendis',
           'Jamie Overton': 'J Overton', 'Laxmiratan Shukla': 'LR Shukla'}
# Players with no IPL games whose names would still loosely match someone who has played.
NO_IPL = {'Vijay Kumar', 'Sabir Khan', 'Hemang Patel', 'Adarsh Singh'}


def spelled_out(name, surname):
    # the spelled-out names in a name other than the surname, skipping initials ("PVSN", "GHS", "J"):
    # "Ruturaj Dashrat Gaikwad" -> ruturaj, dashrat; "Suchith J" -> suchith
    tokens = [t for t in re.split(r'[\s.\-]+', ALIASES.get(name, name)) if t]
    words = [' '.join(norm(t)) for t in tokens if len(t) > 2 and not (t.isupper() and len(t) <= 4)]
    return [x for x in words if x and x != surname]


def same_person(w, ident):
    # A loose match also needs a spelled-out name in common, allowing spelling variants and short forms
    # (Saurav/Sourav, Mohammad/Mohammed, Dan/Daniel), so "Nahid Rana" doesn't become "N Rana" (Nitish Rana).
    mine = spelled_out(NAME['name'], w[-1])
    theirs = {g for n in variants[ident] for g in spelled_out(n, w[-1])}
    if not mine or not theirs:
        return True  # nothing spelled out on one side to compare
    alike = lambda a, b: a.startswith(b) or b.startswith(a) or SequenceMatcher(None, a, b).ratio() >= 0.7
    return any(alike(a, b) for a in mine for b in theirs)


def match(name, current):
    if name in NO_IPL:
        return None, None
    w = norm(ALIASES.get(name, name))
    ident = pick(by_name.get(' '.join(w), set()))
    if ident:
        return ident, 'exact'
    keys = [(k.split(), ids) for k, ids in by_name.items() if k]
    # same words in another order ("Vyshak Vijaykumar" / "Vijaykumar Vyshak")
    hits = {i for kw, ids in keys if sorted(kw) == sorted(w) for i in ids}
    if hits:
        return pick(hits), 'reordered'
    # one name contains the other ("Sai Sudharsan" / "B Sai Sudharsan", "Mohd Arshad Khan" / "Arshad Khan")
    if len(w) >= 2:
        hits = {i for kw, ids in keys if len(kw) >= 2 and kw[-1] == w[-1] and (set(w) <= set(kw) or set(kw) <= set(w)) for i in ids}
        hits = {i for i in hits if same_person(w, i)}
        if hits:
            return pick(hits), 'contains'
    # same surname and first initial ("Jitesh Sharma" / "JM Sharma"); current players prefer someone still playing
    hits = {i for kw, ids in keys if kw[-1] == w[-1] and kw[0][0] == w[0][0] for i in ids}
    hits = {i for i in hits if same_person(w, i)}
    if current and len(hits) > 1:
        hits = {i for i in hits if last_year[i] >= RECENT}
    if len(hits) == 1:
        return hits.pop(), 'initial'
    return None, None


out, teams_out, unmatched, how = {}, {}, [], defaultdict(int)
with open(catalog_txt, encoding='utf-8') as fh:
    for line in fh:
        parts = line.strip().split('|')
        name, current = parts[0], len(parts) > 2 and parts[2] == 'current'
        if not name or name in out:
            continue
        ROLE['name'] = parts[1] if len(parts) > 1 else None
        NAME['name'] = name
        ident, kind = match(name, current)
        if not ident:
            unmatched.append(name)
            continue
        how[kind] += 1
        played = sorted((y for y, s in stats[ident].items() if s['m']), reverse=True)
        out[name] = [dict(y=y, **stats[ident][y]) for y in played]
        if team_games[ident]:
            teams_out[name] = max(team_games[ident].items(), key=lambda kv: (kv[1][0], kv[1][1]))[0]
with open(out_json, 'w', encoding='utf-8') as fh:
    json.dump(out, fh, separators=(',', ':'), ensure_ascii=False)
if teams_json:
    with open(teams_json, 'w', encoding='utf-8') as fh:
        json.dump(teams_out, fh, separators=(',', ':'), ensure_ascii=False, sort_keys=True)
    print(f'teams for {len(teams_out)} players')
seasons = sorted({y for i in stats for y in stats[i]})
print(f'seasons {seasons[0]}-{seasons[-1]}; matched {len(out)} ({dict(how)}); unmatched {len(unmatched)}')
print('unmatched sample:', unmatched[:40])
