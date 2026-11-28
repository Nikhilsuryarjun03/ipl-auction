# Auction Room — multiplayer IPL and football auction game

A real-time auction game: create a room, share the code, each friend claims a franchise,
and everyone bids on players against a countdown that resets on every bid.

## Run it
```bash
npm install
npm start          # http://localhost:3000
```
Open it in two browser windows (or on two phones on the same Wi-Fi via your computer's IP) to test multiplayer.

## How it works
- `server.js` — Express + Socket.IO. Holds every room in memory and is the single source of truth:
  it runs the clock, validates bids (purse, squad size, overseas cap) and broadcasts state to the room.
- `data.js` — teams, shared rules and the auction modes (purse, squad size, overseas cap and player pool for each).
- `data/*.csv` — the player lists for each mode (PlayAuction exports): mega auction, IPL legends, legends upgraded,
  and the IPL 2026 mock auction pool plus each team's real retentions. Edit or replace a CSV to change a list.
- `clubs.js` — the 50 football clubs (grouped by country) with colours and crests.
- `players.js` — reads those CSVs and turns set codes (e.g. `BA1`, `UFA2`, `OSB-1`) into readable set names.
- `photos.json` — player name → source photo (from Wikipedia). Each photo is downloaded once, cropped and shrunk to
  `public/players/<name-slug>.jpg`, and the game serves that local copy. Players without one show their initials.
  To use your own picture, save it as `public/players/<name-slug>.jpg` (e.g. `virat-kohli.jpg`) and add the name to photos.json.
- `rank.js` — ranks the teams after the auction from their announced XIs (see below).
- `public/` — the browser client (plain HTML/CSS/JS, no build step).

The host picks Cricket or Football when creating a room, then an auction mode in the lobby:

| Mode | Pool | Purse | Squad |
|---|---|---|---|
| Mega Auction | 523 players (`playauction_mega_auction.csv`) | ₹120 cr | up to 25 |
| Legends Upgraded | 301 legends and current stars, with IPL stats | ₹120 cr | up to 25 |
| IPL Legends Auction | 184 all-time IPL greats, with IPL stats | ₹120 cr | up to 25 |
| IPL 2026 Mock Auction | 350-player pool; teams start with their real 2026 retentions | each team's real purse left | up to 25 (retained players count) |
| Football Auction | 361 European players with position and rating (`playauction_football_auction.csv`); 50 clubs | €1000M | up to 25 |

Features: cricket and football, room codes and invite links, five auction modes, Right to Match (RTM) using each
player's previous team from the latest season data, or in the two legends auctions the franchise they played most IPL
matches for (`data/ipl_teams.json`). RTM is on by default in the Mega and legends auctions (6 cards per team) and off in the
Mock auction; the host can change the cards for every team or edit each team's cards. Also: players returning to the
auction when someone leaves mid-auction, IPL-style sets (Marquee first, the other sets in a random order the whole room
shares, and the host can bring any set up next), team claiming, host controls (pause, close lot, end with a confirmation,
bid timer, remove a team), an unsold-players second round, an auction board
(upcoming, sold, unsold, leaderboard), team squads by role, an activity feed with chat, Playing XI with
Impact Player, countdown sounds, reconnect after a refresh and spacebar to bid.

## Deploy
Any Node host that supports WebSockets works (Render, Railway, Fly.io, a VPS).
Set the start command to `npm start`; the app reads `PORT` from the environment.
Rooms live in memory, so they reset when the server restarts. Add Redis or a database if you need persistence.

## Team rankings
After the auction, once every team has announced a full XI, the host clicks **Rank teams**. Each XI is scored 0–100 on:

- **Cricket:** top order (1–3), middle and finishing (4–7), bowling attack (best 5 bowling options), all-round depth,
  IPL experience (matches) and team balance (wicket-keeper, 5+ bowling options, 6+ batters, pace and spin, Impact Player).
  Each player is rated out of 100 (no one can reach 100) on their **whole IPL career**, built from Cricsheet's free
  ball-by-ball data (cricsheet.org) into `data/ipl_career.json`:
  - batting = 100 / (1 + 1200 / (average × strike rate))
  - bowling = 100 / (1 + 0.35 × economy × bowling strike rate / (100 + wickets))
  - all-rounder = 100 / (1 + 4 × economy × bowling strike rate / (batting average × batting strike rate))

  A full rating needs a minimum IPL record (ball-by-ball career or player-list career, whichever is higher): 1000 runs for
  batting, 80 wickets for bowling, and 500 runs plus 40 wickets for an all-rounder rating. Below that, batting and
  bowling ratings are scaled down in proportion (500 runs = half the batting rating), and there is no all-rounder rating.

  Players with fewer than 100 balls faced / 120 balls bowled in the ball-by-ball data use their career stats from the player
  lists, or an estimate from their base price. The rankings page compares every aspect side by side, lists the best
  batters, bowlers and all-rounders across all XIs, and shows each player's numbers.
- **Football:** goalkeeper, defence, midfield, attack, overall quality (ratings) and balance (one keeper, a sensible formation,
  centre-backs and full-backs).

The weighted total gives the ranking; the page compares every aspect side by side and lists each team's strengths, weaknesses
and balance issues. If an XI changes afterwards, the host can rank again.

To refresh the season data after a new IPL season: download `ipl_json.zip`, `people.csv` and `names.csv` from
cricsheet.org, unzip the matches into a folder, list the game's cricketers as `Name|ROLE|current` lines in a text file,
and run `python tools/build_form.py <matches folder> people.csv names.csv <players.txt> data/ipl_career.json data/ipl_teams.json`.

## Host controls
The host can remove a player from the room (Remove, next to their name). During the auction their team is freed and
the players they bought go back into the auction; after the auction their results stay but they can't rejoin.

The host can also remove a team and keep its owner in the room (open the team in the Teams panel, or use the button on the
Squads page). During the auction the team's bought players go back into the auction, its purse is refunded and the owner
can pick a free team. After the auction the team keeps its squad but is left out of the rankings and trades.

## Trades
After the auction, owners can trade on the **Trades** tab: pick a team, choose players to give and get, and add cash
either way. The other owner accepts or rejects; the sender can withdraw. A trade is checked again when accepted (both
teams still have the players, the payer can afford the cash, squad size and overseas limits hold). Traded players keep
their auction price, show "From <team>", and leave both XIs. The host can open or close the trade window.
