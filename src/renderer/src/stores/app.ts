import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { darkTheme } from 'naive-ui'
import type { AppView } from '@/types'

/**
 * 全局应用状态 Store。
 *
 * 管理暗色模式、当前视图、侧边栏折叠等全局 UI 状态。
 * 纯前端逻辑，无后端依赖。
 */
export const useAppStore = defineStore('app', () => {
  const isDark = ref(true)
  const currentView = ref<AppView>('chat')
  const sidebarCollapsed = ref(false)

  const theme = computed(() => (isDark.value ? darkTheme : null))

  function toggleTheme(): void {
    isDark.value = !isDark.value
  }

  function switchView(view: AppView): void {
    currentView.value = view
  }

  function toggleSidebar(): void {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  return {
    isDark,
    currentView,
    sidebarCollapsed,
    theme,
    toggleTheme,
    switchView,
    toggleSidebar,
  }
})