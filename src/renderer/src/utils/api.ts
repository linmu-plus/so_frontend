/** 后端 API 基础地址 */
// 在开发环境下，为了解决跨域(CORS)问题，我们改为空字符串，配合 Vite 的 server.proxy 转发到 8080 端口。
// 在生产环境下（electron 打包后），由于运行在 file:// 或特殊协议中，建议使用完整的绝对路径或者依靠后端 CORS。
const BASE_URL = import.meta.env.DEV ? '' : 'http://localhost:8080'

/** 默认请求超时时间（毫秒） */
const DEFAULT_TIMEOUT = 30_000

/**
 * 通用 JSON 请求。
 *
 * @param path    API 路径（如 /api/v1/sessions/list）
 * @param options 原生 fetch 选项（method、body 等）
 * @returns 解析后的 JSON 响应
 */
export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT)

  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      headers: { 'Content-Type': 'application/json', ...options?.headers },
      signal: controller.signal,
      ...options,
    })

    if (!res.ok) {
      const errorText = await res.text().catch(() => '')
      throw new Error(`API Error [${res.status}]: ${errorText || res.statusText}`)
    }

    const text = await res.text()
    return text ? JSON.parse(text) as T : (undefined as unknown as T)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`请求超时 (${DEFAULT_TIMEOUT / 1000}s): ${path}`)
    }
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * SSE 事件回调参数。
 *
 * 每个事件由 event 名和 data 数据两部分组成。
 */
export interface SSEEvent {
  /** 事件名（如 text_delta / reasoning_delta / tool_call / done / error） */
  event: string
  /** 事件数据（已解析的 JSON 对象，或原始字符串） */
  data: unknown
}

/**
 * SSE 流式请求（用于 Agent 对话的打字机效果）。
 *
 * 后端 POST /api/agent/chat 返回 text/event-stream，
 * 每个事件格式如下：
 *
 * ```
 * event: text_delta
 * data: {"content":"让我"}
 *
 * ```
 *
 * 本方法解析 event 和 data 两行，按双换行分割事件块，
 * 每收到一个事件就调用 onEvent 回调。
 *
 * @param path     API 路径（如 /api/agent/chat）
 * @param body     请求体
 * @param onEvent  收到事件时的回调
 * @param signal   可选的 AbortSignal，用于取消请求
 */
export async function apiSSE(
  path: string,
  body: unknown,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    const errorText = await res.text().catch(() => '')
    throw new Error(`SSE Error [${res.status}]: ${errorText || res.statusText}`)
  }

  const reader = res.body?.getReader()
  if (!reader) {
    throw new Error('响应体为空，无法建立 SSE 连接')
  }

  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })

      // SSE 事件以双换行分隔，按此切分出完整的事件块
      const blocks = buffer.split('\n\n')
      // 最后一块可能不完整，保留到下次循环
      buffer = blocks.pop() || ''

      for (const block of blocks) {
        const event = parseSSEBlock(block)
        if (event) {
          onEvent(event)
        }
      }
    }

    // 处理缓冲区中剩余的最后一个事件块
    if (buffer.trim()) {
      const event = parseSSEBlock(buffer)
      if (event) {
        onEvent(event)
      }
    }
  } finally {
    reader.releaseLock()
  }
}

/**
 * 解析单个 SSE 事件块。
 *
 * 一个事件块可能包含多行：
 * - `event: xxx` → 事件名
 * - `data: xxx`  → 事件数据
 *
 * @param block 事件块文本
 * @returns 解析后的事件对象，若无法解析则返回 null
 */
function parseSSEBlock(block: string): SSEEvent | null {
  let eventName = 'message' // 默认事件名
  const dataLines: string[] = []

  for (const line of block.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('event:')) {
      eventName = trimmed.slice(6).trim()
    } else if (trimmed.startsWith('data:')) {
      dataLines.push(trimmed.slice(5).trim())
    }
  }

  if (dataLines.length === 0) return null

  const rawData = dataLines.join('\n')

  // 尝试解析为 JSON，失败则保留原始字符串
  let parsedData: unknown
  try {
    parsedData = JSON.parse(rawData)
  } catch {
    parsedData = rawData
  }

  return { event: eventName, data: parsedData }
}

/**
 * 便捷 POST 请求（body 自动 JSON 序列化）。
 */
export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, {
    method: 'POST',
    body: body ? JSON.stringify(body) : undefined,
  })
}

/**
 * 便捷 PUT 请求（body 自动 JSON 序列化）。
 *
 * 用于后端 PUT /api/config/{key} 等单项更新接口。
 */
export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, {
    method: 'PUT',
    body: body ? JSON.stringify(body) : undefined,
  })
}