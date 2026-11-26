# Hit Dot Clown - local game and player history

## Latest game rules - firmware 1.12.0

Frenzy lasts ten seconds with all targets visibly flickering together (150 ms
ON / 150 ms OFF). Hits count even while the lights are off. The bonus interval
is 3 seconds success, 10 seconds frenzy and 4 seconds racing countdown; normal
intervals remain seven seconds. Each completed cycle now adds one step:
3, 4, 5, 6 and onward, with no fixed final level. Distractions still start on
cycle five, during targeting only. The lobby and progress labels match these
rules. Supabase player identity/history and offline retry behavior are retained.

Upload firmware 1.12.0 with all four adjacent headers and reconnect. The current
pin map and white-only internal pull-down trial are retained. The older sections
below describe historical behavior where they differ from this update.

## Current update - firmware 1.11.0 and Supabase

Start with three sequence steps. Every two completed cycles advances one level
and adds one step, with no fixed final level. Targeting distractions begin on
cycle five (Level 3); memory contains genuine lights only. Existing three lives,
scoring, timer, success/racing interval and optional frenzy are preserved.

The lobby has an open/close shared leaderboard with equal-sized desktop cards.
Sound is in the header beside theme/settings, and ESP32 status uses green/red.
Name and email are now required: returning emails reuse one player UUID, and
each completed game has its own score and start/end timestamps. Settings adds
operator player search, paginated history and confirmed clearing of cloud data.
Completed offline games are queued and retried with duplicate protection.

Read [SUPABASE_SETUP.md](SUPABASE_SETUP.md) and run the complete
[supabase/schema.sql](supabase/schema.sql) in Supabase SQL Editor. The supplied
server credentials are already in this computer's ignored .dev.vars file.
The user chose to run SQL later; until then cloud saves remain queued.
Run npm.cmd run dev in this folder and use the printed localhost URL.

Upload firmware 1.11.0 with all four adjacent headers, including GameProgress.h.
Both sketches compile. 93 tests, TypeScript, focused lint, production build and
browser QA pass. The browser bundle contains no Supabase secret.
The sections below are historical notes superseded by this current section.

## Version 1.10.0 - targeting flicker and transition sounds

Memorize the genuine preview; ignore flickering during your targeting turn.
Every clown can flicker, including the active/expected one. Sequence completion
now gives three seconds of success audio with three all-LED blinks, an optional
five-second frenzy, then four seconds of nonverbal racing tones before preview.
The attached Pou response is used for wrong hits; game over plays a clown laugh.
All effects are installed locally. Existing sequence review and operator tools
remain. Upload 1.10.0 with the three adjacent headers and reconnect.
See FINAL PROJECT/FEATURE_UPDATE_1_10.md and public/assets/audio/CREDITS.txt.

## Hit Dot Clown - version 1.9.0

Use the header cog for operator settings and the sun/moon button for theme.
The lobby shows the public leaderboard. Player email is optional and hidden in
public rankings; set an operator PIN before public use to lock the contact view.
The PIN hides that view locally; stored contacts are not encrypted/server-authenticated.
Settings includes live scrolling serial logs, piezo totals, Test all LEDs, and
steady memory-light duration in seconds. Firmware 1.9.0 is needed for the new
physical features. Game over shows attempted and correct sequences together.
See FINAL PROJECT/FEATURE_UPDATE_1_9.md for rollout and verification details.

## Random flickering decoys (firmware 1.8.0)

Remember steady lights and ignore the three-flash decoy. Every preview includes
one burst in a random gap between real sequence steps. The decoy flashes three
times (180 ms ON, 180 ms OFF between flashes); real cues remain steady for
650 ms. Decoys never add an answer step or score a hit during preview. The
existing round timer continues through the complete preview.

Physical play requires uploading either maintained version 1.8.0 sketch with
both adjacent headers, MemoryPlayback.h and PiezoQuietWindow.h. Close Serial
Monitor, refresh and reconnect; check the firmware version in Operator controls.
For a browser preview, disconnect the ESP32 and start a demo: five target buttons
show the same steady/flickering playback and accept clicks during player turn.
Reset and timeout stop pending flashes. Other proposal gaps were excluded by
the user's scope decision; see FINAL PROJECT's PROPOSAL_ALIGNMENT.md.

## Run in VS Code

Open this web-app directory and run:

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run dev
```

Open the localhost URL printed by the server. Future starts only need npm.cmd run dev.

## Minimal display

### Current breadboard wiring (firmware 1.7.2)

The default firmware uses protected DIGITAL pulses on piezo inputs 16(RX2)/17(TX2)/18/19/21, paired with LED outputs 14/26/25/33/32 in the final confirmed target order. This keeps the piezo and LED wires on the requested opposite headers. No LED output uses the input-only GPIO34/35/36 pins. Red START is GPIO13 to GND and blue game RESET is GPIO12 to GND; both use INPUT_PULLUP and active-LOW, 35 ms debounced presses. Operator controls reports the firmware's sensor mode.

The photos show passive piezos, so this mode needs bench validation: each input must idle LOW and produce a safe positive pulse reaching the ESP32 logic HIGH threshold (about 2.5 V at 3.3 V supply). Resistors/diodes do not automatically guarantee these levels. Digital mode uses interrupts and release/cooldown filtering; analog thresholds 500/800 do not adjust digital sensitivity. A legacy analog profile remains selectable with its own wiring. Read the version 1.7.2 sketch README before uploading. The current game, two-second rest and five-second frenzy remain. Source edits do not verify actual pulse voltage, protection or physical hit reliability.

### Two-second rest between sequences (firmware 1.6.0)

After the last correct hit and its brief success flash, a completed sequence gets a two-second rest before the next challenge. The main scoreboard keeps the score visible and shows **Rest break: 02s -> 01s**. All target LEDs are off and hits are ignored during the break. The round timer is paused; the next sequence begins with the full configured duration. Music continues, and the last-ten-seconds warning stops during rest. Reset cancels the break.

The independent 20% frenzy chance is checked once per completed sequence. If selected, frenzy begins after the same two-second break and still lasts five seconds; its end proceeds to the next sequence. A final completed sequence with no pending frenzy goes straight to victory. A valid final hit before the deadline cannot be turned into a loss by the remaining success-flash time.

Demo mode updates after refreshing the web app. For physical play, disconnect USB in the browser, upload **Target_Game.ino** (or the alternative **HitTheClown_ESP32_Integrated.ino**) reporting **1.6.0**, close Serial Monitor, refresh the app, and reconnect. Source updates do not automatically reflash the board. Target_Game keeps its calibrated threshold of 500 per target; the alternative sketch keeps its default threshold of 800. Earlier feature notes below describe the previous versions.

### Results screen and random frenzy bonus (firmware 1.5.0)

Game over, time-out and victory now replace the live scoreboard with a main-body leaderboard. The final score appears as a summary beside the heading; the live timer is hidden. Play again returns to the start screen.

Each completed sequence rolls an independent 20% (1-in-5) chance of a frenzy bonus. It is not guaranteed on every fifth round. During frenzy all five physical target LEDs remain on, the dashboard announces FRENZY, and any target earns +10 points with no wrong-target penalty. Repeated hits use the existing 180 ms sensor cooldown/release protection; there is no 450 ms sequence-feedback lockout in this mode.

Frenzy lasts exactly five seconds for now. It has its own bonus timer, then returns to a fresh, longer sequence with a full configured round timer. Scores and lives carry over. A frenzy selected after the final sequence finishes before victory is recorded. Reset cancels it. The normal round deadline does not run during this between-round bonus. An optional frenzy announcement sound can be configured with the frenzy slot in audioConfig.js; it otherwise uses a placeholder tone.

Both demo and integrated firmware implement these rules. Disconnect the browser, upload updated Target_Game.ino or HitTheClown_ESP32_Integrated.ino (version 1.5.0), close Serial Monitor, refresh/reconnect the dashboard, and test with the physical board. Earlier firmware can still run its existing sequence game but will not generate frenzy events.

### Fresh patterns each round

Completing a sequence generates a new random pattern for the next round. The sequence length still grows from 4 to 10, but the game no longer repeats the old pattern and appends one target. An accidental match of the previous opening pattern is changed so the next round is visibly different. Individual targets can still appear more than once in a sequence. The countdown, scoring, lives and round-timer rules are unchanged. Demo mode updates with the page; physical play requires uploading the updated integrated firmware (version 1.5.0).

### If the physical game works but the page does not update

Close Arduino Serial Monitor, refresh the page, then reconnect. In Operator controls, the current sketch should identify as **1.7.2**, with **Sensor input: Digital pulses**. Click **Check connection** and confirm that **Game state messages** increases; opening the USB port alone does not prove that game messages are arriving. **Last message** stays visible even after synchronization, and **Hit messages** counts recognized sensor-hit events. If received bytes stay at zero, check the selected COM port and uploaded sketch. If bytes increase but game-state messages stay at zero, inspect Last message for boot/debug output or an incompatible sketch.

Use the web **Start game** button to bypass physical START-button wiring while checking the connection. START and RESET no longer wait for optional audio initialization. If the physical lights and web timer run together but Hit messages stays at zero during the player turn, investigate the digital piezo signals/re-arming conditions. Hits during the preview, countdown or rest break are intentionally ignored. If a hit message and state/score update arrive, the adapter applies them to the displayed score; this path is covered by the serial integration test. Send an Operator controls screenshot including firmware, sensor mode, bytes, game-state messages, hit messages and Last message when troubleshooting. Do not open Serial Monitor while the browser owns the port.

### Timer and count-in

Open **Operator controls**, choose a whole number from **5 to 300 seconds** in **Round timer (seconds)**, and click **Save timer** before starting. The default is 30 seconds per round. Settings are locked during gameplay. Demo mode remembers the duration in this browser; the ESP32 reports and confirms its own duration. Physical settings last until the board restarts, then default to 30 seconds.

The flow is **Start -> 3, 2, 1 -> timer and light sequence start together -> player turn with the same timer continuing**. Only the three-second count-in is excluded from the round timer; sequence playback uses round time. The timer never resets when the preview ends. Each new round starts a fresh configured duration, including its sequence preview. Both the web START and physical button use this flow. Reset cancels a count-in.

**For physical timer/countdown support, upload the updated `Target_Game.ino` or `HitTheClown_ESP32_Integrated.ino` (version 1.5.0), then reconnect.** Older firmware can still play, but cannot accept timer settings or supply the new physical count-in. The old MVP sketch remains unsupported for these features. Updated firmware accepts `SET_TIME 60` while idle/finished and acknowledges it with a settings event; active games reject changes. The dashboard only reports a successful save after the acknowledgement.

The current web build, TypeScript checks and 23 automated tests pass. A 5-second round was verified in the browser after the visible 3-second count-in. The firmware compile attempt is blocked by the environment's `Illegal System DLL Relocation` compiler-launch error, so verify/upload through Arduino IDE on the host and test with the wired board.

The page first shows a carnival-style Ready to play screen with a player name and large Start game button. Score and timer appear after the game starts. With an ESP32 connected, either its physical START button or the web button starts the same game. The web button sends START and waits for the controller state; it shows an error and allows retry if the ESP32 does not confirm within five seconds. Reset returns to the start screen. After a finished game, Play again returns there too, while preserving leaderboard records.

The scoreboard keeps a carnival theme: a red striped marquee, warm bulb trim, cream lettering and gold scores. Score and timer remain the largest elements; controls stay collapsed and the leaderboard appears after the game.

The main view shows a large score and timer. Game over or victory reveals the final score and a top-10 leaderboard. Only completed games are recorded, using the final score rather than a mid-game peak. Results persist in this browser only. Demo and physical games have separate rankings.

Open Operator controls to enter a name, start/reset, connect USB or toggle sound. Close it during physical play. Without an ESP32, five numbered demo targets are available inside this panel.

For physical play, upload the integrated firmware, close Arduino Serial Monitor, connect USB in Chrome or Edge, and wait for ESP32 connected. Start from the dashboard or physical button. Click a sound/control button once before physical START to enable browser audio.

### Physical START and RESET buttons

| Button | GPIO | Connection |
| --- | --- | --- |
| Red START | D13 / GPIO13 | Button between GPIO13 and GND |
| Blue game RESET | D12 / GPIO12 | Button between GPIO12 and GND |

Both buttons use INPUT_PULLUP and are active LOW. A press is debounced for 35 ms and triggers once until released. START uses the same countdown as web START. RESET returns the game to READY and cancels countdown, feedback, rest or frenzy; it does not reboot the ESP32. RESET wins if both debounced presses occur together, and START is ignored while RESET is held.

GPIO12 is a boot-strapping pin: do not add an external pull-up to 3.3 V or wire this button to 3.3 V. Holding GPIO12 HIGH during chip reset selects a 1.8 V flash supply and can prevent a board with 3.3 V flash from booting. This sketch enables its internal pull-up after boot. Reference: https://docs.espressif.com/projects/esptool/en/latest/esp32/advanced-topics/boot-mode-selection.html

In firmware 1.7.2, leave DEBUG_PIEZO_VALUES false and use the web app's Operator controls. A sensor-status message is sent every 500 ms and on PING. The live table shows actual GPIOs, instantaneous LOW/HIGH levels, cumulative raw rising-edge counts since power-on, arming/capture status and both button levels. Tap each piezo separately even while READY: only its raw counter should increase. Several raw edges from ringing are not several scored hits. Diagnostic events never change score or game state.

If all counters stay zero during taps, check the signal wiring, common ground and protected pulse voltage/shape. If any input stays HIGH, the all-inputs-LOW re-arming condition blocks accepted hits. Brief pulses may be absent from the 500 ms level snapshots but still increase the interrupt counters. Hits during READY, countdown, preview, feedback or rest are deliberately not scored. Raw counters can reveal cross-talk even in these phases. Confirm safe voltage and reliable independent signals before relying on physical play.

Verify/upload the sketch, close Serial Monitor, refresh and reconnect the web app. Operator controls should report firmware 1.7.2 and Sensor input: Digital pulses. If the raw counts rise but accepted Hit messages stay at zero, capture the table together with game phase and arming/capture status during PLAYER TURN. No board has been flashed by this update. Arduino compilation must be verified on the host because the review environment's compiler has a Windows DLL launch error.


## Install the carnival audio

In the VS Code terminal inside this web-app folder, run:

```powershell
npm.cmd run audio:download
npm.cmd run audio:check
```

The downloader finds the selected recordings on their publishers' websites, downloads them into public/assets/audio, checks their audio headers, and names them for the existing configuration. It needs internet access and adds no dependencies. Existing valid files are kept. It reports missing files and returns a failure status if a host is blocked; rerun when the connection works. A successful check reports **8/8 audio files ready**. Refresh the browser after downloading so previously failed audio requests are retried.

| Event | Recording | Local file |
| --- | --- | --- |
| Waiting and leaderboard | One-eyed Maestro - Kevin MacLeod | idle.mp3 |
| Normal gameplay | Super Circus - Kevin MacLeod | background.mp3 |
| Five-second frenzy | Circus Tent - Kevin MacLeod | frenzy.mp3 |
| Start countdown | Mixkit Sport start bleeps | start.wav |
| Correct hit | Mixkit Arcade score interface | hit.wav |
| Normal round's final ten seconds | Mixkit Clock countdown bleeps | warning.wav |
| Wrong target | Mixkit Game show wrong answer buzz | wrong.wav |
| Game over or time-out | Mixkit Arcade retro game over | gameover.wav |

Music starts on your first click or key press on the page, including clicking the player name field, Start game or Connect ESP32. A visible **Enable music** button in the footer also enables audio before physical START. Browser autoplay restrictions can require this first interaction after a refresh. Music on/off mutes or resumes music and effects. If playback is blocked or a recording fails, the button allows retry and Operator controls reports the playback status. This works in demo and USB modes with no ESP32 firmware change for audio.

Music switches between waiting, normal gameplay and frenzy. Waiting music keeps playing through the complete 3-2-1 countdown; countdown effects play over it. All music tracks are preloaded and loop. Normal music continues across sequence previews, hit feedback and rounds, and resumes after frenzy. Interrupted play requests and autoplay blocks remain retryable instead of disabling the track. The final-ten-seconds warning loops only during the normal round, lowers the background music, and stops at zero, reset or frenzy. Hit and wrong-target effects play over the music. Game over plays its effect and returns to waiting/results music. Closing the page stops playback. A short procedural announcement also marks frenzy entry, and victory retains its celebratory tone.

Music/effect paths and volumes (0 through 1) are in src/systems/audioConfig.js. Missing effect files fall back to procedural tones; missing music stays silent. Browser playback needs a user gesture even when the physical game is already running.

Music credits and license/source links are in public/assets/audio/CREDITS.txt and linked in Operator controls. Keep that attribution with the app. Downloaded Mixkit WAVs are ignored by git: their license permits incorporation in games but prohibits redistribution with source files. Teammates run the downloader locally.

## Verification

The current update passes 58 automated web tests, including validated live sensor telemetry, raw-edge counts without local scoring, two-second rest timing, paused round timers, ignored rest hits, reset cancellation, delayed updates, frenzy transitions, USB rest states, continuous music during the countdown, interrupted playback recovery, autoplay retry, gesture timing, scene switching, warning timing, mute/resume, fallback cleanup and Mixkit download-link parsing. Focused lint and the production build pass. ESP32 compilation was attempted using the installed ESP32 3.3.12 platform but the compiler could not launch because of the environment's Illegal System DLL Relocation error; verify and upload using Arduino IDE on the host. No board has been flashed by these source changes. The downloader supports legacy named links and numbered active_storage links, matching the selected sound's title before downloading. Tests also cover game rules, serial transport cleanup, final-score recording and mode-separated rankings. Actual recordings must pass audio:check after installation and should be auditioned on the team's laptop; automated tests use simulated audio playback.

USB protocol reference: https://developer.chrome.com/docs/capabilities/serial


Lint note: changed dashboard/audio/leaderboard files pass focused lint. Full-project lint still reports existing issues in the copied UI component templates and legacy components.



# Public leaderboard and Gmail invitations

For the event setup, run `npm run dev`: this starts the local game plus the Gmail worker when `.dev.vars` contains a public leaderboard URL and valid sender settings. `npm run email:verify` checks SMTP without sending a message. The independent `public-leaderboard` project is prepared for self-deployment on Vercel. Run `supabase/public-leaderboard-and-email.sql` after the original schema, then follow [the deployment and Gmail guide](../../../LEADERBOARD_DEPLOYMENT.md).

