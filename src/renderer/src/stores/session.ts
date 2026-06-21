import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, apiSSE } from '@/utils/api'
import type { SSEEvent } from '@/utils/api'
import type {
  Conversation,
  ConversationDetail,
  Turn,
  TurnDetail,
  Message,
  ChatRequest,
  RenameConversationRequest,
  RenameConversationResponse,
  DeleteConversationResponse,
  ListConversationsResponse,
  SSEConversationCreatedData,
  SSETextDeltaData,
  SSEToolCallData,
  SSEToolResultData,
  SSEDoneData,
  SSEErrorData,
} from '@/types'

/**
 * 流式对话回调集合。
 *
 * 调用 streamMessage 时传入，用于接收后端 SSE 推送的各类事件。
 */
export interface StreamCallbacks {
  /** 新建会话时触发，返回会话 ID */
  onConversationCreated?: (data: SSEConversationCreatedData) => void
  /** 文本增量（打字机效果） */
  onTextDelta?: (data: SSETextDeltaData) => void
  /** 思维链增量（深度思考模式） */
  onReasoningDelta?: (data: SSETextDeltaData) => void
  /** LLM 请求工具调用 */
  onToolCall?: (data: SSEToolCallData) => void
  /** 工具执行完成 */
  onToolResult?: (data: SSEToolResultData) => void
  /** 对话结束 */
  onDone?: (data: SSEDoneData) => void
  /** 发生错误 */
  onError?: (data: SSEErrorData) => void
}

/**
 * 会话管理 Store。
 *
 * 对接后端 AgentController：
 * - POST /api/agent/chat              → 流式对话（SSE）
 * - GET  /api/agent/conversations     → 列出会话
 * - GET  /api/agent/conversations/:id → 获取会话详情
 * - DELETE /api/agent/conversations/:id → 删除会话
 * - PATCH /api/agent/conversations/:id/title → 重命名会话
 */
export const useSessionStore = defineStore('session', () => {
  /** 会话列表 */
  const conversations = ref<Conversation[]>([])
  /** 当前活跃会话 ID */
  const activeConversationId = ref<number | null>(null)
  /** 当前会话的消息列表（拍平展示，按 turn 顺序拼接） */
  const messages = ref<Message[]>([])
  /** 当前会话的完整 turn 树（用于分支切换） */
  const turnDetails = ref<TurnDetail[]>([])
  /** 当前会话信息（含后端的 currentLeafTurnId） */
  const activeConversation = ref<Conversation | null>(null)
  /**
   * 前端本地维护的当前叶子节点 turn ID。
   *
   * 与后端的 currentLeafTurnId 独立：
   * - 后端的 currentLeafTurnId 决定新消息默认追加位置
   * - 前端的 activeLeafTurnId 决定当前展示哪个分支路径
   *
   * 切换分支时只更新此值，不调用后端 API。
   * 发送新消息时，如果使用了 parentTurnId，后端会自动更新 currentLeafTurnId。
   */
  const activeLeafTurnId = ref<number | null>(null)
  /** 是否正在等待 AI 回复 */
  const isLoading = ref(false)
  /** 是否正在流式接收文本 */
  const isStreaming = ref(false)
  /** 当前页码 */
  const page = ref(1)
  /** 每页大小 */
  const size = ref(20)

  /** AbortController，用于取消正在进行的 SSE 请求 */
  let abortController: AbortController | null = null

  /**
   * 获取会话列表。
   *
   * 对应 GET /api/agent/conversations?page=&size=
   */
  async function fetchConversations(pageNum = 1, sizeNum = 20): Promise<void> {
    page.value = pageNum
    size.value = sizeNum
    const res = await api<ListConversationsResponse>(
      `/api/agent/conversations?page=${pageNum}&size=${sizeNum}`,
    )
    conversations.value = res.data
  }

  /**
   * 获取会话详情（含完整消息链）。
   *
   * 对应 GET /api/agent/conversations/{id}
   * 后端返回树形 turn 结构，前端根据 currentLeafTurnId
   * 选择当前分支路径，只展示该路径上的消息。
   */
  async function fetchConversationDetail(conversationId: number): Promise<void> {
    const res = await api<ConversationDetail>(
      `/api/agent/conversations/${conversationId}`,
    )
    activeConversationId.value = conversationId
    activeConversation.value = res.conversation
    turnDetails.value = res.turns

    // 初始化前端叶子节点为后端的 currentLeafTurnId
    activeLeafTurnId.value = res.conversation.currentLeafTurnId

    // 根据当前激活的叶子节点，沿 parentTurnId 回溯确定分支路径
    applyBranchPath()
  }

  /**
   * 根据 activeLeafTurnId 确定当前分支路径，过滤出该路径上的消息。
   *
   * 算法：
   * 1. 从 activeLeafTurnId 开始，沿 parentTurnId 回溯到根节点，收集路径上的 turnId
   * 2. 只展示路径上的 turn 的消息
   * 3. 按 depth 排序 turn，turn 内按 turnSequence 排序消息
   */
  function applyBranchPath(): void {
    if (turnDetails.value.length === 0) {
      messages.value = []
      return
    }

    // 如果没有叶子节点信息，展示所有消息（降级方案）
    if (activeLeafTurnId.value === null || !activeConversation.value) {
      const allMessages: Message[] = []
      for (const td of turnDetails.value) {
        // 按 turnSequence 排序 turn 内的消息
        const sorted = [...td.messages].sort((a, b) => a.turnSequence - b.turnSequence)
        allMessages.push(...sorted)
      }
      messages.value = allMessages
      return
    }

    const leafTurnId = activeLeafTurnId.value

    // 构建 turnId → TurnDetail 映射
    const turnMap = new Map<number, TurnDetail>()
    for (const td of turnDetails.value) {
      turnMap.set(td.turn.id, td)
    }

    // 从叶子节点回溯到根节点，收集路径上的 turnId
    const pathSet = new Set<number>()
    let currentId: number | null = leafTurnId
    while (currentId !== null) {
      pathSet.add(currentId)
      const td = turnMap.get(currentId)
      if (td) {
        currentId = td.turn.parentTurnId
      } else {
        break
      }
    }

    // 只保留路径上的 turn 的消息
    const pathMessages: Message[] = []
    // 按 depth 排序确保 turn 顺序正确，同 depth 按 branchIndex 排序
    const sortedTurns = turnDetails.value
      .filter((td) => pathSet.has(td.turn.id))
      .sort((a, b) => a.turn.depth - b.turn.depth || a.turn.branchIndex - b.turn.branchIndex)
    for (const td of sortedTurns) {
      // turn 内消息按 turnSequence 排序
      const sorted = [...td.messages].sort((a, b) => a.turnSequence - b.turnSequence)
      pathMessages.push(...sorted)
    }
    messages.value = pathMessages
  }

  /**
   * 获取某个 turn 的所有子分支（按 branchIndex 排序）。
   *
   * 用于在 UI 上显示分支切换器。
   *
   * @param parentTurnId 父 turn ID
   * @returns 子 turn 列表（含 turn 信息和消息）
   */
  function getChildBranches(parentTurnId: number | null): TurnDetail[] {
    return turnDetails.value
      .filter((td) => td.turn.parentTurnId === parentTurnId)
      .sort((a, b) => a.turn.branchIndex - b.turn.branchIndex)
  }

  /**
   * 切换到指定分支（纯前端操作，不调用后端 API）。
   *
   * 更新 activeLeafTurnId 并重新应用分支路径。
   * 后端的 currentLeafTurnId 不受影响，只在发送新消息时通过
   * parentTurnId 告知后端从哪个 turn 继续。
   *
   * @param targetTurnId 要切换到的 turn ID（作为新的叶子节点）
   */
  function switchBranch(targetTurnId: number): void {
    activeLeafTurnId.value = targetTurnId
    applyBranchPath()
  }

  /**
   * 发送消息（流式对话）。
   *
   * 对应 POST /api/agent/chat，使用 SSE 接收增量响应。
   * 支持新建会话（conversationId 为 null）和继续会话两种模式。
   *
   * @param userInput       用户输入文本
   * @param callbacks       SSE 事件回调集合
   * @param options         额外选项（thinkingMode、reasoningEffort 等）
   * @returns 新建的会话 ID（如果是新建会话），否则返回 null
   */
  async function streamMessage(
    userInput: string,
    callbacks: StreamCallbacks,
    options?: {
      thinkingMode?: boolean
      reasoningEffort?: 'high' | 'max'
      maxToolRounds?: number
      debug?: boolean
      /** 父轮次 ID，用于从指定 turn 继续对话（重编辑/分支） */
      parentTurnId?: number | null
    },
  ): Promise<number | null> {
    // 构建请求体
    const requestBody: ChatRequest = {
      message: userInput,
      conversationId: activeConversationId.value,
      parentTurnId: options?.parentTurnId ?? undefined,
      thinkingMode: options?.thinkingMode ?? false,
      reasoningEffort: options?.reasoningEffort,
      maxToolRounds: options?.maxToolRounds,
      debug: options?.debug,
    }

    // 先在本地添加用户消息（乐观更新）
    const tempUserMsg: Message = {
      id: -Date.now(), // 临时负数 ID，避免与后端 ID 冲突
      turnId: -1,
      role: 'user',
      content: userInput,
      reasoningContent: null,
      toolName: null,
      toolCallId: null,
      toolCallsJson: null,
      turnSequence: messages.value.length,
      promptTokens: null,
      completionTokens: null,
      modelName: null,
      createdAt: Date.now(),
    }
    messages.value.push(tempUserMsg)

    isLoading.value = true
    isStreaming.value = true
    abortController = new AbortController()

    let newConversationId: number | null = null

    try {
      await apiSSE(
        '/api/agent/chat',
        requestBody,
        (event: SSEEvent) => {
          handleSSEEvent(event, callbacks, (id) => {
            newConversationId = id
            activeConversationId.value = id
          })
        },
        abortController.signal,
      )
    } catch (error) {
      // 如果是用户主动取消，不报错
      if (error instanceof DOMException && error.name === 'AbortError') {
        return newConversationId
      }
      throw error
    } finally {
      isLoading.value = false
      isStreaming.value = false
      abortController = null
      // 刷新会话列表（标题可能已更新）
      fetchConversations(page.value, size.value).catch(() => {})
    }

    return newConversationId
  }

  /**
   * 处理单个 SSE 事件，分发到对应回调。
   *
   * @param event     SSE 事件
   * @param callbacks  回调集合
   * @param onCreated  新建会话时的额外处理（设置 activeConversationId）
   */
  function handleSSEEvent(
    event: SSEEvent,
    callbacks: StreamCallbacks,
    onCreated: (id: number) => void,
  ): void {
    switch (event.event) {
      case 'conversation_created': {
        const data = event.data as SSEConversationCreatedData
        onCreated(data.conversationId)
        callbacks.onConversationCreated?.(data)
        break
      }
      case 'text_delta': {
        callbacks.onTextDelta?.(event.data as SSETextDeltaData)
        break
      }
      case 'reasoning_delta': {
        callbacks.onReasoningDelta?.(event.data as SSETextDeltaData)
        break
      }
      case 'tool_call': {
        callbacks.onToolCall?.(event.data as SSEToolCallData)
        break
      }
      case 'tool_result': {
        callbacks.onToolResult?.(event.data as SSEToolResultData)
        break
      }
      case 'done': {
        callbacks.onDone?.(event.data as SSEDoneData)
        break
      }
      case 'error': {
        const data = event.data as SSEErrorData
        callbacks.onError?.(data)
        break
      }
      // debug_context 等其他事件暂不处理
    }
  }

  /**
   * 取消正在进行的流式对话。
   *
   * 中断 SSE 连接，保留已接收的内容。
   */
  function cancelStreaming(): void {
    if (abortController) {
      abortController.abort()
      abortController = null
      isStreaming.value = false
      isLoading.value = false
    }
  }

  /**
   * 重命名会话。
   *
   * 对应 PATCH /api/agent/conversations/{id}/title
   */
  async function renameConversation(conversationId: number, title: string): Promise<void> {
    await api<RenameConversationResponse>(
      `/api/agent/conversations/${conversationId}/title`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title } satisfies RenameConversationRequest),
      },
    )
    await fetchConversations(page.value, size.value)
  }

  /**
   * 删除会话。
   *
   * 对应 DELETE /api/agent/conversations/{id}
   */
  async function deleteConversation(conversationId: number): Promise<void> {
    await api<DeleteConversationResponse>(
      `/api/agent/conversations/${conversationId}`,
      { method: 'DELETE' },
    )
    // 如果删除的是当前活跃会话，清空状态
    if (activeConversationId.value === conversationId) {
      activeConversationId.value = null
      messages.value = []
    }
    await fetchConversations(page.value, size.value)
  }

  /**
   * 开始新对话（清空当前状态）。
   */
  function startNewConversation(): void {
    activeConversationId.value = null
    messages.value = []
  }

  return {
    conversations,
    activeConversationId,
    activeConversation,
    activeLeafTurnId,
    messages,
    turnDetails,
    isLoading,
    isStreaming,
    page,
    size,
    fetchConversations,
    fetchConversationDetail,
    streamMessage,
    cancelStreaming,
    renameConversation,
    deleteConversation,
    startNewConversation,
    getChildBranches,
    switchBranch,
  }
})
