export default function ControlButtons({ canStart, onStart, onReset, disabled = false }) {
  return <div className="control-buttons">
    <button type="button" className="start-button" disabled={disabled || !canStart} onClick={onStart}>Start game</button>
    <button type="button" className="reset-button" disabled={disabled} onClick={onReset}>Reset game</button>
  </div>;
}
