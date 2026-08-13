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
```

Share both in the group. The code and the session secret are generated once and kept
in `data/config.json`, so they survive restarts.

## What it does

**Live collaboration.** Every change — adding a player, dragging someone into a
position, renaming a team, switching formation — reaches everyone else instantly over
a websocket. You see other people's cursors on the pitch, coloured avatars for who's
currently editing, and a ring around any player card someone else is dragging. Up to
**16 people** can edit at once; the 17th is politely turned away. Extra tabs from the
same person don't use up a slot.

**Drop anywhere, position works itself out.** A pitch isn't a grid of fixed slots —
drag a player to any point on it and the position under their name is worked out from
where they landed, by finding the nearest position in that team's formation. Drop
someone into the left of midfield and they become `LM`. The label updates *while*
you drag, so you can see what a drop will produce before letting go. Land within a
short distance of a position's ideal spot and the marker settles neatly onto it;
drop further out and they stay exactly where you put them. Positions the formation
wants but nobody is covering show as dashed circles.

**Positions, not prices.** Each card shows the player's name and, underneath, the
position they're currently standing in — `GK`, `LD`, `CM`, `RF`. A player can also be
given a *preferred* position when they're added; that's kept separate from where they
actually are, and only used to seed Auto-fill.

**Even-distribution warnings.** The Balance panel calls out anything that makes the
sides lopsided:

- **two players standing in the same position** — *"White has 2 Left Midfielders
  (Sharon and Nathan). Move one to Right Forward."* Both get an orange ring on the
  pitch, and the suggested move names a position nobody is covering. It's measured
  against the formation, so two centre backs in a 4-4-2 is fine (that formation has
  two) while a third is flagged.
- **two players who play the same position in real life** — a different problem, and
  easy to miss, because the formation quietly spreads them out. Put two centre backs on
  one side of a 2-3-2 and they'll be labelled `LD` and `RD`, looking perfectly balanced.
  This catches it: *"White has 2 players who play Centre Back (Tanmay and Somya), but
  2-3-2 has no Centre Back — Tanmay at Left Defender, Somya at Right Defender. They are
  covering different roles, so expect them to compete for the same defensive space."*
  Both markers get a violet ring and a 🛡 next to their position.
- **a position nobody is covering** — *"White has nobody at Right Forward."*
- **no goalkeeper** — the one gap worth shouting about, shown in red
- uneven squad sizes, players still on a bench, players with no team yet

Each pitch also carries a one-line verdict: **✓ Formation balanced**, or
**⚠ 2 position issues**.

**No duplicate players.** Names are compared case- and whitespace-insensitively, so
`Watkins`, `watkins` and `  Watkins ` are the same person. The server enforces this,
not just the browser.

**Formations.** The default is **8-a-side 2-3-2** — one keeper, two defenders, three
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

**Moving players.** Drag from anywhere to anywhere — squad list, either pitch, either
bench. On a phone, tap a player to pick them up and tap where they should go.
Right-click (or long-press) any player for a menu: move to the other team, send to the
bench, back to the squad list, or remove from the game — so dragging is never the only
way to do something. **Auto-fill** puts everyone waiting onto free positions, matching
preferred positions first and alternating sides so the teams fill evenly.

**Removing players.** A delete happens immediately with an **Undo** in the corner for
six seconds — no confirmation dialog to click through, and reachable in one step from
the pitch via the right-click menu. Undo restores the player to the exact team and spot
they came from.

**Kits.** Click the colour square beside a team's name to pick **red, black, white or
blue**. Every shirt on that pitch changes, and so do the shirts in the exported image.
The initials on a shirt flip between dark and light so they stay readable — a white kit
gets dark initials and a firmer outline. The two teams can't wear the same colour; the
one already in use is greyed out in the picker.

**Daily musing.** A football fact sits under the balance panel, one per day, the same
one for everyone in the group, rolling over at midnight. **Another one →** steps through
the rest. There are **184** of them — about six months before anything repeats — covering
the laws and how they got that way, World Cup history, records, tactics, small-sided
football and the game's odder corners. They ship with the app, so there's no API key and
nothing to go down.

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
hit send. **Copy text** puts it on the clipboard. **Download image** saves a PNG of both
pitches to attach instead.

> WhatsApp has no API that can post into a normal group chat — Meta's Cloud API only
> sends to individual numbers, and only from an approved business account with approved
> templates. The share link is the only route that actually reaches a group, so that's
> what this uses.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `ACCESS_CODE` | generated | The code shared in the group. Changing it signs everyone out. |
| `SESSION_SECRET` | generated | Signs session cookies. Changing it signs everyone out. |
| `MAX_USERS` | `16` | How many people may edit at once |

```bash
PORT=8080 ACCESS_CODE=SUNDAY-BALL npm start
```

## Deploying

It's a plain Node server with no native dependencies. The one hard requirement is a host
that runs a **long-lived process** — it holds WebSocket connections, so serverless
platforms (Vercel, Netlify, Cloudflare Workers) can't run it.

**Render** — `render.yaml` in the repo configures the service; you only supply
`ACCESS_CODE`. On the free plan the service sleeps after ~15 minutes idle and its
filesystem is rebuilt on wake, so the team sheet resets. Switch to a paid plan and
uncomment the disk block in `render.yaml` to keep it.

**Google Cloud VM** — see [deploy/google-cloud.md](deploy/google-cloud.md). Never sleeps
and keeps the team sheet on disk. `deploy/weekly-lineup.service` and `deploy/Caddyfile`
give you systemd supervision and automatic HTTPS.

Anywhere else: build `npm install`, start `npm start`, set `ACCESS_CODE` and
`SESSION_SECRET`, and keep `data/` on persistent storage.

## Testing

```bash
npm test
```

`test/positions.js` needs nothing running. It checks position inference (every anchor
resolves to itself, nearby drops read correctly, points between anchors pick a
neighbour), the snap radius, the 1-2-3-2 shape of the 8-a-side formation, that all
formations are well formed with the keeper at their own end, and edge clamping.

`test/teams.js` needs nothing running. It checks the kit palette, that off-palette
colours are refused, that shirt initials pick the readable ink for each kit and clear
4.5:1 contrast, and that the daily musing is stable within a day, steps forward, and
wraps around after a year without running out.

`test/capacity.js` needs the server up. It checks a wrong code is rejected, sockets
without a session are refused, the board fills to exactly 16 distinct people, number 17
is turned away, an edit by one person reaches the others, and duplicate names are
refused.

## How it's put together

```
server.js              Express + Socket.IO. Holds the board, validates every change.
public/formations.js   Positions, formation anchors, position inference, clamping.
                       Loaded by both the server and the browser, so a drop is
                       resolved to a position the same way in each.
public/teams.js        Kit palette and the contrast rules for shirt initials.
public/facts.js        The daily musings and the day-based picker.
public/app.js          Rendering, drag & drop, balance analysis, share, PNG export.
public/styles.css      Everything visual.
test/positions.js      Unit tests for the position model.
test/capacity.js       Live-server tests for auth, capacity and collaboration.
data/state.json        The current board (written a moment after each change).
data/config.json       Generated access code and session secret.
```

A player on a pitch is stored as `{ team, x, y, pos }` — percentages, never pixels, so
a lineup survives any window size. `pos` is derived on the server from `x`/`y` at the
moment of the drop, which is why two people dragging the same player can never disagree
about where he ended up. Boards saved by the earlier slot-based build are converted to
coordinates automatically on first load.

The server is the single source of truth. Clients send small intents (`player:assign`,
`team:set`, `lineup:auto`) and the server validates them, applies them, and broadcasts
the whole board back. The board is tiny, so there is no merge logic to get wrong —
everyone converges on the same state after every change, and a rejected change re-syncs
only the client that sent it.

Sessions are HMAC-signed cookies; there are no accounts and no passwords beyond the one
shared code. That's deliberate for a group chat, but it does mean anyone with the code
can edit — rotate `ACCESS_CODE` if it leaks.
