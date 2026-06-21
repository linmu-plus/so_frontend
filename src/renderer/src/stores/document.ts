import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, apiPost } from '@/utils/api'
import type {
  Document,
  DocumentListResponse,
  DeleteDocumentRequest,
  DeleteDocumentResponse,
  UploadDocumentResponse,
  BatchUploadResponse,
  SearchResponse,
  SearchResultItem,
  RagResponse,
} from '@/types'

/**
 * 知识库文档管理 Store。
 *
 * 对接后端 RAG API：
 * - GET  /api/rag/list              → 文档列表（分页 + 文件类型过滤）
 * - POST /api/rag/ingest            → 上传单个文件
 * - POST /api/rag/ingest/batch      → 批量上传文件
 * - POST /api/rag/ingest/delete     → 删除文档
 * - GET  /api/rag/info              → 获取文档详情
 * - POST /api/rag/search            → 知识库检索
 */
export const useDocumentStore = defineStore('document', () => {
  /** 文档列表 */
  const documents = ref<Document[]>([])
  /** 文档总数 */
  const total = ref(0)
  /** 当前页码 */
  const currentPage = ref(1)
  /** 每页大小 */
  const pageSize = ref(20)
  /** 总页数 */
  const totalPages = ref(0)
  /** 当前文件类型过滤 */
  const fileExtFilter = ref<string | null>(null)
  /** 是否正在加载 */
  const isLoading = ref(false)
  /** 是否正在上传 */
  const isUploading = ref(false)
  /** 是否正在删除 */
  const isDeleting = ref(false)

  // ===== 搜索相关状态 =====
  /** 搜索关键词 */
  const searchQuery = ref('')
  /** 搜索结果 */
  const searchResults = ref<SearchResultItem[]>([])
  /** 搜索命中数 */
  const searchHitCount = ref(0)
  /** 是否正在搜索 */
  const isSearching = ref(false)

  /**
   * 获取文档列表。
   *
   * 对接 GET /api/rag/list，支持分页和文件类型过滤。
   * 后端返回 RagResponse<DocumentListResponse> 格式。
   *
   * @param page   页码（从 1 开始）
   * @param size   每页大小
   * @param fileExt 按文件扩展名过滤（如 'md'、'txt'），null 表示不过滤
   */
  async function fetchDocuments(page = 1, size = 20, fileExt?: string | null): Promise<void> {
    isLoading.value = true
    try {
      // 构建 URL 查询参数
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('size', String(size))
      if (fileExt) {
        params.set('fileExt', fileExt)
      }

      const res = await api<RagResponse<DocumentListResponse>>(
        `/api/rag/list?${params.toString()}`
      )

      // 后端返回 { code, message, data } 格式，data 中包含分页信息
      if (res.data) {
        documents.value = res.data.items
        total.value = res.data.total
        currentPage.value = res.data.page
        pageSize.value = res.data.size
        totalPages.value = res.data.totalPages
        fileExtFilter.value = res.data.fileExt
      }
    } finally {
      isLoading.value = false
    }
  }

  /**
   * 上传单个文件。
   *
   * 对接 POST /api/rag/ingest，使用 multipart/form-data 上传。
   *
   * @param file 要上传的文件对象
   * @returns 上传结果（含 docId、文件名、存储路径等）
   */
  async function uploadDocument(file: File): Promise<UploadDocumentResponse | null> {
    isUploading.value = true
    try {
      const formData = new FormData()
      formData.append('file', file)

      // 上传文件需要使用 multipart/form-data，不走 apiPost 的 JSON 序列化
      const BASE_URL = import.meta.env.DEV ? '' : 'http://localhost:8080'
      const res = await fetch(`${BASE_URL}/api/rag/ingest`, {
        method: 'POST',
        body: formData,
        // 注意：不设置 Content-Type，让浏览器自动设置 multipart/form-data boundary
      })

      if (!res.ok) {
        const errorText = await res.text().catch(() => '')
        throw new Error(`上传失败 [${res.status}]: ${errorText || res.statusText}`)
      }

      const result: RagResponse<UploadDocumentResponse> = await res.json()

      if (result.code !== 200) {
        throw new Error(result.message || '上传失败')
      }

      // 上传成功后刷新文档列表
      await fetchDocuments(currentPage.value, pageSize.value, fileExtFilter.value)

      return result.data || null
    } finally {
      isUploading.value = false
    }
  }

  /**
   * 批量上传文件。
   *
   * 对接 POST /api/rag/ingest/batch，使用 multipart/form-data 上传多个文件。
   *
   * @param files 要上传的文件数组
   * @returns 批量上传结果（含成功/失败数量和每项详情）
   */
  async function batchUploadDocuments(files: File[]): Promise<BatchUploadResponse | null> {
    isUploading.value = true
    try {
      const formData = new FormData()
      // 后端要求字段名为 files
      files.forEach((file) => {
        formData.append('files', file)
      })

      const BASE_URL = import.meta.env.DEV ? '' : 'http://localhost:8080'
      const res = await fetch(`${BASE_URL}/api/rag/ingest/batch`, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const errorText = await res.text().catch(() => '')
        throw new Error(`批量上传失败 [${res.status}]: ${errorText || res.statusText}`)
      }

      const result: BatchUploadResponse = await res.json()

      // 上传成功后刷新文档列表
      await fetchDocuments(currentPage.value, pageSize.value, fileExtFilter.value)

      return result
    } finally {
      isUploading.value = false
    }
  }

  /**
   * 删除文档。
   *
   * 对接 POST /api/rag/ingest/delete，根据 docId 删除入库记录。
   *
   * @param docId      文档 ID
   * @param deleteFile 是否同时删除磁盘文件（默认 false）
   */
  async function deleteDocument(docId: number, deleteFile = false): Promise<DeleteDocumentResponse | null> {
    isDeleting.value = true
    try {
      const res = await apiPost<RagResponse<DeleteDocumentResponse>>(
        '/api/rag/ingest/delete',
        { docId, deleteFile } satisfies DeleteDocumentRequest
      )

      // 删除成功后刷新文档列表
      await fetchDocuments(currentPage.value, pageSize.value, fileExtFilter.value)

      return res.data || null
    } finally {
      isDeleting.value = false
    }
  }

  /**
   * 知识库检索。
   *
   * 对接 POST /api/rag/search，通过向量相似度搜索知识库内容。
   *
   * @param query 查询文本
   * @param topK  返回结果数量（默认 5）
   */
  async function searchDocuments(query: string, topK = 5): Promise<void> {
    if (!query.trim()) return

    searchQuery.value = query
    isSearching.value = true
    try {
      const res = await apiPost<RagResponse<SearchResponse>>(
        '/api/rag/search',
        { query, topK }
      )

      if (res.data) {
        searchResults.value = res.data.hits
        searchHitCount.value = res.data.hitCount
      }
    } finally {
      isSearching.value = false
    }
  }

  /** 清空搜索结果 */
  function clearSearch(): void {
    searchQuery.value = ''
    searchResults.value = []
    searchHitCount.value = 0
  }

  return {
    // 文档列表状态
    documents,
    total,
    currentPage,
    pageSize,
    totalPages,
    fileExtFilter,
    isLoading,
    isUploading,
    isDeleting,
    // 搜索状态
    searchQuery,
    searchResults,
    searchHitCount,
    isSearching,
    // 方法
    fetchDocuments,
    uploadDocument,
    batchUploadDocuments,
    deleteDocument,
    searchDocuments,
    clearSearch,
  }
})
