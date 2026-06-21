import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, apiPost } from '@/utils/api'
import type {
  GraphDocument,
  GraphDocumentListResponse,
  GraphUploadResponse,
  GraphDeleteResponse,
  GraphEntity,
  GraphEntityListResponse,
  GraphRelationship,
  GraphRelationshipListResponse,
  NeighborResponse,
  GraphPathsResponse,
  RagResponse,
} from '@/types'

/**
 * 知识图谱数据管理 Store。
 *
 * 对接后端 Graph API：
 * - GET    /api/graph/list           → 图谱文档列表
 * - POST   /api/graph/ingest         → 上传文件并构建图谱
 * - DELETE /api/graph/delete         → 删除图谱记录
 * - GET    /api/graph/entities       → 查询实体列表（节点）
 * - GET    /api/graph/relationships  → 查询关系列表（边）
 * - GET    /api/graph/neighbors      → 查询邻接节点
 * - GET    /api/graph/paths          → 查找实体间路径
 */
export const useGraphStore = defineStore('graph', () => {
  // ===== 文档列表状态 =====
  /** 图谱文档列表 */
  const documents = ref<GraphDocument[]>([])
  /** 文档总数 */
  const total = ref(0)
  /** 是否正在加载文档列表 */
  const isLoading = ref(false)
  /** 是否正在上传 */
  const isUploading = ref(false)
  /** 是否正在删除 */
  const isDeleting = ref(false)

  // ===== 实体（节点）状态 =====
  /** 实体列表 */
  const entities = ref<GraphEntity[]>([])
  /** 实体总数 */
  const entityTotal = ref(0)
  /** 实体当前页码 */
  const entityPage = ref(1)
  /** 实体每页大小 */
  const entitySize = ref(100)
  /** 是否正在加载实体 */
  const isLoadingEntities = ref(false)

  // ===== 关系（边）状态 =====
  /** 关系列表 */
  const relationships = ref<GraphRelationship[]>([])
  /** 关系总数 */
  const relationshipTotal = ref(0)
  /** 关系当前页码 */
  const relationshipPage = ref(1)
  /** 关系每页大小 */
  const relationshipSize = ref(100)
  /** 是否正在加载关系 */
  const isLoadingRelationships = ref(false)

  // ===== 邻接查询状态 =====
  /** 当前邻接查询的中心实体 */
  const neighborCenter = ref<GraphEntity | null>(null)
  /** 邻居列表 */
  const neighbors = ref<import('@/types').NeighborInfo[]>([])
  /** 是否正在查询邻居 */
  const isLoadingNeighbors = ref(false)

  // ===== 路径查询状态 =====
  /** 路径查询结果 */
  const paths = ref<import('@/types').GraphPathInfo[]>([])
  /** 是否正在查询路径 */
  const isLoadingPaths = ref(false)

  // ===== 详情面板状态 =====
  /** 当前选中的实体（用于详情面板展示） */
  const selectedEntity = ref<GraphEntity | null>(null)
  /** 当前选中的关系（用于详情面板展示） */
  const selectedRelationship = ref<GraphRelationship | null>(null)

  /**
   * 获取图谱文档列表。
   *
   * 对接 GET /api/graph/list。
   * 后端返回 RagResponse<GraphDocumentListResponse> 格式。
   */
  async function fetchDocuments(): Promise<void> {
    isLoading.value = true
    try {
      const res = await api<RagResponse<GraphDocumentListResponse>>('/api/graph/list')
      if (res.data) {
        documents.value = res.data.documents
        total.value = res.data.total
      }
    } finally {
      isLoading.value = false
    }
  }

  /**
   * 上传文件并构建图谱。
   *
   * 对接 POST /api/graph/ingest，使用 multipart/form-data 上传。
   * 后端会自动抽取实体和关系，构建知识图谱。
   *
   * @param file 要上传的文件对象
   */
  async function uploadDocument(file: File): Promise<GraphUploadResponse | null> {
    isUploading.value = true
    try {
      const formData = new FormData()
      formData.append('file', file)

      const BASE_URL = import.meta.env.DEV ? '' : 'http://localhost:8080'
      const res = await fetch(`${BASE_URL}/api/graph/ingest`, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const errorText = await res.text().catch(() => '')
        throw new Error(`上传失败 [${res.status}]: ${errorText || res.statusText}`)
      }

      const result: RagResponse<GraphUploadResponse> = await res.json()

      if (result.code !== 200) {
        throw new Error(result.message || '上传失败')
      }

      // 上传成功后刷新文档列表
      await fetchDocuments()

      return result.data || null
    } finally {
      isUploading.value = false
    }
  }

  /**
   * 删除图谱记录。
   *
   * 对接 DELETE /api/graph/delete，按文件路径删除文档及关联的实体和关系。
   *
   * @param filePath 文件的完整路径（从列表接口获取）
   */
  async function deleteDocument(filePath: string): Promise<GraphDeleteResponse | null> {
    isDeleting.value = true
    try {
      const BASE_URL = import.meta.env.DEV ? '' : 'http://localhost:8080'
      const res = await fetch(
        `${BASE_URL}/api/graph/delete?filePath=${encodeURIComponent(filePath)}`,
        { method: 'DELETE' }
      )

      if (!res.ok) {
        const errorText = await res.text().catch(() => '')
        throw new Error(`删除失败 [${res.status}]: ${errorText || res.statusText}`)
      }

      const result: RagResponse<GraphDeleteResponse> = await res.json()

      if (result.code !== 200) {
        throw new Error(result.message || '删除失败')
      }

      // 删除成功后刷新文档列表
      await fetchDocuments()

      return result.data || null
    } finally {
      isDeleting.value = false
    }
  }

  /**
   * 获取实体列表（节点）。
   *
   * 对接 GET /api/graph/entities，支持分页和按文档/类型过滤。
   *
   * @param page  页码（从 1 开始）
   * @param size  每页大小
   * @param docId 按文档 ID 过滤
   * @param type  按实体类型过滤
   */
  async function fetchEntities(page = 1, size = 100, docId?: number, type?: string): Promise<void> {
    isLoadingEntities.value = true
    try {
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('size', String(size))
      if (docId !== undefined) params.set('docId', String(docId))
      if (type) params.set('type', type)

      const res = await api<RagResponse<GraphEntityListResponse>>(
        `/api/graph/entities?${params.toString()}`
      )

      if (res.data) {
        entities.value = res.data.nodes
        entityTotal.value = res.data.total
        entityPage.value = res.data.page
        entitySize.value = res.data.size
      }
    } finally {
      isLoadingEntities.value = false
    }
  }

  /**
   * 获取关系列表（边）。
   *
   * 对接 GET /api/graph/relationships，支持分页和按文档过滤。
   *
   * @param page  页码（从 1 开始）
   * @param size  每页大小
   * @param docId 按文档 ID 过滤
   */
  async function fetchRelationships(page = 1, size = 100, docId?: number): Promise<void> {
    isLoadingRelationships.value = true
    try {
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('size', String(size))
      if (docId !== undefined) params.set('docId', String(docId))

      const res = await api<RagResponse<GraphRelationshipListResponse>>(
        `/api/graph/relationships?${params.toString()}`
      )

      if (res.data) {
        relationships.value = res.data.edges
        relationshipTotal.value = res.data.total
        relationshipPage.value = res.data.page
        relationshipSize.value = res.data.size
      }
    } finally {
      isLoadingRelationships.value = false
    }
  }

  /**
   * 查询邻接节点。
   *
   * 对接 GET /api/graph/neighbors，获取指定实体的所有直接邻居。
   * 用于图谱可视化中的节点展开交互。
   *
   * @param entityId 中心实体 ID
   */
  async function fetchNeighbors(entityId: number): Promise<void> {
    isLoadingNeighbors.value = true
    try {
      const res = await api<RagResponse<NeighborResponse>>(
        `/api/graph/neighbors?entityId=${entityId}`
      )

      if (res.data) {
        neighborCenter.value = res.data.center
        neighbors.value = res.data.neighbors
      }
    } finally {
      isLoadingNeighbors.value = false
    }
  }

  /**
   * 查找实体间路径。
   *
   * 对接 GET /api/graph/paths，使用递归图遍历算法查找两个实体间的所有路径。
   *
   * @param sourceId 起始实体 ID
   * @param targetId 目标实体 ID
   * @param maxHops  最大跳数（范围 1~5，默认 3）
   */
  async function fetchPaths(sourceId: number, targetId: number, maxHops = 3): Promise<void> {
    isLoadingPaths.value = true
    try {
      const params = new URLSearchParams()
      params.set('sourceId', String(sourceId))
      params.set('targetId', String(targetId))
      params.set('maxHops', String(maxHops))

      const res = await api<RagResponse<GraphPathsResponse>>(
        `/api/graph/paths?${params.toString()}`
      )

      if (res.data) {
        paths.value = res.data.paths
      }
    } finally {
      isLoadingPaths.value = false
    }
  }

  /**
   * 加载完整的图谱数据（所有实体和关系）。
   *
   * 用于图谱可视化初始化时一次性加载所有节点和边。
   * 自动处理分页，直到获取全部数据。
   */
  async function fetchFullGraph(): Promise<void> {
    // 先加载第一页实体和关系
    await Promise.all([
      fetchEntities(1, 100),
      fetchRelationships(1, 100),
    ])

    // 如果实体还有更多页，继续加载
    if (entities.value.length < entityTotal.value) {
      const remainingEntityPages = Math.ceil(entityTotal.value / entitySize.value)
      const entityPromises = []
      for (let p = 2; p <= remainingEntityPages; p++) {
        entityPromises.push(fetchEntities(p, 100))
      }
      await Promise.all(entityPromises)
    }

    // 如果关系还有更多页，继续加载
    if (relationships.value.length < relationshipTotal.value) {
      const remainingRelPages = Math.ceil(relationshipTotal.value / relationshipSize.value)
      const relPromises = []
      for (let p = 2; p <= remainingRelPages; p++) {
        relPromises.push(fetchRelationships(p, 100))
      }
      await Promise.all(relPromises)
    }
  }

  /** 选中实体（用于详情面板） */
  function selectEntity(entity: GraphEntity | null): void {
    selectedEntity.value = entity
    selectedRelationship.value = null
  }

  /** 选中关系（用于详情面板） */
  function selectRelationship(rel: GraphRelationship | null): void {
    selectedRelationship.value = rel
    selectedEntity.value = null
  }

  /** 清空选中状态 */
  function clearSelection(): void {
    selectedEntity.value = null
    selectedRelationship.value = null
  }

  return {
    // 文档列表状态
    documents,
    total,
    isLoading,
    isUploading,
    isDeleting,
    // 实体状态
    entities,
    entityTotal,
    entityPage,
    entitySize,
    isLoadingEntities,
    // 关系状态
    relationships,
    relationshipTotal,
    relationshipPage,
    relationshipSize,
    isLoadingRelationships,
    // 邻接查询状态
    neighborCenter,
    neighbors,
    isLoadingNeighbors,
    // 路径查询状态
    paths,
    isLoadingPaths,
    // 详情面板状态
    selectedEntity,
    selectedRelationship,
    // 方法
    fetchDocuments,
    uploadDocument,
    deleteDocument,
    fetchEntities,
    fetchRelationships,
    fetchNeighbors,
    fetchPaths,
    fetchFullGraph,
    selectEntity,
    selectRelationship,
    clearSelection,
  }
})
