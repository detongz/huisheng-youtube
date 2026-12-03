export class AppError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function parseInput(request: Request): Promise<Record<string, unknown>> {
  if (!request.body) throw new AppError(400, '请求内容为空。')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let length = 0
  let text = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 450_000) throw new AppError(413, '请求内容过长。')
      text += decoder.decode(value, { stream: true })
    }
    const value: unknown = JSON.parse(text + decoder.decode())
    if (typeof value !== 'object' || !value || Array.isArray(value)) throw new Error()
    return value as Record<string, unknown>
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (error instanceof AppError) throw error
    throw new AppError(400, '请求格式有误。')
  } finally {
    reader.releaseLock()
  }
}

export async function* readLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) yield line.replace(/\r$/, '')
    }
    pending += decoder.decode()
    if (pending) yield pending
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
