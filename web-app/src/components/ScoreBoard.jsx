export default function ScoreBoard({ score, level, lives }) {
  return <>
    <div className="stat-cell"><span>Score</span><strong>{String(score).padStart(3, '0')}</strong></div>
    <div className="stat-cell"><span>Level</span><strong>{level}</strong></div>
    <div className="stat-cell lives-cell"><span>Lives</span><strong aria-label={lives + ' lives remaining'}>{'♥'.repeat(lives)}{'♡'.repeat(3 - lives)}</strong></div>
  </>;
}
