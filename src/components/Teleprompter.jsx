import { useState, useEffect, useRef, useCallback } from 'react'
import styles from './Teleprompter.module.css'
import CameraFeed from './CameraFeed'
import Controls from './Controls'

const MIN_SPEED = 0.3
const MAX_SPEED = 8
const SPEED_STEP = 0.3
const MIN_FONT = 18
const MAX_FONT = 52
const FONT_STEP = 4

export default function Teleprompter({ script, onExit }) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState(2.5)       // px per frame at 60fps
  const [fontSize, setFontSize] = useState(28)
  const [showControls, setShowControls] = useState(true)
  const [isDone, setIsDone] = useState(false)
  const [cameraError, setCameraError] = useState(null)
  const [isMirrored, setIsMirrored] = useState(false)

  const scrollRef = useRef(null)
  const rafRef = useRef(null)
  const controlsTimerRef = useRef(null)
  const isPlayingRef = useRef(false)
  const speedRef = useRef(speed)

  // Keep refs in sync
  useEffect(() => { isPlayingRef.current = isPlaying }, [isPlaying])
  useEffect(() => { speedRef.current = speed }, [speed])

  // Auto-hide controls after 3s of inactivity
  const resetControlsTimer = useCallback(() => {
    setShowControls(true)
    clearTimeout(controlsTimerRef.current)
    if (isPlayingRef.current) {
      controlsTimerRef.current = setTimeout(() => setShowControls(false), 3000)
    }
  }, [])

  // Animation loop
  useEffect(() => {
    const loop = () => {
      if (isPlayingRef.current && scrollRef.current) {
        const el = scrollRef.current
        el.scrollTop += speedRef.current
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
          isPlayingRef.current = false
          setIsPlaying(false)
          setIsDone(true)
          setShowControls(true)
          return
        }
      }
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(rafRef.current)
  }, [])

  // Show controls when paused
  useEffect(() => {
    if (!isPlaying) {
      setShowControls(true)
      clearTimeout(controlsTimerRef.current)
    } else {
      resetControlsTimer()
    }
  }, [isPlaying, resetControlsTimer])

  const handleTap = useCallback(() => {
    if (isDone) return
    setIsPlaying(prev => !prev)
  }, [isDone])

  const handleScreenTouch = useCallback((e) => {
    // Ignore taps on control buttons
    if (e.target.closest('[data-controls]')) return
    resetControlsTimer()
  }, [resetControlsTimer])

  const handleRestart = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    setIsDone(false)
    setIsPlaying(false)
    setShowControls(true)
  }

  return (
    <div
      className={styles.container}
      onTouchStart={handleScreenTouch}
      onClick={handleScreenTouch}
    >
      {/* Camera background */}
      <CameraFeed
        onError={setCameraError}
        mirrored={isMirrored}
      />

      {/* Dark gradient overlay for readability */}
      <div className={styles.overlay} />

      {/* Scrolling script */}
      <div
        ref={scrollRef}
        className={styles.scriptContainer}
        onClick={handleTap}
        style={{ fontSize: `${fontSize}px` }}
      >
        <div className={styles.scriptPadding} />
        <p className={styles.scriptText}>
          {script}
        </p>
        <div className={styles.scriptEnd}>
          <span>✓ End of script</span>
        </div>
        <div className={styles.scriptPaddingBottom} />
      </div>

      {/* Focus line */}
      <div className={styles.focusLine} />

      {/* Controls overlay */}
      <Controls
        visible={showControls}
        isPlaying={isPlaying}
        isDone={isDone}
        speed={speed}
        fontSize={fontSize}
        isMirrored={isMirrored}
        cameraError={cameraError}
        onPlay={handleTap}
        onSpeedUp={() => setSpeed(s => Math.min(MAX_SPEED, +(s + SPEED_STEP).toFixed(1)))}
        onSpeedDown={() => setSpeed(s => Math.max(MIN_SPEED, +(s - SPEED_STEP).toFixed(1)))}
        onFontUp={() => setFontSize(f => Math.min(MAX_FONT, f + FONT_STEP))}
        onFontDown={() => setFontSize(f => Math.max(MIN_FONT, f - FONT_STEP))}
        onMirrorToggle={() => setIsMirrored(m => !m)}
        onRestart={handleRestart}
        onExit={onExit}
      />
    </div>
  )
}
