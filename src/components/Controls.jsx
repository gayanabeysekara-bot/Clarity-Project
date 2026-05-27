import styles from './Controls.module.css'

export default function Controls({
  visible,
  isPlaying,
  isDone,
  speed,
  fontSize,
  isMirrored,
  cameraError,
  onPlay,
  onSpeedUp,
  onSpeedDown,
  onFontUp,
  onFontDown,
  onMirrorToggle,
  onRestart,
  onExit,
}) {
  return (
    <>
      {/* Camera error banner */}
      {cameraError && (
        <div className={styles.cameraError} data-controls>
          📵 {cameraError}
        </div>
      )}

      {/* Top bar: exit + mirror */}
      <div className={`${styles.topBar} ${visible ? styles.visible : styles.hidden}`} data-controls>
        <button className={styles.iconBtn} onClick={onExit} aria-label="Exit">
          ✕
        </button>
        <button
          className={`${styles.iconBtn} ${isMirrored ? styles.active : ''}`}
          onClick={onMirrorToggle}
          aria-label="Mirror text"
        >
          ⇆
        </button>
      </div>

      {/* Center play/pause tap hint */}
      {!isPlaying && !isDone && (
        <div className={styles.tapHint} onClick={onPlay} data-controls>
          <div className={styles.playBtn}>▶</div>
          <span>Tap to start</span>
        </div>
      )}

      {/* Done state */}
      {isDone && (
        <div className={styles.doneOverlay} data-controls>
          <div className={styles.doneCard}>
            <div className={styles.doneIcon}>✓</div>
            <p className={styles.doneText}>Script Complete</p>
            <button className={styles.restartBtn} onClick={onRestart}>
              Restart
            </button>
            <button className={styles.exitDoneBtn} onClick={onExit}>
              Edit Script
            </button>
          </div>
        </div>
      )}

      {/* Bottom controls bar */}
      {!isDone && (
        <div className={`${styles.bottomBar} ${visible ? styles.visible : styles.hidden}`} data-controls>
          {/* Speed */}
          <div className={styles.controlGroup}>
            <span className={styles.controlLabel}>Speed</span>
            <div className={styles.controlRow}>
              <button className={styles.controlBtn} onClick={onSpeedDown} aria-label="Slower">−</button>
              <span className={styles.controlValue}>{speed.toFixed(1)}×</span>
              <button className={styles.controlBtn} onClick={onSpeedUp} aria-label="Faster">+</button>
            </div>
          </div>

          {/* Play/Pause */}
          <button
            className={styles.mainPlayBtn}
            onClick={onPlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? '⏸' : '▶'}
          </button>

          {/* Font size */}
          <div className={styles.controlGroup}>
            <span className={styles.controlLabel}>Size</span>
            <div className={styles.controlRow}>
              <button className={styles.controlBtn} onClick={onFontDown} aria-label="Smaller text">A−</button>
              <span className={styles.controlValue}>{fontSize}</span>
              <button className={styles.controlBtn} onClick={onFontUp} aria-label="Larger text">A+</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
