'use client';
import { useRef, useState } from 'react';

const date = (value) => new Date(value).toLocaleString('en-PH', {
  timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'medium',
});
export default function PlayerHistory({ client }) {
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [players, setPlayers] = useState([]);
  const [morePlayers, setMorePlayers] = useState(false);
  const [selected, setSelected] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  async function search(event, append = false) {
    event?.preventDefault();
    const q = append ? searched : query.trim();
    if (!q || !client) return;
    const id = ++requestId.current;
    setBusy(true); setError('');
    if (!append) { setSelected(null); setAttempts([]); setPlayers([]); setMorePlayers(false); }
    try {
      const result = await client.search(q, append ? players.length : 0);
      if (id !== requestId.current) return;
      setPlayers(append ? [...players, ...result.players] : result.players);
      setMorePlayers(result.hasMore); setSearched(q);
    } catch (fault) { if (id === requestId.current) setError(fault.message); }
    finally { if (id === requestId.current) setBusy(false); }
  }
  async function select(player, append = false) {
    const id = ++requestId.current;
    setBusy(true); setError('');
    if (!append) { setSelected(player); setAttempts([]); setCursor(null); }
    try {
      const result = await client.history(player.id, append ? cursor : null);
      if (id !== requestId.current) return;
      setSelected(result.player); setAttempts(append ? [...attempts, ...result.attempts] : result.attempts);
      setCursor(result.cursor);
    } catch (fault) { if (id === requestId.current) setError(fault.message); }
    finally { if (id === requestId.current) setBusy(false); }
  }
  return <section className="player-history" aria-label="Player search and game history">
    <h4>Player search &amp; game history</h4>
    <form className="display-operator-row" onSubmit={search}>
      <label className="display-field">Username or email<input type="search" value={query} maxLength={254} required
        placeholder="Search players" onChange={(event) => setQuery(event.target.value)} /></label>
      <button className="display-button primary" disabled={busy || !query.trim() || !client}>{busy ? 'Loading…' : 'Search players'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {players.length > 0 ? <ul className="player-search-results">{players.map((player) => <li key={player.id}>
      <button className="display-button" aria-pressed={selected?.id === player.id} onClick={() => select(player)} disabled={busy}>
        <strong>{player.username}</strong><span>{player.email}</span>
      </button></li>)}</ul> : searched && !busy && <p>No matching players.</p>}
    {morePlayers && <button className="display-button" disabled={busy} onClick={() => search(null, true)}>Load more players</button>}
    {selected && <section className="player-history-detail" aria-label="Selected player history">
      <h4>{selected.username}</h4><p>{selected.email}</p><p className="display-help">Player ID: {selected.id}<br />Joined: {date(selected.created_at)}</p>
      <h5>Game attempts · Newest first</h5>
      {attempts.length > 0 ? <div className="table-scroll"><table className="display-table history-table">
        <thead><tr><th>Username</th><th>Email</th><th>Score</th><th>Start time</th><th>End time</th></tr></thead>
        <tbody>{attempts.map((attempt) => <tr key={attempt.id}><td>{selected.username}</td><td>{selected.email}</td>
          <td>{attempt.score}</td><td>{date(attempt.started_at)}</td><td>{date(attempt.ended_at)}</td></tr>)}</tbody>
      </table></div> : !busy && !error && <p>No completed attempts yet.</p>}
      {cursor && <button className="display-button" disabled={busy} onClick={() => select(selected, true)}>Load older attempts</button>}
      <p className="display-help">All dates and times use Asia/Manila.</p>
    </section>}
  </section>;
}
