<script setup lang="ts">
import { ref, nextTick, computed } from 'vue'
import { NInput, NButton, NIcon, NScrollbar, NSpin, useMessage } from 'naive-ui'
import {
  PersonOutline,
  HardwareChipOutline,
  ArrowUpOutline,
  StopCircleOutline,
  CubeOutline,
  CheckmarkCircleOutline,
  ChevronDownOutline,
  ChevronUpOutline,
  CopyOutline,
  CreateOutline,
  GitBranchOutline,
  ChevronBackOutline,
  ChevronForwardOutline,
} from '@vicons/ionicons5'
import { Marked } from 'marked'
import hljs from 'highlight.js'
import { useSessionStore } from '@/stores/session'
import type { Message, ToolCall } from '@/types'

const sessionStore = useSessionStore()
const message = useMessage()

const userInput = ref('')
const isDeepThinking = ref(false)
const scrollbarRef = ref<InstanceType<typeof NScrollbar> | null>(null)

/**
 * Markdown 渲染器。
 *
 * 使用 marked 将 AI 回复的 markdown 文本解析为 HTML，
 * 并通过 highlight.js 对代码块进行语法高亮。
 */
const marked = new Marked({
  breaks: true, // 将单个换行符渲染为 <br>
  gfm: true, // 启用 GitHub Flavored Markdown
})

// 配置代码高亮：marked 的 walkTokens 钩子无法直接高亮，
// 需要在 renderer 中自定义 code 块输出
const renderer = {
  code({ text, lang }: { text: string; lang?: string }) {
    const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext'
    try {
      const highlighted = hljs.highlight(text, { language }).value
      return `<pre class="code-block"><code class="hljs language-${language}">${highlighted}</code></pre>`
    } catch {
      return `<pre class="code-block"><code class="hljs">${text}</code></pre>`
    }
  },
}

marked.use({ renderer })

/**
 * 将 markdown 文本渲染为 HTML。
 *
 * @param text 原始 markdown 文本
 * @returns 解析后的 HTML 字符串
 */
function renderMarkdown(text: string): string {
  if (!text) return ''
  try {
    return marked.parse(text) as string
  } catch {
    return text
  }
}

/**
 * 流式渲染的有序部分。
 *
 * SSE 事件按顺序到达：reasoning_delta → tool_call → tool_result → reasoning_delta → text_delta
 * 用有序列表保持事件的原始顺序，确保工具调用渲染在正确的位置（思维文本之间），
 * 而不是全部堆积在末尾。
 *
 * - 'reasoning': 思维链文本块（连续的 reasoning_delta 合并为一个块）
 * - 'tool_call': 工具调用（含名称和执行结果）
 * - 'content': 正文文本块（连续的 text_delta 合并为一个块）
 */
interface StreamingReasoningText {
  type: 'reasoning'
  content: string
}

interface StreamingToolCallItem {
  type: 'tool_call'
  id: string
  name: string
  result?: string
}

interface StreamingContentText {
  type: 'content'
  content: string
}

type StreamingPart = StreamingReasoningText | StreamingToolCallItem | StreamingContentText

/** 流式渲染的有序部分列表（保持 SSE 事件的原始顺序） */
const streamingParts = ref<StreamingPart[]>([])

/** 流式阶段是否仍在推理中（用于显示"深度思考中..."标签） */
const isReasoningOngoing = ref(false)

/**
 * 思维链收起状态。
 *
 * key 为消息 id（历史消息）或临时标识（流式消息用 'streaming'），
 * value 为 true 表示已收起。
 */
const collapsedReasoning = ref<Record<string | number, boolean>>({})

/** 切换思维链的收起/展开状态 */
function toggleReasoning(key: string | number): void {
  collapsedReasoning.value[key] = !collapsedReasoning.value[key]
}

/** 判断思维链是否处于收起状态 */
function isReasoningCollapsed(key: string | number): boolean {
  return !!collapsedReasoning.value[key]
}

/**
 * assistant 消息段：一个 assistant 消息及其后续的 tool 结果消息。
 *
 * 在同一轮对话中，后端可能产生多条 assistant 消息：
 *   assistant msg 1（思维链 + 工具调用）→ tool msg（结果）→ assistant msg 2（思维链 + 正文）
 * 每条 assistant 消息及其紧随的 tool 结果构成一个"段"。
 */
interface AssistantSegment {
  /** assistant 消息 */
  message: Message
  /** 紧随此 assistant 消息之后的 tool 结果消息 */
  toolResults: Message[]
}

/**
 * 视觉块：将消息列表分组为独立的视觉单元。
 *
 * - user 块：单条用户消息，独占一行
 * - assistant-group 块：连续的 assistant + tool 消息合并为一个视觉块，
 *   共享一个头像，避免工具调用截断视觉流
 */
interface VisualBlock {
  type: 'user' | 'assistant-group'
  /** user 块的用户消息 */
  userMessage?: Message
  /** assistant-group 块的消息段列表 */
  segments?: AssistantSegment[]
}

/**
 * 将消息列表分组为视觉块。
 *
 * 核心逻辑：连续的 assistant 消息（中间可能穿插 tool 消息）
 * 合并为一个 assistant-group，共享一个头像。
 * 这样工具调用就不会在两个 assistant 消息之间产生视觉断裂。
 *
 * 示例输入：
 *   [user, assistant(思维+工具), tool(结果), assistant(思维+正文)]
 *
 * 输出：
 *   [user块, assistant-group块{段1: assistant+tool结果, 段2: assistant}]
 */
const visualBlocks = computed(() => {
  const blocks: VisualBlock[] = []
  const msgs = sessionStore.messages
  let i = 0

  while (i < msgs.length) {
    const msg = msgs[i]

    if (msg.role === 'user') {
      // 用户消息：独立一个块
      blocks.push({ type: 'user', userMessage: msg })
      i++
    } else if (msg.role === 'assistant') {
      // assistant 消息：收集连续的 assistant + tool 消息为一个组
      const segments: AssistantSegment[] = []
      while (i < msgs.length && msgs[i].role !== 'user') {
        if (msgs[i].role === 'assistant') {
          const segment: AssistantSegment = { message: msgs[i], toolResults: [] }
          i++
          // 收集紧随的 tool 消息
          while (i < msgs.length && msgs[i].role === 'tool') {
            segment.toolResults.push(msgs[i])
            i++
          }
          segments.push(segment)
        } else {
          // 不应出现的孤立 tool 消息，跳过
          i++
        }
      }
      blocks.push({ type: 'assistant-group', segments })
    } else {
      // 孤立的 tool 消息（无前导 assistant），跳过
      i++
    }
  }

  return blocks
})

/**
 * 从 assistant 消息的 toolCallsJson 字段解析工具调用列表。
 *
 * 后端在 assistant 触发工具调用时，将 ToolCall[] 序列化为 JSON 存入 toolCallsJson。
 * 此方法安全解析该字段，返回工具调用数组（含 name / id / arguments）。
 * 优先使用 toolCallsJson 中的 name 作为真实工具名，fallback 到 toolName 字段。
 *
 * @param msg  assistant 消息对象
 * @returns 解析后的工具调用列表，解析失败返回空数组
 */
function parseToolCalls(msg: Message): ToolCall[] {
  if (!msg.toolCallsJson) return []
  try {
    return JSON.parse(msg.toolCallsJson) as ToolCall[]
  } catch {
    return []
  }
}

/**
 * 获取消息关联的真实工具名（优先从 toolCallsJson 取，fallback 到 toolName）。
 *
 * @param msg  assistant 消息对象
 * @returns 工具函数名字符串，无则返回 null
 */
function getRealToolName(msg: Message): string | null {
  const calls = parseToolCalls(msg)
  if (calls.length > 0 && calls[0].name) {
    return calls[0].name
  }
  return msg.toolName
}

/** 滚动到底部 */
const scrollToBottom = async (): Promise<void> => {
  await nextTick()
  setTimeout(() => {
    scrollbarRef.value?.scrollTo({ top: 999999, behavior: 'smooth' })
  }, 50)
}

/** 格式化时间戳为可读时间 */
function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

/**
 * 复制文本到剪贴板。
 *
 * @param text 要复制的文本内容
 */
async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制到剪贴板')
  } catch {
    // 降级方案：使用 execCommand
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    document.body.removeChild(textarea)
    message.success('已复制到剪贴板')
  }
}

/**
 * 重编辑用户消息：将消息内容填入输入框，截断后续消息，并记录 parentTurnId。
 *
 * 根据 API 文档：
 * - parentTurnId = null → 末尾追加（在 currentLeafTurnId 下创建子 turn）
 * - parentTurnId = 指定值 → 在指定 turn 下创建子 turn（分支对话）
 *
 * 重编辑的含义是"从该用户消息处重新开始，创建兄弟分支"。
 * 因此 parentTurnId 应为该用户消息所在 turn 的 parentTurnId，
 * 这样后端会在同一父节点下创建新的子 turn（即原 turn 的兄弟）。
 *
 * 例如对话树：
 *   Turn1(parentTurnId: null) → user1 + assistant1
 *   Turn2(parentTurnId: 1)    → user2 + assistant2
 *   Turn3(parentTurnId: 2)    → user3 + assistant3
 *
 *   重编辑 user2（在 Turn2 中）→ parentTurnId = Turn2.parentTurnId = 1
 *   后端会在 Turn1 下创建 Turn4（Turn2 的兄弟分支）：
 *   Turn4(parentTurnId: 1)    → user2' + assistant4
 *
 * @param userMsg  要重编辑的用户消息
 */
function handleReedit(userMsg: Message): void {
  // 将原始内容填入输入框
  userInput.value = userMsg.content

  // 查找该用户消息所在 turn 的 parentTurnId
  // 重编辑 = 在原 turn 的父节点下创建兄弟分支
  const userTurn = sessionStore.turnDetails.find((td) => td.turn.id === userMsg.turnId)
  reeditParentTurnId.value = userTurn?.turn.parentTurnId ?? null

  // 截断该消息之后的所有消息（本地视觉截断）
  const msgIndex = sessionStore.messages.findIndex((m) => m.id === userMsg.id)
  if (msgIndex >= 0) {
    sessionStore.messages = sessionStore.messages.slice(0, msgIndex)
  }

  // 更新 activeLeafTurnId 为截断点之前的最后一个 turn
  // 这样 applyBranchPath 只展示截断后的消息路径
  if (userTurn?.turn.parentTurnId != null) {
    sessionStore.activeLeafTurnId = userTurn.turn.parentTurnId
  }
}

/** 重编辑时的 parentTurnId（发送后清空） */
const reeditParentTurnId = ref<number | null>(null)

/**
 * 获取某个 assistant 消息所在 turn 的分支信息。
 *
 * 如果该 turn 有多个兄弟分支（同一 parentTurnId 下有多个 turn），
 * 则返回所有分支，用于显示分支切换器。
 *
 * @param turnId  当前消息的 turn ID
 * @returns 分支列表（如果只有一个分支则返回空数组）
 */
function getBranchInfo(turnId: number): { turnId: number; branchIndex: number; isActive: boolean }[] {
  // 找到该 turn 的 parentTurnId
  const currentTurn = sessionStore.turnDetails.find((td) => td.turn.id === turnId)
  if (!currentTurn) return []

  // 获取同一父节点下的所有兄弟分支
  const siblings = sessionStore.getChildBranches(currentTurn.turn.parentTurnId)
  if (siblings.length <= 1) return []

  // 构建 turnId → TurnDetail 映射，用于递归查找最深叶子
  const turnMap = new Map(sessionStore.turnDetails.map((td) => [td.turn.id, td]))

  /**
   * 递归查找以 turnId 为根的子树中最深的 turn ID。
   * 如果没有子节点，返回自身。
   */
  function findDeepestLeaf(turnId: number): number {
    const children = sessionStore.getChildBranches(turnId)
    if (children.length === 0) return turnId
    // 选择第一个子树递归（该分支下的所有子 turn 都属于该分支路径）
    return findDeepestLeaf(children[0].turn.id)
  }

  // 确定当前激活的分支路径（使用前端本地的 activeLeafTurnId）
  const activeLeafId = sessionStore.activeLeafTurnId
  const activePath = new Set<number>()
  let curId: number | null = activeLeafId
  while (curId !== null) {
    activePath.add(curId)
    const turn = turnMap.get(curId)
    curId = turn?.turn.parentTurnId ?? null
  }

  return siblings.map((sib) => ({
    // 返回该分支最深的 turn ID，确保切换后能看到该分支完整历史
    turnId: findDeepestLeaf(sib.turn.id),
    branchIndex: sib.turn.branchIndex,
    // 判断该分支是否在当前激活路径上（检查 sibling 自身是否在路径上）
    isActive: activePath.has(sib.turn.id),
  }))
}

/**
 * 切换到相邻分支（左/右）。
 *
 * 分支切换器显示在分支本身的用户消息上（而非父轮次）。
 * 例如 Turn2 和 Turn3 是兄弟分支，切换按钮在 Turn2/Turn3 的用户消息上。
 *
 * @param turnId    当前用户消息所在的 turn ID
 * @param direction 切换方向：-1 = 左，1 = 右
 */
function switchToAdjacentBranch(turnId: number, direction: -1 | 1): void {
  const branches = getBranchInfo(turnId)
  if (branches.length <= 1) return

  const activeIndex = branches.findIndex((b) => b.isActive)
  if (activeIndex < 0) return

  const newIndex = activeIndex + direction
  if (newIndex < 0 || newIndex >= branches.length) return

  sessionStore.switchBranch(branches[newIndex].turnId)
}

/** 是否有正在流式生成的内容 */
const isStreamingActive = computed(
  () => sessionStore.isStreaming || streamingParts.value.length > 0,
)

/** 流式渲染：是否有思维链内容（含工具调用） */
const streamingHasReasoning = computed(() =>
  streamingParts.value.some((p) => p.type === 'reasoning' || p.type === 'tool_call'),
)

/** 流式渲染：是否有正文内容（含无思维链时的工具调用） */
const streamingHasContent = computed(() =>
  streamingParts.value.some((p) => p.type === 'content' || p.type === 'tool_call'),
)

/** 流式渲染：思维链气泡内的部分（仅 reasoning + tool_call） */
const streamingReasoningParts = computed(() =>
  streamingParts.value.filter((p) => p.type === 'reasoning' || p.type === 'tool_call'),
)

/** 流式渲染：正文气泡内的部分（content + 无思维链时的 tool_call） */
const streamingContentParts = computed(() => {
  const hasReasoning = streamingParts.value.some((p) => p.type === 'reasoning')
  if (hasReasoning) {
    // 有思维链时，工具调用已在思维链气泡中渲染，正文气泡只含 content
    return streamingParts.value.filter((p) => p.type === 'content')
  }
  // 无思维链时，正文气泡包含 content + tool_call
  return streamingParts.value.filter((p) => p.type === 'content' || p.type === 'tool_call')
})

/** 发送消息 */
const handleSend = async (): Promise<void> => {
  const text = userInput.value.trim()
  if (!text || sessionStore.isLoading) return

  userInput.value = ''
  // 重置流式状态
  streamingParts.value = []
  isReasoningOngoing.value = false

  try {
    await sessionStore.streamMessage(
      text,
      {
        // 思维链增量：追加到推理部分（与上一个推理块合并，或创建新块）
        onReasoningDelta: (data) => {
          isReasoningOngoing.value = true
          const last = streamingParts.value[streamingParts.value.length - 1]
          if (last && last.type === 'reasoning') {
            // 连续的 reasoning_delta 合并到同一个文本块
            last.content += data.content
          } else {
            streamingParts.value.push({ type: 'reasoning', content: data.content })
          }
          scrollToBottom()
        },
        // 工具调用请求：插入到部分列表的当前位置
        onToolCall: (data) => {
          // 工具调用发生在思考过程中，推理尚未结束
          isReasoningOngoing.value = true
          streamingParts.value.push({
            type: 'tool_call',
            id: data.id,
            name: data.name,
          })
          scrollToBottom()
        },
        // 工具执行结果：更新对应工具调用的结果字段
        onToolResult: (data) => {
          // 工具结果到达后推理可能继续，保持 isReasoningOngoing
          const tool = streamingParts.value.find(
            (p) => p.type === 'tool_call' && p.id === data.id,
          ) as StreamingToolCallItem | undefined
          if (tool) {
            tool.result = data.result
          }
          scrollToBottom()
        },
        // 文本增量：追加到正文部分（与上一个正文块合并，或创建新块）
        onTextDelta: (data) => {
          // 正文开始，推理结束
          isReasoningOngoing.value = false
          const last = streamingParts.value[streamingParts.value.length - 1]
          if (last && last.type === 'content') {
            // 连续的 text_delta 合并到同一个文本块
            last.content += data.content
          } else {
            streamingParts.value.push({ type: 'content', content: data.content })
          }
          scrollToBottom()
        },
        // 对话结束：将流式内容固化到消息列表，并刷新对话详情
        onDone: async (data) => {
          isReasoningOngoing.value = false
          finalizeStreamingMessage()
          // 从后端刷新对话树，更新 turnDetails 和 activeLeafTurnId
          // data 包含 conversationId 和 turnId（新创建的 turn）
          if (data?.conversationId) {
            await sessionStore.fetchConversationDetail(data.conversationId)
          }
        },
        // 错误处理：固化已接收内容，并刷新对话详情
        onError: async (data) => {
          isReasoningOngoing.value = false
          message.error(`对话出错: ${data.message}`)
          finalizeStreamingMessage()
          // 错误发生时也可能已有部分消息保存到后端，刷新对话树
          if (sessionStore.activeConversationId) {
            await sessionStore.fetchConversationDetail(sessionStore.activeConversationId)
          }
        },
      },
      {
        thinkingMode: isDeepThinking.value,
        reasoningEffort: isDeepThinking.value ? 'high' : undefined,
        // parentTurnId 决定新消息在哪个 turn 下创建子 turn：
        // - 重编辑时：使用 reeditParentTurnId（在原 turn 的父节点下创建兄弟分支）
        // - 正常续对话时：使用 activeLeafTurnId（在当前分支的叶子节点下继续）
        //   这样切换分支后继续对话，新消息会正确地添加到指定分支下
        parentTurnId: reeditParentTurnId.value ?? sessionStore.activeLeafTurnId,
      },
    )
    // 发送成功后清空重编辑状态
    reeditParentTurnId.value = null
    scrollToBottom()
  } catch (error) {
    console.error('发送消息失败:', error)
    message.error('发送消息失败，请重试')
    // 失败时移除最后一条用户消息（乐观更新回滚）
    const lastMsg = sessionStore.messages[sessionStore.messages.length - 1]
    if (lastMsg && lastMsg.role === 'user' && lastMsg.id < 0) {
      sessionStore.messages.pop()
    }
  }
}

/**
 * 将流式接收的内容固化为一条完整的 assistant 消息。
 *
 * 从 streamingParts 中提取推理文本、正文文本和工具调用信息，
 * 合并为一条 Message 对象推入消息列表。
 */
function finalizeStreamingMessage(): void {
  if (streamingParts.value.length === 0) return

  // 从有序部分列表中提取各类型内容
  const reasoningText = streamingParts.value
    .filter((p) => p.type === 'reasoning')
    .map((p) => (p as StreamingReasoningText).content)
    .join('')

  const contentText = streamingParts.value
    .filter((p) => p.type === 'content')
    .map((p) => (p as StreamingContentText).content)
    .join('')

  const toolCalls = streamingParts.value.filter((p) => p.type === 'tool_call') as StreamingToolCallItem[]

  const assistantMsg: Message = {
    id: Date.now(),
    turnId: -1,
    role: 'assistant',
    content: contentText,
    reasoningContent: reasoningText || null,
    toolName: toolCalls.length > 0 ? toolCalls[0].name : null,
    toolCallId: null,
    toolCallsJson: null,
    turnSequence: sessionStore.messages.length,
    promptTokens: null,
    completionTokens: null,
    modelName: null,
    createdAt: Date.now(),
  }
  sessionStore.messages.push(assistantMsg)

  // 为每个工具调用结果创建 tool 消息
  for (const tc of toolCalls) {
    if (tc.result) {
      sessionStore.messages.push({
        id: Date.now() + Math.random(),
        turnId: -1,
        role: 'tool',
        content: tc.result,
        reasoningContent: null,
        toolName: tc.name,
        toolCallId: tc.id,
        toolCallsJson: null,
        turnSequence: sessionStore.messages.length,
        promptTokens: null,
        completionTokens: null,
        modelName: null,
        createdAt: Date.now(),
      })
    }
  }

  // 清空流式状态
  streamingParts.value = []
  isReasoningOngoing.value = false
}

/** 停止生成 */
const handleStop = (): void => {
  sessionStore.cancelStreaming()
  finalizeStreamingMessage()
  message.info('已停止生成')
}

/** 键盘事件：Enter 发送，Shift+Enter 换行 */
const handleKeydown = (e: KeyboardEvent): void => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    handleSend()
  }
}
</script>

<template>
  <div class="chat-view">
    <!-- 状态 1：新建对话界面（当没有活跃会话或消息列表为空时展示） -->
    <div
      class="new-chat-container"
      v-if="!sessionStore.activeConversationId && sessionStore.messages.length === 0 && !isStreamingActive"
    >
      <div class="greeting-box">
        <NIcon size="64" class="logo-icon">
          <HardwareChipOutline />
        </NIcon>
        <h1 class="greeting-title">Second-Order</h1>
        <p class="greeting-subtitle">准备好开始一段新的思考之旅了吗？请在下方输入您的问题。</p>
      </div>
    </div>

    <!-- 状态 2：历史对话界面 -->
    <div class="history-chat-container" v-else>
      <NScrollbar ref="scrollbarRef" class="chat-scrollbar">
        <div class="message-list">
          <!--
            历史消息列表：基于 visualBlocks 分组渲染。
            连续的 assistant + tool 消息合并为一个视觉块（共享头像），
            工具调用内嵌在思维链气泡或正文气泡中，不会截断视觉流。
          -->
          <template v-for="(block, blockIndex) in visualBlocks" :key="blockIndex">
            <!-- ===== 用户消息块 ===== -->
            <div v-if="block.type === 'user' && block.userMessage" class="message-item message-user">
              <div class="message-avatar">
                <NIcon size="20"><PersonOutline /></NIcon>
              </div>
              <div class="message-content">
                <div class="message-bubble-wrapper">
                  <div class="message-bubble markdown-body" v-html="renderMarkdown(block.userMessage.content || '')"></div>
                </div>
                <!-- 操作栏：按钮在左，时间在右 -->
                <div class="message-footer">
                  <div class="message-actions">
                    <button class="action-btn" title="复制" @click="copyToClipboard(block.userMessage!.content || '')">
                      <NIcon size="14"><CopyOutline /></NIcon>
                    </button>
                    <button class="action-btn" title="重编辑" @click="handleReedit(block.userMessage!)">
                      <NIcon size="14"><CreateOutline /></NIcon>
                    </button>
                    <!--
                      分支切换按钮：当该用户消息的 turn 有兄弟分支时显示。
                      例如 Turn2 和 Turn3 是兄弟（同 parentTurnId），切换按钮在它们自己的用户消息上。
                    -->
                    <template v-if="getBranchInfo(block.userMessage.turnId).length > 1">
                      <div class="branch-switcher-inline">
                        <button
                          class="action-btn"
                          title="上一个分支"
                          @click="switchToAdjacentBranch(block.userMessage!.turnId, -1)"
                        >
                          <NIcon size="14"><ChevronBackOutline /></NIcon>
                        </button>
                        <span class="branch-label">
                          {{ getBranchInfo(block.userMessage.turnId).findIndex(b => b.isActive) + 1 }}/{{ getBranchInfo(block.userMessage.turnId).length }}
                        </span>
                        <button
                          class="action-btn"
                          title="下一个分支"
                          @click="switchToAdjacentBranch(block.userMessage!.turnId, 1)"
                        >
                          <NIcon size="14"><ChevronForwardOutline /></NIcon>
                        </button>
                      </div>
                    </template>
                  </div>
                  <span class="message-time">{{ formatTime(block.userMessage.createdAt) }}</span>
                </div>
              </div>
            </div>

            <!--
              ===== assistant 消息组块 =====
              同一轮对话的所有 assistant + tool 消息合并为一个视觉块。
              渲染规则：
              1. 所有段的思维链合并为【一个】思维链气泡，工具调用内嵌在对应位置
              2. 所有段的正文合并为【一个】正文气泡
            -->
            <div v-else-if="block.type === 'assistant-group' && block.segments" class="message-item message-assistant">
              <div class="message-avatar">
                <NIcon size="20"><HardwareChipOutline /></NIcon>
              </div>
              <div class="message-content">
                <!--
                  合并的思维链气泡：将所有段的 reasoningContent 按顺序拼接，
                  工具调用（标签 + 结果）内嵌在对应段的思维文本之后。
                  整个气泡只有一个收起/展开开关。
                -->
                <div
                  v-if="block.segments.some((s) => s.message.reasoningContent)"
                  class="reasoning-bubble"
                  :class="{ 'is-collapsed': isReasoningCollapsed(blockIndex) }"
                >
                  <div class="reasoning-header" @click="toggleReasoning(blockIndex)">
                    <span class="reasoning-label">深度思考</span>
                    <NIcon size="14" class="reasoning-toggle">
                      <ChevronDownOutline v-if="isReasoningCollapsed(blockIndex)" />
                      <ChevronUpOutline v-else />
                    </NIcon>
                  </div>
                  <div class="reasoning-body" v-show="!isReasoningCollapsed(blockIndex)">
                    <template v-for="(segment, segIndex) in block.segments" :key="segIndex">
                      <!-- 此段的思维链文本 -->
                      <span v-if="segment.message.reasoningContent" class="reasoning-text">{{ segment.message.reasoningContent }}</span>
                      <!--
                        此段的工具调用卡片（标签 + 结果合并）。
                        内嵌在思维链气泡中，位于思维文本之后。
                      -->
                      <template v-if="getRealToolName(segment.message) || segment.toolResults.length > 0">
                        <div class="tool-call-card">
                          <div v-if="getRealToolName(segment.message)" class="tool-call-card-header">
                            <NIcon size="12"><CubeOutline /></NIcon>
                            <span>{{ getRealToolName(segment.message) }}</span>
                          </div>
                          <div
                            v-for="toolMsg in segment.toolResults"
                            :key="toolMsg.id"
                            class="tool-call-card-result"
                          >{{ toolMsg.content }}</div>
                        </div>
                      </template>
                    </template>
                  </div>
                </div>

                <!--
                  合并的正文气泡：将所有段的 content 拼接后统一渲染。
                  当某段无思维链但有工具调用时（非思考模式下），工具调用内嵌在正文气泡中。
                -->
                <div
                  v-if="block.segments.some((s) => s.message.content || (!s.message.reasoningContent && (getRealToolName(s.message) || s.toolResults.length > 0)))"
                  class="message-bubble markdown-body"
                >
                  <template v-for="(segment, segIndex) in block.segments" :key="'c' + segIndex">
                    <!-- 此段的正文内容 -->
                    <div v-if="segment.message.content" v-html="renderMarkdown(segment.message.content)"></div>
                    <!--
                      此段的工具调用卡片（仅当无思维链时渲染在正文气泡中；
                      有思维链时已在思维链气泡中渲染，此处跳过）。
                    -->
                    <template v-if="!segment.message.reasoningContent && (getRealToolName(segment.message) || segment.toolResults.length > 0)">
                      <div class="tool-call-card">
                        <div v-if="getRealToolName(segment.message)" class="tool-call-card-header">
                          <NIcon size="12"><CubeOutline /></NIcon>
                          <span>{{ getRealToolName(segment.message) }}</span>
                        </div>
                        <div
                          v-for="toolMsg in segment.toolResults"
                          :key="toolMsg.id"
                          class="tool-call-card-result"
                        >{{ toolMsg.content }}</div>
                      </div>
                    </template>
                  </template>
                </div>

                <!-- 操作栏：按钮 + 分支切换器在左，时间在右 -->
                <div class="message-footer">
                  <div style="display: flex; align-items: center; gap: 4px;">
                    <!-- 复制按钮 -->
                    <div
                      v-if="block.segments.some((s) => s.message.content)"
                      class="message-actions"
                    >
                      <button
                        class="action-btn"
                        title="复制"
                        @click="copyToClipboard(block.segments.map((s) => s.message.content).filter(Boolean).join('\n'))"
                      >
                        <NIcon size="14"><CopyOutline /></NIcon>
                      </button>
                    </div>
                  </div>
                  <span class="message-time">{{ formatTime(block.segments[block.segments.length - 1].message.createdAt) }}</span>
                </div>
              </div>
            </div>
          </template>

          <!--
            流式生成中的消息（实时拼接）。
            基于 streamingParts 有序列表渲染，保持 SSE 事件的原始顺序。
            工具调用内嵌在思维链气泡或正文气泡的正确位置。

            SSE 事件流示例（深度思考 + 工具调用）：
              reasoning_delta → tool_call → tool_result → reasoning_delta → text_delta

            渲染为：
              [思维链气泡] 思维文本 → 🔧 工具调用 → 思维文本
              [正文气泡]   正文内容 ▋
          -->
          <div
            v-if="isStreamingActive"
            class="message-item message-assistant"
          >
            <div class="message-avatar">
              <NIcon size="20"><HardwareChipOutline /></NIcon>
            </div>
            <div class="message-content">
              <!--
                思维链气泡：包含 reasoning + tool_call 部分。
                按 streamingReasoningParts 的顺序渲染，
                工具调用自然出现在思维文本之间。
              -->
              <div
                v-if="streamingHasReasoning"
                class="reasoning-bubble"
                :class="{ 'is-collapsed': isReasoningCollapsed('streaming') }"
              >
                <div class="reasoning-header" @click="toggleReasoning('streaming')">
                  <span class="reasoning-label">
                    <NSpin v-if="isReasoningOngoing && !isReasoningCollapsed('streaming')" size="small" style="margin-right: 4px;" />
                    {{ isReasoningOngoing ? '深度思考中...' : '深度思考' }}
                  </span>
                  <NIcon size="14" class="reasoning-toggle">
                    <ChevronDownOutline v-if="isReasoningCollapsed('streaming')" />
                    <ChevronUpOutline v-else />
                  </NIcon>
                </div>
                <div class="reasoning-body" v-show="!isReasoningCollapsed('streaming')">
                  <template v-for="(part, idx) in streamingReasoningParts" :key="idx">
                    <!-- 思维链文本块 -->
                    <span v-if="part.type === 'reasoning'" class="reasoning-text">{{ part.content }}</span>
                    <!-- 工具调用卡片（标签 + 结果合并，内嵌在思维链气泡中） -->
                    <div v-else-if="part.type === 'tool_call'" class="tool-call-card">
                      <div class="tool-call-card-header">
                        <NIcon size="12">
                          <CheckmarkCircleOutline v-if="part.result" />
                          <CubeOutline v-else />
                        </NIcon>
                        <span>{{ part.name }}</span>
                      </div>
                      <div v-if="part.result" class="tool-call-card-result">{{ part.result }}</div>
                    </div>
                  </template>
                </div>
              </div>

              <!--
                正文气泡：包含 content 部分（无思维链时还包含 tool_call）。
                按 streamingContentParts 的顺序渲染。
              -->
              <div
                v-if="streamingHasContent"
                class="message-bubble markdown-body"
              >
                <template v-for="(part, idx) in streamingContentParts" :key="idx">
                  <!-- 正文文本块（markdown 渲染） -->
                  <div v-if="part.type === 'content'" v-html="renderMarkdown(part.content)"></div>
                  <!-- 工具调用卡片（仅无思维链时出现在正文气泡中） -->
                  <div v-else-if="part.type === 'tool_call'" class="tool-call-card">
                    <div class="tool-call-card-header">
                      <NIcon size="12">
                        <CheckmarkCircleOutline v-if="part.result" />
                        <CubeOutline v-else />
                      </NIcon>
                      <span>{{ part.name }}</span>
                    </div>
                    <div v-if="part.result" class="tool-call-card-result">{{ part.result }}</div>
                  </div>
                </template>
              </div>

              <!-- 流式光标（正文正在生成时显示） -->
              <span v-if="streamingParts.some((p) => p.type === 'content')" class="cursor-blink">▋</span>
              <!-- 等待响应时的 loading（无任何流式内容时显示） -->
              <div v-else-if="!streamingHasReasoning" class="message-bubble loading-bubble">
                <NSpin size="small" />
                <span style="margin-left: 8px;">思考中...</span>
              </div>
            </div>
          </div>
        </div>
      </NScrollbar>
    </div>

    <!-- 底部：统一的输入控制区 -->
    <div class="chat-input-area">
      <div class="input-wrapper">
        <NInput
          v-model:value="userInput"
          type="textarea"
          placeholder="给 Second-Order 发送消息，Shift + Enter 换行"
          :autosize="{ minRows: 2, maxRows: 6 }"
          class="chat-input"
          @keydown="handleKeydown"
        />
        <div class="input-footer">
          <div class="input-tools-left">
            <NButton
              size="small"
              round
              :type="isDeepThinking ? 'primary' : 'default'"
              :secondary="!isDeepThinking"
              class="deep-think-btn"
              :disabled="sessionStore.isLoading"
              @click="isDeepThinking = !isDeepThinking"
            >
              深度思考
            </NButton>
          </div>
          <!-- 发送 / 停止按钮 -->
          <NButton
            v-if="!sessionStore.isLoading"
            type="primary"
            circle
            class="send-btn"
            :disabled="!userInput.trim()"
            @click="handleSend"
          >
            <template #icon>
              <NIcon><ArrowUpOutline /></NIcon>
            </template>
          </NButton>
          <NButton
            v-else
            type="error"
            circle
            class="send-btn"
            @click="handleStop"
          >
            <template #icon>
              <NIcon><StopCircleOutline /></NIcon>
            </template>
          </NButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  position: relative;
  background-color: var(--n-color);
}

/* ===== 新建对话界面样式 ===== */
.new-chat-container {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.greeting-box {
  text-align: center;
  max-width: 600px;
  padding: 20px;
  animation: fadeIn 0.5s ease-out;
}

.logo-icon {
  color: var(--n-primary-color);
  opacity: 0.8;
  margin-bottom: 16px;
}

.greeting-title {
  font-size: 28px;
  font-weight: 600;
  margin: 0 0 12px 0;
}

.greeting-subtitle {
  font-size: 16px;
  color: #888;
  margin: 0;
}

/* ===== 历史对话界面样式 ===== */
.history-chat-container {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.chat-scrollbar {
  flex: 1;
}

.message-list {
  padding: 24px max(24px, calc(50vw - 400px));
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.message-item {
  display: flex;
  gap: 16px;
  max-width: 100%;
  animation: slideUp 0.3s ease-out;
}

/* 用户消息靠右 */
.message-user {
  flex-direction: row-reverse;
}

.message-avatar {
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background-color: rgba(128, 128, 128, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--n-text-color);
}

.message-user .message-avatar {
  background-color: var(--n-primary-color);
  color: #fff;
}

.message-content {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 75%;
}

.message-user .message-content {
  align-items: flex-end;
}

/* ===== 思维链气泡 ===== */
.reasoning-bubble {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
  background-color: rgba(128, 128, 128, 0.08);
  border: 1px solid rgba(128, 128, 128, 0.15);
  color: #888;
  transition: gap 0.2s ease;
}

/* 收起状态下缩小间距 */
.reasoning-bubble.is-collapsed {
  gap: 0;
}

.reasoning-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  user-select: none;
}

.reasoning-header:hover .reasoning-toggle {
  opacity: 1;
}

.reasoning-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--n-primary-color, #666);
  display: flex;
  align-items: center;
}

.reasoning-toggle {
  opacity: 0.4;
  transition: opacity 0.2s ease;
  flex-shrink: 0;
}

.reasoning-body {
  overflow: hidden;
}

.reasoning-text {
  white-space: pre-wrap;
}

/* ===== 内嵌到消息气泡中的工具调用卡片（标签 + 结果合并） ===== */
.tool-call-card {
  margin-top: 10px;
  border-radius: 6px;
  background-color: rgba(99, 226, 183, 0.06);
  border-left: 3px solid rgba(99, 226, 183, 0.35);
  overflow: hidden;
}

.tool-call-card-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 600;
  background-color: rgba(99, 226, 183, 0.12);
  color: var(--n-primary-color, #666);
}

.tool-call-card-result {
  padding: 6px 10px;
  font-size: 12px;
  color: #999;
  line-height: 1.5;
  /* 限制最大高度为 5 行，超出截断 */
  max-height: 7.5em; /* 1.5 * 5 = 7.5em */
  overflow: hidden;
  position: relative;
}

/* 截断渐变遮罩：内容溢出时底部渐隐 */
.tool-call-card-result::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2em;
  background: linear-gradient(transparent, rgba(30, 30, 46, 0.95));
  pointer-events: none;
}

/* ===== 消息气泡 ===== */
.message-bubble {
  padding: 12px 16px;
  border-radius: 12px;
  font-size: 15px;
  line-height: 1.6;
  background-color: rgba(128, 128, 128, 0.06);
  border: 1px solid rgba(128, 128, 128, 0.1);
}

.message-user .message-bubble {
  background-color: var(--n-primary-color);
  color: #fff;
  border: none;
  border-radius: 12px 12px 2px 12px;
}

.message-assistant .message-bubble {
  border-radius: 12px;
}

/* ===== 消息气泡包装器（气泡 + 操作按钮） ===== */
.message-bubble-wrapper {
  position: relative;
  display: inline-block;
}

/* ===== 消息底部栏（操作按钮 + 时间，左右布局） ===== */
.message-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
  min-height: 28px;
}

/* ===== 消息操作按钮（复制、重编辑等） ===== */
.message-actions {
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.2s ease;
}

/* 鼠标悬停消息时显示操作按钮 */
.message-item:hover .message-actions {
  opacity: 1;
}

.action-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background-color: transparent;
  color: #888;
  cursor: pointer;
  transition: all 0.15s ease;
}

.action-btn:hover {
  background-color: rgba(128, 128, 128, 0.12);
  color: var(--n-primary-color);
}

/* 用户消息中的操作按钮颜色调整 */
.message-user .action-btn:hover {
  background-color: rgba(255, 255, 255, 0.2);
  color: #fff;
}

/* ===== 分支切换器（内嵌在用户消息操作栏中） ===== */
.branch-switcher-inline {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 4px;
  padding-left: 6px;
  border-left: 1px solid rgba(128, 128, 128, 0.25);
}

.branch-label {
  font-size: 11px;
  color: #888;
  min-width: 24px;
  text-align: center;
  user-select: none;
}

.loading-bubble {
  display: flex;
  align-items: center;
  color: #888;
}

/* ===== 时间戳 ===== */
.message-time {
  font-size: 11px;
  color: #aaa;
  padding: 0 4px;
  white-space: nowrap;
  flex-shrink: 0;
}

/* ===== 流式光标闪烁动画 ===== */
.cursor-blink {
  animation: blink 1s step-end infinite;
  color: var(--n-primary-color);
  font-weight: bold;
}

@keyframes blink {
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
}

/* ===== 底部输入控制条 ===== */
.chat-input-area {
  flex-shrink: 0;
  padding: 16px 24px 24px;
  background-image: linear-gradient(to top, var(--n-color) 70%, transparent);
  display: flex;
  justify-content: center;
}

.input-wrapper {
  position: relative;
  width: 100%;
  max-width: 800px;
  border-radius: 16px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
  background-color: var(--n-color);
  border: 1px solid rgba(128, 128, 128, 0.2);
  transition: border-color 0.3s;
  display: flex;
  flex-direction: column;
}

.input-wrapper:focus-within {
  border-color: var(--n-primary-color);
}

.chat-input {
  --n-border: transparent !important;
  --n-border-hover: transparent !important;
  --n-border-focus: transparent !important;
  --n-box-shadow-focus: none !important;
  background: transparent !important;
  padding: 8px 12px;
}

:deep(.n-input-wrapper) {
  padding-right: 0;
}
:deep(.n-input__border),
:deep(.n-input__state-border) {
  display: none !important;
}

.input-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px 12px;
}

.input-tools-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.deep-think-btn {
  font-size: 13px;
  font-weight: 500;
  padding: 0 14px;
}

/* ===== 动画 ===== */
@keyframes fadeIn {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes slideUp {
  from { opacity: 0; transform: translateY(20px); }
  to { opacity: 1; transform: translateY(0); }
}

/* ===== Markdown 渲染样式 ===== */
/* 使用 :deep() 穿透 scoped 限制，作用于 v-html 渲染的内容 */
.markdown-body :deep(p) {
  margin: 0 0 8px 0;
}

.markdown-body :deep(p:last-child) {
  margin-bottom: 0;
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  margin: 16px 0 8px 0;
  font-weight: 600;
  line-height: 1.4;
}

.markdown-body :deep(h1) { font-size: 1.5em; }
.markdown-body :deep(h2) { font-size: 1.3em; }
.markdown-body :deep(h3) { font-size: 1.15em; }
.markdown-body :deep(h4) { font-size: 1em; }

.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  margin: 8px 0;
  padding-left: 24px;
}

.markdown-body :deep(li) {
  margin: 4px 0;
}

.markdown-body :deep(code) {
  /* 行内代码 */
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 0.9em;
  font-family: 'Fira Code', 'Consolas', 'Monaco', monospace;
  background-color: rgba(128, 128, 128, 0.15);
}

/* 用户消息中的行内代码颜色调整（深色背景） */
.message-user .markdown-body :deep(code) {
  background-color: rgba(255, 255, 255, 0.2);
}

/* 代码块：由 highlight.js renderer 生成的 .code-block */
.markdown-body :deep(.code-block) {
  margin: 12px 0;
  padding: 12px 16px;
  border-radius: 8px;
  overflow-x: auto;
  background-color: #1e1e2e;
  border: 1px solid rgba(128, 128, 128, 0.15);
}

.markdown-body :deep(.code-block code) {
  padding: 0;
  background: none;
  font-size: 13px;
  line-height: 1.5;
  color: #cdd6f4;
}

/* highlight.js 语法高亮颜色（Catppuccin Mocha 风格，深色背景可读性好） */
.markdown-body :deep(.code-block .hljs-keyword) { color: #cba6f7; }
.markdown-body :deep(.code-block .hljs-built_in) { color: #f38ba8; }
.markdown-body :deep(.code-block .hljs-type) { color: #fab387; }
.markdown-body :deep(.code-block .hljs-literal) { color: #fab387; }
.markdown-body :deep(.code-block .hljs-number) { color: #fab387; }
.markdown-body :deep(.code-block .hljs-string) { color: #a6e3a1; }
.markdown-body :deep(.code-block .hljs-symbol) { color: #f5e0dc; }
.markdown-body :deep(.code-block .hljs-title) { color: #89b4fa; }
.markdown-body :deep(.code-block .hljs-function) { color: #89b4fa; }
.markdown-body :deep(.code-block .hljs-params) { color: #cdd6f4; }
.markdown-body :deep(.code-block .hljs-comment) { color: #6c7086; font-style: italic; }
.markdown-body :deep(.code-block .hljs-doctag) { color: #f38ba8; }
.markdown-body :deep(.code-block .hljs-meta) { color: #f5e0dc; }
.markdown-body :deep(.code-block .hljs-section) { color: #89b4fa; }
.markdown-body :deep(.code-block .hljs-tag) { color: #f38ba8; }
.markdown-body :deep(.code-block .hljs-name) { color: #89b4fa; }
.markdown-body :deep(.code-block .hljs-attr) { color: #a6e3a1; }
.markdown-body :deep(.code-block .hljs-attribute) { color: #a6e3a1; }
.markdown-body :deep(.code-block .hljs-variable) { color: #cdd6f4; }
.markdown-body :deep(.code-block .hljs-bullet) { color: #f5e0dc; }
.markdown-body :deep(.code-block .hljs-code) { color: #a6e3a1; }
.markdown-body :deep(.code-block .hljs-emphasis) { color: #cdd6f4; font-style: italic; }
.markdown-body :deep(.code-block .hljs-strong) { color: #cdd6f4; font-weight: bold; }
.markdown-body :deep(.code-block .hljs-formula) { color: #cdd6f4; }
.markdown-body :deep(.code-block .hljs-link) { color: #89b4fa; }
.markdown-body :deep(.code-block .hljs-quote) { color: #a6e3a1; }
.markdown-body :deep(.code-block .hljs-selector-tag) { color: #f38ba8; }
.markdown-body :deep(.code-block .hljs-selector-id) { color: #89b4fa; }
.markdown-body :deep(.code-block .hljs-selector-class) { color: #a6e3a1; }
.markdown-body :deep(.code-block .hljs-selector-attr) { color: #cba6f7; }
.markdown-body :deep(.code-block .hljs-selector-pseudo) { color: #fab387; }
.markdown-body :deep(.code-block .hljs-template-tag) { color: #f38ba8; }
.markdown-body :deep(.code-block .hljs-template-variable) { color: #cba6f7; }
.markdown-body :deep(.code-block .hljs-addition) { color: #a6e3a1; background-color: rgba(166, 227, 161, 0.15); }
.markdown-body :deep(.code-block .hljs-deletion) { color: #f38ba8; background-color: rgba(243, 139, 168, 0.15); }

.markdown-body :deep(blockquote) {
  margin: 8px 0;
  padding: 8px 16px;
  border-left: 3px solid var(--n-primary-color, #007aff);
  background-color: rgba(128, 128, 128, 0.06);
  color: #888;
}

.markdown-body :deep(blockquote p) {
  margin: 0;
}

.markdown-body :deep(table) {
  border-collapse: collapse;
  margin: 12px 0;
  width: 100%;
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  border: 1px solid rgba(128, 128, 128, 0.25);
  padding: 8px 12px;
  text-align: left;
}

.markdown-body :deep(th) {
  background-color: rgba(128, 128, 128, 0.1);
  font-weight: 600;
}

.markdown-body :deep(a) {
  color: var(--n-primary-color, #007aff);
  text-decoration: none;
}

.markdown-body :deep(a:hover) {
  text-decoration: underline;
}

.markdown-body :deep(hr) {
  border: none;
  border-top: 1px solid rgba(128, 128, 128, 0.2);
  margin: 16px 0;
}

/* 用户消息气泡中的 markdown 样式调整 */
.message-user .markdown-body :deep(blockquote) {
  border-left-color: rgba(255, 255, 255, 0.5);
  background-color: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.8);
}

.message-user .markdown-body :deep(.code-block) {
  background-color: #1e1e2e;
  border-color: rgba(255, 255, 255, 0.15);
}
</style>
