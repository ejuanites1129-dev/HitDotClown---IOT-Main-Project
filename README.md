# Hit Dot Clown — IoT Project

Hit Dot Clown is a memory and reaction game built around a five-target carnival booth. A player watches a light sequence, then hits the matching physical targets in order. The browser dashboard can also run the game with on-screen buttons, so the game can be demonstrated or developed when the ESP32 booth is unavailable.

This repository contains the IoT project materials, the maintained ESP32 firmware, and the browser dashboard source. It does **not** contain the separate AI Lab training application. See [Project boundaries](#project-boundaries) before treating this repository as the AI project.

## Contents

- [System overview](#system-overview)
- [How to play](#how-to-play)
- [Repository layout](#repository-layout)
- [Hardware and active pin map](#hardware-and-active-pin-map)
- [Run the browser game locally](#run-the-browser-game-locally)
- [Connect and program the ESP32](#connect-and-program-the-esp32)
- [Set up Supabase](#set-up-supabase)
- [Optional leaderboard email](#optional-leaderboard-email)
- [Audio assets](#audio-assets)
- [Checks and useful commands](#checks-and-useful-commands)
- [Troubleshooting](#troubleshooting)
- [Privacy and deployment notes](#privacy-and-deployment-notes)
- [Project boundaries](#project-boundaries)

## System overview

```text
Player
  ├── Browser dashboard ── USB serial / Web Serial ── ESP32
  │        │                                         ├── 5 LEDs
  │        │                                         ├── 5 piezo sensors
  │        │                                         └── START and RESET buttons
  │        │
  │        └── local server API ── Supabase database
  │                                  ├── player records
  │                                  ├── completed game attempts
  │                                  └── optional email queue
  │
  └── Browser-button mode (works without an ESP32)
```

The browser renders the dashboard, provides settings, and can read serial messages from the ESP32. In physical-target mode, the ESP32 controls the sequence, score, lives, timer, and hit validation. The browser displays the state it receives. In browser-button mode, the same game can be played using on-screen targets without connecting hardware.

The ESP32 communicates with the computer over USB serial using newline-delimited JSON. It does not connect to Supabase or the internet directly. The web app's server API handles player identification and saving completed games. If a save cannot reach Supabase, the browser queues it for retry in the same browser profile.

## How to play

1. Enter a player name and email in the ready screen. The email identifies a returning player and is not shown on the public leaderboard.
2. Choose **Browser buttons** to play without the booth, or **ESP32 physical targets** after connecting the controller.
3. Start the game. A three-second count-in leads into a sequence of three lights.
4. Memorize the lights and hit the matching targets in the same order. In browser mode, click the matching target buttons.
5. Each correct hit is worth 10 points. A wrong target costs 5 points and one life. The game starts with three lives.
6. Each cleared cycle adds one more step to the next sequence: 3, 4, 5, 6, and onward. There is no fixed final sequence length.
7. The configured timer applies to the active cycle. The default is 30 seconds; the operator can change it in Settings.
8. From cycle five, distracting flashes may appear during the player's turn. Remember the actual sequence and keep entering it in order.
9. A cleared cycle may trigger a short bonus frenzy. During frenzy, any target scores. The current firmware gives each completed cycle a one-in-five chance of frenzy.
10. At game over, the completed score is saved to the leaderboard database when Supabase is configured and reachable.

Some settings and timing can change with firmware updates. For the current behavior, check the integrated sketch's version announcement and the top **Current game rules** section of [the integrated firmware README](firmware/HitTheClown_ESP32_Integrated/README.md). Older sections below that heading describe earlier versions.

## Repository layout

| Path | What it contains |
| --- | --- |
| `FILES/` | Supporting project files such as the booth blueprint, proposal, and planning documents. |
| `firmware/HitTheClown_ESP32_Integrated/` | Maintained firmware for the five-target booth and browser-dashboard serial connection. Use this for the current system. |
| `firmware/HitTheClown_ESP32/` | Earlier standalone/MVP firmware. Its pin map and game behavior differ; do not use it for the current dashboard pairing unless intentionally rebuilding the older setup. |
| `web-app/` | Browser dashboard, server API, Supabase SQL, local setup, and automated checks. Run its commands from this directory. |
| `web-app/app/` | Main application page, shared layout, styles, and API route. |
| `web-app/components/` | Reusable interface components. |
| `web-app/src/systems/` | Game, serial, audio, and leaderboard behavior. |
| `web-app/src/server/` | Server-side database and email helpers. Secrets should remain server-side. |
| `web-app/public/` | Images and browser-served assets, including audio. |
| `web-app/scripts/` | Local server launcher, audio utilities, and other project scripts. |
| `web-app/supabase/` | Database creation and optional leaderboard/email SQL scripts. |
| `web-app/tests/` | Automated checks for application behavior and database operations. |

### Which firmware file should I open?

Open [`HitTheClown_ESP32_Integrated.ino`](firmware/HitTheClown_ESP32_Integrated/HitTheClown_ESP32_Integrated.ino) from the `HitTheClown_ESP32_Integrated` folder. Keep all four neighboring header files in that same folder:

- `GameProgress.h`
- `MemoryPlayback.h`
- `PiezoQuietWindow.h`
- `TargetingEffects.h`

Do not copy only the `.ino` file elsewhere; the sketch includes those headers when it compiles.

## Hardware and active pin map

The active digital-pulse profile in the integrated sketch targets a classic ESP32 DevKit / ESP32-WROOM or compatible WROOM/SOLO board. The pin arrays at the top of the current `.ino` file are the final authority if this table and older notes disagree.

| Target | Color | LED output GPIO | Piezo input GPIO |
| --- | --- | ---: | ---: |
| 1 | White | 32 | 21 |
| 2 | Blue | 33 | 19 |
| 3 | Green | 25 | 18 |
| 4 | Yellow | 26 | 17 (TX2) |
| 5 | Red | 14 | 16 (RX2) |

| Control | GPIO | Wiring / behavior |
| --- | ---: | --- |
| START button | 13 | Button connects GPIO13 to GND when pressed. Active LOW. |
| Game RESET button | 12 | Button connects GPIO12 to GND when pressed. Active LOW. GPIO12 is a boot-strapping pin: do not add an external pull-up to 3.3 V. |

### Electrical and sensor cautions

- Connect all sensor, LED, and ESP32 grounds together.
- Put an appropriate current-limiting resistor in series with each ordinary LED. The older MVP documentation recommends 220–330 Ω, but check the actual LED, supply, and booth wiring before relying on that value. Use a transistor/MOSFET driver for loads that exceed a GPIO's safe current.
- **Never connect a piezo disc directly to an ESP32 GPIO.** Piezo impacts can create voltage spikes. Use the protected input circuit documented for the actual booth and verify the pulse voltage with suitable test equipment before repeated impact testing.
- The integrated sketch currently reads protected digital pulses, not piezo amplitude. Piezo inputs must idle LOW and produce a safe valid logic HIGH. Changing the analog threshold constants will not change sensitivity in digital-pulse mode.
- The current sketch enables an internal pull-down for target 1 only. Its code comments say to remove only target 1's external GPIO-to-GND pull-down while retaining its series 10 kΩ resistor and protection; the other four targets retain external pull-downs. Confirm the actual circuit before changing any resistor.
- GPIO16 and GPIO17 may be reserved on ESP32-WROVER boards with PSRAM. Confirm the module type before using this pin map.
- GPIO12 can affect boot if held HIGH during reset. Follow the button wiring above and do not wire it to 3.3 V.

The firmware README contains detailed diagnostics and older, historical hardware notes. Some older pinout tables there describe previous firmware revisions. For the current build, use the pin arrays in the integrated `.ino` and the table above; do not use the legacy sketch's pin map.

## Run the browser game locally

### Requirements

- Windows with PowerShell, macOS, or Linux.
- Node.js **22.13 or newer** and npm. The required Node version is declared in `web-app/package.json`.
- Chrome or Edge when using Web Serial to connect an ESP32. Browser-button mode does not require a serial-capable browser.
- Supabase credentials only if you want cloud player history, leaderboard saves, or cloud email processing. The browser-button game itself can be opened for development without an ESP32.

### Install and start

Open a terminal in `web-app/` (not in the repository root), then run:

```powershell
npm.cmd ci
npm.cmd run dev
```

The launcher starts the local Vinext web app and, when the email settings are complete, the optional email worker. Open the localhost address printed in the terminal. Keep that terminal running while you use the page. Stop it with `Ctrl+C`.

For gameplay without the booth, choose **Browser buttons** in the page. For physical play, choose **ESP32 physical targets** and connect the controller as described below.

### Configure local Supabase access

In the `web-app/` folder, copy `.dev.vars.example` to `.dev.vars` and replace the example values with the credentials for your own project. `.dev.vars` is ignored by Git. Never commit it or paste secret values into browser JavaScript, screenshots, or public chat.

```text
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your-server-only-secret
SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```

`SUPABASE_PUBLISHABLE_KEY` is optional for the main local game's server API; the example file also documents its use by the separate leaderboard export/build script. The secret key must stay on the server. Restart `npm.cmd run dev` after changing `.dev.vars`.

Follow [Set up Supabase](#set-up-supabase) to create the database tables and functions before expecting cloud saves to work.

## Connect and program the ESP32

1. Disconnect power before changing booth wiring. Confirm that the wiring matches the active pin map above and that piezo inputs have suitable protection.
2. In Arduino IDE, open the integrated `.ino` from its existing folder. Keep the four `.h` files beside it.
3. Select the correct ESP32 board and USB/COM port, then compile and upload the sketch.
4. Close Arduino Serial Monitor. It and the browser cannot use the same USB serial port at the same time.
5. Open the local web app in Chrome or Edge, open Settings, choose **ESP32 physical targets**, and use **Connect ESP32**. Choose the board's serial port in the browser prompt.
6. Wait for the dashboard to report that the board is ready. Start with **Test all LEDs** and inspect the serial/piezo diagnostics before inviting players.

The integrated sketch uses USB serial at **115200 baud** and sends newline-delimited JSON. The browser uses those events to show controller status, countdown, score, timer, game phase, and sensor diagnostics. The ESP32 is the authority for physical-game scoring and hit validation.

### Sensor validation

The dashboard's serial monitor can show controller messages, sensor levels, and pulse counters when supported by the flashed firmware. Tap one physical target at a time while observing the counters. A counter that stays at zero points to sensor wiring, ground, or pulse-level issues; cross-talk or an input stuck HIGH can also prevent reliable detection. Hits are only accepted during the active player turn. Verify the protected pulse is within ESP32 limits before impact tests; the software diagnostic does not replace electrical measurements.

## Set up Supabase

The game uses Supabase/PostgreSQL for player identity and completed game attempts. The web app talks to it through the server-side `/api/game` route; it should not send a secret database key to the browser.

1. Create or open the Supabase project for this game.
2. Open **SQL Editor**.
3. Paste and run the complete [`web-app/supabase/schema.sql`](web-app/supabase/schema.sql) script. It creates the core player/game tables, constraints, indexes, and database functions. The script notes that it is safe to rerun and does not delete existing rows.
4. For the public leaderboard and leaderboard-email queue, run [`web-app/supabase/public-leaderboard-and-email.sql`](web-app/supabase/public-leaderboard-and-email.sql) **after** `schema.sql`.
5. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in the local `web-app/.dev.vars` file.
6. Start or restart the local app and check the connection status. If the app reports a missing function or table, verify that both SQL scripts required for that feature completed successfully.

The core tables are:

| Table | Purpose |
| --- | --- |
| `players` | One player identity per normalized email, with the player's username and private email. |
| `game_attempts` | One completed game per attempt, including score and start/end timestamps. |
| `leaderboard_email_jobs` | Optional queue for leaderboard-link email requests. Created by the add-on SQL script. |

Completed attempts are saved once, with a unique attempt ID. If the database is temporarily unavailable, saves remain queued in that browser profile and retry when the app can reach Supabase. Keep the original browser profile and do not clear its site data before pending saves finish.

For full database, history, and local verification details, see [`web-app/SUPABASE_SETUP.md`](web-app/SUPABASE_SETUP.md).

## Optional leaderboard email

Email delivery is optional. Add the following values to `web-app/.dev.vars` to enable the local email worker:

```text
PUBLIC_LEADERBOARD_URL=https://your-public-leaderboard.example
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=your-sender-address
SMTP_PASS=your-mail-provider-app-password
SMTP_FROM_NAME=Hit Dot Clown
```

Use a mail-provider app password rather than an account password. Keep `.dev.vars` private. `npm.cmd run email:verify` checks the local SMTP configuration without sending a message. The worker starts with `npm.cmd run dev` when the required email configuration is present; it can also be run separately with `npm.cmd run email:worker`.

## Audio assets

Some stock sound effects are downloaded separately because their source files are not redistributed with this repository. In `web-app/`, run:

```powershell
npm.cmd run audio:download
npm.cmd run audio:check
```

Refresh the browser after downloading. Keep the audio credits in [`web-app/public/assets/audio/CREDITS.txt`](web-app/public/assets/audio/CREDITS.txt). The web-app `.gitignore` excludes Mixkit stock WAV files; do not add those source WAVs to a commit. Included original/CC0 effects and the credited music files follow their own licensing notes.

## Checks and useful commands

Run these from `web-app/`:

| Command | Purpose |
| --- | --- |
| `npm.cmd run dev` | Start the local app and, if configured, the email worker. |
| `npm.cmd run build` | Build the web app for its configured Vinext/Cloudflare toolchain. |
| `npm.cmd run start` | Run the built app with Wrangler's local runtime. |
| `npm.cmd test` | Run the automated Node test suite. |
| `npm.cmd run lint` | Check source with Oxlint. |
| `npm.cmd run email:verify` | Verify configured SMTP access without sending a message. |
| `npm.cmd run audio:download` | Fetch permitted sound assets. |
| `npm.cmd run audio:check` | Check the expected audio files are present. |

These commands are provided for contributors; this README does not claim that they have been run for every commit or on every computer. Firmware compilation and booth wiring must be checked with the selected Arduino board package and actual hardware.

## Troubleshooting

| Symptom | Things to check |
| --- | --- |
| The game will not start with physical targets selected | Confirm the selected target mode, ESP32 connection, and READY status. Close Arduino Serial Monitor, reconnect in Chrome/Edge, and confirm the flashed firmware version in Settings. Browser-button mode can be used without the board. |
| The browser cannot find a serial port | Use Chrome or Edge on the local app/HTTPS page, connect the board by a data-capable USB cable, check its driver/port, and close any other app holding the port. |
| LEDs work but hits do not register | Check piezo-to-target mapping and shared ground. Inspect the pulse counters and sensor mode. Ensure each protected digital pulse idles LOW, reaches valid logic HIGH, and returns LOW; check for cross-talk or an input stuck HIGH. Analog threshold values do not tune the current digital mode. |
| One target lights the wrong color | Compare that target's LED and piezo wires against the active map and the two arrays in the integrated sketch. |
| The board does not boot after wiring RESET | GPIO12 is a strapping pin. Remove any external pull-up to 3.3 V, use the button-to-GND connection, then power-cycle the board. |
| Supabase shows an error or the save stays pending | Confirm `schema.sql` and, for leaderboard/email functions, the add-on SQL have run in the correct project. Check `.dev.vars`, restart the local server, and retain the same browser profile while queued saves retry. |
| Emails are not delivered | Confirm the add-on SQL ran, the public leaderboard URL is correct, SMTP settings use a valid app password, and `npm.cmd run email:verify` succeeds. |
| The app works locally but not when deployed | This repository's game API currently restricts player database routes to localhost. A public deployment needs a reviewed production API/security configuration; adding environment variables alone does not remove that restriction. See [Privacy and deployment notes](#privacy-and-deployment-notes). |

## Privacy and deployment notes

- The game asks for a player name and email to associate completed games with a player. Tell players what is stored and obtain their agreement before collection, especially during a public demo or class event.
- The public leaderboard is intended to show player names and scores, not email addresses. Email and player history are private database data and should only be exposed through protected operator functionality.
- Keep `SUPABASE_SECRET_KEY`, SMTP credentials, and `.dev.vars` out of Git and out of browser code. Do not use `VITE_` or `NEXT_PUBLIC_` prefixes for secrets.
- The local operator PIN only hides operator screens in the local interface; it is not a replacement for server-side authentication on a public service.
- The current `/api/game` server code rejects non-localhost hostnames. The committed setup is therefore documented for local development. Do not assume this folder is production-ready on Vercel or another public host without changing and reviewing that restriction, adding appropriate server-side authentication/abuse protection, and validating deployment behavior.
- Do not run any leaderboard-clear or database-delete operation as part of routine setup. The schema creation scripts preserve existing game data.

## Project boundaries

The adaptive-pacing decision tree, AI training/playtest database, and coaching feature discussed elsewhere in the project are maintained in the separate AI Lab application, not in this repository's `web-app/`. This repository is for the IoT game, ESP32 booth, browser dashboard, and its player/leaderboard persistence. Do not describe the separate AI Lab model as part of this system unless its code and data flow are later integrated here.

## Contributing

1. Make firmware changes in `firmware/HitTheClown_ESP32_Integrated/` and keep all required headers beside the sketch.
2. Make browser/server changes in `web-app/`.
3. Never commit local secrets, `.dev.vars`, generated build folders, or excluded stock audio files.
4. Run the relevant app checks and compile the firmware for the intended ESP32 board before relying on a change at the booth.
5. Update this README or the feature-specific setup document when requirements, pin assignments, database setup, or deployment behavior change.
