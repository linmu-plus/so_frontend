import { defineStore } from 'pinia'
import { ref } from 'vue'
import { apiPost } from '@/utils/api'
import type { SearchRequest, SearchResponse, SearchResultItem } from '@/types'

/** 搜索模式 */
export type SearchMode = 'hybrid' | 'vector' | 'keyword'

/**
 * 搜索 Store。
 *
 * 对接后端 SearchController 的 3 个搜索端点。
 */
export const useSearchStore = defineStore('search', () => {
  const query = ref('')
  const results = ref<SearchResultItem[]>([])
  const totalResults = ref(0)
  const isSearching = ref(false)
  const currentMode = ref<SearchMode>('hybrid')

  /** 执行搜索 */
  async function search(searchQuery: string, topK = 5, mode?: SearchMode): Promise<void> {
    const searchMode = mode || currentMode.value
    query.value = searchQuery
    isSearching.value = true

    try {
      const endpoint =
        searchMode === 'hybrid'
          ? '/api/v1/search'
          : searchMode === 'vector'
            ? '/api/v1/search/vector'
            : '/api/v1/search/keyword'

      const res = await apiPost<SearchResponse>(endpoint, {
        query: searchQuery,
        topK,
      } satisfies SearchRequest)

      results.value = res.results
      totalResults.value = res.totalResults
      currentMode.value = searchMode
    } finally {
      isSearching.value = false
    }
  }

  /** 切换搜索模式并重新搜索 */
  async function searchWithMode(mode: SearchMode): Promise<void> {
    currentMode.value = mode
    if (query.value) {
      await search(query.value, 5, mode)
    }
  }

  return {
    query,
    results,
    totalResults,
    isSearching,
    currentMode,
    search,
    searchWithMode,
  }
})