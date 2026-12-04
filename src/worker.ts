import { CAPTION_LIMIT, CaptionUnavailableError, loadCaptions } from './captions.ts'
import { DEMO_ARTICLE, DEMO_NOTES, DEMO_TITLE } from './demo.ts'
import { getVideoNotes, readGeminiKey, streamArticle } from './gemini.ts'
import { AppError, json, parseInput } from './http.ts'
import { parseArticle, youtubeId, type ArticleEvent } from './shared.ts'
import type { Env } from './store.ts'

export { GenerationStore } from './store.ts'

function field(input: Record<string, unknown>, name: string, max: number, label: string) {
  const value = input[name] ?? ''
  if (typeof value !== 'string' || value.length > max) throw new AppError(400, `${label}格式有误或过长。`)
  return value.trim()
}

async function articleResponse(request: Request, env: Env) {
  const input = await parseInput(request)
  const id = youtubeId(field(input, 'url', 2048, '视频链接'))
  if (!id) throw new AppError(400, '请输入有效的 YouTube 视频链接。')
  const requirements = field(input, 'requirements', 1500, '生成要求')
  const pasted = field(input, 'captions', CAPTION_LIMIT, '字幕')
  const key = readGeminiKey(request) || env.GEMINI_API_KEY
  if (!key) throw new AppError(400, '请填写 Gemini API 密钥，或者先查看示例文章。')

  const abort = new AbortController()
  const signal = AbortSignal.any([request.signal, abort.signal, AbortSignal.timeout(120_000)])
  const generationId = crypto.randomUUID()
  const encoder = new TextEncoder()
  async function* events(): AsyncGenerator<ArticleEvent> {
    try {
      yield { type: 'status', message: '正在读取视频字幕…' }
      let captions = await loadCaptions(id!, pasted)
      if (!captions) {
        yield { type: 'status', message: '未取到字幕，正在尝试从公开视频提取对话…' }
        captions = await getVideoNotes(key!, env.GEMINI_MODEL, id!, signal)
      }
      if (captions.text.length > CAPTION_LIMIT) throw new AppError(422, '字幕超过 10 万字符，请选取相关片段后手动提供。')
      if (captions.text.length < 20) throw new AppError(422, '字幕内容太短，请提供至少 20 字。')
      yield { type: 'source', source: captions.source }
      yield { type: 'status', message: 'Gemini 正在整理对话…' }
      let article = ''
      for await (const text of streamArticle(key!, env.GEMINI_MODEL, captions, requirements, signal)) {
        article += text
        yield { type: 'delta', text }
      }
      const parsed = parseArticle(article)
      if (!parsed.introduction.startsWith('# ') || !parsed.sections.length || parsed.sections.some(section => !section.body)) {
        throw new AppError(502, 'Gemini 未返回完整的文章章节，请重试。')
      }
      await env.GENERATIONS.getByName(generationId).save(article, captions)
      yield { type: 'done', generationId }
    } catch (error) {
      yield {
        type: 'error',
        code: error instanceof CaptionUnavailableError ? 'captions-unavailable' : undefined,
        message: error instanceof AppError ? error.message : '文章生成中断，请稍后重试。',
      }
    }
  }
  const iterator = events()
  return new Response(new ReadableStream({
    async pull(controller) {
      const { value, done } = await iterator.next()
      if (done) controller.close()
      else controller.enqueue(encoder.encode(JSON.stringify(value) + '\n'))
    },
    async cancel() {
      abort.abort()
      await iterator.return(undefined)
    },
  }), {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform' },
  })
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url)
    const suppliedOrigin = request.headers.get('Origin')
    try {
      if (request.method === 'GET' && pathname === '/api/config') return json({ serverKey: !!env.GEMINI_API_KEY })
      if (request.method !== 'POST') return json({ error: '未找到此接口。' }, 404)
      if (suppliedOrigin && suppliedOrigin !== new URL(request.url).origin) throw new AppError(403, '请求来源有误。')
      if (pathname === '/api/articles') return await articleResponse(request, env)
      if (pathname === '/api/demo') {
        const generationId = crypto.randomUUID()
        await env.GENERATIONS.getByName(generationId).save(DEMO_ARTICLE, {
          text: DEMO_NOTES, title: DEMO_TITLE, source: 'sample',
        }, true)
        return json({ article: DEMO_ARTICLE, generationId })
      }
      const summary = /^\/api\/articles\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/sections\/(section-[1-9]\d{0,2})\/summary$/.exec(pathname)
      if (summary) {
        const result = await env.GENERATIONS.getByName(summary[1]).summary(summary[2], readGeminiKey(request))
        return 'summary' in result ? json(result.summary) : json({ error: result.message }, result.status)
      }
      return json({ error: '未找到此接口。' }, 404)
    } catch (error) {
      return error instanceof AppError ? json({ error: error.message }, error.status) : json({ error: '服务暂时无法响应，请稍后重试。' }, 500)
    }
  },
} satisfies ExportedHandler<Env>
