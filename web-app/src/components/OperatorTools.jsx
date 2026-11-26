'use client';
import { useEffect, useRef, useState } from 'react';
import { publicLeaderboard } from '../systems/leaderboard';
import { OPERATOR_KEY, createPinRecord, verifyPin } from '../systems/operatorAccess';
import { SENSOR_ARM_MESSAGES } from '../systems/hardwareInterface';
import PlayerHistory from './PlayerHistory';
const EMPTY_LOGS = [];

export function Leaderboard({ entries, showEmails = false, currentId }) {
  const rows = showEmails ? entries : publicLeaderboard(entries);
  return rows.length ? <div className="table-scroll"><table className="display-table">
    <thead><tr><th>Rank</th><th>Player</th>{showEmails && <th>Email</th>}<th>Score</th></tr></thead>
    <tbody>{rows.map((entry, index) => <tr key={entry.id} className={entry.id === currentId ? 'is-current' : ''}>
      <td>{index + 1}</td><td>{entry.name}</td>{showEmails && <td>{entry.email || 'Not provided'}</td>}<td>{entry.score}</td>
    </tr>)}</tbody></table></div> : <p className="display-empty">No completed games yet. Be the first on the board.</p>;
}

export function OperatorContacts({ entries, client, onClearScores, clearDisabled = false }) {
  const [record, setRecord] = useState(null);
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState('public');
  const [clearConfirm, setClearConfirm] = useState('');
  const [contacts, setContacts] = useState(null);
  const [dataVersion, setDataVersion] = useState(0);
  useEffect(() => {
    let active = true;
    if (unlocked && view === 'contacts' && client) {
      client.leaderboard(true).then((result) => { if (active) setContacts(result.entries); })
        .catch((error) => { if (active) setMessage(error.message); });
    }
    return () => { active = false; };
  }, [unlocked, view, client, dataVersion]);
  useEffect(() => {
    const timer = setTimeout(() => {
      try { setRecord(JSON.parse(localStorage.getItem(OPERATOR_KEY) || 'null')); } catch { /* No PIN yet. */ }
      setLoaded(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  async function unlock(event) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      if (!record) {
        if (pin !== confirm) throw new Error('PIN entries do not match.');
        const created = await createPinRecord(pin);
        localStorage.setItem(OPERATOR_KEY, JSON.stringify(created));
        setRecord(created);
      } else if (!await verifyPin(pin, record)) throw new Error('Incorrect operator PIN.');
      setUnlocked(true); setPin(''); setConfirm('');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <section className="operator-section" aria-label="Operator leaderboard">
    <h3>Reward contacts</h3><p>Public rankings show names and scores only. This contact view is locked with a local operator PIN.</p>
    <div className="display-operator-row view-tabs"><button className="display-button" aria-pressed={view === 'public'} onClick={() => setView('public')}>Public leaderboard</button><button className="display-button" aria-pressed={view === 'contacts'} onClick={() => setView('contacts')}>Leaderboard with emails</button><button className="display-button" aria-pressed={view === 'history'} onClick={() => setView('history')}>Player history</button></div>
    {view === 'public' ? <Leaderboard entries={entries} /> : unlocked ? <><button className="display-button" onClick={() => { setUnlocked(false); setContacts(null); }}>Hide emails / lock</button>
      {view === 'history' ? <PlayerHistory key={dataVersion} client={client} /> : <Leaderboard entries={contacts || entries} showEmails />}</> : <form onSubmit={unlock} className="display-operator-row">
      <label className="display-field">{record ? 'Operator PIN' : 'Create operator PIN'}<input type="password" inputMode="numeric" pattern="[0-9]{4,12}" minLength={4} maxLength={12} required value={pin} onChange={(event) => setPin(event.target.value)} autoComplete="off" /></label>
      {!record && <label className="display-field">Confirm PIN<input type="password" inputMode="numeric" pattern="[0-9]{4,12}" required value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" /></label>}
      <button className="display-button primary" disabled={busy || !loaded}>{busy ? 'Checking…' : record ? 'Show leaderboard with emails' : 'Set PIN and show emails'}</button>
    </form>}
    {message && <p role="alert">{message}</p>}
    {!unlocked && onClearScores && <div className="clear-scores"><h4>Clear leaderboard data</h4><p>Unlock operator controls to clear all saved scores and reward contacts.</p><button className="display-button" onClick={() => setView('contacts')}>Unlock leaderboard controls</button></div>}
    {unlocked && onClearScores && <form className="clear-scores" onSubmit={async (event) => {
      event.preventDefault();
      if (clearConfirm !== 'CLEAR' || clearDisabled || busy) return;
      setBusy(true);
      try { await onClearScores(); setClearConfirm(''); setContacts([]); setDataVersion((version) => version + 1); setMessage('Leaderboard, players and game history cleared.'); }
      catch (error) { setMessage(error.message); }
      finally { setBusy(false); }
    }}><h4>Clear leaderboard data</h4><p>Deletes all players and game attempts from Supabase, including their scores and contacts, and clears this browser’s cached scores and pending saves. Operator PIN and game settings stay saved.</p>
      <div className="display-operator-row"><label className="display-field">Type CLEAR to confirm<input value={clearConfirm} onChange={(event) => setClearConfirm(event.target.value)} autoComplete="off" disabled={clearDisabled} /></label>
        <button className="display-button danger" disabled={clearDisabled || busy || clearConfirm !== 'CLEAR'}>{busy ? 'Clearing…' : 'Clear all leaderboard data'}</button></div>
      {clearDisabled && <p>Finish or reset the current game to clear scores.</p>}
    </form>}
    <p className="display-help">Player records and history are saved in Supabase. The PIN hides operator views on this browser; it is not a player account. Database routes are restricted to this local application.</p>
  </section>;
}

export function SequenceReview({ review }) {
  if (!review) return <p className="display-help">Sequence review requires firmware 1.9.0 or a new game.</p>;
  return <section className="sequence-review" aria-label="Sequence review"><h3>Sequence review</h3>
    <p>Your attempts <small>(in the order you hit them)</small></p>
    <div className="sequence-chips">{review.performed.length ? review.performed.map((target, index) => {
      const correct = review.correct[review.positions[index]] === target;
      return <span key={index} className={correct ? 'is-correct' : 'is-wrong'} title={'Expected target ' + review.correct[review.positions[index]]}>{target}<small>{correct ? '✓' : '✕'}</small></span>;
    }) : <span>No hits recorded</span>}</div>
    <p>Correct sequence</p><div className="sequence-chips">{review.correct.map((target, index) => <span key={index}>{target}</span>)}</div>
    <small>Wrong attempts do not advance the expected sequence step. This shows the final round.</small>
  </section>;
}

export function SerialMonitor({ info, status, onClear }) {
  const scroll = useRef(null);
  const [follow, setFollow] = useState(true);
  const sensor = info.sensorStatus;
  const logs = info.logs || EMPTY_LOGS;
  useEffect(() => { if (follow && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [logs, follow]);
  return <section className="operator-section" aria-label="Serial monitor">
    <h3>Serial monitor</h3><p>Firmware: <strong>{info.firmware || 'Not connected'}</strong> · Game phase: {status} · Received: {info.bytesReceived || 0} bytes · States: {info.stateMessages || 0} · Hits: {info.hitMessages || 0} · Sensor input: {info.sensorMode || 'Unknown'}</p>
    {sensor && <><p>START D{sensor.start.pin}: <strong>{sensor.start.level ? 'Released' : 'Pressed'}</strong> · RESET D{sensor.reset.pin}: <strong>{sensor.reset.level ? 'Released' : 'Pressed'}</strong></p>
      <p>{SENSOR_ARM_MESSAGES[sensor.armState] || 'Live digital inputs'} Armed: {sensor.armed ? 'Yes' : 'No'} · Capturing: {sensor.capturing ? 'Yes' : 'No'}</p>
      <div className="table-scroll"><table className="display-sensor-table"><caption>Live piezo inputs — totals include every captured rising edge</caption>
        <thead><tr><th>Target</th><th>GPIO</th><th>Level</th><th>Raw pulses</th><th>Pulses/s</th></tr></thead>
        <tbody>{sensor.pins.map((pin, index) => <tr key={pin}><td>{index + 1}</td><td>{pin}</td><td>{sensor.levels[index] ? 'HIGH' : 'LOW'}</td><td>{sensor.pulses[index]}</td><td>{info.pulseRates?.[index] ?? '—'}</td></tr>)}</tbody>
      </table></div><p className="display-help">Totals refresh twice per second. Several electrical edges may belong to one impact; raw pulses are separate from scored hits.</p></>}
    <div className="display-operator-row"><button className="display-button" onClick={() => setFollow(!follow)}>{follow ? 'Pause auto-scroll' : 'Follow latest'}</button><button className="display-button" onClick={onClear}>Clear log</button><span>Latest 1,000 lines · RX received / TX sent</span></div>
    <textarea className="serial-log" ref={scroll} readOnly aria-label="Scrollable serial history" onScroll={() => {
      const el = scroll.current;
      if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 30);
    }} value={logs.length ? logs.map((line) => '[' + new Date(line.time).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour12: false }) + '] ' + line.direction + ' ' + line.text).join('\n') : 'Connect ESP32 to receive serial messages.'} />
  </section>;
}
