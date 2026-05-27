import styles from './ScriptEditor.module.css'

export default function ScriptEditor({ script, onScriptChange, onStart }) {
  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.logo}>
          <span className={styles.logoIcon}>🎥</span>
          <span className={styles.logoText}>Clarity</span>
        </div>
        <p className={styles.subtitle}>Teleprompter</p>
      </div>

      <div className={styles.editorArea}>
        <label className={styles.label}>Your Script</label>
        <textarea
          className={styles.textarea}
          value={script}
          onChange={(e) => onScriptChange(e.target.value)}
          placeholder="Type or paste your script here..."
          spellCheck
        />
        <p className={styles.hint}>
          {script.trim().split(/\s+/).filter(Boolean).length} words
        </p>
      </div>

      <button
        className={styles.startBtn}
        onClick={onStart}
        disabled={!script.trim()}
      >
        Start Recording
      </button>

      <p className={styles.cameraNote}>
        Camera access will be requested when you start
      </p>
    </div>
  )
}
