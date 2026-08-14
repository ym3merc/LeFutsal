# Free hosting that keeps the team sheet

Free platforms rebuild their filesystem whenever a service restarts or wakes from
sleep, so anything written to disk is lost. Moving the board into a hosted Postgres
solves it: the web service can be recycled as often as the provider likes and the
lineup is still there.

**Render (free web service) + Neon (free Postgres).** Neither asks for a card.

Total time: about ten minutes.

## What "free" gets you here

| | |
|---|---|
| The board survives restarts, redeploys and sleep | **Yes** — it lives in Postgres |
| Cost | Nothing, on both services' free plans |
| Credit card | Not required by either |
| Cold start after ~15 min idle | **~30–60 seconds** for the first person to open the link |
| Good for | Building a lineup over days, sharing a link in the group |
| Not great for | Someone opening it and expecting it instantly at 2am |

The cold start is the one real compromise. The service sleeps when nobody is using
it, and the first request wakes it. Everything is intact when it comes back — only the
wait is annoying. If that matters more than the money, the
[Google Cloud VM](google-cloud.md) never sleeps.

Free plans change. Check both providers' current terms as you sign up.

## 1. Create the database

Sign up at [neon.tech](https://neon.tech) and create a project — any name, and pick the
region closest to you (`ap-southeast-1` Singapore is the nearest to India).

Copy the **connection string**. It looks like:

```
postgresql://user:password@ep-something.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

Keep it somewhere for the next step. It contains a password, so treat it like one — do
not paste it into the repo or a chat.

You do not need to create any tables. The app creates the one table it needs on first
run.

## 2. Push the repo to GitHub

Render deploys from GitHub. Create an empty repo, then from the project folder:

```bash
git remote add origin https://github.com/YOUR-USERNAME/weekly-football-lineup.git && git branch -M main && git push -u origin main
```

## 3. Create the web service

On [render.com](https://render.com), sign in with GitHub, then **New → Blueprint** and
pick the repo. `render.yaml` configures the rest.

Set the environment variables when prompted:

| Variable | Value |
|---|---|
| `ACCESS_CODE` | The code you give the group, e.g. `THURSDAY-BALL` |
| `DATABASE_URL` | The Neon connection string from step 1 |
| `SESSION_SECRET` | Leave it — Render generates one |

**Set `ACCESS_CODE` and `SESSION_SECRET` as real environment variables, not defaults.**
Without them the app generates both on startup and writes them to disk — which on a free
plan is wiped on every restart, so the access code would change and everyone would be
signed out. The startup log warns if you have a database but no env vars.

## 4. Check it came up

Open the service's **Logs** tab. You want:

```
  Weekly Football Lineup is running
  Access code: THURSDAY-BALL
  Board saved: postgres (ep-something.ap-southeast-1.aws.neon.tech/neondb)
```

`Board saved: postgres` is the line that matters. If it says `file`, `DATABASE_URL` did
not reach the service.

Then open the URL, sign in, add a player, and use **Manual Deploy → Restart service**.
The player should still be there. That is the whole point of this setup, so it is worth
the thirty seconds to confirm.

## 5. Share it

Send the group the URL and the access code. Nothing else to run.

## Notes

**One instance only.** The app keeps the live board in memory and writes it to Postgres,
which is correct for a single instance and is what the free plan gives you. Do not scale
it to two — they would each hold their own copy and overwrite each other. Persistent
websockets make that true regardless of storage.

**Backups.** Neon keeps its own history, and you can always take a copy:

```bash
psql "$DATABASE_URL" -c "\copy (SELECT state FROM board WHERE id = 1) TO 'board-backup.json'"
```

**Moving between backends.** Storage is chosen at startup by whether `DATABASE_URL` is
set, so running locally with no env vars still uses `data/state.json` and needs no
database at all. To seed the hosted board from a local one, open the deployed app and
enter the squad, or copy the JSON into the `board` table's single row.

**Rotating the code.** Change `ACCESS_CODE` in Render's dashboard and redeploy. Every
existing session is invalidated, which is how you remove someone who should no longer
have access.
