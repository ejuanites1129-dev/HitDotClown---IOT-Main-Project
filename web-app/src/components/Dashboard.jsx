'use client';

import { useEffect, useRef, useState } from 'react';
import { Settings, X, Sun, Moon, Volume2, VolumeX } from 'lucide-react';
import { Leaderboard, OperatorContacts, SequenceReview, SerialMonitor } from './OperatorTools';
import { LIGHT_KEY, DEFAULT_LIGHT_SECONDS, requireLightSeconds, validLightSeconds } from '../systems/lightSettings';
import { DemoGame, STATUS, FRENZY_SECONDS, applyDeviceEvent, canStart, initialState } from '../systems/gameLogic';
import { HardwareInterface } from '../systems/hardwareInterface';
import { GameHistoryClient } from '../systems/gameHistoryClient';
import { LEADERBOARD_KEY, SessionRecorder, addResult, normalizeLeaderboard, normalizeEmail, isPlaying, isFinished } from '../systems/leaderboard';
import audioManager from '../systems/soundtrackManager';
import { TIMER_KEY, DEFAULT_ROUND_SECONDS, validRoundSeconds, requireRoundSeconds } from '../systems/timerSettings';
import './score-display.css';

const sameState = (a, b) => Object.keys(b).every((key) => a[key] === b[key]);
const MUSIC_LABELS = { idle: 'Waiting carnival music', background: 'Gameplay carnival music', frenzyMusic: 'Frenzy carnival music' };
export default function Dashboard() {
  const [game, setGame] = useState(initialState);
  const [connected, setConnected] = useState(false);
  const [synced, setSynced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [roundSeconds, setRoundSeconds] = useState(DEFAULT_ROUND_SECONDS);
  const [timerDraft, setTimerDraft] = useState(String(DEFAULT_ROUND_SECONDS));
  const [timerSaving, setTimerSaving] = useState(false);
  const [timerSupported, setTimerSupported] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [serialInfo, setSerialInfo] = useState({ bytesReceived: 0, linesReceived: 0, stateMessages: 0, lastLine: '', firmware: '' });
  const [error, setError] = useState('');
  const [supported, setSupported] = useState(false);
  const [sound, setSound] = useState(true);
  const [audioReady, setAudioReady] = useState(false);
  const [musicStatus, setMusicStatus] = useState({ state: 'waiting', track: null, message: '' });
  const [playerName, setPlayerName] = useState('Player 1');
  const [leaders, setLeaders] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [leaderboardOpen, setLeaderboardOpen] = useState(true);
  const [email, setEmail] = useState('');
  const [databaseStatus, setDatabaseStatus] = useState({ state: 'connecting', pending: 0, message: 'Connecting to Supabase…' });
  const [invitationStatus, setInvitationStatus] = useState({ state: 'disabled', enabled: false, message: '' });
  const historyClient = useRef(null);
  const [databaseClient, setDatabaseClient] = useState(null);
  const registrationFault = useRef(false);
  const startPreparation = useRef(0);
  const emailRef = useRef('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsDialog = useRef(null);
  const [theme, setTheme] = useState('dark');
  const [lightSeconds, setLightSeconds] = useState(DEFAULT_LIGHT_SECONDS);
  const [lightDraft, setLightDraft] = useState(String(DEFAULT_LIGHT_SECONDS));
  const [lightSupported, setLightSupported] = useState(false);
  const demoLight = useRef(DEFAULT_LIGHT_SECONDS);
  const demo = useRef(null);
  const hardware = useRef(null);
  const usingHardware = useRef(false);
  const nameRef = useRef('Player 1');
  const currentGame = useRef(initialState());
  const publish = useRef(null);
  const previousStatus = useRef(STATUS.READY);
  const previousBreakPhase = useRef('');
  const startRequested = useRef(false);
  const startTimer = useRef(null);
  const demoSeconds = useRef(DEFAULT_ROUND_SECONDS);
  const serialInfoRef = useRef({ bytesReceived: 0, stateMessages: 0 });

  useEffect(() => {
    const timer = setTimeout(() => {
      try { setTheme(localStorage.getItem('hit-dot-clown-theme') === 'light' ? 'light' : 'dark'); } catch { /* Dark default. */ }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const dialog = settingsDialog.current;
    if (settingsOpen && !dialog.open) dialog.showModal();
    else if (!settingsOpen && dialog.open) dialog.close();
  }, [settingsOpen]);
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'; setTheme(next);
    try { localStorage.setItem('hit-dot-clown-theme', next); } catch { /* Session theme. */ }
  }

  useEffect(() => {
    const unsubscribe = audioManager.subscribe(setMusicStatus);
    audioManager.prepareMusic();
    function enableOnInteraction(event) {
      if (!event.isTrusted || event.repeat || !audioManager.enabled
        || event.target.closest?.('[data-sound-control]')) return;
      if (audioManager.unlocked && !['blocked', 'error'].includes(audioManager.status.state)) return;
      setAudioReady(true);
      void audioManager.unlock();
    }
    window.addEventListener('click', enableOnInteraction);
    window.addEventListener('keydown', enableOnInteraction);
    return () => {
      unsubscribe();
      window.removeEventListener('click', enableOnInteraction);
      window.removeEventListener('keydown', enableOnInteraction);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const engine = new DemoGame();
    const sessions = new SessionRecorder();
    async function refreshLeaderboard() {
      try {
        const result = await database.leaderboard();
        if (active) setLeaders(normalizeLeaderboard([...result.entries, ...database.queue]));
      } catch (fault) { database.report('offline', fault.message); }
    }
    const database = new GameHistoryClient({
      onStatus: (status) => { if (active) setDatabaseStatus(status); },
      onSaved: refreshLeaderboard,
      onInvitationStatus: (status) => { if (active) setInvitationStatus(status); },
    });
    historyClient.current = database;
    async function retryDatabase() {
      if (database.invitations.length) void database.flushInvitations();
      if (database.queue.length) await database.flush();
      else if (await database.check()) await refreshLeaderboard();
    }
    void retryDatabase();
    const databaseTimer = setInterval(() => { void retryDatabase(); }, 15000);
    window.addEventListener('online', retryDatabase);
    demo.current = engine;
    const setupTimer = setTimeout(() => {
      setDatabaseClient(database);
      setSupported(Boolean(navigator.serial && window.isSecureContext));
      try { setLeaders(normalizeLeaderboard(JSON.parse(localStorage.getItem(LEADERBOARD_KEY) || '[]'))); }
      catch { /* The scoreboard still works when local storage is unavailable. */ }
      try {
        const saved = Number(localStorage.getItem(TIMER_KEY));
        if (validRoundSeconds(saved)) demoSeconds.current = saved;
      } catch { /* Use the default timer without local storage. */ }
      try { const saved = Number(localStorage.getItem(LIGHT_KEY)); if (validLightSeconds(saved)) demoLight.current = saved; } catch { /* Default duration. */ }
      engine.setLightSeconds(demoLight.current);
      setLightSeconds(demoLight.current); setLightDraft(String(demoLight.current));
      if (!usingHardware.current) {
        setRoundSeconds(demoSeconds.current);
        setTimerDraft(String(demoSeconds.current));
        commit(engine.setRoundSeconds(demoSeconds.current));
      }
      setLoaded(true);
    }, 0);
    function commit(next) {
      if (!active) return;
      const beginning = !sessions.session && isPlaying(next.status);
      if (beginning && (!nameRef.current.trim() || !normalizeEmail(emailRef.current))) {
        registrationFault.current = true;
        setError('Enter the player name and a valid email before pressing START.');
        if (usingHardware.current) void hardware.current?.sendCommand('RESET').catch(() => {});
        return;
      }
      if (startRequested.current && next.status !== STATUS.READY) {
        clearTimeout(startTimer.current);
        startRequested.current = false;
        setStarting(false);
      }
      const result = sessions.observe(next, { name: nameRef.current, email: emailRef.current });
      if (beginning) {
        void database.identify(nameRef.current, emailRef.current);
        void database.invite(sessions.session);
      }
      if (next.status === STATUS.FRENZY && (next.frenzyHits || 0) > (currentGame.current.frenzyHits || 0)) audioManager.play('hit');
      if (result) {
        setLastResult(result);
        setLeaders((entries) => addResult(entries, result));
        void database.enqueue(result);
      }
      if (next.status === STATUS.READY || isPlaying(next.status)) setLastResult(null);
      currentGame.current = next;
      setGame((previous) => sameState(previous, next) ? previous : next);
    }
    publish.current = commit;
    const adapter = new HardwareInterface({
      onEvent(event) {
        if (!active) return;
        if (event.type === 'hello') { setTimerSupported(event.configurableTimer); setLightSupported(event.configurableLight === true); return; }
        if (event.lightSeconds !== undefined) { setLightSeconds(event.lightSeconds); setLightDraft(String(event.lightSeconds)); }
        if (event.type === 'settings' || event.type === 'state' && event.roundSeconds !== undefined) {
          setTimerSupported(true);
          setRoundSeconds(event.roundSeconds);
          setTimerDraft(String(event.roundSeconds));
        }
        if (event.type === 'settings' || event.type === 'error' || event.type === 'sensor-status') return;
        if (event.type === 'state') { setSynced(true); if (!registrationFault.current) setError(''); }
        if (event.type === 'state' && event.status === STATUS.READY
          && (isPlaying(currentGame.current.status) || isFinished(currentGame.current.status))) {
          emailRef.current = ''; setEmail('');
        }
        commit(applyDeviceEvent(currentGame.current, event));
      },
      onConnection(value) {
        if (!active) return;
        clearTimeout(startTimer.current);
        startRequested.current = false;
        startPreparation.current++;
        setStarting(false);
        usingHardware.current = value;
        setConnected(value);
        setSynced(false);
        setTimerSupported(false);
        setLightSupported(false);
        setLightSeconds(demoLight.current); setLightDraft(String(demoLight.current));
        setSettingsMessage('');
        const duration = value ? DEFAULT_ROUND_SECONDS : demoSeconds.current;
        setRoundSeconds(duration);
        setTimerDraft(String(duration));
        sessions.cancel();
        audioManager.stopEffects();
        engine.reset();
        engine.setRoundSeconds(demoSeconds.current);
        commit(engine.reset());
      },
      onError(message) { if (active) setError(message); },
      onDiagnostics(info) {
        if (!active) return;
        serialInfoRef.current = info;
        setSerialInfo(info);
      },
    });
    hardware.current = adapter;
    const timer = setInterval(() => {
      if (!usingHardware.current) commit(engine.tick());
    }, 40);
    return () => {
      active = false;
      clearTimeout(setupTimer);
      clearInterval(timer);
      clearInterval(databaseTimer);
      window.removeEventListener('online', retryDatabase);
      clearTimeout(startTimer.current);
      audioManager.stop();
      usingHardware.current = false;
      void adapter.dispose();
      hardware.current = null;
      demo.current = null;
      publish.current = null;
    };
  }, []);

  useEffect(() => {
    if (!connected || synced) return;
    const timer = setTimeout(() => {
      setError(serialInfoRef.current.bytesReceived === 0
        ? 'The USB port opened, but no data arrived. Check the selected COM port, close Serial Monitor and upload Target_Game.ino, then reconnect.'
        : 'Serial data is arriving, but no compatible game state was recognized. Check the firmware and last message in Operator controls; upload the updated Target_Game.ino if needed.');
    }, 7000);
    return () => clearTimeout(timer);
  }, [connected, synced]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(leaders)); }
    catch { /* Results remain available for the current page session. */ }
  }, [leaders, loaded]);

  const playing = isPlaying(game.status) || game.status === STATUS.TEST;
  const finished = isFinished(game.status);
  useEffect(() => {
    if (game.status === STATUS.COUNTDOWN || finished) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [game.status, finished]);
  useEffect(() => {
    const scene = game.status === STATUS.FRENZY ? 'frenzy'
      : game.status === STATUS.COUNTDOWN ? 'countdown'
      : playing ? 'gameplay' : 'idle';
    audioManager.setScene(scene);
    audioManager.updateWarning(game.time, [STATUS.MEMORY, STATUS.PLAYER, STATUS.HIT, STATUS.WRONG].includes(game.status));
  }, [game.status, game.time, playing]);
  useEffect(() => {
    const previous = previousStatus.current;
    const previousPhase = previousBreakPhase.current;
    previousStatus.current = game.status;
    previousBreakPhase.current = game.breakPhase || '';
    if (previous === game.status && previousPhase === (game.breakPhase || '')) return;
    if (previous === STATUS.TEST && isFinished(game.status)) return;
    if (game.status === STATUS.BREAK) {
      audioManager.stopEffects();
      audioManager.playTimed(game.breakPhase === 'countdown' ? 'raceCountdown' : 'roundComplete', game.breakPhase === 'countdown' ? 4000 : 3000, game.phaseMs || 0);
      return;
    }
    if (previous === STATUS.BREAK || game.status === STATUS.READY || game.status === STATUS.COUNTDOWN || game.status === STATUS.MEMORY) audioManager.stopEffects();
    if (game.status === STATUS.COUNTDOWN) audioManager.play('start');
    else if (game.status === STATUS.HIT) audioManager.play('hit');
    else if (game.status === STATUS.WRONG) audioManager.play('wrong');
    else if (game.status === STATUS.VICTORY) audioManager.play('victory');
    else if (game.status === STATUS.FRENZY) audioManager.play('frenzy');
    else if (game.status === STATUS.OVER) audioManager.play(game.time === 0 ? 'timeout' : 'gameover');
  }, [game.status, game.time, game.breakPhase, game.phaseMs]);

  async function connect() {
    setBusy(true);
    setError('');
    setAudioReady(true);
    void audioManager.unlock();
    try { await hardware.current.connect(); }
    catch (err) { if (err.name !== 'NotFoundError') setError(err.message); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true);
    try { await hardware.current.disconnect(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function checkConnection() {
    setError('');
    try { await hardware.current.sendCommand('PING'); }
    catch (err) { setError(err.message); }
  }
  async function command(name) {
    setAudioReady(true);
    let preparation = startPreparation.current;
    if (name === 'START') {
      if (!nameRef.current.trim() || !normalizeEmail(emailRef.current)) { setError('Enter the player name and a valid email before starting.'); return; }
      if (startRequested.current || timerSaving || !canStart(currentGame.current.status) || usingHardware.current && !synced) return;
      preparation = ++startPreparation.current;
      startRequested.current = true;
      setStarting(true);
      registrationFault.current = false;
      setError('');
    } else {
      startPreparation.current++;
      clearTimeout(startTimer.current);
      startRequested.current = false;
      setStarting(false);
    }
    // Optional audio must not delay START/RESET or their USB confirmation.
    void audioManager.unlock().catch(() => {});
    if (name === 'RESET') audioManager.stopEffects();
    if (name === 'RESET') { emailRef.current = ''; setEmail(''); }
    if (name === 'START') {
      await historyClient.current?.identify(nameRef.current, emailRef.current);
      if (preparation !== startPreparation.current || !canStart(currentGame.current.status)) return;
    }
    if (usingHardware.current) {
      try {
        await hardware.current.sendCommand(name);
        if (name === 'START' && startRequested.current) {
          startTimer.current = setTimeout(() => {
            startRequested.current = false;
            setStarting(false);
            setError('The ESP32 did not confirm the start. Check the integrated firmware and USB connection, then try again.');
          }, 5000);
        }
      } catch (err) {
        startRequested.current = false;
        setStarting(false);
        setError(err.message);
      }
    } else if (demo.current) {
      try { publish.current(name === 'START' ? demo.current.start() : name === 'TEST_LEDS' ? demo.current.testLeds() : demo.current.reset()); }
      catch (err) { setError(err.message); }
    }
  }
  function hit(target) {
    if (!usingHardware.current && demo.current) publish.current(demo.current.hit(target));
  }
  async function toggleSound() {
    if (!audioReady || ['blocked', 'error'].includes(musicStatus.state)) {
      setAudioReady(true);
      setSound(true);
      audioManager.setEnabled(true);
      await audioManager.unlock();
      audioManager.updateWarning(game.time, [STATUS.MEMORY, STATUS.PLAYER, STATUS.HIT, STATUS.WRONG].includes(game.status));
      return;
    }
    const enabled = !sound;
    setSound(enabled);
    audioManager.setEnabled(enabled);
    if (enabled) await audioManager.unlock();
  }
  async function saveTimer(event) {
    event.preventDefault();
    if (isPlaying(currentGame.current.status) || starting || timerSaving) return;
    let seconds;
    try { seconds = requireRoundSeconds(Number(timerDraft)); }
    catch (err) { setSettingsMessage(err.message); return; }
    setTimerSaving(true);
    setSettingsMessage('');
    try {
      if (usingHardware.current) {
        if (!timerSupported || !synced) throw new Error('Upload the updated integrated ESP32 sketch and reconnect to change its timer.');
        await hardware.current.setRoundSeconds(seconds);
      } else {
        publish.current(demo.current.setRoundSeconds(seconds));
        demoSeconds.current = seconds;
        try { localStorage.setItem(TIMER_KEY, String(seconds)); } catch { /* Session-only settings still work. */ }
      }
      setRoundSeconds(seconds);
      setTimerDraft(String(seconds));
      setSettingsMessage('Timer saved: ' + seconds + ' seconds per round.');
    } catch (err) { setSettingsMessage(err.message); }
    finally { setTimerSaving(false); }
  }

  async function saveLight(event) {
    event.preventDefault();
    if (playing || starting || timerSaving) return;
    setTimerSaving(true); setSettingsMessage('');
    try {
      const seconds = requireLightSeconds(Number(lightDraft));
      if (usingHardware.current) {
        if (!lightSupported || !synced) throw new Error('Upload firmware 1.9.0 and reconnect to set light duration.');
        await hardware.current.setLightSeconds(seconds);
      } else {
        demo.current.setLightSeconds(seconds); demoLight.current = seconds;
        try { localStorage.setItem(LIGHT_KEY, String(seconds)); } catch { /* Session-only. */ }
      }
      setLightSeconds(seconds); setSettingsMessage('Light duration saved for all rounds.');
    } catch (err) { setSettingsMessage(err.message); }
    finally { setTimerSaving(false); }
  }
  async function clearLeaderboard() {
    if (playing || starting || busy) throw new Error('Finish or reset the game before clearing leaderboard data.');
    if (!historyClient.current) throw new Error('The database is still initializing.');
    await historyClient.current.clear();
    localStorage.removeItem(LEADERBOARD_KEY);
    setLeaders([]);
    setLastResult(null);
  }
  const ready = game.status === STATUS.READY;
  const testing = game.status === STATUS.TEST;
  const countingDown = game.status === STATUS.COUNTDOWN || testing;
  const resting = game.status === STATUS.BREAK;
  const frenzy = game.status === STATUS.FRENZY;
  const ranking = leaders;
  const soundLabel = musicStatus.state === 'error' ? 'Retry sound'
    : !audioReady || musicStatus.state === 'blocked' ? 'Enable music' : sound ? 'Music on' : 'Music off';
  const statusLabel = finished ? (game.status === STATUS.VICTORY ? 'Sequence complete' : game.time === 0 ? "Time's up" : 'Game over')
    : resting ? game.breakPhase === 'countdown' ? 'Get ready for the next sequence' : 'Sequence complete!'
    : frenzy ? 'Frenzy mode - hit any target!'
    : game.status === STATUS.MEMORY ? 'Watch the lights - timer is running'
    : playing ? 'Game in progress' : 'Ready to play';
  return <main data-theme={theme} className={'score-display' + (frenzy ? ' is-frenzy' : '')}>
    <header className="display-header">
      <output className="display-connection"><i aria-hidden="true" className={'display-dot ' + (connected && synced ? 'is-live' : '')} />
        {connected && synced ? 'ESP 32 connected' : 'ESP 32 disconnected'}
      </output>
      <h1 className="display-brand">Hit <span>Dot</span> Clown</h1>
      <div className="header-actions">
      <button className="icon-button" data-sound-control="true" aria-label={soundLabel} title={soundLabel} aria-pressed={sound && audioReady} onClick={toggleSound}>{sound && audioReady ? <Volume2 size={20} /> : <VolumeX size={20} />}</button>
      <button className="icon-button" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleTheme}>{theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}</button>
      <button className="icon-button" aria-label="Open settings" onClick={() => setSettingsOpen(true)}><Settings size={22} /></button>
      </div>
    </header>
    <div className="display-content">
      {error && <div className="display-error" role="alert">{error}</div>}
      {ready ? <div className={'display-lobby ' + (leaderboardOpen ? 'is-leaderboard-open' : 'is-leaderboard-closed')}><section className="display-start" aria-labelledby="start-title">
        <div className="display-start-card">
          <span className="display-start-eyebrow">Step right up</span>
          <h2 id="start-title">Ready to play?</h2>
          <p>Memorize the sequence, then hit the targets in order.<br />Every completed cycle adds one step: 3, 4, 5, 6 and onward.<br />From cycle 5, ignore flickering during your turn—even on the active clown.</p>
          <span className="display-start-duration">{roundSeconds} seconds per round</span>
          <label className="display-field display-start-name">Player name
            <input maxLength={24} disabled={busy || starting} value={playerName} onChange={(event) => {
              nameRef.current = event.target.value; setPlayerName(event.target.value);
            }} />
          </label>
          <label className="display-field display-start-name">Email / Gmail
            <input type="email" required maxLength={254} autoComplete="email" value={email} disabled={busy || starting} placeholder="player@gmail.com"
              onChange={(event) => { emailRef.current = event.target.value; setEmail(event.target.value); }} />
          </label>
          <small className="contact-note">Use the same email to keep your game history. Your username, best score and date played appear on the public leaderboard; your email stays private.{invitationStatus.enabled && <> We’ll email you the leaderboard link when you start.</>}</small>
          <button type="button" className="display-start-button" disabled={!loaded || busy || starting || timerSaving || connected && !synced}
            onClick={() => command('START')}>{starting ? 'Starting...' : connected && !synced ? 'Connecting...' : 'Start game'}</button>
          <span className="display-start-hint">{connected
            ? 'Press the physical START button or use this button as a fallback.'
            : 'Connect your ESP32 in settings to use the physical targets.'}
            {!audioReady && <><br />Click anywhere to enable carnival music.</>}</span>
          <button className="display-button lobby-toggle" aria-expanded={leaderboardOpen} aria-controls="public-leaderboard" onClick={() => setLeaderboardOpen(!leaderboardOpen)}>{leaderboardOpen ? 'Hide leaderboard' : 'Open leaderboard'}</button>
        </div>
      </section>{leaderboardOpen && <section id="public-leaderboard" className="lobby-leaderboard" aria-label="Public leaderboard"><div className="leaderboard-heading"><h2>Leaderboard</h2><button className="icon-button" aria-label="Close leaderboard" onClick={() => setLeaderboardOpen(false)}><X size={20} /></button></div><p>Top 10 · Names and scores</p><Leaderboard entries={ranking} /></section>}</div> : countingDown ? <section className="display-countdown" aria-label="Game starting countdown">
        <span className="display-start-eyebrow">Get ready</span>
        <output className={'display-countdown-number' + (testing ? ' is-test' : '')} aria-live="assertive">{testing ? 'LED test' : game.countdown || 3}</output>
        <div className="led-check-lamps" aria-label={game.ledTesting ? 'All five lights on' : 'Lights off'}>{[1, 2, 3, 4, 5].map((target) => <span key={target} className={game.ledTesting ? 'is-on' : ''}>{target}</span>)}</div>
        <p>{game.ledTesting ? 'Checking all five target lights.' : testing ? 'Light check complete.' : 'Eyes on the targets. The sequence starts next.'}</p>
      </section> : <>
      {!finished && <>
      {frenzy && <section className="display-frenzy" aria-label="Frenzy mode announcement">
        <div className="display-frenzy-lights" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <i key={i} className={game.allTargetsOn ? 'is-on' : ''} />)}</div>
        <h2>Frenzy!</h2><p>Hit any target for +10 points—even while the lights are off.</p>
        <span>{FRENZY_SECONDS}-second bonus / {game.frenzyHits || 0} {game.frenzyHits === 1 ? 'hit' : 'hits'}</span>
      </section>}
      <output className="display-status">{statusLabel}</output>
      <p className="progress-caption">Level {game.level} · {game.sequenceLength} steps{game.hardMode ? ' · Hard mode' : ''}</p>
      {resting && <div className="led-check-lamps" aria-label="Three success blinks then lights off for countdown">{[1, 2, 3, 4, 5].map((target) => <span className={game.allTargetsOn || game.ledTesting ? 'is-on' : ''} key={target}>{target}</span>)}</div>}
      <div className="display-metrics" aria-label="Live scoreboard">
        <dl className={'display-metric score' + (game.score >= 1000 ? ' score-long' : '')}><dt>Score</dt><dd>{String(game.score).padStart(3, '0')}</dd></dl>
        <dl className={'display-metric ' + (!resting && playing && game.time <= 10 ? 'is-urgent' : '')}><dt>{resting ? game.breakPhase === 'countdown' ? 'Race start' : 'Celebration' : frenzy ? 'Frenzy time' : 'Time remaining'}</dt><dd>{String(resting ? game.countdown : game.time).padStart(2, '0')}<small>s</small></dd></dl>
      </div>
      {!connected && !resting && <section className="display-demo" aria-label="Game targets">
        <p>{frenzy ? 'Frenzy: hit any target for +10 points, even while the lights are off.'
          : 'Memorize the preview. From cycle 5, any clown may flicker during your turn. Click the targets in the remembered order, regardless of the lights.'}</p>
        <div className="display-demo-buttons">{[1, 2, 3, 4, 5].map((target) => {
          const active = frenzy ? Boolean(game.allTargetsOn) : game.allTargetsOn || game.ledTesting || game.activeTarget === target || game.feedbackTarget === target;
          return <button key={target} type="button" className={'display-button' + (active ? ' is-active' : '')}
            aria-label={'Hit target ' + target} aria-pressed={active}
            disabled={![STATUS.PLAYER, STATUS.FRENZY].includes(game.status)} onClick={() => hit(target)}>{target}</button>;
        })}</div>
      </section>}
      </>}
      {finished && <section className="display-results display-results-main" aria-labelledby="leaderboard-title">
        <div className="display-results-hero"><div><span className="display-start-eyebrow">{statusLabel}</span><h2 id="leaderboard-title">Leaderboard</h2>
          <p>Top 10 on this browser</p></div>
          <div className="display-final-result"><span>{lastResult?.name || playerName}</span><strong>{game.score}</strong><small>Final score</small></div>
        </div>
        <SequenceReview review={game.review} />
        {ranking.length ? <table className="display-table"><thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Score</th></tr></thead>
          <tbody>{ranking.map((entry, i) => <tr key={entry.id} className={entry.id === lastResult?.id ? 'is-current' : ''}>
            <td>{String(i + 1).padStart(2, '0')}</td><td>{entry.name}{entry.id === lastResult?.id && <span className="display-you">Just played</span>}</td><td>{entry.score}</td>
          </tr>)}</tbody></table> : <p className="display-empty">Completed games will appear here.</p>}
        <div className="display-results-actions"><button type="button" className="display-button primary" disabled={busy || timerSaving || connected && !synced} onClick={() => command('RESET')}>Play again</button></div>
      </section>}
      </>}
    </div>
    <div className={'database-status is-' + databaseStatus.state}><output>{databaseStatus.message}{databaseStatus.pending > 0 ? ' · ' + databaseStatus.pending + ' game(s) waiting to save' : ''}</output>{databaseStatus.pending > 0 && <button className="display-button" onClick={() => { void historyClient.current?.flush(); }}>Retry game saves</button>}</div>
    {invitationStatus.message && <div className="database-status"><output>{invitationStatus.message}</output></div>}
    <dialog ref={settingsDialog} className="settings-dialog" aria-labelledby="settings-title" onCancel={() => setSettingsOpen(false)} onClose={() => setSettingsOpen(false)}>
      <div className="settings-heading"><h2 id="settings-title">Settings &amp; operator controls</h2><button className="icon-button" aria-label="Close settings" onClick={() => setSettingsOpen(false)}><X size={24} /></button></div>
      <div className="display-operator-panel">
        <div className="display-operator-row">
          {!ready && <label className="display-field">Player name<input maxLength={24} disabled={playing} value={playerName} onChange={(event) => {
            nameRef.current = event.target.value; setPlayerName(event.target.value);
          }} /></label>}
          <button type="button" className="display-button" disabled={busy || timerSaving || connected && !synced} onClick={() => command('RESET')}>Reset</button>
          <button type="button" className="display-button" disabled={busy || !connected && !supported} onClick={connected ? disconnect : connect}>
            {busy ? 'Please wait...' : connected ? 'Disconnect ESP32' : 'Connect ESP32'}
          </button>
          <button type="button" className="display-button" data-sound-control="true" aria-pressed={musicStatus.state === 'playing'} onClick={toggleSound}>{soundLabel}</button>
          {connected && <button type="button" className="display-button" disabled={busy} onClick={checkConnection}>Check connection</button>}
          <button className="display-button" disabled={playing || busy || timerSaving || connected && (!synced || !lightSupported)} onClick={() => command('TEST_LEDS')}>Test all LEDs</button>
          <button className="display-button" onClick={toggleTheme}>{theme === 'dark' ? 'Light carnival mode' : 'Dark carnival mode'}</button>
        </div>
        <form onSubmit={saveLight} className="operator-section"><h3>Memory lights</h3><div className="display-operator-row"><label className="display-field">Steady light duration (seconds)<input type="number" min="0.2" max="5" step="0.001" required value={lightDraft} onChange={(event) => setLightDraft(event.target.value)} disabled={playing || timerSaving || busy || connected && (!synced || !lightSupported)} /></label><button className="display-button primary" disabled={playing || timerSaving || busy || connected && (!synced || !lightSupported)}>Save light duration</button></div><p>Current: {lightSeconds} seconds for every real step, in all rounds. Distraction flashes keep their distinct quick timing. The preview consumes round time.</p>{connected && !lightSupported && <p>Upload firmware 1.9.0 for LED testing, sequence review and light settings.</p>}</form>
        <form className="display-timer-form" onSubmit={saveTimer}>
          <div className="display-operator-row">
            <label className="display-field">Round timer (seconds)
              <input type="number" min="5" max="300" step="1" required value={timerDraft}
                disabled={!loaded || playing || starting || busy || timerSaving || connected && (!synced || !timerSupported)}
                onChange={(event) => setTimerDraft(event.target.value)} />
            </label>
            <button className="display-button primary" type="submit"
              disabled={!loaded || playing || starting || busy || timerSaving || connected && (!synced || !timerSupported)}>{timerSaving ? 'Saving...' : 'Save timer'}</button>
          </div>
          <p className="display-help">Current setting: {roundSeconds} seconds per round. Choose 5 to 300 seconds between games.
            {' '}The timer starts immediately after 3-2-1 and includes the sequence display.
            {connected && !timerSupported && ' Upload the updated integrated ESP32 firmware to enable timer settings.'}
            {!connected && ' Game settings are remembered in this browser.'}</p>
          {settingsMessage && <output className="display-settings-message">{settingsMessage}</output>}
        </form>
        <p className="display-help">{connected ? 'Use the physical targets and START button. Close this panel during play.'
          : 'For physical play, connect USB in Chrome or Edge and close Arduino Serial Monitor.'}
          {' '}Music starts on your first click and continues through the countdown, gameplay and results.</p>
        <output className="display-help display-audio-status">{musicStatus.message || (musicStatus.state === 'playing'
          ? 'Now playing: ' + MUSIC_LABELS[musicStatus.track] + '.'
          : musicStatus.state === 'muted' ? 'Music and effects are muted.'
          : musicStatus.state === 'loading' ? 'Loading carnival music...'
          : 'Click Enable music to hear the carnival soundtrack.')}</output>
        <p className="display-help">Music by Kevin MacLeod (incompetech.com), CC BY 4.0. <a href="/assets/audio/CREDITS.txt" target="_blank" rel="noreferrer">Audio credits and sources</a></p>
        <SerialMonitor info={serialInfo} status={game.status} onClear={() => hardware.current.clearLogs()} />
        {settingsOpen && <OperatorContacts entries={leaders} client={databaseClient} onClearScores={clearLeaderboard} clearDisabled={playing || starting || busy} />}
        {!connected && <div className="display-demo">
          <span className="display-help">Watch the numbered lights, then hit them in order. {game.status}</span>
          <div className="display-demo-buttons">{Array.from({ length: 5 }, (_, i) => <button key={i} type="button"
            className={'display-button ' + ((frenzy ? game.allTargetsOn : game.activeTarget === i + 1) ? 'is-active' : '')}
            aria-label={'Operator target ' + (i + 1)} aria-pressed={Boolean(frenzy ? game.allTargetsOn : game.activeTarget === i + 1)}
            disabled={busy || game.status !== STATUS.PLAYER && !frenzy} onClick={() => hit(i + 1)}>{i + 1}</button>)}</div>
        </div>}
      </div>
    </dialog>
  </main>;
}

