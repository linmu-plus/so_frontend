import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, apiPut } from '@/utils/api'
import type {
  ConfigItem,
  ConfigListResponse,
  UpdateConfigRequest,
  UpdateConfigResponse,
} from '@/types'

/**
 * 配置管理 Store。
 *
 * 对接后端 ConfigController：
 * - GET /api/config        → 获取所有配置项（扁平数组）
 * - PUT /api/config/{key}  → 修改指定配置项的值
 *
 * 后端配置为扁平 key-value 结构，无分组、无类型枚举。
 * 前端根据 key 名推断展示方式（如 API_KEY 用密码框）。
 */
export const useConfigStore = defineStore('config', () => {
  /** 配置项列表 */
  const items = ref<ConfigItem[]>([])
  const isLoaded = ref(false)
  const isSaving = ref(false)

  /** 获取所有配置项 */
  async function fetchConfig(): Promise<void> {
    const res = await api<ConfigListResponse>('/api/config')
    items.value = res.data
    isLoaded.value = true
  }

  /** 修改单个配置项 */
  async function updateConfig(key: string, value: string): Promise<UpdateConfigResponse> {
    isSaving.value = true
    try {
      const res = await apiPut<UpdateConfigResponse>(`/api/config/${key}`, {
        value,
      } satisfies UpdateConfigRequest)
      // 同步更新本地数据
      const item = items.value.find((i) => i.key === key)
      if (item) {
        item.value = res.value
      }
      return res
    } finally {
      isSaving.value = false
    }
  }

  /**
   * 批量保存变更。
   *
   * 对每个变更项逐个调用 PUT /api/config/{key}，
   * 后端无批量更新接口，需前端逐项请求。
   */
  async function saveChanges(changes: Record<string, string>): Promise<void> {
    isSaving.value = true
    try {
      const keys = Object.keys(changes)
      const results = await Promise.all(
        keys.map((key) =>
          apiPut<UpdateConfigResponse>(`/api/config/${key}`, {
            value: changes[key],
          } satisfies UpdateConfigRequest),
        ),
      )
      // 同步更新本地数据
      for (const res of results) {
        const item = items.value.find((i) => i.key === res.key)
        if (item) {
          item.value = res.value
        }
      }
    } finally {
      isSaving.value = false
    }
  }

  /** 按 key 查找配置项 */
  function getItem(key: string): ConfigItem | undefined {
    return items.value.find((i) => i.key === key)
  }

  return {
    items,
    isLoaded,
    isSaving,
    fetchConfig,
    updateConfig,
    saveChanges,
    getItem,
  }
})
