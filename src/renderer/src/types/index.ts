/**
 * 配置项（对应后端 GET /api/config 响应中的单项）。
 *
 * 后端返回的是扁平数组结构，无分组、无类型枚举，
 * 前端需根据 key 名推断展示方式（如 API_KEY 用密码框）。
 */
export interface ConfigItem {
  /** 配置项键名，如 LLM_BASE_URL */
  key: string
  /** 配置项描述说明 */
  description: string
  /** 配置项当前值 */
  value: string
}

/** 配置列表响应（GET /api/config） */
export interface ConfigListResponse {
  data: ConfigItem[]
}

/** 修改配置项请求体（PUT /api/config/{key}） */
export interface UpdateConfigRequest {
  value: string
}

/** 修改配置项响应（PUT /api/config/{key}） */
export interface UpdateConfigResponse {
  key: string
  description: string
  value: string
}

/**
 * 会话（对应后端 Conversation 表 / GET /api/agent/conversations 响应项）。
 *
 * 注意：后端 ID 为 Integer，时间戳为 Long 毫秒时间戳。
 */
export interface Conversation {
  /** 会话唯一标识（自增主键） */
  id: number
  /** 当前激活的叶子节点 turn ID */
  currentLeafTurnId: number | null
  /** 会话标题 */
  title: string
  /** 所属用户 ID（预留多用户支持） */
  ownerId: string | null
  /** 元数据 JSON 字符串 */
  metadata: string | null
  /** 创建时间（毫秒时间戳） */
  createdAt: number
  /** 最后更新时间（毫秒时间戳） */
  updatedAt: number
}

/**
 * 对话节点（对应后端 Turn 表）。
 *
 * 对话树的一个节点，支持分支对话。
 * 通过 parentTurnId 形成树形结构。
 */
export interface Turn {
  /** 节点唯一标识 */
  id: number
  /** 所属会话 ID */
  conversationId: number
  /** 父节点 ID（NULL 表示根节点） */
  parentTurnId: number | null
  /** 兄弟节点序号（同一父节点下从 0 开始） */
  branchIndex: number
  /** 树深度（根节点 = 0） */
  depth: number
  /** 轮次摘要 */
  summary: string | null
  /** 创建时间（毫秒时间戳） */
  createdAt: number
}

/**
 * 消息（对应后端 Message 表）。
 *
 * 一个 turn 可包含多条消息，按 turnSequence 排序。
 * 支持 user / assistant / tool / system 四种角色。
 */
export interface Message {
  /** 消息唯一标识 */
  id: number
  /** 所属 turn ID */
  turnId: number
  /** 消息角色 */
  role: 'user' | 'assistant' | 'tool' | 'system'
  /** 文本内容 */
  content: string
  /** 思维链内容（推理模型专用，如 DeepSeek-R1） */
  reasoningContent: string | null
  /** 工具名称（assistant 调用工具时填写） */
  toolName: string | null
  /** 工具调用 ID（tool 角色必填） */
  toolCallId: string | null
  /** 工具调用列表 JSON（仅 assistant 角色，格式见 ToolCall） */
  toolCallsJson: string | null
  /** turn 内消息顺序（从 0 开始） */
  turnSequence: number
  /** 输入 token 数 */
  promptTokens: number | null
  /** 输出 token 数 */
  completionTokens: number | null
  /** 使用的模型名称 */
  modelName: string | null
  /** 创建时间（毫秒时间戳） */
  createdAt: number
}

/**
 * 工具调用项（toolCallsJson 数组中的单项）。
 *
 * 当 assistant 消息触发工具调用时，toolCallsJson 字段存储此结构的 JSON 数组。
 */
export interface ToolCall {
  /** 工具调用 ID */
  id: string
  /** 工具名称 */
  name: string
  /** 工具参数（JSON 字符串） */
  arguments: string
}

/** 轮次详情（含消息列表） */
export interface TurnDetail {
  /** turn 信息 */
  turn: Turn
  /** 该 turn 下的消息列表 */
  messages: Message[]
}

/**
 * 会话详情（对应 GET /api/agent/conversations/{id} 响应）。
 *
 * 包含完整对话树结构和所有消息。
 */
export interface ConversationDetail {
  /** 会话信息 */
  conversation: Conversation
  /** 所有轮次（含消息） */
  turns: TurnDetail[]
  /** 快照列表（预留） */
  snapshots: unknown[]
}

/**
 * 流式对话请求（POST /api/agent/chat）。
 *
 * 支持新建会话、继续会话、分支对话三种模式。
 */
export interface ChatRequest {
  /** 用户消息内容（必填） */
  message: string
  /** 会话 ID。为空时创建新会话 */
  conversationId?: number | null
  /** 父轮次 ID。指定从哪个 turn 继续对话（创建分支） */
  parentTurnId?: number | null
  /** 模型名称（如 deepseek-chat） */
  model?: string
  /** 系统提示词 */
  systemPrompt?: string
  /** 用户 ID（多用户场景预留） */
  ownerId?: string | null
  /** 最大工具调用轮次（默认 5） */
  maxToolRounds?: number
  /** 思考模式开关 */
  thinkingMode?: boolean
  /** 思考强度（high / max） */
  reasoningEffort?: 'high' | 'max'
  /** 调试开关，开启后在 LLM 调用前推送构建的上下文 */
  debug?: boolean
}

/**
 * SSE 事件类型枚举（POST /api/agent/chat 返回的 event 名）。
 */
export type SSEEventType =
  | 'conversation_created'
  | 'debug_context'
  | 'text_delta'
  | 'reasoning_delta'
  | 'tool_call'
  | 'tool_result'
  | 'done'
  | 'error'

/** conversation_created 事件数据 */
export interface SSEConversationCreatedData {
  conversationId: number
}

/** text_delta / reasoning_delta 事件数据 */
export interface SSETextDeltaData {
  content: string
}

/** tool_call 事件数据 */
export interface SSEToolCallData {
  id: string
  name: string
  arguments: string
}

/** tool_result 事件数据 */
export interface SSEToolResultData {
  id: string
  name: string
  result: string
}

/** done 事件数据 */
export interface SSEDoneData {
  conversationId: number
  turnId: number
  totalRounds: number
}

/** error 事件数据 */
export interface SSEErrorData {
  message: string
}

/**
 * 列出会话响应（GET /api/agent/conversations）。
 */
export interface ListConversationsResponse {
  /** 会话列表 */
  data: Conversation[]
  /** 当前页码 */
  page: number
  /** 每页大小 */
  size: number
}

/** 重命名会话请求体（PATCH /api/agent/conversations/{id}/title） */
export interface RenameConversationRequest {
  title: string
}

/** 重命名会话响应 */
export interface RenameConversationResponse {
  success: boolean
  id: number
  title: string
}

/** 删除会话响应 */
export interface DeleteConversationResponse {
  success: boolean
  id: number
}

/**
 * 工具定义（GET /api/agent/tools 响应项）。
 */
export interface ToolDefinition {
  /** 工具名称（LLM 调用时使用） */
  name: string
  /** 工具描述（LLM 据此判断是否调用） */
  description: string
  /** JSON Schema 格式的参数定义 */
  parameters: {
    type: 'object'
    properties: Record<string, {
      type: string
      description: string
    }>
    required?: string[]
  }
}

/** 工具列表响应（GET /api/agent/tools） */
export interface ToolsListResponse {
  data: ToolDefinition[]
}

/** 搜索请求 */
export interface SearchRequest {
  query: string
  topK?: number
}

/** 搜索命中项（对应后端 SearchHit） */
export interface SearchResultItem {
  /** 文本块 ID */
  chunkId: number
  /** 所属文档 ID */
  docId: number
  /** 所属文档文件名 */
  fileName: string
  /** 块在文档中的顺序（从 0 开始） */
  chunkIndex: number
  /** 完整文本内容 */
  content: string
  /** 内容预览（最多 200 字符） */
  contentPreview: string
  /** 余弦距离（越小越相似） */
  distance: number
  /** 余弦相似度（越大越相似，范围 [-1, 1]） */
  similarity: number
}

/** 搜索响应（GET/POST /api/rag/search） */
export interface SearchResponse {
  query: string
  topK: number
  hitCount: number
  hits: SearchResultItem[]
}

/** 文档列表项（对应 GET /api/rag/ingest/list 响应中的 items 项） */
export interface Document {
  /** 文档唯一标识 */
  id: number
  /** 文件名 */
  fileName: string
  /** 文件存储路径 */
  filePath: string
  /** 文件大小（字节） */
  fileSize: number
  /** 创建时间（字符串格式，如 "2026-06-18 10:00:00"） */
  createdAt: string
}

/** 文档列表响应（GET /api/rag/ingest/list） */
export interface DocumentListResponse {
  total: number
  page: number
  size: number
  totalPages: number
  fileExt: string | null
  items: Document[]
}

/** 删除文档请求（POST /api/rag/ingest/delete） */
export interface DeleteDocumentRequest {
  /** 文档 ID */
  docId: number
  /** 是否同时删除磁盘文件 */
  deleteFile?: boolean
}

/** 删除文档响应（POST /api/rag/ingest/delete） */
export interface DeleteDocumentResponse {
  docId: number
  fileName: string
  filePath: string
  chunkCount: number
  fileDeleted: boolean
}

/** 上传文档响应（POST /api/rag/ingest） */
export interface UploadDocumentResponse {
  docId: number
  originalName: string
  fileName: string
  storedPath: string
  fileSize: number
}

/** 批量上传结果项 */
export interface BatchUploadResultItem {
  originalName: string
  success: boolean
  docId?: number
  fileName?: string
  storedPath?: string
  error?: string
}

/** 批量上传响应（POST /api/rag/ingest/batch） */
export interface BatchUploadResponse {
  total: number
  successCount: number
  failCount: number
  results: BatchUploadResultItem[]
}

/** RAG 通用响应包装（后端返回 { code, message, data } 格式） */
export interface RagResponse<T> {
  code: number
  message?: string
  data?: T
}

// ============================================================
// 知识图谱相关类型
// ============================================================

/**
 * 图谱文档（对应 GET /api/graph/list 响应中的 documents 项）。
 *
 * 与 RAG 文档不同，图谱文档额外包含实体数和关系数统计。
 */
export interface GraphDocument {
  /** 文档唯一标识 */
  id: number
  /** 文件名 */
  fileName: string
  /** 文件存储绝对路径 */
  filePath: string
  /** 文件大小（字节） */
  fileSize: number
  /** 抽取的实体数量 */
  entityCount: number
  /** 抽取的关系数量 */
  relationshipCount: number
  /** 创建时间（字符串格式，如 "2026-06-20 10:00:00"） */
  createdAt: string
}

/** 图谱文档列表响应（GET /api/graph/list） */
export interface GraphDocumentListResponse {
  total: number
  documents: GraphDocument[]
}

/** 图谱上传响应（POST /api/graph/ingest） */
export interface GraphUploadResponse {
  docId: number
  originalName: string
  fileName: string
  storedPath: string
  fileSize: number
  entityCount: number
  relationshipCount: number
}

/** 图谱删除响应（DELETE /api/graph/delete） */
export interface GraphDeleteResponse {
  docId: number
  fileName: string
  filePath: string
  entityCount: number
}

/**
 * 图谱实体 / 节点（对应 graph_entities 表）。
 *
 * 实体类型包括：Person、Organization、Location、Event、Concept、Artifact、NaturalObject、Organism
 */
export interface GraphEntity {
  /** 实体唯一标识 */
  id: number
  /** 实体名称 */
  name: string
  /** 实体类型（Person / Organization / Location / Event / Concept / Artifact / NaturalObject / Organism） */
  type: string
  /** 实体描述 */
  description: string | null
  /** 描述向量嵌入（API 返回时始终为 null） */
  descriptionEmbedding: number[] | null
  /** 来源文档 ID（对应后端 sourceDocId 字段） */
  sourceDocId: number
  /** 创建时间 */
  createdAt: string
}

/** 实体列表响应（GET /api/graph/entities） */
export interface GraphEntityListResponse {
  total: number
  page: number
  size: number
  nodes: GraphEntity[]
}

/**
 * 图谱关系 / 边（对应 graph_relationships 表）。
 *
 * 连接两个实体，subjectId → objectId，通过 relationType 描述关系类型。
 */
export interface GraphRelationship {
  /** 关系唯一标识 */
  id: number
  /** 主体实体 ID（源节点） */
  subjectId: number
  /** 关系类型（如 works_for、located_in、part_of 等） */
  relationType: string
  /** 客体实体 ID（目标节点） */
  objectId: number
  /** 关系描述 */
  description: string | null
  /** 描述向量嵌入（API 返回时始终为 null） */
  descriptionEmbedding: number[] | null
  /** 来源文档 ID（对应后端 sourceDocId 字段） */
  sourceDocId: number
  /** 创建时间 */
  createdAt: string
}

/** 关系列表响应（GET /api/graph/relationships） */
export interface GraphRelationshipListResponse {
  total: number
  page: number
  size: number
  edges: GraphRelationship[]
}

/** 邻居信息（GET /api/graph/neighbors 响应中的邻居项） */
export interface NeighborInfo {
  /** 邻居实体 */
  neighbor: GraphEntity
  /** 连接关系 */
  relationship: GraphRelationship
  /** 方向：outgoing（出边，中心→邻居）或 incoming（入边，邻居→中心） */
  direction: 'outgoing' | 'incoming'
}

/** 邻接查询响应（GET /api/graph/neighbors） */
export interface NeighborResponse {
  /** 中心实体 */
  center: GraphEntity
  /** 邻居列表 */
  neighbors: NeighborInfo[]
}

/** 路径步骤（GET /api/graph/paths 响应中的步骤项） */
export interface PathStep {
  /** 起始实体 */
  sourceEntity: GraphEntity
  /** 连接关系 */
  relationship: GraphRelationship
  /** 目标实体 */
  targetEntity: GraphEntity
}

/** 路径信息（GET /api/graph/paths 响应中的路径项） */
export interface GraphPathInfo {
  /** 跳数（路径长度） */
  hopCount: number
  /** 路径步骤序列 */
  steps: PathStep[]
}

/** 路径查询响应（GET /api/graph/paths） */
export interface GraphPathsResponse {
  sourceId: number
  targetId: number
  maxHops: number
  pathCount: number
  paths: GraphPathInfo[]
}

/** 应用视图类型 */
export type AppView = 'chat' | 'config' | 'documents' | 'graph'