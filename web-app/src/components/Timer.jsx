export default function Timer({ seconds }) {
  return <div className={'stat-cell timer-cell ' + (seconds <= 10 ? 'timer-warning' : '')}>
    <span>Time</span><strong>{String(seconds).padStart(2, '0')}s</strong>
  </div>;
}
