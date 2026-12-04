import assert from 'node:assert/strict'
import { test } from 'node:test'
import { captionText, extractPlayer } from '../src/captions.ts'
import { getVideoNotes, readGeminiKey, streamArticle, summarize, validateSummary } from '../src/gemini.ts'
import { parseArticle, QUESTIONS, youtubeId } from '../src/shared.ts'

test('accepts AI Studio authorization and legacy key formats', () => {
  const request = (key: string) => new Request('https://example.com', { headers: { 'X-Gemini-Key': key } })
  const authorizationKey = 'AQ.example-for-test_only-123456789'
  const legacyKey = 'AIzaExample-for-test_only-123456789'
  assert.equal(readGeminiKey(request(authorizationKey)), authorizationKey)
  assert.equal(readGeminiKey(request(legacyKey)), legacyKey)
  assert.equal(readGeminiKey(request('')), '')
  assert.throws(() => readGeminiKey(request('X-goog-api-key: ' + authorizationKey)), /密钥格式有误/)
})

test('accepts YouTube URL variants and rejects lookalike hosts', () => {
  assert.equal(youtubeId('https://www.youtube.com/watch?v=xRh2sVcNXQ8&t=1'), 'xRh2sVcNXQ8')
  assert.equal(youtubeId('https://youtu.be/xRh2sVcNXQ8?si=abc'), 'xRh2sVcNXQ8')
  assert.equal(youtubeId('https://m.youtube.com/shorts/xRh2sVcNXQ8'), 'xRh2sVcNXQ8')
  assert.equal(youtubeId('https://youtube.com.example.org/watch?v=xRh2sVcNXQ8'), null)
  assert.equal(youtubeId('https://youtu.be/xRh2sVcNXQ8/other'), null)
})

test('extracts nested player data and normalizes captions', () => {
  const title = 'A quote "near a }" and \\'
  const html = '<script>var ytInitialPlayerResponse = ' + JSON.stringify({ videoDetails: { title } }) + ';</script>'
  assert.equal(extractPlayer(html)?.videoDetails?.title, title)
  assert.equal(captionText([
    { segs: [{ utf8: ' first ' }, { utf8: '\nline' }] },
    { segs: [{ utf8: 'first line' }] },
    { segs: [{ utf8: 'continues' }], aAppend: 1 },
    {},
  ]), 'first line continues')
})

test('shares stable section identifiers between renderer and summary lookup', () => {
  const article = parseArticle('# 标题\n\n导言\n## 重复标题\n\n第一段\n## 重复标题\n\n第二段')
  assert.equal(article.introduction, '# 标题\n\n导言')
  assert.deepEqual(article.sections, [
    { id: 'section-1', title: '重复标题', body: '第一段' },
    { id: 'section-2', title: '重复标题', body: '第二段' },
  ])
})

const captions = { text: '视频资料', title: '视频', source: 'paste' as const }
const apiKey = 'test-key'
const model = 'gemini-3.1-flash-lite'
const summary = Object.fromEntries(QUESTIONS.map(question => [question, ' 原文依据 ']))

function sse(text: string, finishReason?: string) {
  return 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason }] }) + '\r\n\r\n'
}

test('yields the first Gemini delta before stream completion and forwards writing instructions', async t => {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(value) { controller = value } })
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(url, /:streamGenerateContent\?alt=sse$/)
    assert.equal(new Headers(options.headers).get('x-goog-api-key'), apiKey)
    assert.deepEqual(JSON.parse(JSON.parse(options.body as string).contents[0].parts[0].text), {
      videoTitle: '视频', source: 'paste', captions: '视频资料', requirements: '面向学生',
    })
    return new Response(body)
  })

  const result = streamArticle(apiKey, model, captions, '面向学生', new AbortController().signal)
  const first = encoder.encode(sse('你好'))
  const split = first.findIndex(byte => byte > 127) + 1
  controller.enqueue(first.slice(0, split))
  controller.enqueue(first.slice(split))
  assert.deepEqual(await result.next(), { value: '你好', done: false })
  controller.enqueue(encoder.encode(sse('世界', 'STOP')))
  controller.close()
  assert.deepEqual(await result.next(), { value: '世界', done: false })
  assert.equal((await result.next()).done, true)
})

test('passes a public YouTube video as Gemini media and reports a denied video', async t => {
  const notes = '图书馆延长了周末开放时间，并在官网收集对新增服务的预约数据。'
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(url, /:generateContent$/)
    const { contents } = JSON.parse(options.body as string)
    assert.equal(contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=JIB8CJ1xB4I')
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: notes }] } }] })
  })
  const signal = new AbortController().signal
  assert.deepEqual(await getVideoNotes(apiKey, model, 'JIB8CJ1xB4I', signal), {
    text: notes, title: 'YouTube 视频', source: 'video',
  })
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }))
  await assert.rejects(getVideoNotes(apiKey, model, 'JIB8CJ1xB4I', signal), /未能读取这条视频/)
})

test('fails the stream when Gemini closes before reporting completion', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(sse('部分正文')))
  const result = streamArticle(apiKey, model, captions, '', new AbortController().signal)
  assert.equal((await result.next()).value, '部分正文')
  await assert.rejects(result.next(), /未完成/)
})

test('requests all six summary fields using full and chapter context', async t => {
  const section = { id: 'section-2', title: '本章', body: '内容' }
  const article = '完整文章'
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.match(url, /:generateContent$/)
    const request = JSON.parse(options.body as string)
    assert.deepEqual(request.generationConfig.responseJsonSchema.required, QUESTIONS)
    assert.deepEqual(JSON.parse(request.contents[0].parts[0].text), {
      videoTitle: '视频', captions: '视频资料', article, section,
    })
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(summary) }] } }] })
  })
  assert.deepEqual(await summarize(apiKey, model, captions, article, section), validateSummary(summary))
  assert.throws(() => validateSummary({ who: '人物' }), /缺少字段/)
})
