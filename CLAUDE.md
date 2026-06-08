# boysday

**Status:** Running — `:3004`

Mobile-friendly group voting calendar. The boys tap a date to vote for Boys' Day. 4 votes locks it in. A 14-day blackout window opens after each locked date so consecutive weekends don't stack.

## Config

| | |
|---|---|
| **Image** | Built from `./Dockerfile` (node:22-alpine + better-sqlite3) |
| **Port** | `3004:3000` |
| **Data** | `${STACK_ROOT}/config/boysday:/data` — SQLite DB lives here |
| **Tunnel** | Exposed via Cloudflare Tunnel (see `services/cloudflare-tunnel/`) |

## Stack

- **Backend:** Node.js + Express, `better-sqlite3` for persistence
- **Frontend:** Vanilla HTML/CSS/JS, zero build step, mobile-first
- **Auth:** Cookie-based voter ID (UUID) + optional display name cookie. No login required.

## How voting works

1. First visit → name modal → name stored in `voter_name` cookie (JS-readable)
2. Voter UUID stored in `voter_id` cookie (httpOnly)
3. Tap a date → `POST /api/vote` toggles vote (date + voter_id unique constraint)
4. 4 votes → date locked; all dates 1–14 days after it become blocked (grayed out)
5. Un-voting below threshold un-locks the date

## API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/calendar?month=YYYY-MM` | Vote data for a month |
| `POST` | `/api/vote` | `{ date, name }` — toggle vote |
| `POST` | `/api/name` | `{ name }` — persist display name cookie |

## Common ops

```bash
# Build and start
docker compose up -d --build boysday

# Tail logs
docker compose logs -f --tail=50 boysday

# Shell into container
docker exec -it boysday sh

# Inspect the DB
docker exec -it boysday sh -c "sqlite3 /data/boysday.db 'SELECT date, voter_name FROM votes ORDER BY date'"
```

## What NOT to do

- Don't expose port 3004 directly to the internet — traffic goes through Cloudflare Tunnel only
- Don't restart the container during a vote — SQLite writes are synchronous and safe, but mid-vote cookie loss is confusing

## Future enhancements

- Google SSO (Passport.js + `passport-google-oauth20`) — swap cookie UUID for Google user ID, show profile pictures
- Push notifications (ntfy) when a date gets locked
- Admin endpoint to manually unlock or wipe a date
