import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { Loader2, Radio, Copy, Check, Play, Pause, Volume2, Flag, X, SkipBack, Mic } from 'lucide-react'
import { api } from '../lib/api'

// ─── FFT / DSP helpers ───────────────────────────────────────────────────────

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wRe = Math.cos(ang)
    const wIm = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cRe = 1
      let cIm = 0
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + len / 2] * cRe - im[i + j + len / 2] * cIm
        const vIm = re[i + j + len / 2] * cIm + im[i + j + len / 2] * cRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + len / 2] = uRe - vRe
        im[i + j + len / 2] = uIm - vIm
        const nCRe = cRe * wRe - cIm * wIm
        cIm = cRe * wIm + cIm * wRe
        cRe = nCRe
      }
    }
  }
}

function hann(n: number): Float64Array {
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)))
  return w
}

// ─── Morse ───────────────────────────────────────────────────────────────────

const MORSE_TABLE: Record<string, string> = {
  '.-': 'A', '-...': 'B', '-.-.': 'C', '-..': 'D', '.': 'E',
  '..-.': 'F', '--.': 'G', '....': 'H', '..': 'I', '.---': 'J',
  '-.-': 'K', '.-..': 'L', '--': 'M', '-.': 'N', '---': 'O',
  '.--.': 'P', '--.-': 'Q', '.-.': 'R', '...': 'S', '-': 'T',
  '..-': 'U', '...-': 'V', '.--': 'W', '-..-': 'X', '-.--': 'Y',
  '--..': 'Z', '-----': '0', '.----': '1', '..---': '2', '...--': '3',
  '....-': '4', '.....': '5', '-....': '6', '--...': '7', '---..': '8',
  '----.': '9', '.-.-.-': '.', '--..--': ',', '..--..': '?',
  '.----.': "'", '-.-.--': '!', '-..-.': '/', '-.--.': '(',
  '-.--.-': ')', '.-...': '&', '---...': ':', '-.-.-.': ';',
  '-...-': '=', '.-.-.': '+', '-....-': '-', '..--.-': '_',
  '.-..-.': '"', '...-..-': '$', '.--.-.': '@',
}

function decodeMorse(code: string): string {
  return code
    .trim()
    .split('   ')
    .map((word) =>
      word.trim().split(' ').filter(Boolean)
        .map((sym) => MORSE_TABLE[sym] ?? '?').join('')
    )
    .join(' ')
    .trim()
}

// Find dominant CW carrier frequency in the 200–3000 Hz band.
function findCarrierHz(samples: Float32Array, sampleRate: number): number {
  const fftSize = 4096
  const bins = new Float64Array(fftSize / 2)
  const re = new Float64Array(fftSize)
  const im = new Float64Array(fftSize)
  const numFrames = Math.floor(samples.length / fftSize)
  if (numFrames === 0) return 700
  for (let f = 0; f < numFrames; f++) {
    for (let i = 0; i < fftSize; i++) { re[i] = samples[f * fftSize + i]; im[i] = 0 }
    fft(re, im)
    for (let i = 0; i < fftSize / 2; i++) bins[i] += re[i] * re[i] + im[i] * im[i]
  }
  const minBin = Math.ceil(200 * fftSize / sampleRate)
  const maxBin = Math.floor(3000 * fftSize / sampleRate)
  let peak = minBin
  for (let i = minBin + 1; i <= maxBin && i < bins.length; i++) {
    if (bins[i] > bins[peak]) peak = i
  }
  return Math.round((peak * sampleRate) / fftSize)
}

// Goertzel algorithm: energy at exactly targetHz for each windowSamples-sized frame.
// Vastly more selective than broadband RMS — speech energy at 700 Hz is near zero.
function goertzelEnergy(samples: Float32Array, targetHz: number, sampleRate: number, winSamples: number): number[] {
  const k = Math.round(winSamples * targetHz / sampleRate)
  const omega = (2 * Math.PI * k) / winSamples
  const coeff = 2 * Math.cos(omega)
  const out: number[] = []
  for (let start = 0; start + winSamples <= samples.length; start += winSamples) {
    let s1 = 0, s2 = 0
    for (let i = start; i < start + winSamples; i++) {
      const s0 = samples[i] + coeff * s1 - s2; s2 = s1; s1 = s0
    }
    out.push(s1 * s1 + s2 * s2 - coeff * s1 * s2)
  }
  return out
}

function detectMorse(buf: AudioBuffer): { code: string; text: string; unit: number; carrierHz: number } {
  const samples = buf.getChannelData(0)
  const sampleRate = buf.sampleRate
  const windowMs = 10
  const winSamples = Math.max(1, Math.floor((windowMs / 1000) * sampleRate))

  // Auto-detect CW carrier, then measure energy only at that frequency.
  // Eliminates broadband speech energy that poisoned the previous RMS approach.
  const carrierHz = findCarrierHz(samples, sampleRate)
  const energy = goertzelEnergy(samples, carrierHz, sampleRate, winSamples)

  const maxE = Math.max(...energy)
  if (maxE < 1e-8) return { code: '', text: '(silence — no signal)', unit: 0, carrierHz }

  // Triangle-kernel smoothing (1-2-3-2-1 weights)
  const smooth = energy.map((_, i) => {
    let s = 0, w = 0
    for (let k = -2; k <= 2; k++) {
      const wk = 3 - Math.abs(k)
      s += energy[Math.max(0, Math.min(energy.length - 1, i + k))] * wk; w += wk
    }
    return s / w
  })

  // Threshold: 30th-percentile noise floor + 35% of dynamic range above it
  const sorted = [...smooth].sort((a, b) => a - b)
  const floor = sorted[Math.floor(sorted.length * 0.30)]
  const threshold = floor + (maxE - floor) * 0.35

  type Seg = { on: boolean; dur: number }
  const segs: Seg[] = []
  let curOn = smooth[0] > threshold
  let runLen = 1
  for (let i = 1; i < smooth.length; i++) {
    const isOn = smooth[i] > threshold
    if (isOn !== curOn) { segs.push({ on: curOn, dur: runLen * windowMs }); curOn = isOn; runLen = 1 }
    else runLen++
  }
  if (runLen > 0) segs.push({ on: curOn, dur: runLen * windowMs })

  const MIN_NOISE_MS = 25
  const onDurs = segs.filter(s => s.on && s.dur >= MIN_NOISE_MS).map(s => s.dur)
  if (onDurs.length === 0) return { code: '', text: '(no signal pulses detected)', unit: 0, carrierHz }

  const unit = Math.max(40, Math.min(...onDurs))

  let code = ''
  for (const seg of segs) {
    if (seg.on) {
      if (seg.dur < MIN_NOISE_MS) continue
      code += seg.dur < unit * 2 ? '.' : '-'
    } else {
      if (seg.dur > unit * 6) code += '   '
      else if (seg.dur > unit * 2) code += ' '
    }
  }
  code = code.trim()
  return { code, text: decodeMorse(code), unit, carrierHz }
}

// ─── Canvas drawing ───────────────────────────────────────────────────────────

function drawWaveform(canvas: HTMLCanvasElement, buf: AudioBuffer): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  ctx.fillStyle = '#070c18'
  ctx.fillRect(0, 0, width, height)
  const data = buf.getChannelData(0)
  const step = Math.max(1, Math.floor(data.length / width))
  const mid = height / 2
  ctx.strokeStyle = '#1e2d3d'
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(width, mid); ctx.stroke()
  ctx.strokeStyle = '#38bdf8'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let x = 0; x < width; x++) {
    let mn = 0, mx = 0
    const start = x * step
    const end = Math.min(start + step, data.length)
    for (let j = start; j < end; j++) {
      if (data[j] < mn) mn = data[j]
      if (data[j] > mx) mx = data[j]
    }
    ctx.moveTo(x + 0.5, mid + mn * mid * 0.88)
    ctx.lineTo(x + 0.5, mid + mx * mid * 0.88)
  }
  ctx.stroke()
}

function spectrogramColor(v: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0.0, [10, 5, 25]], [0.2, [40, 20, 120]], [0.4, [30, 100, 160]],
    [0.6, [30, 170, 130]], [0.8, [130, 210, 70]], [1.0, [253, 231, 37]],
  ]
  for (let i = 1; i < stops.length; i++) {
    const [t0, c0] = stops[i - 1]
    const [t1, c1] = stops[i]
    if (v <= t1) {
      const t = (v - t0) / (t1 - t0)
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * t),
        Math.round(c0[1] + (c1[1] - c0[1]) * t),
        Math.round(c0[2] + (c1[2] - c0[2]) * t),
      ]
    }
  }
  return [253, 231, 37]
}

function drawSpectrogram(canvas: HTMLCanvasElement, audioBuf: AudioBuffer): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  ctx.fillStyle = '#070c18'
  ctx.fillRect(0, 0, width, height)
  const samples = audioBuf.getChannelData(0)
  const sampleRate = audioBuf.sampleRate
  const fftSize = 1024
  const hannWin = hann(fftSize)
  const hopSize = Math.max(1, Math.floor(samples.length / width))
  const maxFreqHz = Math.min(sampleRate / 2, 4000)
  const binCount = Math.floor((fftSize / 2) * (maxFreqHz / (sampleRate / 2)))
  const allMags: Float64Array[] = []
  let globalMax = 1e-10
  for (let col = 0; col < width; col++) {
    const re = new Float64Array(fftSize)
    const im = new Float64Array(fftSize)
    const offset = col * hopSize
    for (let i = 0; i < fftSize; i++) {
      const si = offset + i
      re[i] = (si < samples.length ? samples[si] : 0) * hannWin[i]
    }
    fft(re, im)
    const mags = new Float64Array(binCount)
    for (let i = 0; i < binCount; i++) {
      mags[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i])
      if (mags[i] > globalMax) globalMax = mags[i]
    }
    allMags.push(mags)
  }
  const imgData = ctx.createImageData(1, height)
  for (let col = 0; col < width; col++) {
    const mags = allMags[col]
    for (let row = 0; row < height; row++) {
      const bin = Math.floor(((height - 1 - row) / height) * binCount)
      const normalized = Math.min(1, mags[bin] / globalMax)
      const logVal = Math.log10(1 + normalized * 9)
      const [r, g, b] = spectrogramColor(logVal)
      const idx = row * 4
      imgData.data[idx] = r; imgData.data[idx + 1] = g; imgData.data[idx + 2] = b; imgData.data[idx + 3] = 255
    }
    ctx.putImageData(imgData, col, 0)
  }
  ctx.fillStyle = 'rgba(148,163,184,0.7)'
  ctx.font = '9px monospace'
  const freqLabels = [500, 1000, 2000, 3000, 4000].filter((f) => f <= maxFreqHz)
  for (const hz of freqLabels) {
    const y = height - Math.round((hz / maxFreqHz) * height)
    ctx.fillText(`${hz >= 1000 ? hz / 1000 + 'k' : hz}`, 2, y - 1)
    ctx.fillStyle = 'rgba(30,45,61,0.5)'
    ctx.fillRect(0, y, width, 1)
    ctx.fillStyle = 'rgba(148,163,184,0.7)'
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatTime(s: number): string {
  if (!isFinite(s) || s < 0) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}

function mimeForPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = {
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
    m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
    opus: 'audio/ogg; codecs=opus', webm: 'audio/webm',
  }
  return map[ext] ?? 'audio/mpeg'
}

type Marker = { id: string; time: number; label: string }

// ─── Component ───────────────────────────────────────────────────────────────

export function AudioAnalyzer({ path, standalone = false }: { path: string; standalone?: boolean }): JSX.Element {
  const audioRef = useRef<HTMLAudioElement>(null)
  const waveContainerRef = useRef<HTMLDivElement>(null)
  const waveCanvasRef = useRef<HTMLCanvasElement>(null)
  const specCanvasRef = useRef<HTMLCanvasElement>(null)
  const audioBufferRef = useRef<AudioBuffer | null>(null)

  const [canvasW, setCanvasW] = useState(320)
  const waveH = standalone ? 120 : 80
  const specH = standalone ? 220 : 140

  const [tab, setTab] = useState<'spectrogram' | 'morse' | 'transcribe'>('spectrogram')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [playError, setPlayError] = useState('')
  const [meta, setMeta] = useState<{ duration: number; sampleRate: number; channels: number } | null>(null)

  // Playback state
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [speed, setSpeed] = useState(1)
  const [markers, setMarkers] = useState<Marker[]>([])

  // Analysis state
  const [morseResult, setMorseResult] = useState<{ code: string; text: string; unit: number; carrierHz: number } | null>(null)
  const [morseRunning, setMorseRunning] = useState(false)
  const [transcript, setTranscript] = useState<string | null>(null)
  const [transcribing, setTranscribing] = useState(false)
  const [transcriptError, setTranscriptError] = useState('')
  const [copied, setCopied] = useState(false)

  // Measure the waveform container width for sharp canvas rendering
  useLayoutEffect(() => {
    const el = waveContainerRef.current
    if (!el) return
    const obs = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0]?.contentRect.width ?? 0)
      if (w > 0) setCanvasW(w)
    })
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Load audio + analysis data when path changes
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    setPlayError('')
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setMorseResult(null)
    setTranscript(null)
    setTranscriptError('')
    setMeta(null)
    audioBufferRef.current = null

    // Reset the audio element cleanly — removeAttribute avoids the transient
    // empty-string-src that would trigger "URL safety check" on the page URL.
    const el = audioRef.current
    if (el) {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }

    ;(async () => {
      try {
        const b64 = await api.files.readBytes(path)
        if (cancelled) return
        if (!b64) throw new Error('File not found in media store')

        // Set src imperatively + call load() so the element re-attempts loading
        // from a clean state. data: URL is always safe — no scheme safety check.
        if (audioRef.current) {
          audioRef.current.src = `data:${mimeForPath(path)};base64,${b64}`
          audioRef.current.load()
        }

        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const audioCtx = new AudioContext()
        const audioBuf = await audioCtx.decodeAudioData(bytes.buffer.slice(0))
        await audioCtx.close()
        if (cancelled) return

        audioBufferRef.current = audioBuf
        setMeta({ duration: audioBuf.duration, sampleRate: audioBuf.sampleRate, channels: audioBuf.numberOfChannels })
        setLoading(false)
      } catch (e) {
        if (!cancelled) { setError(String((e as Error)?.message ?? e)); setLoading(false) }
      }
    })()

    return () => { cancelled = true }
  }, [path])

  // Draw waveform (always, on load) and spectrogram (on tab switch or canvas resize)
  useEffect(() => {
    const buf = audioBufferRef.current
    if (!buf || loading) return
    requestAnimationFrame(() => {
      if (waveCanvasRef.current) drawWaveform(waveCanvasRef.current, buf)
      if (tab === 'spectrogram' && specCanvasRef.current) drawSpectrogram(specCanvasRef.current, buf)
    })
  }, [tab, loading, canvasW])

  // Seek by clicking the waveform
  const handleWaveformClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current
    if (!a || !duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    a.currentTime = Math.max(0, Math.min(duration, ((e.clientX - rect.left) / rect.width) * duration))
  }, [duration])

  const togglePlay = async (): Promise<void> => {
    const a = audioRef.current
    if (!a) return
    setPlayError('')
    if (a.paused) {
      try {
        await a.play()
      } catch (e) {
        setPlayError(`Playback failed: ${(e as Error)?.message ?? String(e)}`)
      }
    } else {
      a.pause()
    }
  }

  const addMarker = () => {
    const t = audioRef.current?.currentTime ?? 0
    setMarkers((ms) => [...ms, { id: `${Date.now()}`, time: t, label: '' }])
  }

  const runMorse = () => {
    const buf = audioBufferRef.current
    if (!buf) return
    setMorseRunning(true)
    setMorseResult(null)
    setTimeout(() => {
      try {
        setMorseResult(detectMorse(buf))
      } catch {
        setMorseResult({ code: '', text: '(analysis failed)', unit: 0, carrierHz: 0 })
      } finally {
        setMorseRunning(false)
      }
    }, 16)
  }

  const runTranscribe = async () => {
    setTranscribing(true)
    setTranscriptError('')
    const result = await api.audio.transcribe(path)
    if ('error' in result) {
      setTranscriptError(result.error)
    } else {
      setTranscript(result.text)
    }
    setTranscribing(false)
  }

  const copyText = async (text: string) => {
    await api.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0

  return (
    <div className="space-y-3">
      {/* src is managed imperatively — never set via JSX to avoid transient empty-src errors */}
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrentTime(0) }}
        onError={(e) => {
          const el = e.currentTarget as HTMLAudioElement
          // Only surface errors for our data URL — ignore reset/empty-src noise
          if (!el.src.startsWith('data:')) return
          const err = el.error
          setPlayError(err ? `Audio error: ${err.message}` : 'Audio element error')
        }}
      />

      {loading && (
        <div className="flex items-center gap-2 text-sm text-slate-400 py-2">
          <Loader2 size={14} className="animate-spin" /> Decoding audio…
        </div>
      )}

      {error && (
        <div className="text-xs text-warn bg-warn/10 rounded px-2 py-1.5">
          Could not decode audio: {error}
        </div>
      )}

      {playError && (
        <div className="text-xs text-warn bg-warn/10 rounded px-2 py-1.5">
          {playError}
        </div>
      )}

      {!loading && !error && (
        <>
          {/* Waveform — doubles as seek bar */}
          <div
            ref={waveContainerRef}
            className="relative cursor-col-resize select-none"
            onClick={handleWaveformClick}
            title="Click to seek"
          >
            <canvas
              ref={waveCanvasRef}
              width={canvasW}
              height={waveH}
              className="w-full rounded border border-ink-800 block"
            />
            {/* Playhead */}
            {duration > 0 && (
              <div
                className="absolute top-0 bottom-0 w-px bg-red-400/80 pointer-events-none"
                style={{ left: `${progress}%` }}
              />
            )}
            {/* Markers */}
            {markers.map((m) => (
              <div
                key={m.id}
                className="absolute top-0 bottom-0 w-px bg-yellow-400/70 pointer-events-none"
                style={{ left: `${duration > 0 ? (m.time / duration) * 100 : 0}%` }}
                title={m.label || formatTime(m.time)}
              />
            ))}
          </div>

          {/* Playback controls */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              {/* Restart */}
              <button
                onClick={() => { if (audioRef.current) { audioRef.current.currentTime = 0 } }}
                className="text-slate-500 hover:text-slate-300 transition-colors"
                title="Restart"
              >
                <SkipBack size={13} />
              </button>

              {/* Play / Pause */}
              <button
                onClick={togglePlay}
                className="w-7 h-7 grid place-items-center rounded-full bg-brand/20 text-brand-glow hover:bg-brand/30 transition-colors shrink-0"
                title={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
              </button>

              {/* Time */}
              <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>

              {/* Flag current time */}
              <button
                onClick={addMarker}
                className="ml-auto flex items-center gap-1 text-[10px] text-slate-500 hover:text-yellow-400 border border-ink-600 hover:border-yellow-400/40 rounded px-1.5 py-0.5 transition-colors"
                title="Flag this timestamp"
              >
                <Flag size={10} /> Flag
              </button>
            </div>

            {/* Volume + Speed */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center gap-1.5">
                <Volume2 size={11} className="text-slate-500 shrink-0" />
                <input
                  type="range" min="0" max="1" step="0.05" value={volume}
                  onChange={(e) => {
                    const v = +e.target.value
                    setVolume(v)
                    if (audioRef.current) audioRef.current.volume = v
                  }}
                  className="flex-1 h-1 accent-sky-400"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500 shrink-0">Speed</span>
                <select
                  value={speed}
                  onChange={(e) => {
                    const s = +e.target.value
                    setSpeed(s)
                    if (audioRef.current) audioRef.current.playbackRate = s
                  }}
                  className="flex-1 bg-ink-900 text-[11px] text-slate-300 border border-ink-700 rounded px-1 py-0.5"
                >
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => (
                    <option key={v} value={v}>{v}×</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Marker list */}
          {markers.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-ink-700">
              <div className="flex items-center justify-between">
                <span className="label !mb-0 text-yellow-500/80">Flagged timestamps</span>
                <button
                  onClick={() => setMarkers([])}
                  className="text-[10px] text-slate-600 hover:text-danger transition-colors"
                >
                  clear all
                </button>
              </div>
              {[...markers].sort((a, b) => a.time - b.time).map((m, i) => (
                <div key={m.id} className="flex items-center gap-1.5 text-xs">
                  <button
                    className="font-mono text-sky-400 hover:text-sky-300 shrink-0 text-[11px] tabular-nums"
                    onClick={() => { if (audioRef.current) audioRef.current.currentTime = m.time }}
                    title="Jump to"
                  >
                    {formatTime(m.time)}
                  </button>
                  <input
                    value={m.label}
                    onChange={(e) =>
                      setMarkers((ms) => ms.map((mm, ii) => ii === i ? { ...mm, label: e.target.value } : mm))
                    }
                    placeholder="add note…"
                    className="flex-1 bg-transparent text-slate-300 outline-none text-[11px] min-w-0 border-b border-transparent focus:border-ink-600 placeholder:text-slate-600"
                  />
                  <button
                    onClick={() => setMarkers((ms) => ms.filter((mm) => mm.id !== m.id))}
                    className="text-slate-600 hover:text-danger shrink-0 transition-colors"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Analysis tabs */}
          <div className="flex gap-0 border-b border-ink-700">
            {(['spectrogram', 'morse', 'transcribe'] as const).map((t) => (
              <button
                key={t}
                className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition-colors ${
                  tab === t
                    ? 'border-brand text-brand-glow'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
                onClick={() => setTab(t)}
              >
                {t === 'spectrogram' ? 'Spectrogram' : t === 'morse' ? 'Morse Decode' : 'Transcribe'}
              </button>
            ))}
          </div>

          {/* Spectrogram */}
          {tab === 'spectrogram' && (
            <div>
              <canvas
                ref={specCanvasRef}
                width={canvasW}
                height={specH}
                className="w-full rounded border border-ink-800"
              />
              <div className="text-[10px] text-slate-600 mt-0.5">
                Time → / Frequency ↑ (0 – {Math.min((meta?.sampleRate ?? 8000) / 2, 4000).toLocaleString()} Hz)
              </div>
            </div>
          )}

          {/* Morse decoder */}
          {tab === 'morse' && (
            <div className="space-y-3">
              <p className="text-[11px] text-slate-500">
                Detects on/off tone patterns using energy thresholding and decodes International Morse Code.
                Works best with clean CW recordings with minimal background noise.
              </p>
              <button
                className="btn-ghost border border-ink-600 text-xs w-full justify-center disabled:opacity-50"
                onClick={runMorse}
                disabled={morseRunning}
              >
                {morseRunning
                  ? <><Loader2 size={13} className="animate-spin" /> Analyzing…</>
                  : <><Radio size={13} /> Decode Morse Code</>}
              </button>

              {morseResult && (
                <div className="space-y-2">
                  {morseResult.unit > 0 && (
                    <div className="text-[11px] text-slate-500 flex gap-3">
                      <span>Unit: ~{morseResult.unit} ms</span>
                      {morseResult.carrierHz > 0 && (
                        <span>Carrier: ~{morseResult.carrierHz} Hz</span>
                      )}
                    </div>
                  )}
                  <div>
                    <div className="label">Morse sequence</div>
                    <div className="text-xs font-mono text-slate-300 break-all bg-ink-950 rounded p-2 max-h-24 overflow-y-auto leading-relaxed">
                      {morseResult.code || '(nothing detected)'}
                    </div>
                  </div>
                  <div>
                    <div className="label flex items-center gap-2">
                      Decoded text
                      {morseResult.text && !morseResult.text.startsWith('(') && (
                        <button
                          className="ml-auto flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-300"
                          onClick={() => copyText(morseResult!.text)}
                          title="Copy decoded text"
                        >
                          {copied ? <Check size={10} className="text-ok" /> : <Copy size={10} />}
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                    <div className="text-sm text-slate-200 font-mono break-all bg-ink-950 rounded p-2 min-h-[2rem]">
                      {morseResult.text || '(nothing decoded)'}
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Threshold-based — if the result is garbled, try normalizing the audio volume or lowering playback speed before re-decoding.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Transcribe */}
          {tab === 'transcribe' && (
            <div className="space-y-3">
              <p className="text-[11px] text-slate-500">
                Transcribes speech to text using OpenAI Whisper. Requires an OpenAI API key configured in Settings → API Keys.
              </p>
              <button
                className="btn-ghost border border-ink-600 text-xs w-full justify-center disabled:opacity-50"
                onClick={runTranscribe}
                disabled={transcribing}
              >
                {transcribing
                  ? <><Loader2 size={13} className="animate-spin" /> Transcribing…</>
                  : <><Mic size={13} /> Transcribe Audio</>}
              </button>

              {transcriptError && (
                <div className="text-[11px] text-danger bg-danger/10 rounded p-2">{transcriptError}</div>
              )}

              {transcript !== null && !transcriptError && (
                <div className="space-y-1">
                  <div className="label flex items-center gap-2">
                    Transcript
                    {transcript && (
                      <button
                        className="ml-auto flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-300"
                        onClick={() => copyText(transcript!)}
                        title="Copy transcript"
                      >
                        {copied ? <Check size={10} className="text-ok" /> : <Copy size={10} />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                  <div className="text-sm text-slate-200 bg-ink-950 rounded p-2 min-h-[2rem] whitespace-pre-wrap leading-relaxed">
                    {transcript || '(no speech detected)'}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* File metadata */}
          {meta && (
            <div className="text-[11px] text-slate-500 flex gap-3 flex-wrap border-t border-ink-700 pt-2">
              <span>{meta.duration.toFixed(2)} s</span>
              <span>{(meta.sampleRate / 1000).toFixed(1)} kHz</span>
              <span>{meta.channels}ch</span>
            </div>
          )}
        </>
      )}
    </div>
  )
}
