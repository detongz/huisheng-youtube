import { DEMO_NOTES, DEMO_TITLE } from './demo.ts'
import { AppError } from './http.ts'
import { SAMPLE_VIDEO, type CaptionSource } from './shared.ts'

export interface Captions {
  text: string
  title: string
  source: CaptionSource
}

export const CAPTION_LIMIT = 100_000

export class CaptionUnavailableError extends AppError {
  constructor() {
    super(422, '未能读取这条视频的字幕或音轨。请用可公开访问的视频，或粘贴 YouTube 文字记录、SRT / VTT 字幕后重试。')
  }
}

interface Track { baseUrl: string; languageCode: string; kind?: string }
interface Player {
  videoDetails?: { title?: string }
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: Track[] } }
  playabilityStatus?: { status?: string; reason?: string }
}

export function extractPlayer(html: string): Player | undefined {
  const start = /(?:\bytInitialPlayerResponse\s*=|\["ytInitialPlayerResponse"\]\s*=)\s*\{/.exec(html)
  if (!start) return
  const begin = start.index + start[0].length - 1
  let depth = 0
  let quoted = false
  let escaped = false
  for (let index = begin; index < html.length; index++) {
    const char = html[index]
    if (quoted) {
      if (!escaped && char === '"') quoted = false
      escaped = !escaped && char === '\\'
    } else if (char === '"') {
      quoted = true
    } else if (char === '{') {
      depth++
    } else if (char === '}' && --depth === 0) {
      return JSON.parse(html.slice(begin, index + 1)) as Player
    }
  }
}

interface CaptionEvent { segs?: { utf8?: string }[]; aAppend?: number }

export function captionText(events: CaptionEvent[]): string {
  const lines: string[] = []
  for (const event of events) {
    const line = event.segs?.map(({ utf8 }) => utf8 ?? '').join('').replace(/\s+/g, ' ').trim()
    if (!line || line === lines.at(-1)) continue
    if (event.aAppend && lines.length) lines[lines.length - 1] += ` ${line}`
    else lines.push(line)
  }
  return lines.join('\n')
}

function trackScore(track: Track) {
  const language = track.languageCode?.toLowerCase() ?? ''
  return (language.startsWith('zh') ? 12 : language.startsWith('en') ? 8 : 0)
    + (track.kind === 'asr' ? 0 : 20)
}

async function onlineCaptions(id: string): Promise<Captions> {
  const signal = AbortSignal.timeout(12_000)
  const response = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, {
    signal,
    headers: { 'Accept-Language': 'en-US,en;q=0.8' },
  })
  if (!response.ok) throw new Error('Watch page unavailable')
  const player = extractPlayer(await response.text())
  const title = player?.videoDetails?.title ?? 'YouTube 视频'
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
  for (const track of [...tracks].sort((a, b) => trackScore(b) - trackScore(a)).slice(0, 3)) {
    try {
      const url = new URL(track.baseUrl)
      if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/api/timedtext') continue
      url.searchParams.set('fmt', 'json3')
      const result = await fetch(url, { signal, redirect: 'error' })
      if (!result.ok) continue
      const data = await result.json<{ events?: CaptionEvent[] }>()
      const text = captionText(data.events ?? [])
      if (text.length >= 20) return { text, title, source: 'youtube' }
    } catch {
      if (signal.aborted) break
    }
  }
  throw new Error('No usable captions')
}

export async function loadCaptions(id: string, pasted: string): Promise<Captions | null> {
  if (pasted) {
    return {
      text: pasted.replace(/^\s*WEBVTT[^\r\n]*|^\s*\d+\s*$|^.*-->.*$/gm, '').trim(),
      title: id === SAMPLE_VIDEO ? DEMO_TITLE : 'YouTube 视频',
      source: 'paste',
    }
  }
  try {
    return await onlineCaptions(id)
  } catch {
    if (id === SAMPLE_VIDEO) return { text: DEMO_NOTES, title: DEMO_TITLE, source: 'sample' }
    return null
  }
}
