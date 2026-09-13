# Weekly Football — Team Sheet

A shared, live-updating team sheet for a weekly kickabout. Everyone opens the same
link, types the access code from the group chat, and drags players around one pitch
together — like a Miro board, but for a football lineup.

![lineup](docs/example.png)

## Running it

```bash
npm install
npm start
```

The console prints the URL and the access code:

```
  Local:       http://localhost:3000
  Access code: XXXX-XXXX
  Capacity:    16 people at once
  Board saved: file (…/data/state.json)
```

Share the URL and that code in the group. Both the code and the session secret are
generated on first run and kept in `data/config.json`, which is gitignored — they are
credentials, so keep them out of the repo and out of screenshots. Override either with
the `ACCESS_CODE` / `SESSION_SECRET` environment variables when deploying.

## What it does

**The title follows the date.** Pick a Thursday in the date box and the match is called
*Thursday Football*. It is derived rather than typed, so it cannot drift from the date
and everyone sees the same thing; a title sent by a client is ignored.

**Live collaboration.** Every change — adding a player, dragging someone into a
position, renaming a team, switching formation — reaches everyone else instantly over
a websocket. You see other people's cursors on the pitch, coloured avatars for who's
currently editing, and a ring around any player card someone else is dragging. Up to
**16 people** can edit at once; the 17th is politely turned away. Extra tabs from the
same person don't use up a slot.

**One pitch, both sides.** The board is a single pitch with the two teams facing each
other, the way a team sheet is read — the same picture the shared image produces. Drop a
player in the **top half** and they join that side, the **bottom half** for the other;
the half you are over lights up while you drag.

The pitch sizes itself to its contents rather than to a fixed shape: markers shrink to
the space the formation leaves between two players in a row, and the pitch grows tall
enough that even the closest pair of rows — a keeper and their defence — clears a name
plate. That holds on a phone and on a desktop, and it is re-measured when the window
changes.

**The position places the player.** Every player is added with the position they
actually play, and that is what puts them on the pitch — nobody is positioned by hand.
Positions the formation wants but nobody covers show as dashed circles.

**Two players competing for one slot collide, visibly.** This is what the app is for.
When more players want a role than the side can field, they are drawn **stacked on top
of each other** — overlapping shirts inside a pulsing amber ring, a ⚠ badge with the
count, both names on amber plates and a `clash` tag underneath. The same picture appears
in the exported image, so it survives into the group chat.

Crucially the check runs on the **role, not the position code**. A `LB` and an `LD` are
the same job under two names and are flagged; so are a `CAM` and a `CDM` competing for a
single central slot. Matching on the code alone let those sit on one team unnoticed,
which was the whole thing this is meant to catch.

The warning names the fix:

> ⚠️ **Red** has 2 left-sided defenders (LB and LD) competing for one spot — Sid and
> Tanmay. **Black** has no left-sided defender at all. *Move one to Black.*

It only suggests the move when the move actually helps. If the other side already has
its share, shifting one across just relocates the clash, so it says so and points at a
position nobody is covering instead.

**Positions, not prices.** Each card shows the player's name and, underneath, the
position they play — `GK`, `LD`, `CM`, `RF`.

**Even-distribution warnings.** The Balance panel calls out anything that makes the
sides lopsided:

- **two players competing for one slot** — the headline check, drawn on the pitch as
  described above. Matched by **role, not by the position code**, so a `LB` and an `LD`
  are recognised as the same job and flagged; a `CAM` and a `CDM` compete for a single
  central slot. Measured against the formation, so two centre backs in a two-man defence
  is fine while a third collides.
- **one side hoarding a role** — *"3 of the 4 central midfielders are on Red; Black has
  1."* A side can field two centre backs perfectly well; the problem is the other side
  having none. Capacity and fair distribution are different questions.
- **a position nobody is covering** — *"Red has nobody at Left Defender, Right Defender."*
- **no goalkeeper** — the one gap worth shouting about, shown in red
- uneven squad sizes, players still on a bench, players with no team yet

Each pitch also carries a one-line verdict: **✓ Formation balanced**, or
**⚠ 2 position issues**.

**No duplicate players.** Names are compared case- and whitespace-insensitively, so
`Watkins`, `watkins` and `  Watkins ` are the same person. The server enforces this,
not just the browser.

**Locking.** The organiser can freeze the board before kick-off — everyone can still
look, nobody else can change anything. Enforced on the server, not by hiding buttons.

**Recent changes.** A feed of who did what: *"Somya put Nathan in Black"*, *"Tanmay
swapped Sid and Naval"*. The last 120 changes, kept with the board.

**Formations.** Both teams always field the same number. Changing one side's formation
to a different size moves the other to match, because comparing an 11-a-side team with
an 8-a-side one makes every balance verdict meaningless. The default is **8-a-side 2-3-2** — one keeper, two defenders, three
midfielders, two forwards:

```
        LF          RF

  LM         CM         RM

       LD          RD

            GK
```

Also included: 5, 6, 7, 9 and 11-a-side presets, plus 8-a-side 3-2-2 and 3-3-1, set per
team. Every team attacks up the screen, so its keeper sits at the bottom. Changing
formation keeps everyone exactly where they're standing and just re-reads their
positions against the new anchors; a formation too small for the players already on the
pitch is refused rather than silently dropping people.

**Moving players.** Dragging chooses a *side*, never a spot — drop a player on a pitch
and they join that team at their own position. On a phone, tap a player then tap the
side. Right-click (or long-press) anyone for a menu: move to the other team, bench,
back to the squad list, remove, or **change the position they play**, which moves them
on the pitch immediately. Dragging is never the only way to do something.

**Swapping two players.** Drop one player **onto another** and they trade places
outright — **side, bench status and the position each plays all travel with them**.

- Across teams: drag someone from Red onto someone in Black and the two exchange
  everything, as if they had switched shirts.
- Within a team: drag one player onto another and they **switch positions** — the
  striker becomes the midfielder and vice versa.

The target lights up green with a **⇄** badge while you hover, and tapping one player
then another does the same on a phone. It also covers substitutions: drop a bench player
onto someone playing for the same side. Two players identical in side, bench status and
position have nothing to trade, so nothing happens.

Because a swap carries positions with it, it is **not** the tool for fixing a
same-position clash — trading a spare centre back for the other side's midfielder would
just move the problem. Use **Move to ‹team›** in the right-click menu for that: it
changes the side and leaves the position alone.

**Covering a slot.** A formation does not always contain the position someone plays — a
2-3-2 has wide forwards and no central striker — so a striker fills the left forward
slot. The card names the slot they are filling with their own position beside it,
`LF (ST)`, and the tooltip reads *"Striker, covering Left Forward"*. The shared team
sheet does the same: `LF  – Nathan (ST)`.

**Auto-balance** is the quickest route to even sides. It deals players out position by
position, alternating teams, so two centre backs end up one each instead of both in the
same defence, and the squads stay level in size.

**Removing players.** A delete happens immediately with an **Undo** in the corner for
six seconds — no confirmation dialog to click through, and reachable in one step from
the pitch via the right-click menu. Undo restores the player to the exact team and spot
they came from.

**Kits, and the team's name.** Click the colour square beside a team's name to pick
**red, black, white or blue**. Every shirt on that pitch changes, and so do the shirts in
the exported image. **The team is named after its kit** — pick red and it becomes Red —
so the name is shown rather than typed and can never disagree with the colour.
The initials on a shirt flip between dark and light so they stay readable — a white kit
gets dark initials and a firmer outline. The two teams can't wear the same colour; the
one already in use is greyed out in the picker.

**Musings.** A football fact sits under the balance panel, with **Another one →** for
the next. There are **184** of them, dealt from a **shuffled deck** rather than picked at
random, so nothing repeats until every one has been seen — and the deck carries on where
it left off when you reopen the app rather than restarting.

It used to pick by calendar date, which meant the same fact all day: reopening the app
always greeted you with the one you had just read. A plain random pick would have
repeated within a handful of visits, which reads as broken. The deck avoids both, and
never opens a reshuffle on the fact it just closed with.

The facts cover the laws and how they got that way, World Cup history, records, tactics,
small-sided football and the game's odder corners. They ship with the app, so there's no
API key and nothing to go down.

Adding more is a one-line job: append a string to `FACTS` in
[public/facts.js](public/facts.js). Everything downstream reads `FACTS.length`, so
nothing else needs touching. One rule if you do — every entry is meant to be *true*, and
where the usual account is traditional rather than documented the wording says so
("generally credited", "the story goes"). These get forwarded to a group chat.

**Sending it to WhatsApp.** *Share* opens a dialog with the formatted team sheet:

```
⚽ *Weekly Football*
🗓️ Sat, 15 Aug, 7:00 AM
📍 Turf Park

*Reds* — 2-3-1 (7)
GK   Watkins
LB   Aït-Nouri
...
Bench: Rodri

*Heads up*
• Blues has 2 × Right Wing (Foden, Saka) but room for 1. Move one across for an even split.

Edit the sheet: http://localhost:3000
```

**Open WhatsApp** launches WhatsApp with that message pre-filled — pick your group and
hit send. **Copy text** puts it on the clipboard. **Download image** saves a PNG built for sharing: **one portrait pitch with both sides
facing each other**, a kit-coloured VS header, numbered shirts running 1 down to the far
keeper, and a name plate under every player. It is drawn for a phone screen, where the
picture is scaled to fit and only *relative* size matters — names are the largest type on
the grass — and rendered at 3× so it survives a chat app re-encoding it.

The layout follows the squad: any formation, any number of players, and a position clash
still shows as overlapping discs with a warning.

> WhatsApp has no API that can post into a normal group chat — Meta's Cloud API only
> sends to individual numbers, and only from an approved business account with approved
> templates. The share link is the only route that actually reaches a group, so that's
> what this uses.

## The FPL dashboard, and the model that marks itself

A second tab, well away from the team sheet: general Fantasy Premier League advice for
the next two gameweeks, built from the public FPL API and belonging to nobody's squad.

What makes it worth a look is that it keeps score of itself. Two models run over the
same data — one reading recent points, one reading the underlying game metrics that
produce points (expected goals and assists, expected goals conceded, saves, defensive
contributions, each converted at FPL's own scoring rate). Before every deadline the
board writes down the XI it would pick. Once the results are final it marks that XI
against the best XI that was actually available, files the result for the season, and
re-fits the weight between the two models on what has genuinely been working.

The scorecard at the top of the tab is the honest version of the whole thing: how much
of the available maximum the advice has captured, week by week, and which model has been
earning its place. It runs on the poll that was already there — no scheduler, no worker,
no key.

The full write-up — data sources, the maths, the open connectors that are and are not
wired in, and how to backtest it over past seasons — is in
[`docs/fpl-moneyball.md`](docs/fpl-moneyball.md).

```bash
npm run backtest -- --selftest        # replays a synthetic season; needs no network
npm run backtest -- --season 2023-24  # replays a real one from the open archive
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `ACCESS_CODE` | generated | The code shared in the group. Changing it signs everyone out. |
| `SESSION_SECRET` | generated | Signs session cookies. Changing it signs everyone out. |
| `MAX_USERS` | `16` | How many people may edit at once |
| `ADMIN_CODE` | generated | The organiser code. Grants locking and resetting; keep it to yourself. **Set this explicitly on a host with an ephemeral disk**, or it is regenerated on every restart and the organiser code keeps changing. |
| `DATABASE_URL` | *(unset)* | Postgres connection string. Set it and the board is kept there instead of `data/state.json` — which is what makes free hosting viable. |
| `PGSSL_NO_VERIFY` | *(unset)* | Set to `1` only if a provider uses a private CA. |
| `FOOTBALL_API_KEY` | *(unset)* | A [football-data.org](https://www.football-data.org/) token. Without one the live-scores card stays off; everything else is unaffected. |

```bash
PORT=8080 ACCESS_CODE=SUNDAY-BALL npm start
```

## The two cards in the Balance column

Alongside the lineup, the Balance column carries what is going on in the wider
game. Both are polled **once on the server** and pushed to everyone over the
socket they are already on — sixteen tabs each asking for themselves would spend
a free tier's daily allowance in a morning.

**Premier League scores** — today's fixtures, refreshed every minute, in-play
matches first. Needs `FOOTBALL_API_KEY`. The free tier allows ten calls a
minute, so one a minute leaves plenty of head room.

**Transfer buzz** — headlines from the Guardian's transfer feed, BBC Sport and
Sky Sports, refreshed every ten minutes and ranked by how many of them are
running the same name. A story every source has picked up is highlighted. Only
the headline, the outlet and a link are kept: the writing belongs to whoever
wrote it, and every headline links back to them.

Neither can touch the team sheet. They hold no shared state, write nothing, and
never throw — if a source is down or rate-limited, its card is simply not there
and the board carries on. Polling stops entirely when nobody is connected.

## Keeping browsers up to date

The page and its scripts are one ES module graph, so a browser must never pair an
old `app.js` with a new `formations.js` — that throws while drawing and leaves an
empty board. The server therefore hashes `public/` at boot into a short build id and
stamps it onto every script URL, including the imports inside `app.js`. `index.html`
itself is served `no-store`, so each visit picks up the current id and, with it, the
current scripts. A deploy changes every URL, which no cache can serve from memory.

The build a page loaded is shown at the bottom of the **⋯** menu next to the one the
server is running, with a **Reload to update** button if they differ. If someone
reports something odd, that line says whether they are on the current version.

## Deploying

It's a plain Node server with no native dependencies. The one hard requirement is a host
that runs a **long-lived process** — it holds WebSocket connections, so serverless
platforms (Vercel, Netlify, Cloudflare Workers) can't run it.

**Free, and the board survives** — Render's free web service plus a free Neon Postgres.
Neither asks for a card. Set `DATABASE_URL` and the lineup outlives restarts, redeploys
and the free plan's sleep; the only cost is a 30–60 second cold start for whoever opens
the link first after a quiet spell. Walkthrough:
[deploy/free-hosting.md](deploy/free-hosting.md).

**Google Cloud VM** — see [deploy/google-cloud.md](deploy/google-cloud.md). Never sleeps
and keeps the team sheet on disk. `deploy/weekly-lineup.service` and `deploy/Caddyfile`
give you systemd supervision and automatic HTTPS.

Anywhere else: build `npm install`, start `npm start`, set `ACCESS_CODE` and
`SESSION_SECRET`, and keep `data/` on persistent storage.

## Testing

```bash
npm test
```

`test/positions.js` needs nothing running. It checks that a correct side occupies eight
separate points, that two centre backs on one team collide onto a single point holding
both of them, that splitting them across the sides clears it, that a 4-4-2 gives its two
centre backs a slot each while a third collides, and that every formation is well formed
with the keeper at their own end.

`test/teams.js` needs nothing running. It checks the kit palette, that off-palette
colours are refused, that shirt initials pick the readable ink for each kit and clear
4.5:1 contrast, and that the daily musing is stable within a day, steps forward, and
wraps around after a year without running out.

`test/metrics.js` needs nothing running. It checks that a hot fortnight is shrunk toward
the positional average while a full season is left alone, that an ever-present, a
substitute and an injured player get the minutes they deserve, that a projection's parts
add up to its total, that a defender behind a stingy side is worth more than one behind a
leaky side *because of the clean sheet*, and that a payload with nothing in it yet
produces numbers rather than exceptions.

`test/ledger.js` needs nothing running. It checks the rank-correlation and error measures,
that a gameweek is marked against a ceiling drawn from the whole league (so a player the
model never considered still counts against it), that the record is pruned to a rolling
window, that nothing is re-fitted until there is enough to fit, and — the long one — that
a synthetic season played out week after week across restarts gets marked unattended and
pulls the blend toward the model that was actually predicting results.

`test/capacity.js` needs the server up. It checks a wrong code is rejected, sockets
without a session are refused, the board fills to exactly 16 distinct people, number 17
is turned away, an edit by one person reaches the others, and duplicate names are
refused.

## How it's put together

```
server.js              Express + Socket.IO. Holds the board, validates every change.
storage.js             Where the board is kept: a JSON file by default, or Postgres
                       when DATABASE_URL is set. Writes are debounced and retried.
fpl.js                 The FPL dashboard: both projection models, the best-XI
                       optimiser, and the poll that advises, marks and re-fits.
metrics.js             Moneyball: per-90 game metrics, shrunk toward the position and
                       priced at FPL's own scoring rates.
ledger.js              The season's record — marking each gameweek against the best XI
                       available, and re-fitting the blend on what worked.
connectors.js          ClubElo, and the note on which open football sources are wired
                       in and which are deliberately not.
scripts/backtest.js    Replays a finished season through the live code.
public/formations.js   Positions, their homes, formation anchors, and the layout
                       that turns a squad into points on a pitch.
public/teams.js        Kit palette and the contrast rules for shirt initials.
public/facts.js        The daily musings and the day-based picker.
public/app.js          Rendering, drag & drop, balance analysis, share, PNG export.
public/styles.css      Everything visual.
test/positions.js      Unit tests for the position model.
test/metrics.js        Unit tests for the moneyball engine.
test/ledger.js         Marking, the season record, and the whole weekly loop.
test/capacity.js       Live-server tests for auth, capacity and collaboration.
data/state.json        The current board (written a moment after each change).
data/config.json       Generated access code and session secret.
```

A player is stored as `{ name, position, team, benched }` — no coordinates anywhere.
Where everyone stands is computed by `layoutTeam()` from the position they play and the
team's formation, so the same squad always draws the same way and two people editing at
once can never disagree about anyone's spot.

That function is also what produces the clash: a formation slot is handed to one player,
and anyone left over with that position lands on the same point. In 2-3-2 there is no
centre-back slot at all, so both centre backs go to the position's `home` — the centre
of defence — and stack. Boards saved by earlier builds are converted on load, keeping
the position and discarding the old drag coordinates.

The server is the single source of truth. Clients send small intents (`player:assign`,
`team:set`, `lineup:auto`) and the server validates them, applies them, and broadcasts
the whole board back. The board is tiny, so there is no merge logic to get wrong —
everyone converges on the same state after every change, and a rejected change re-syncs
only the client that sent it.

Sessions are HMAC-signed cookies; there are no accounts and no passwords beyond the one
shared code. That's deliberate for a group chat, but it does mean anyone with the code
can edit — rotate `ACCESS_CODE` if it leaks.
