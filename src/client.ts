import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { readLines } from './http.ts'
import { parseArticle, QUESTIONS, SAMPLE_VIDEO, youtubeId, type ArticleEvent, type Summary } from './shared.ts'

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const form = get<HTMLFormElement>('composer')
const video = get<HTMLInputElement>('video')
const requirements = get<HTMLTextAreaElement>('requirements')
const captions = get<HTMLTextAreaElement>('captions')
const key = get<HTMLInputElement>('key')
const advanced = get<HTMLDetailsElement>('advanced')
const generate = get<HTMLButtonElement>('generate')
const demo = get<HTMLButtonElement>('demo')
const status = get('status')
const errorBox = get('form-error')
const readerError = get('reader-error')
const readerErrorMessage = get('reader-error-message')
const readerRetry = get<HTMLAnchorElement>('reader-retry')
const readerLabel = get('reader-label')
const article = get('article')
const sourceLink = get<HTMLAnchorElement>('source-link')
const sampleSource = get<HTMLAnchorElement>('sample-source')
const demoContent = article.cloneNode(true) as HTMLElement

const sampleUrl = `https://www.youtube.com/watch?v=${SAMPLE_VIDEO}`
let markdown = ''
let showingDemo = true
let generationId = ''
let demoId: Promise<string> | undefined
let serverKey = false
let keyUsed = ''
let frame = 0

void fetch('/api/config').then(response => response.json()).then(config => {
  serverKey = config.serverKey === true
  get('key-settings').hidden = serverKey
}).catch(() => {})

async function post(path: string, apiKey = '', data?: object) {
  const headers = new Headers()
  if (apiKey) headers.set('X-Gemini-Key', apiKey)
  if (data) headers.set('Content-Type', 'application/json')
  const response = await fetch(path, { method: 'POST', headers, body: data && JSON.stringify(data) })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.error ?? '服务暂时无法响应，请重试。')
  }
  return response
}

function html(text: string) {
  return DOMPurify.sanitize(marked.parse(text, { async: false }), {
    ALLOWED_TAGS: ['h1', 'h2', 'h3', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'blockquote', 'br', 'hr'],
    ALLOWED_ATTR: [],
  })
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

function demoGeneration() {
  demoId ??= post('/api/demo').then(response => response.json())
    .then(data => data.generationId as string)
    .catch(error => { demoId = undefined; throw error })
  return demoId
}

async function toggleSummary(button: HTMLButtonElement, panel: HTMLElement, sectionId: string) {
  if (!panel.hidden) {
    panel.hidden = true
    button.setAttribute('aria-expanded', 'false')
    return
  }
  panel.hidden = false
  button.setAttribute('aria-expanded', 'true')
  if (panel.dataset.loaded) return
  panel.replaceChildren(make('p', 'pending', '正在获取章节总结…'))
  button.disabled = true
  try {
    const useDemo = showingDemo
    const id = useDemo ? await demoGeneration() : generationId
    const response = await post(`/api/articles/${id}/sections/${sectionId}/summary`, useDemo ? '' : keyUsed || key.value.trim())
    const summary = await response.json() as Summary
    const grid = make('dl')
    for (const question of QUESTIONS) {
      grid.append(make('dt', '', question[0].toUpperCase() + question.slice(1)), make('dd', '', summary[question]))
    }
    panel.replaceChildren(grid)
    panel.dataset.loaded = 'true'
  } catch (error) {
    panel.replaceChildren(make('p', 'summary-error', error instanceof Error ? error.message : '总结加载失败。'))
  } finally {
    button.disabled = false
  }
}

function bindSummary(button: HTMLButtonElement, panel: HTMLElement, sectionId: string) {
  button.hidden = false
  button.addEventListener('click', () => void toggleSummary(button, panel, sectionId))
}

function bindDemo() {
  for (const button of article.querySelectorAll<HTMLButtonElement>('[data-section]')) {
    const sectionId = button.dataset.section
    if (sectionId) bindSummary(button, get(sectionId), sectionId)
  }
}

function render() {
  const parsed = parseArticle(markdown)
  const intro = make('div', 'article-intro')
  intro.innerHTML = html(parsed.introduction)
    .replace('<h1>', '<h2 class="article-title">').replace('</h1>', '</h2>')
  if (!markdown) intro.append(make('p', 'pending', '文章内容会在这里逐段显示。'))
  const children: HTMLElement[] = [intro]
  for (const section of parsed.sections) {
    const chapter = make('section', 'chapter')
    const title = make('h3')
    title.innerHTML = html(section.title).replace(/^<p>|<\/p>\s*$/g, '')
    const header = make('div', 'chapter-header')
    header.append(title)
    chapter.append(header)
    if (generationId) {
      const button = make('button', 'summary-button', '5W1H')
      button.type = 'button'
      button.setAttribute('aria-label', `${title.textContent}的 5W1H 总结`)
      button.setAttribute('aria-expanded', 'false')
      button.setAttribute('aria-controls', section.id)
      const panel = make('div', 'summary-panel')
      panel.id = section.id
      panel.hidden = true
      panel.setAttribute('aria-live', 'polite')
      bindSummary(button, panel, section.id)
      header.append(button)
      chapter.append(panel)
    }
    const body = make('div')
    body.innerHTML = html(section.body)
    chapter.append(body)
    children.push(chapter)
  }
  article.replaceChildren(...children)
}

function source(id: string, label: string) {
  sourceLink.hidden = false
  sourceLink.href = `https://www.youtube.com/watch?v=${id}`
  sourceLink.textContent = label
}

function flashError(message: string) {
  errorBox.hidden = !message
  errorBox.textContent = message
}

readerRetry.addEventListener('click', event => {
  if (readerRetry.hash !== '#captions') return
  event.preventDefault()
  advanced.open = true
  captions.focus()
})

demo.addEventListener('click', () => {
  video.value = sampleUrl
  captions.value = ''
  showingDemo = true
  generationId = ''
  flashError('')
  readerError.hidden = true
  status.textContent = '示例文章'
  source(SAMPLE_VIDEO, 'a16z 原视频')
  sampleSource.hidden = false
  article.replaceChildren(...Array.from(demoContent.childNodes, child => child.cloneNode(true)))
  bindDemo()
})

form.addEventListener('submit', async event => {
  event.preventDefault()
  const id = youtubeId(video.value)
  const apiKey = key.value.trim()
  flashError('')
  if (!id) return flashError('请输入有效的 YouTube 视频链接。')
  if (!apiKey && !serverKey) {
    advanced.open = true
    key.focus()
    return flashError('填写 Gemini API 密钥即可开始生成，也可以先使用示例视频。')
  }

  readerError.hidden = true
  showingDemo = false
  sampleSource.hidden = true
  generationId = ''
  keyUsed = apiKey
  markdown = ''
  generate.disabled = demo.disabled = true
  article.setAttribute('aria-busy', 'true')
  source(id, '原视频')
  status.textContent = '正在连接…'
  render()
  readerLabel.focus({ preventScroll: true })
  readerLabel.scrollIntoView({ block: 'center' })
  let captionUnavailable = false
  try {
    const response = await post('/api/articles', apiKey, {
      url: video.value, requirements: requirements.value, captions: captions.value,
    })
    if (!response.body) throw new Error('连接没有返回文章内容。')
    for await (const line of readLines(response.body)) {
      if (!line) continue
      const update = JSON.parse(line) as ArticleEvent
      if (update.type === 'status') status.textContent = update.message
      if (update.type === 'source') {
        const labels = { youtube: 'YouTube 在线字幕', paste: '手动提供的字幕', sample: '内置访谈节选纪要', video: 'Gemini 从视频提取的对话纪要' }
        source(id, `${labels[update.source]} · 原视频`)
      }
      if (update.type === 'delta') {
        status.textContent = '正在生成…'
        markdown += update.text
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; render() })
      }
      if (update.type === 'done') generationId = update.generationId
      if (update.type === 'error') {
        captionUnavailable = update.code === 'captions-unavailable'
        throw new Error(update.message)
      }
    }
    if (!generationId) throw new Error('连接提前结束，请重新生成。')
    status.textContent = '生成完成'
  } catch (error) {
    status.textContent = '生成中断'
    readerRetry.href = captionUnavailable ? '#captions' : '#converter'
    readerRetry.textContent = captionUnavailable ? '粘贴字幕重试' : '返回转换器'
    readerError.hidden = false
    readerErrorMessage.textContent = error instanceof Error ? error.message : '生成失败，请重试。'
  } finally {
    cancelAnimationFrame(frame)
    frame = 0
    render()
    article.removeAttribute('aria-busy')
    generate.disabled = demo.disabled = false
  }
})

bindDemo()
