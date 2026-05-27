import { useEffect, useRef } from 'react'
import styles from './CameraFeed.module.css'

export default function CameraFeed({ onError, mirrored }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',  // front camera
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Camera error:', err)
          onError(err.name === 'NotAllowedError'
            ? 'Camera permission denied'
            : 'Camera unavailable')
        }
      }
    }

    startCamera()

    return () => {
      cancelled = true
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop())
        streamRef.current = null
      }
    }
  }, [onError])

  return (
    <video
      ref={videoRef}
      className={`${styles.video} ${mirrored ? styles.mirrored : ''}`}
      autoPlay
      playsInline
      muted
    />
  )
}
