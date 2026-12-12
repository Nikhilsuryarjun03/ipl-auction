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

## Auction hall
The auction is laid out like the real IPL auction. A lighting rig hangs over the stage; the auctioneer stands at a podium
beside a big LED wall showing the player, with an angled side screen for the current bid, the clock and the last few bids.
The franchise tables sit in two rows on the floor, seen from behind like the TV wide shot: team-coloured tables with a
logo standee and laptops, three people seated in team colours, and a paddle that goes up when the team bids. A
purse-remaining board (money, squad and overseas slots, RTM cards) runs under the floor, and the Raise paddle button
(or Space) stays at the bottom of the screen.

The auctioneer runs the room the way a real one does, calling teams by city: introduces each player ("Player number 12:
…, Indian batter. Base price ₹2 cr."), takes each bid ("New bidder! Delhi, ₹2.4 cr. ₹2.6 cr?"), turns to the team that was
just outbid or to a player's old team ("Against you, Mumbai. ₹2.8 cr?"), and the table being asked gets a spotlight. Then
"Going once… going twice… fair warning", the hammer comes down and the LED wall shows SOLD with the buying team. Right to
Match decisions are called out too. Everyone in the room sees the same line at the same moment, because each line comes
from the shared state and clock (`auctioneerLine()` in `public/app.js`). The auctioneer also speaks the lines using the
browser's built-in speech, amounts in crore and lakh (Indian English voice for cricket where available); mute him with
the microphone button in the top bar. **Classic view** switches back to the two-card layout; each browser remembers its choice.

The hall plays the broadcast moments of a real auction: each player is revealed on the LED wall with a gold wipe, then
the photo, name, tags and stats come in one after another. Each paddle cuts to a live close-up of that team's table while
the bid ticks up on the side screen. The hammer brings a white flash, SOLD slams onto the wall with the team logo spinning
in and the price counting up, the hall shakes, the camera cuts to the buyers celebrating, and the buyer's purse counts down
on the purse board. The highest sale so far is called out as the most expensive buy. Unsold players get a red UNSOLD stamp,
and Right to Match flips up as a card in the old team's colours.

## 3D arena
Where the browser supports WebGL, the auction opens in a real-time 3D hall built with Three.js (`public/arena/`, loaded
only when it is first shown, behind an "Entering IPL Auction Arena" screen with **Classic mode** and **2D hall** escape
buttons). The view switch in the top bar moves between **3D arena**, **2D hall** and **Classic**; each browser
remembers its choice. If WebGL is missing or the 3D code fails to start, the game falls back to the 2D hall by itself.

What is in the hall:

- **Room:** a stage with a 10 m LED wall, two angled side screens and a lighting truss.
- **On stage:** the auctioneer at a wooden lectern with a microphone, a gavel and a sound block, plus an officials' table.
- **Franchise tables:** set on two arcs facing the stage. Each has team-coloured panels, a nameboard with the owner's name, laptops, bottles and chairs.
- **Crew:** floor staff with headsets, three tripod broadcast cameras and a moving camera jib.

The LED wall and side screens are live canvases. The LED wall shows:

- the player card, revealed with a wipe;
- the current bid, leader and clock;
- SOLD, UNSOLD and the Right to Match decision.

The side screens show every team's purse, squad and overseas slots, plus the bidding ladder.

**How the arena follows the auction.** It only reads the server state; it never sends anything. So a paddle goes up only
after the server has accepted that bid, and the gavel falls only after the server has already decided the sale.

- **Bids:** the leading team's main bidder raises the paddle. The previous leader reacts, and the auctioneer turns, looks
  at and points to the table. Rapid bids just redirect the arm and the camera.
- **New player:** the auctioneer gestures to the LED wall.
- **Calls:** when she asks a team for a bid she points at it. On "going once" she raises the gavel.
- **Sale:** she winds up and strikes the block. The hammer sound plays on the contact frame, the LED wall flips to SOLD,
  the winning table claps and nods, and the other bidders slump.
- **Reconnects and late joins:** the first update after joining snaps to the current state instead of replaying old events.

The auctioneer's mouth follows the browser voice: speech word boundaries open it, and the end of speech closes it. With
the voice muted it moves for the length of the line.

**Cameras** (top bar, or press C):

- **Broadcast:** an automatic director. It cuts to the paddle or table on each bid, the gavel close-up and then the
  winners on a sale, the LED wall on each new player, and the asked table when the auctioneer calls. Between events it
  covers the room with wide, auctioneer, over-the-shoulder, stage and table shots.
- **Owner:** first person from your franchise's bidding seat. Your own paddle comes up in front of you.
- **Free:** orbit, zoom and pan inside the hall's bounds.

**Settings** (in the 3D HUD):

- **Graphics:** Auto, Ultra, High, Medium or Low. Ultra adds real-time shadows and bloom; every tier has baked contact shadows.
- **Frame rate counter**, with measured numbers.
- **Sound mix:** master, auctioneer, hall ambience and effects. The mix also applies to the 2D views.

Resolution adapts when frames get heavy. Hall sound (room tone, crowd murmur, applause, paddle whooshes) is synthesised
with Web Audio and placed in 3D around the camera; there are no audio files. Reduced-motion settings turn camera moves
into cuts and skip the screen animations.

**Measured performance** on an Intel Iris Xe laptop GPU (Chrome, 1366×768, full hall of 10 tables, auction paused, wide
shot): Low, Medium and High run at about 100–110 fps, and Ultra at about 45 fps. Live bidding with the broadcast camera
ran at 180+ fps on mostly closer shots. Loading took about 2.3 s.

These numbers vary. In one of two runs on the same build, every tier ran at 3–8 fps for its first 25 seconds before
recovering. Your own numbers will differ: turn on the frame rate counter in Settings to see them.

Debugging: add `?arenadebug` to the URL to get `window.__arena` (renderer, scene, director) in the console.

### Assets and limitations
- **Characters:** the people are stylised characters built in code (`public/arena/human.js`), with a real bone skeleton
  (`THREE.SkinnedMesh`). Their animation is procedural: blended key poses, look-at, blinking, breathing and gestures.
  They are not photorealistic, and there are no motion-captured clips.
- **To get photoreal people you need licensed rigged models** (for example glTF/GLB characters with a humanoid
  skeleton, plus licensed idle, talk, point, clap and gavel-strike clips). Load them with `GLTFLoader`, map their bones
  to the names in `human.js` (`hips`, `spine`, `chest`, `neck`, `head`, `shoulderL/R`, `elbowL/R`, `handL/R`, …), and
  keep the `Human` methods (`setBase`, `gesture`, `lookAt`, `say`, `attach`) so the rest of the arena works unchanged.
  None are bundled, because no licensed models were available.
- **Lip sync:** it uses word boundaries from the browser's speech engine, not visemes. Some browsers and voices send no
  boundary events, and then the mouth moves for the length of the line instead.
- **The auctioneer** is an original character; she does not portray any real person. Her voice is the browser's own
  text-to-speech.
- **Logos** are read from Wikimedia (as in the rest of the game); if one can't be loaded, the team code is shown on its colours.
- **Ultra** (shadows and bloom) is meant for discrete GPUs; on integrated graphics, High looks almost the same and runs
  about twice as fast.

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
