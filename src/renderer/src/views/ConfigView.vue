<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import {
  NCard,
  NInput,
  NButton,
  NIcon,
  NSpin,
  NScrollbar,
  useMessage,
  NSpace,
  NTag,
} from 'naive-ui'
import { SaveOutline, ReloadOutline } from '@vicons/ionicons5'
import { useConfigStore } from '@/stores/config'
import type { ConfigItem } from '@/types'

const configStore = useConfigStore()
const message = useMessage()

/** 暂存用户编辑数据（key → value） */
const formData = ref<Record<string, string>>({})
/** 原始数据快照（用于对比变更） */
const originalData = ref<Record<string, string>>({})
const isSubmitting = ref(false)

/**
 * 推断配置项的展示类型。
 *
 * 后端无 type 字段，前端根据 key 名推断展示方式：
 * - 包含 API_KEY → 密码框（SECRET）
 * - 包含 URL → URL 文本框
 * - data_dir → 目录路径
 * - 其他 → 普通文本
 */
function inferType(key: string): 'secret' | 'url' | 'directory' | 'text' {
  if (key.includes('API_KEY')) return 'secret'
  if (key.includes('URL')) return 'url'
  if (key === 'data_dir') return 'directory'
  return 'text'
}

/** 需要重启才能生效的配置项（来自后端文档） */
const RESTART_REQUIRED_KEYS = new Set(['LLM_BASE_URL', 'LLM_API_KEY', 'data_dir'])

/** 判断配置项是否需要重启才能生效 */
function isRestartRequired(key: string): boolean {
  return RESTART_REQUIRED_KEYS.has(key)
}

/** 判断某配置项是否有未保存的变更 */
function isDirty(key: string): boolean {
  return formData.value[key] !== originalData.value[key]
}

/**
 * 按前缀分组配置项，提升可读性。
 *
 * 后端返回扁平数组，前端按 key 前缀分组展示：
 * - LLM_*       → "对话模型"
 * - EMBEDDING_* → "嵌入模型"
 * - 其他         → "存储与系统"
 */
const groupedItems = computed(() => {
  const groups: { title: string; items: ConfigItem[] }[] = []
  const llmItems: ConfigItem[] = []
  const embeddingItems: ConfigItem[] = []
  const otherItems: ConfigItem[] = []

  for (const item of configStore.items) {
    if (item.key.startsWith('LLM_')) {
      llmItems.push(item)
    } else if (item.key.startsWith('EMBEDDING_')) {
      embeddingItems.push(item)
    } else {
      otherItems.push(item)
    }
  }

  if (llmItems.length > 0) groups.push({ title: '对话模型', items: llmItems })
  if (embeddingItems.length > 0) groups.push({ title: '嵌入模型', items: embeddingItems })
  if (otherItems.length > 0) groups.push({ title: '存储与系统', items: otherItems })

  return groups
})

/** 检测有变更的配置项（key → newValue） */
const changes = computed(() => {
  const result: Record<string, string> = {}
  for (const key in formData.value) {
    if (formData.value[key] !== originalData.value[key]) {
      result[key] = formData.value[key]
    }
  }
  return result
})

/** 是否有未保存的变更 */
const hasChanges = computed(() => Object.keys(changes.value).length > 0)

/** 变更项数量 */
const changeCount = computed(() => Object.keys(changes.value).length)

/** 加载配置数据 */
async function loadData(): Promise<void> {
  try {
    await configStore.fetchConfig()
    // 初始化 formData 和 originalData 快照
    const data: Record<string, string> = {}
    configStore.items.forEach((item) => {
      data[item.key] = item.value
    })
    formData.value = { ...data }
    originalData.value = { ...data }
  } catch (error) {
    message.error('加载系统配置失败')
    console.error(error)
  }
}

onMounted(() => {
  loadData()
})

/** 保存变更：逐项调用 PUT /api/config/{key} */
async function handleSave(): Promise<void> {
  if (!hasChanges.value) return

  isSubmitting.value = true
  try {
    const changedKeys = Object.keys(changes.value)
    await configStore.saveChanges(changes.value)
    // 更新原始数据快照，清除"已修改"标记
    originalData.value = { ...formData.value }
    message.success(`配置已保存（${changedKeys.length} 项变更）`)
  } catch (error) {
    message.error('保存配置失败')
    console.error(error)
  } finally {
    isSubmitting.value = false
  }
}

/** 重置所有未保存的变更 */
function handleReset(): void {
  formData.value = { ...originalData.value }
  message.info('已重置未保存的变更')
}
</script>

<template>
  <div class="config-view">
    <!-- 加载中状态 -->
    <div v-if="!configStore.isLoaded" class="loading-container">
      <NSpin size="large" />
      <span class="loading-text">加载配置中...</span>
    </div>

    <!-- 配置内容 -->
    <div v-else class="config-content">
      <!-- 固定的操作头部 -->
      <div class="header-actions">
        <h2 class="view-title">系统配置</h2>
        <NSpace class="action-buttons">
          <NButton
            secondary
            circle
            title="刷新配置"
            :disabled="isSubmitting"
            @click="loadData"
          >
            <template #icon><NIcon><ReloadOutline /></NIcon></template>
          </NButton>
          <NButton
            secondary
            :disabled="!hasChanges || isSubmitting"
            @click="handleReset"
          >
            重置
          </NButton>
          <NButton
            type="primary"
            icon-placement="left"
            :loading="isSubmitting"
            :disabled="!hasChanges"
            @click="handleSave"
          >
            <template #icon><NIcon><SaveOutline /></NIcon></template>
            保存配置{{ hasChanges ? ` (${changeCount})` : '' }}
          </NButton>
        </NSpace>
      </div>

      <!-- 滚动的表单内容区域 -->
      <NScrollbar class="config-scrollbar">
        <div class="config-form-container">
          <!-- 按分组渲染配置项 -->
          <div
            v-for="group in groupedItems"
            :key="group.title"
            class="config-group"
          >
            <NCard :title="group.title" :bordered="true" class="group-card" size="medium">
              <!-- 配置项列表 -->
              <div
                v-for="item in group.items"
                :key="item.key"
                class="config-item"
                :class="{ 'is-dirty': isDirty(item.key) }"
              >
                <!-- 配置项标签行 -->
                <div class="config-item-header">
                  <div class="config-item-label">
                    <span class="config-item-key">{{ item.key }}</span>
                    <NTag
                      v-if="isRestartRequired(item.key)"
                      size="small"
                      type="warning"
                      :bordered="false"
                    >
                      需重启生效
                    </NTag>
                    <NTag
                      v-if="isDirty(item.key)"
                      size="small"
                      type="info"
                      :bordered="false"
                    >
                      已修改
                    </NTag>
                  </div>
                  <span class="config-item-desc">{{ item.description }}</span>
                </div>

                <!-- 密码/密钥输入框 -->
                <NInput
                  v-if="inferType(item.key) === 'secret'"
                  v-model:value="formData[item.key]"
                  type="password"
                  show-password-on="click"
                  placeholder="请输入密钥..."
                />

                <!-- 目录路径输入框（后续可接入 Electron dialog） -->
                <div v-else-if="inferType(item.key) === 'directory'" class="directory-input-wrapper">
                  <NInput
                    v-model:value="formData[item.key]"
                    placeholder="请输入目录路径..."
                    style="flex: 1;"
                  />
                  <NButton secondary disabled>选择文件夹</NButton>
                </div>

                <!-- 普通文本/URL 输入框 -->
                <NInput
                  v-else
                  v-model:value="formData[item.key]"
                  :placeholder="inferType(item.key) === 'url' ? 'https://...' : '请输入...'"
                />
              </div>
            </NCard>
          </div>
        </div>
      </NScrollbar>
    </div>
  </div>
</template>

<style scoped>
.config-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: var(--n-color);
}

/* ===== 加载状态 ===== */
.loading-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
}

.loading-text {
  color: #888;
  font-size: 14px;
}

/* ===== 配置内容布局 ===== */
.config-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ===== 固定头部操作栏 ===== */
.header-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 24px 32px 16px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.15);
  flex-shrink: 0;
  background-color: var(--n-color);
}

.view-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}

/* ===== 滚动表单区域 ===== */
.config-scrollbar {
  flex: 1;
  background-color: rgba(128, 128, 128, 0.02);
}

.config-form-container {
  padding: 32px 32px 64px;
  max-width: 900px;
  margin: 0 auto;
}

/* ===== 配置分组卡片 ===== */
.config-group {
  margin-bottom: 24px;
  animation: slideUp 0.3s ease-out;
}

.group-card {
  border-radius: 12px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
}

/* ===== 单个配置项 ===== */
.config-item {
  padding: 12px 0;
  border-bottom: 1px solid rgba(128, 128, 128, 0.08);
  transition: background-color 0.2s;
}

.config-item:last-child {
  border-bottom: none;
}

/* 有未保存变更时高亮 */
.config-item.is-dirty {
  background-color: rgba(99, 226, 183, 0.06);
  margin: 0 -16px;
  padding: 12px 16px;
  border-radius: 8px;
}

.config-item-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}

.config-item-label {
  display: flex;
  align-items: center;
  gap: 8px;
}

.config-item-key {
  font-size: 14px;
  font-weight: 600;
  font-family: 'Fira Code', 'Consolas', monospace;
  color: var(--n-text-color);
}

.config-item-desc {
  font-size: 12px;
  color: #888;
}

/* ===== 目录路径输入框 ===== */
.directory-input-wrapper {
  display: flex;
  gap: 8px;
  width: 100%;
}

/* ===== 动画 ===== */
@keyframes slideUp {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
