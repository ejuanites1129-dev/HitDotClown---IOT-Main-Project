const descriptions = {
  READY: ['Step right up!', 'Start a game and watch the four-target opening sequence.'],
  'MEMORY PHASE': ['Watch the lights', 'Remember the targets in the order they light up.'],
  'PLAYER TURN': ['Your turn', 'Strike the targets in the same order.'],
  'HIT!': ['Good shot!', 'Correct target. Keep the sequence going.'],
  'ROUND BREAK': ['Take a breather', 'Collect your ball. The next challenge starts after the two-second break.'],
  'WRONG TARGET': ['Try that step again', 'One life lost. The next expected target stays the same.'],
  'GAME OVER': ['Game over', 'Start again to try for a higher score.'],
  VICTORY: ['You won!', 'You completed the ten-target sequence.'],
};
export default function GameStatus({ status, compact = false }) {
  const [title, detail] = descriptions[status] || descriptions.READY;
  return compact
    ? <output className="status-cell"><span>Game status</span><strong><i />{status}</strong></output>
    : <div className="turn-card"><span className="eyebrow">{status}</span><strong>{title}</strong><p>{detail}</p></div>;
}
