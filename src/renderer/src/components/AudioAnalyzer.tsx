import { useEffect, useRef, useState } from 'react'
import { Loader2, Radio, Copy, Check } from 'lucide-react'
import { api } from '../lib/api'

// Cooley-Tukey radix-2 FFT (in-place)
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

// International Morse Code table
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
      word
        .trim()
        .split(' ')
        .filter(Boolean)
        .map((sym) => MORSE_TABLE[sym] ?? '?')
        .join('')
    )
    .join(' ')
    .trim()
}

function detectMorse(samples: Float32Array, sampleRate: number): { code: string; text: string; unit: number } {
  const windowMs = 12
  const hopSamples = Math.max(1, Math.floor((windowMs / 1000) * sampleRate))

  // RMS envelope
  const rms: number[] = []
  for (let i = 0; i + hopSamples <= samples.length; i += hopSamples) {
    let sum = 0
    for (let j = i; j < i + hopSamples; j++) sum += samples[j] * samples[j]
    rms.push(Math.sqrt(sum / hopSamples))
  }

  const maxRms = Math.max(...rms)
  if (maxRms < 0.001) return { code: '', text: '(silence — no signal)', unit: 0 }

  const threshold = maxRms * 0.25

  // On/off segments
  type Seg = { on: boolean; dur: number }
  const segs: Seg[] = []
  let curOn = rms[0] > threshold
  let runLen = 1
  for (let i = 1; i < rms.length; i++) {
    const isOn = rms[i] > threshold
    if (isOn !== curOn) {
      segs.push({ on: curOn, dur: runLen * windowMs })
      curOn = isOn
      runLen = 1
    } else {
      runLen++
    }
  }
  if (runLen > 0) segs.push({ on: curOn, dur: runLen * windowMs })

  const onDurs = segs.filter((s) => s.on).map((s) => s.dur)
  if (onDurs.length === 0) return { code: '', text: '(no signal pulses detected)', unit: 0 }

  // Unit = shortest on-segment (dot duration), clamped
  const unit = Math.max(20, Math.min(...onDurs))

  let code = ''
  for (const seg of segs) {
    if (seg.on) {
      code += seg.dur < unit * 2 ? '.' : '-'
    } else {
      if (seg.dur > unit * 5) code += '   '
      else if (seg.dur > unit * 1.5) code += ' '
    }
  }

  code = code.trim()
  const text = decodeMorse(code)
  return { code, text, unit }
}

// Viridis-inspired color map: dark purple → blue → teal → green-yellow
function spectrogramColor(v: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0.0, [10, 5, 25]],
    [0.2, [40, 20, 120]],
    [0.4, [30, 100, 160]],
    [0.6, [30, 170, 130]],
    [0.8, [130, 210, 70]],
    [1.0, [253, 231, 37]],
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

function drawWaveform(canvas: HTMLCanvasElement, buf: AudioBuffer): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  ctx.fillStyle = '#070c18'
  ctx.fillRect(0, 0, width, height)

  const data = buf.getChannelData(0)
  const step = Math.max(1, Math.floor(data.length / width))
  const mid = height / 2

  // Center line
  ctx.strokeStyle = '#1e2d3d'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, mid)
  ctx.lineTo(width, mid)
  ctx.stroke()

  // Waveform (min/max per column for accuracy)
  ctx.strokeStyle = '#38bdf8'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let x = 0; x < width; x++) {
    let mn = 0
    let mx = 0
    const start = x * step
    const end = Math.min(start + step, data.length)
    for (let j = start; j < end; j++) {
      if (data[j] < mn) mn = data[j]
      if (data[j] > mx) mx = data[j]
    }
    const y1 = mid + mn * mid * 0.88
    const y2 = mid + mx * mid * 0.88
    ctx.moveTo(x + 0.5, y1)
    ctx.lineTo(x + 0.5, y2)
  }
  ctx.stroke()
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
  // Show 0 Hz → min(4 kHz, Nyquist)
  const maxFreqHz = Math.min(sampleRate / 2, 4000)
  const binCount = Math.floor((fftSize / 2) * (maxFreqHz / (sampleRate / 2)))

  // Pre-compute all columns and find global max for normalization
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

  // Draw
  const imgData = ctx.createImageData(1, height)
  for (let col = 0; col < width; col++) {
    const mags = allMags[col]
    for (let row = 0; row < height; row++) {
      const bin = Math.floor(((height - 1 - row) / height) * binCount)
      const normalized = Math.min(1, mags[bin] / globalMax)
      const logVal = Math.log10(1 + normalized * 9) // log scale
      const [r, g, b] = spectrogramColor(logVal)
      const idx = row * 4
      imgData.data[idx] = r
      imgData.data[idx + 1] = g
      imgData.data[idx + 2] = b
      imgData.data[idx + 3] = 255
    }
    ctx.putImageData(imgData, col, 0)
  }

  // Frequency axis labels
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

export function AudioAnalyzer({ path }: { path: string }): JSX.Element {
  const [tab, setTab] = useState<'waveform' | 'spectrogram' | 'morse'>('waveform')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [morseResult, setMorseResult] = useState<{ code: string; text: string; unit: number } | null>(null)
  const [morseRunning, setMorseRunning] = useState(false)
  const [copied, setCopied] = useState(false)
  const waveCanvasRef = useRef<HTMLCanvasElement>(null)
  const specCanvasRef = useRef<HTMLCanvasElement>(null)
  const audioBufferRef = useRef<AudioBuffer | null>(null)
  const [meta, setMeta] = useState<{ duration: number; sampleRate: number; channels: number } | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    setMorseResult(null)
    setMeta(null)
    audioBufferRef.current = null
    ;(async () => {
      try {
        const resp = await fetch(path)
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const arrayBuf = await resp.arrayBuffer()
        if (cancelled) return
        const audioCtx = new AudioContext()
        const audioBuf = await audioCtx.decodeAudioData(arrayBuf)
        await audioCtx.close()
        if (cancelled) return
        audioBufferRef.current = audioBuf
        setMeta({ duration: audioBuf.duration, sampleRate: audioBuf.sampleRate, channels: audioBuf.numberOfChannels })
        setLoading(false)
      } catch (e) {
        if (!cancelled) {
          setError(String((e as Error)?.message ?? e))
          setLoading(false)
        }
      }
    })()
    return () => { cancelled = true }
  }, [path])

  // Redraw canvas when tab becomes visible or audio loads
  useEffect(() => {
    const buf = audioBufferRef.current
    if (!buf || loading) return
    requestAnimationFrame(() => {
      if (tab === 'waveform' && waveCanvasRef.current) drawWaveform(waveCanvasRef.current, buf)
      if (tab === 'spectrogram' && specCanvasRef.current) drawSpectrogram(specCanvasRef.current, buf)
    })
  }, [tab, loading])

  const runMorse = (): void => {
    const buf = audioBufferRef.current
    if (!buf) return
    setMorseRunning(true)
    setMorseResult(null)
    setTimeout(() => {
      try {
        const result = detectMorse(buf.getChannelData(0), buf.sampleRate)
        setMorseResult(result)
      } catch {
        setMorseResult({ code: '', text: '(analysis failed)', unit: 0 })
      } finally {
        setMorseRunning(false)
      }
    }, 16)
  }

  const copyText = async (text: string): Promise<void> => {
    await api.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="space-y-3">
      {/* Native audio player */}
      <audio
        src={path}
        controls
        className="w-full rounded"
        style={{ height: '36px', accentColor: '#38bdf8' }}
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

      {!loading && !error && (
        <>
          {/* Tab bar */}
          <div className="flex gap-0 border-b border-ink-700">
            {(['waveform', 'spectrogram', 'morse'] as const).map((t) => (
              <button
                key={t}
                className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition-colors ${
                  tab === t
                    ? 'border-brand text-brand-glow'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
                onClick={() => setTab(t)}
              >
                {t === 'waveform' ? 'Waveform' : t === 'spectrogram' ? 'Spectrogram' : 'Morse Decode'}
              </button>
            ))}
          </div>

          {/* Waveform */}
          <div style={{ display: tab === 'waveform' ? 'block' : 'none' }}>
            <canvas
              ref={waveCanvasRef}
              width={320}
              height={90}
              className="w-full rounded border border-ink-800"
            />
          </div>

          {/* Spectrogram */}
          <div style={{ display: tab === 'spectrogram' ? 'block' : 'none' }}>
            <canvas
              ref={specCanvasRef}
              width={320}
              height={140}
              className="w-full rounded border border-ink-800"
            />
            <div className="text-[10px] text-slate-600 mt-0.5">
              Time → / Frequency ↑ (0 – {Math.min((meta?.sampleRate ?? 8000) / 2, 4000).toLocaleString()} Hz)
            </div>
          </div>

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
                    <div className="text-[11px] text-slate-500">
                      Detected unit duration: ~{morseResult.unit} ms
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
                          onClick={() => copyText(morseResult.text)}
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
                    Threshold-based — if the result is garbled, try normalizing the audio volume or removing noise before re-decoding.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* File metadata */}
          {meta && (
            <div className="text-[11px] text-slate-500 flex gap-3 flex-wrap">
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
