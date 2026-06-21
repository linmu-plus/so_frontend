<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import {
  NCard,
  NInput,
  NButton,
  NIcon,
  NSpin,
  NScrollbar,
  NEmpty,
  NTag,
  NPagination,
  NModal,
  NSpace,
  NProgress,
  useMessage,
  useDialog,
} from 'naive-ui'
import {
  CloudUploadOutline,
  SearchOutline,
  TrashOutline,
  DocumentTextOutline,
  RefreshOutline,
  CloseOutline,
  CheckmarkCircleOutline,
  AlertCircleOutline,
} from '@vicons/ionicons5'
import { useDocumentStore } from '@/stores/document'
import type { SearchResultItem } from '@/types'

const docStore = useDocumentStore()
const message = useMessage()
const dialog = useDialog()

// ===== 搜索相关 =====
/** 搜索输入框的值 */
const searchInput = ref('')
/** 是否显示搜索结果面板 */
const showSearchPanel = ref(false)
/** 当前展开的搜索结果项（显示完整内容） */
const expandedSearchItem = ref<number | null>(null)

// ===== 上传相关 =====
/** 是否显示上传弹窗 */
const showUploadModal = ref(false)
/** 上传进度信息 */
const uploadProgress = ref<{ total: number; done: number; errors: string[] }>({
  total: 0,
  done: 0,
  errors: [],
})

// ===== 文件类型过滤 =====
/** 当前选中的文件类型过滤标签 */
const activeFileExt = ref<string | null>(null)

/**
 * 从文档列表中提取所有唯一的文件扩展名。
 * 用于在顶部显示文件类型过滤标签。
 */
const fileExtOptions = computed(() => {
  const exts = new Set<string>()
  docStore.documents.forEach((doc) => {
    const ext = doc.fileName.split('.').pop()?.toLowerCase()
    if (ext) exts.add(ext)
  })
  return Array.from(exts).sort()
})

/**
 * 格式化文件大小。
 * 将字节数转换为人类可读的格式（KB / MB）。
 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 根据文件扩展名返回对应的标签颜色。
 * 不同类型的文件使用不同颜色以便快速区分。
 */
function getFileExtColor(ext: string): string {
  const colorMap: Record<string, string> = {
    md: '#42b883',
    txt: '#888',
    json: '#f1e05a',
    py: '#3572A5',
    js: '#f1e05a',
    ts: '#3178c6',
    java: '#b07219',
    html: '#e34c26',
    css: '#563d7c',
    go: '#00ADD8',
    rs: '#dea584',
    yaml: '#cb171e',
    yml: '#cb171e',
    xml: '#f26522',
    sql: '#e38c00',
  }
  return colorMap[ext] || '#888'
}

/**
 * 获取文件扩展名。
 */
function getFileExt(fileName: string): string {
  return fileName.split('.').pop()?.toLowerCase() || ''
}

// ===== 文档列表操作 =====

/** 加载文档列表 */
async function loadDocuments(): Promise<void> {
  try {
    await docStore.fetchDocuments(1, 20, activeFileExt.value)
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    console.error('加载文档列表失败:', error)
    message.error(`加载文档列表失败: ${errMsg}`)
  }
}

/** 切换文件类型过滤 */
function handleFileExtFilter(ext: string | null): void {
  activeFileExt.value = ext
  loadDocuments()
}

/** 翻页 */
function handlePageChange(page: number): void {
  docStore.fetchDocuments(page, docStore.pageSize, activeFileExt.value)
}

/** 删除文档（带确认弹窗） */
function handleDelete(docId: number, fileName: string): void {
  dialog.warning({
    title: '删除文档',
    content: `确定要删除"${fileName}"吗？此操作将移除文档的所有切片数据。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await docStore.deleteDocument(docId, true)
        message.success(`已删除: ${fileName}`)
      } catch (error) {
        console.error('删除文档失败:', error)
        message.error('删除文档失败')
      }
    },
  })
}

// ===== 搜索操作 =====

/** 执行知识库搜索 */
async function handleSearch(): Promise<void> {
  const query = searchInput.value.trim()
  if (!query) {
    message.warning('请输入搜索内容')
    return
  }

  showSearchPanel.value = true
  try {
    await docStore.searchDocuments(query, 10)
  } catch (error) {
    console.error('搜索失败:', error)
    message.error('搜索失败')
  }
}

/** 关闭搜索面板 */
function handleCloseSearch(): void {
  showSearchPanel.value = false
  expandedSearchItem.value = null
  docStore.clearSearch()
}

/** 切换搜索结果项的展开/收起状态 */
function toggleSearchItemExpand(index: number): void {
  expandedSearchItem.value = expandedSearchItem.value === index ? null : index
}

// ===== 上传操作 =====

/** 触发文件选择对话框 */
const fileInputRef = ref<HTMLInputElement | null>(null)

function handleUploadClick(): void {
  fileInputRef.value?.click()
}

/**
 * 处理文件选择后的上传逻辑。
 * 支持单文件和多文件上传。
 */
async function handleFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files || files.length === 0) return

  // 重置上传进度
  uploadProgress.value = { total: files.length, done: 0, errors: [] }
  showUploadModal.value = true

  try {
    if (files.length === 1) {
      // 单文件上传
      try {
        const result = await docStore.uploadDocument(files[0])
        uploadProgress.value.done++
        if (result) {
          message.success(`上传成功: ${result.originalName}`)
        }
      } catch (error) {
        uploadProgress.value.errors.push(files[0].name)
        console.error('上传失败:', error)
        message.error(`上传失败: ${files[0].name}`)
      }
    } else {
      // 多文件批量上传
      try {
        const result = await docStore.batchUploadDocuments(Array.from(files))
        uploadProgress.value.done = result?.successCount || 0
        if (result) {
          const failNames = result.results
            .filter((r) => !r.success)
            .map((r) => r.originalName)
          uploadProgress.value.errors = failNames

          if (result.successCount > 0) {
            message.success(`成功上传 ${result.successCount} 个文件`)
          }
          if (result.failCount > 0) {
            message.warning(`${result.failCount} 个文件上传失败`)
          }
        }
      } catch (error) {
        console.error('批量上传失败:', error)
        message.error('批量上传失败')
      }
    }
  } finally {
    // 清空 input 值，允许重复选择同一文件
    input.value = ''
  }
}

/** 关闭上传进度弹窗 */
function handleCloseUploadModal(): void {
  showUploadModal.value = false
}

// ===== 生命周期 =====

onMounted(() => {
  loadDocuments()
})
</script>

<template>
  <div class="document-view">
    <!-- ===== 顶部操作栏 ===== -->
    <div class="header-bar">
      <div class="header-left">
        <h2 class="view-title">知识库</h2>
        <NTag :bordered="false" size="small" type="info">
          {{ docStore.total }} 个文档
        </NTag>
      </div>
      <NSpace class="header-actions" align="center">
        <!-- 刷新按钮 -->
        <NButton secondary circle size="small" :loading="docStore.isLoading" @click="loadDocuments">
          <template #icon><NIcon><RefreshOutline /></NIcon></template>
        </NButton>
        <!-- 上传按钮 -->
        <NButton type="primary" size="small" @click="handleUploadClick">
          <template #icon><NIcon><CloudUploadOutline /></NIcon></template>
          上传文件
        </NButton>
        <!-- 隐藏的文件输入框 -->
        <input
          ref="fileInputRef"
          type="file"
          multiple
          style="display: none"
          @change="handleFileChange"
        />
      </NSpace>
    </div>

    <!-- ===== 搜索栏 ===== -->
    <div class="search-bar">
      <NInput
        v-model:value="searchInput"
        placeholder="搜索知识库内容..."
        round
        clearable
        @keydown.enter="handleSearch"
      >
        <template #prefix>
          <NIcon><SearchOutline /></NIcon>
        </template>
        <template #suffix>
          <NButton text size="tiny" @click="handleSearch">
            搜索
          </NButton>
        </template>
      </NInput>
    </div>

    <!-- ===== 文件类型过滤标签 ===== -->
    <div v-if="fileExtOptions.length > 0" class="filter-bar">
      <NTag
        :type="activeFileExt === null ? 'primary' : 'default'"
        :bordered="activeFileExt === null"
        size="small"
        round
        style="cursor: pointer"
        @click="handleFileExtFilter(null)"
      >
        全部
      </NTag>
      <NTag
        v-for="ext in fileExtOptions"
        :key="ext"
        :type="activeFileExt === ext ? 'primary' : 'default'"
        :bordered="activeFileExt === ext"
        size="small"
        round
        style="cursor: pointer"
        @click="handleFileExtFilter(ext)"
      >
        .{{ ext }}
      </NTag>
    </div>

    <!-- ===== 主内容区域（文档列表 + 搜索面板） ===== -->
    <div class="content-area">
      <!-- 文档列表 -->
      <NScrollbar class="doc-scrollbar">
        <div class="doc-list-container">
          <!-- 加载中 -->
          <div v-if="docStore.isLoading && docStore.documents.length === 0" class="loading-container">
            <NSpin size="large" />
            <span class="loading-text">加载文档列表中...</span>
          </div>

          <!-- 空状态 -->
          <NEmpty
            v-else-if="docStore.documents.length === 0"
            description="暂无文档，点击上方按钮上传文件"
            style="padding-top: 80px"
          >
            <template #icon>
              <NIcon size="48" :depth="3"><DocumentTextOutline /></NIcon>
            </template>
          </NEmpty>

          <!-- 文档列表 -->
          <div v-else class="doc-list">
            <div
              v-for="doc in docStore.documents"
              :key="doc.id"
              class="doc-item"
            >
              <!-- 文件图标 -->
              <div class="doc-icon">
                <NIcon size="24" :color="getFileExtColor(getFileExt(doc.fileName))">
                  <DocumentTextOutline />
                </NIcon>
              </div>

              <!-- 文件信息 -->
              <div class="doc-info">
                <div class="doc-name">{{ doc.fileName }}</div>
                <div class="doc-meta">
                  <NTag
                    size="tiny"
                    :bordered="false"
                    :color="{ color: getFileExtColor(getFileExt(doc.fileName)) + '20', textColor: getFileExtColor(getFileExt(doc.fileName)) }"
                  >
                    .{{ getFileExt(doc.fileName) }}
                  </NTag>
                  <span class="doc-size">{{ formatFileSize(doc.fileSize) }}</span>
                  <span class="doc-date">{{ doc.createdAt }}</span>
                </div>
              </div>

              <!-- 删除按钮 -->
              <NButton
                quaternary
                circle
                size="small"
                class="doc-delete-btn"
                @click="handleDelete(doc.id, doc.fileName)"
              >
                <template #icon>
                  <NIcon><TrashOutline /></NIcon>
                </template>
              </NButton>
            </div>
          </div>

          <!-- 分页 -->
          <div v-if="docStore.totalPages > 1" class="pagination-container">
            <NPagination
              :page="docStore.currentPage"
              :page-count="docStore.totalPages"
              :page-size="docStore.pageSize"
              size="small"
              @update:page="handlePageChange"
            />
          </div>
        </div>
      </NScrollbar>

      <!-- ===== 搜索结果面板（侧边抽屉式） ===== -->
      <Transition name="slide">
        <div v-if="showSearchPanel" class="search-panel">
          <!-- 搜索面板头部 -->
          <div class="search-panel-header">
            <div class="search-panel-title">
              <NIcon size="18"><SearchOutline /></NIcon>
              <span>搜索结果</span>
              <NTag v-if="docStore.searchHitCount > 0" size="small" :bordered="false" type="info">
                {{ docStore.searchHitCount }} 条命中
              </NTag>
            </div>
            <NButton quaternary circle size="small" @click="handleCloseSearch">
              <template #icon><NIcon><CloseOutline /></NIcon></template>
            </NButton>
          </div>

          <!-- 搜索关键词 -->
          <div class="search-query-display">
            关键词: <strong>{{ docStore.searchQuery }}</strong>
          </div>

          <!-- 搜索加载中 -->
          <div v-if="docStore.isSearching" class="search-loading">
            <NSpin size="small" />
            <span>搜索中...</span>
          </div>

          <!-- 搜索结果为空 -->
          <NEmpty
            v-else-if="docStore.searchResults.length === 0"
            description="未找到相关内容"
            style="padding-top: 40px"
          />

          <!-- 搜索结果列表 -->
          <NScrollbar v-else class="search-results-scrollbar">
            <div class="search-results">
              <div
                v-for="(item, index) in docStore.searchResults"
                :key="item.chunkId"
                class="search-result-item"
                :class="{ 'is-expanded': expandedSearchItem === index }"
              >
                <!-- 结果头部：来源 + 相似度 -->
                <div class="search-result-header" @click="toggleSearchItemExpand(index)">
                  <div class="search-result-source">
                    <NIcon size="14"><DocumentTextOutline /></NIcon>
                    <span class="source-name">{{ item.fileName }}</span>
                    <NTag size="tiny" :bordered="false">块 #{{ item.chunkIndex }}</NTag>
                  </div>
                  <div class="search-result-similarity">
                    <NTag
                      size="tiny"
                      :bordered="false"
                      :type="item.similarity >= 0.8 ? 'success' : item.similarity >= 0.5 ? 'warning' : 'default'"
                    >
                      {{ (item.similarity * 100).toFixed(1) }}%
                    </NTag>
                  </div>
                </div>

                <!-- 结果内容预览 -->
                <div class="search-result-preview">
                  {{ item.contentPreview }}
                </div>

                <!-- 展开后的完整内容 -->
                <div v-if="expandedSearchItem === index" class="search-result-full">
                  {{ item.content }}
                </div>
              </div>
            </div>
          </NScrollbar>
        </div>
      </Transition>
    </div>

    <!-- ===== 上传进度弹窗 ===== -->
    <NModal
      v-model:show="showUploadModal"
      preset="card"
      title="上传文件"
      :mask-closable="false"
      style="width: 400px"
    >
      <div class="upload-progress-content">
        <!-- 进度条 -->
        <NProgress
          type="line"
          :percentage="uploadProgress.total > 0 ? Math.round((uploadProgress.done / uploadProgress.total) * 100) : 0"
          :status="uploadProgress.errors.length > 0 ? 'warning' : 'success'"
          :show-indicator="true"
        />

        <!-- 上传状态摘要 -->
        <div class="upload-summary">
          <div v-if="uploadProgress.done > 0" class="upload-status-item success">
            <NIcon size="16"><CheckmarkCircleOutline /></NIcon>
            <span>成功: {{ uploadProgress.done }} 个文件</span>
          </div>
          <div v-if="uploadProgress.errors.length > 0" class="upload-status-item error">
            <NIcon size="16"><AlertCircleOutline /></NIcon>
            <span>失败: {{ uploadProgress.errors.length }} 个文件</span>
          </div>
        </div>

        <!-- 失败文件列表 -->
        <div v-if="uploadProgress.errors.length > 0" class="upload-error-list">
          <div v-for="name in uploadProgress.errors" :key="name" class="upload-error-item">
            {{ name }}
          </div>
        </div>
      </div>

      <template #footer>
        <NSpace justify="end">
          <NButton
            :disabled="docStore.isUploading"
            @click="handleCloseUploadModal"
          >
            {{ docStore.isUploading ? '上传中...' : '关闭' }}
          </NButton>
        </NSpace>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.document-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: var(--n-color);
}

/* ===== 顶部操作栏 ===== */
.header-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 24px 32px 16px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.15);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.view-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}

/* ===== 搜索栏 ===== */
.search-bar {
  flex-shrink: 0;
  padding: 16px 32px 12px;
}

/* ===== 文件类型过滤标签 ===== */
.filter-bar {
  flex-shrink: 0;
  display: flex;
  gap: 8px;
  padding: 0 32px 12px;
  flex-wrap: wrap;
}

/* ===== 主内容区域 ===== */
.content-area {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
}

.doc-scrollbar {
  flex: 1;
  min-width: 0;
}

.doc-list-container {
  padding: 0 24px 32px;
  width: 100%;
  box-sizing: border-box;
}

/* ===== 加载状态 ===== */
.loading-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-top: 80px;
  gap: 16px;
}

.loading-text {
  color: #888;
  font-size: 14px;
}

/* ===== 文档列表（网格布局，自适应窗口宽度） ===== */
.doc-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.doc-item {
  display: flex;
  align-items: center;
  padding: 12px 14px;
  border-radius: 10px;
  background-color: rgba(128, 128, 128, 0.06);
  transition: background-color 0.2s, box-shadow 0.2s;
  gap: 10px;
  overflow: hidden;
}

.doc-item:hover {
  background-color: rgba(128, 128, 128, 0.1);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.doc-icon {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 8px;
  background-color: rgba(128, 128, 128, 0.08);
}

.doc-info {
  flex: 1;
  min-width: 0;
}

.doc-name {
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.doc-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: #888;
}

.doc-size,
.doc-date {
  white-space: nowrap;
}

/* 删除按钮：默认隐藏，hover 时显示 */
.doc-delete-btn {
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.2s;
  color: #888;
}

.doc-item:hover .doc-delete-btn {
  opacity: 1;
}

.doc-delete-btn:hover {
  color: #d03050 !important;
}

/* ===== 分页 ===== */
.pagination-container {
  display: flex;
  justify-content: center;
  padding: 24px 0;
}

/* ===== 搜索结果面板 ===== */
.search-panel {
  width: 420px;
  flex-shrink: 0;
  border-left: 1px solid rgba(128, 128, 128, 0.15);
  display: flex;
  flex-direction: column;
  background-color: var(--n-color);
}

.search-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.1);
  flex-shrink: 0;
}

.search-panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
}

.search-query-display {
  padding: 8px 20px 12px;
  font-size: 13px;
  color: #888;
  border-bottom: 1px solid rgba(128, 128, 128, 0.06);
  flex-shrink: 0;
}

.search-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px 0;
  color: #888;
  font-size: 13px;
}

.search-results-scrollbar {
  flex: 1;
}

.search-results {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.search-result-item {
  padding: 12px;
  border-radius: 8px;
  background-color: rgba(128, 128, 128, 0.06);
  cursor: pointer;
  transition: background-color 0.2s;
}

.search-result-item:hover {
  background-color: rgba(128, 128, 128, 0.1);
}

.search-result-item.is-expanded {
  background-color: rgba(128, 128, 128, 0.1);
}

.search-result-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.search-result-source {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  min-width: 0;
}

.source-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.search-result-preview {
  font-size: 12px;
  color: #888;
  line-height: 1.6;
  /* 限制预览显示 3 行 */
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.search-result-full {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(128, 128, 128, 0.1);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-all;
}

/* ===== 搜索面板滑入动画 ===== */
.slide-enter-active,
.slide-leave-active {
  transition: transform 0.3s ease, opacity 0.3s ease;
}

.slide-enter-from,
.slide-leave-to {
  transform: translateX(20px);
  opacity: 0;
}

/* ===== 上传进度弹窗 ===== */
.upload-progress-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.upload-summary {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.upload-status-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.upload-status-item.success {
  color: #18a058;
}

.upload-status-item.error {
  color: #d03050;
}

.upload-error-list {
  padding: 8px 12px;
  background-color: rgba(208, 48, 80, 0.06);
  border-radius: 6px;
  font-size: 12px;
  color: #d03050;
}

.upload-error-item {
  padding: 2px 0;
}
</style>
