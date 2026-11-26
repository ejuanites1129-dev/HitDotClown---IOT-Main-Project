# HitDotClown Supabase setup

The existing React dashboard and ESP32 retain ownership of gameplay. A local
Vinext server route at /api/game accesses Supabase's Data API with a server-only
secret. The frontend never receives that secret. No player login is added.

## 1. Create the database

Open the supplied Supabase project, open SQL Editor, paste **all** of
[supabase/schema.sql](supabase/schema.sql), and click Run. This script is complete
and safe to rerun; it does not delete existing rows.

It creates players, game_attempts, their foreign key, email uniqueness and
normalization, score/time constraints, history/leaderboard indexes, and the
transaction functions used by the app. Both tables have RLS enabled. Anonymous
and authenticated API roles have no table/function access; service_role alone
has the necessary privileges. No public email-reading policy is installed.

## 2. Configure the local server

In this **web-app** folder, copy .dev.vars.example to .dev.vars and set:

    SUPABASE_URL=https://your-project.supabase.co
    SUPABASE_SECRET_KEY=your-server-secret-key
    SUPABASE_PUBLISHABLE_KEY=your-optional-publishable-key

The credentials supplied for this project have already been put in the local,
gitignored .dev.vars file on this computer. Never paste them into a React
component, SQL script, NEXT_PUBLIC_ variable or VITE_ variable.

The current runtime is Vinext with Cloudflare local bindings, so it reads
.dev.vars at startup. Restart npm.cmd run dev after changing it. .env.example
documents equivalent environment names for a future Node server, but
.dev.vars is the configuration used here. The publishable key is optional:
browser requests go to the local server rather than directly to Supabase.

Run from this folder:

    npm.cmd install
    npm.cmd run dev

Use the localhost URL printed by the server in Chrome or Edge. Keep the app
local; its database endpoints reject other hostnames and cross-origin requests.
These local endpoints intentionally do not implement account authentication.
The existing operator PIN hides private views in the local UI; anyone who
controls this computer/browser can access local application data.

## 3. How recording works

- Name and email are required before web or physical START. Email is trimmed
  and lowercased. The unique email constraint and atomic upsert give a returning
  player the same UUID, even if the name changes.
- Web START checks/creates the player before sending START. Physical START
  identifies them when the actual controller countdown arrives. Fill in the
  fields before pressing the physical button; otherwise the app sends RESET
  and asks for player details.
- The attempt UUID and UTC start timestamp are captured at the actual countdown,
  including games started by the physical button. The same attempt continues
  across every cycle, level and frenzy. Reset/disconnection cancels an unfinished
  game; manual LED tests never create attempts.
- Game over/time-out captures the final score and ending timestamp once. The
  database transaction reuses the player and inserts one immutable attempt.
  A repeated firmware end message or network retry cannot insert another row
  with that attempt ID. A different game always has a new attempt ID.
- Database outages do not stop gameplay. Completed attempts are queued in this
  browser before upload, retried every 15 seconds, on network reconnection and
  with Retry game saves. Keep the same browser profile. Pending email/contact
  data in local storage is not encrypted. If browser storage is blocked, keep
  the page open until saving finishes.
- The public shared top ten is read from Supabase and contains names and scores
  only. Old browser-only scores stay a fallback cache until the first successful
  cloud refresh; they are not fabricated into cloud attempts without real
  start/end timestamps. New offline results remain in the cache/queue until saved.

## 4. Search and history

Open the header cog, then **Player history**. Create or enter the existing local
operator PIN. Search by any part of a username or email and select a player.
The view shows their ID, current name/email, join time and all completed attempts,
newest first. Use Load more players or Load older attempts for additional pages;
history is not truncated to the leaderboard's top ten or Supabase's default
maximum result size. Times are displayed in Asia/Manila; the database stores UTC.

Names/emails are joined through player_id rather than copied to every attempt.
Changing a returning player's username updates the name shown for their history.
Leaderboard with emails uses the same operator unlock.

**Clear leaderboard data** now explicitly deletes all Supabase players and
attempts as well as cached scores and pending saves on this browser. Type CLEAR
to enable it. The UI prevents clearing during play; if the cloud delete fails,
the local data stays intact. It leaves the operator PIN and game settings saved.

## 5. Verify locally

1. Confirm the database status says Supabase connected. If it asks for
   schema.sql, execute the entire setup script. If it asks for credentials,
   check .dev.vars and restart the server.
2. Enter a test name/email, start a game and lose all lives or let the timer
   expire. Wait for All completed games saved to Supabase.
3. Play five completed games with the same email (case/outer spaces may vary).
   Search that email in Player history: there should be one player and five
   attempts with different IDs, scores and real start/end timestamps.
4. Reload, search by username, select that player and verify the same history.
   Public rankings must not show the email.
5. Stop internet access for one completed game. The pending-save indicator
   should appear. Reconnect and Retry game saves, then reload: the attempt
   should appear exactly once.
6. Reset an unfinished game and run Test all LEDs. Neither should create a
   completed attempt. For ESP32 use, upload firmware 1.12.0 with all four adjacent
   headers and reconnect. Close Arduino Serial Monitor before connecting USB.

Useful SQL Editor checks (replace the example email):

    select id, username, email from public.players
    where email = 'ace@gmail.com';

    select p.username, p.email, a.id, a.score, a.started_at, a.ended_at
    from public.players p join public.game_attempts a on a.player_id = p.id
    where p.email = 'ace@gmail.com'
    order by a.ended_at desc, a.id desc;

Automated checks:

    npm.cmd test
    npx.cmd tsc --noEmit
    npm.cmd run build

The tests execute the actual SQL in an isolated PostgreSQL/PGlite database,
including five attempts per player, retry IDs, constraints and denied anonymous
access. Other tests exercise local API validation, public email exclusion,
history pagination, persistent retries and unchanged game timing. Automated
test data stays isolated; no test clears the real Supabase project.

Reference: [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys),
[database functions](https://supabase.com/docs/guides/database/functions),
and [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).
