export interface Section {
  id: string
  title: string
  body: string
}

export const QUESTIONS = ['who', 'what', 'when', 'where', 'why', 'how'] as const
export type Summary = Record<typeof QUESTIONS[number], string>
export type CaptionSource = 'youtube' | 'paste' | 'sample' | 'video'
export const SAMPLE_VIDEO = 'xRh2sVcNXQ8'

export type ArticleEvent =
  | { type: 'status'; message: string }
  | { type: 'source'; source: CaptionSource }
  | { type: 'delta'; text: string }
  | { type: 'done'; generationId: string }
  | { type: 'error'; message: string; code?: 'captions-unavailable' }

export function parseArticle(markdown: string) {
  const headings = [...markdown.matchAll(/^##[ \t]+([^\r\n]+)$/gm)]
  return {
    introduction: markdown.slice(0, headings[0]?.index ?? markdown.length).trim(),
    sections: headings.map((heading, index): Section => ({
      id: `section-${index + 1}`,
      title: heading[1].trim(),
      body: markdown.slice(heading.index + heading[0].length, headings[index + 1]?.index).trim(),
    })),
  }
}

export function youtubeId(input: string): string | null {
  try {
    const url = new URL(input.trim())
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null
    const path = url.pathname.split('/')
    const id = url.hostname === 'youtu.be' && path.length === 2 ? path[1]
      : ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)
        ? url.pathname === '/watch' ? url.searchParams.get('v')
          : ['shorts', 'live', 'embed'].includes(path[1]) && path.length === 3 ? path[2] : null
        : null
    return id && /^[\w-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}
