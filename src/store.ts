import { DurableObject } from 'cloudflare:workers'
import type { Captions } from './captions.ts'
import { DEMO_SUMMARIES } from './demo.ts'
import { summarize } from './gemini.ts'
import { AppError } from './http.ts'
import { parseArticle, type Summary } from './shared.ts'

export interface Env {
  ASSETS: Fetcher
  GENERATIONS: DurableObjectNamespace<GenerationStore>
  GEMINI_MODEL: string
  GEMINI_API_KEY?: string
}

interface Generation {
  article: string
  captions: Captions
  expiresAt: number
  demo?: boolean
}

type SummaryResult = { summary: Summary } | { status: number; message: string }

export class GenerationStore extends DurableObject<Env> {
  private pending = new Map<string, Promise<SummaryResult>>()

  async save(article: string, captions: Captions, demo = false) {
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000
    await this.ctx.storage.transaction(async storage => {
      await storage.setAlarm(expiresAt)
      await storage.put<Generation>('generation', { article, captions, expiresAt, demo })
    })
  }

  async summary(sectionId: string, providedKey: string): Promise<SummaryResult> {
    const generation = await this.ctx.storage.get<Generation>('generation')
    if (!generation || generation.expiresAt <= Date.now()) {
      return { status: 404, message: '生成记录已失效，请重新生成。' }
    }
    const sections = parseArticle(generation.article).sections
    const section = sections.find(item => item.id === sectionId)
    if (!section) return { status: 404, message: '未找到这个章节。' }
    if (generation.demo) return { summary: DEMO_SUMMARIES[sections.indexOf(section)] }
    const key = providedKey || this.env.GEMINI_API_KEY
    if (!key) return { status: 400, message: '请提供 Gemini API 密钥后重试。' }
    const cacheKey = `summary:${sectionId}`
    const existing = await this.ctx.storage.get<Summary>(cacheKey)
    if (existing) return { summary: existing }
    const inflight = this.pending.get(cacheKey)
    if (inflight) return inflight
    const pending = summarize(key, this.env.GEMINI_MODEL, generation.captions, generation.article, section)
      .then(async summary => {
        if (generation.expiresAt > Date.now()) await this.ctx.storage.put(cacheKey, summary)
        return { summary }
      })
      .catch(error => error instanceof AppError
        ? { status: error.status, message: error.message }
        : { status: 502, message: '章节总结暂时无法生成，请重试。' })
      .finally(() => this.pending.delete(cacheKey))
    this.pending.set(cacheKey, pending)
    return pending
  }

  async alarm() {
    await this.ctx.storage.deleteAll()
  }
}
