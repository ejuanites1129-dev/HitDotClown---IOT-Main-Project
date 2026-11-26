export default function Target({ number, state = 'inactive', disabled, onHit }) {
  return <button type="button" className={'target-card is-' + state}
    aria-label={'Hit target ' + number} aria-pressed={state === 'active'} disabled={disabled} onClick={() => onHit(number)}>
    <span className="target-light" /><img src="/assets/images/clown-target.png" alt="" width="1024" height="1024" draggable={false} />
    <span className="impact-ring" aria-hidden="true" /><span className="target-number"><small>Target</small>{number}</span>
  </button>;
}
