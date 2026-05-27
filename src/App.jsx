import { useState } from 'react'
import ScriptEditor from './components/ScriptEditor'
import Teleprompter from './components/Teleprompter'

const DEFAULT_SCRIPT = `Welcome to Clarity Teleprompter.

This is your script. You can edit this text in the editor before starting.

Your camera will appear behind this text so you can maintain eye contact with the lens while reading.

Tap the screen to pause or resume scrolling. Use the controls at the bottom to adjust speed and font size.

Add your own content here to get started. The text will scroll smoothly from bottom to top at your chosen speed.

Good luck with your recording!`

export default function App() {
  const [screen, setScreen] = useState('editor') // 'editor' | 'teleprompter'
  const [script, setScript] = useState(DEFAULT_SCRIPT)

  return (
    <div style={{ width: '100%', height: '100%' }}>
      {screen === 'editor' ? (
        <ScriptEditor
          script={script}
          onScriptChange={setScript}
          onStart={() => setScreen('teleprompter')}
        />
      ) : (
        <Teleprompter
          script={script}
          onExit={() => setScreen('editor')}
        />
      )}
    </div>
  )
}
