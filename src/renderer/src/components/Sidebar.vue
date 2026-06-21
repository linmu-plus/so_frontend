<script setup lang="ts">
import { h, ref, computed, onMounted } from 'vue'
import type { Component } from 'vue'
import {
  NLayoutSider,
  NMenu,
  NButton,
  NIcon,
  useMessage,
  useDialog,
  NInput,
  NScrollbar,
  NDropdown,
  NModal,
  NSpace,
} from 'naive-ui'
import {
  ChatbubblesOutline,
  SettingsOutline,
  DocumentTextOutline,
  GitNetworkOutline,
  MoonOutline,
  SunnyOutline,
  PulseOutline,
  SearchOutline,
  TimeOutline,
  EllipsisHorizontal,
  CreateOutline,
  TrashOutline,
} from '@vicons/ionicons5'
import { useAppStore } from '../stores/app'
import { useSessionStore } from '../stores/session'
import type { AppView, Conversation } from '../types'

const appStore = useAppStore()
const sessionStore = useSessionStore()
const message = useMessage()
const dialog = useDialog()
const searchQuery = ref('')

const menuOptions = [
  { label: '新对话', key: 'chat', icon: renderIcon(ChatbubblesOutline) },
  { label: '配置', key: 'config', icon: renderIcon(SettingsOutline) },
  { label: '知识库', key: 'documents', icon: renderIcon(DocumentTextOutline) },
  { label: '图谱', key: 'graph', icon: renderIcon(GitNetworkOutline) },
]

function renderIcon(iconComponent: Component) {
  return () => h(NIcon, null, { default: () => h(iconComponent) })
}

/**
 * 菜单高亮值。
 *
 * 问题：当点击历史对话进入 chat 视图时，"新对话"菜单项不应高亮。
 * 解决：仅在"新对话"状态（无活跃会话）时高亮 'chat'，
 *       查看历史对话时返回 null，使所有菜单项都不高亮。
 */
const menuValue = computed<string | null>(() => {
  if (appStore.currentView === 'chat') {
    // 在 chat 视图中，只有没有活跃会话时（即欢迎页/新对话）才高亮"新对话"
    return sessionStore.activeConversationId === null ? 'chat' : null
  }
  return appStore.currentView
})

function handleMenuChange(key: string): void {
  // 点击"新对话"时，清空当前会话状态，回到独立的欢迎页
  if (key === 'chat') {
    sessionStore.startNewConversation()
  }
  appStore.switchView(key as AppView)
}

function handleToggleTheme(): void {
  appStore.toggleTheme()
  message.info(appStore.isDark ? '已切换为暗色模式' : '已切换为亮色模式')
}

async function handleSessionClick(conversationId: number): Promise<void> {
  try {
    await sessionStore.fetchConversationDetail(conversationId)
    appStore.switchView('chat')
  } catch (error) {
    console.error('获取会话详情失败:', error)
    message.error('加载会话失败')
  }
}

// ===== 重命名功能 =====

/** 重命名弹窗的显示状态 */
const showRenameModal = ref(false)
/** 重命名弹窗中的标题输入值 */
const renameTitle = ref('')
/** 当前正在重命名的会话对象 */
const renamingConversation = ref<Conversation | null>(null)

/** 打开重命名弹窗 */
function handleRename(conversation: Conversation): void {
  renamingConversation.value = conversation
  renameTitle.value = conversation.title || ''
  showRenameModal.value = true
}

/** 确认重命名 */
async function confirmRename(): Promise<void> {
  if (!renamingConversation.value) return
  const title = renameTitle.value.trim()
  if (!title) {
    message.warning('标题不能为空')
    return
  }
  try {
    await sessionStore.renameConversation(renamingConversation.value.id, title)
    message.success('重命名成功')
    showRenameModal.value = false
  } catch (error) {
    console.error('重命名失败:', error)
    message.error('重命名失败')
  }
}

// ===== 删除功能 =====

/** 删除会话（带确认弹窗） */
function handleDelete(conversation: Conversation): void {
  dialog.warning({
    title: '删除会话',
    content: `确定要删除"${conversation.title || '无标题'}"吗？此操作不可恢复。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await sessionStore.deleteConversation(conversation.id)
        message.success('删除成功')
      } catch (error) {
        console.error('删除失败:', error)
        message.error('删除失败')
      }
    },
  })
}

// ===== 下拉菜单选项 =====

/** 构建历史对话项的下拉菜单选项 */
function buildDropdownOptions() {
  return [
    {
      label: '重命名',
      key: 'rename',
      icon: () => h(NIcon, null, { default: () => h(CreateOutline) }),
    },
    {
      label: '删除',
      key: 'delete',
      icon: () => h(NIcon, null, { default: () => h(TrashOutline) }),
      props: { style: 'color: var(--n-error-color, #d03050)' },
    },
  ]
}

/** 下拉菜单选择处理 */
function handleDropdownSelect(key: string, conversation: Conversation): void {
  if (key === 'rename') {
    handleRename(conversation)
  } else if (key === 'delete') {
    handleDelete(conversation)
  }
}

onMounted(async () => {
  try {
    await sessionStore.fetchConversations()
  } catch (error) {
    console.error('获取会话列表失败:', error)
  }
})
</script>

<template>
  <NLayoutSider
    bordered
    collapse-mode="width"
    :collapsed-width="64"
    :width="240"
    :collapsed="appStore.sidebarCollapsed"
    show-trigger
    class="custom-sider"
    @collapse="appStore.sidebarCollapsed = true"
    @expand="appStore.sidebarCollapsed = false"
  >
    <div class="sidebar-container">
      <div class="sidebar-top">
        <div class="sidebar-header" :class="{ 'is-collapsed': appStore.sidebarCollapsed }">
          <div class="sidebar-logo">
            <NIcon size="22">
              <PulseOutline />
            </NIcon>
          </div>
          <span v-if="!appStore.sidebarCollapsed" class="sidebar-title">second-order</span>
        </div>

        <NMenu
          :value="menuValue"
          :collapsed="appStore.sidebarCollapsed"
          :collapsed-width="64"
          :collapsed-icon-size="22"
          :options="menuOptions"
          @update:value="handleMenuChange"
        />
      </div>

      <div class="sidebar-middle">
        <div class="history-title" v-if="!appStore.sidebarCollapsed">历史记录</div>
        <div class="history-search" v-if="!appStore.sidebarCollapsed">
          <NInput v-model:value="searchQuery" placeholder="搜索记录..." size="small" clearable round>
            <template #prefix>
              <NIcon><SearchOutline /></NIcon>
            </template>
          </NInput>
        </div>
        <div class="history-title-collapsed" v-else>
           <NIcon size="16"><ChatbubblesOutline /></NIcon>
        </div>
        <NScrollbar class="history-scrollbar" v-if="!appStore.sidebarCollapsed">
          <div class="history-list">
            <div
              v-if="sessionStore.conversations.length === 0"
              class="history-empty"
            >
              <NIcon size="24"><TimeOutline /></NIcon>
              <span>暂无会话记录</span>
            </div>
            <div
              v-for="conversation in sessionStore.conversations"
              :key="conversation.id"
              class="history-item"
              :class="{ 'is-active': sessionStore.activeConversationId === conversation.id }"
              @click="handleSessionClick(conversation.id)"
            >
              <NIcon size="16" class="history-item-icon"><ChatbubblesOutline /></NIcon>
              <span class="history-item-text">{{ conversation.title || '无标题' }}</span>
              <!-- 右侧操作按钮：点击弹出下拉菜单 -->
              <NDropdown
                trigger="click"
                :options="buildDropdownOptions()"
                placement="bottom-end"
                @select="(key: string) => handleDropdownSelect(key, conversation)"
                @click.stop
              >
                <NButton
                  quaternary
                  circle
                  size="tiny"
                  class="history-item-actions"
                  @click.stop
                >
                  <NIcon size="14"><EllipsisHorizontal /></NIcon>
                </NButton>
              </NDropdown>
            </div>
          </div>
        </NScrollbar>
      </div>

      <div class="sidebar-bottom">
        <NButton
          quaternary
          circle
          size="medium"
          @click="handleToggleTheme"
        >
          <template #icon>
            <NIcon>
              <MoonOutline v-if="appStore.isDark" />
              <SunnyOutline v-else />
            </NIcon>
          </template>
        </NButton>
      </div>
    </div>

    <!-- 重命名弹窗 -->
    <NModal
      v-model:show="showRenameModal"
      preset="dialog"
      title="重命名会话"
      positive-text="确认"
      negative-text="取消"
      @positive-click="confirmRename"
    >
      <NSpace vertical>
        <NInput
          v-model:value="renameTitle"
          placeholder="请输入新的会话标题"
          maxlength="50"
          show-count
          @keydown.enter="confirmRename"
        />
      </NSpace>
    </NModal>
  </NLayoutSider>
</template>

<style scoped>
.sidebar-container {
  display: flex;
  flex-direction: column;
  height: 100%;
}

/* 穿透修改 Naive UI 侧边栏折叠按钮的默认样式 */
:deep(.n-layout-toggle-button) {
  opacity: 0.3 !important;
  transition: opacity 0.3s ease, background-color 0.3s ease !important;
}

:deep(.n-layout-toggle-button:hover) {
  opacity: 1 !important;
}

.sidebar-top {
  flex-shrink: 0;
}

.sidebar-header {
  height: 48px;
  display: flex;
  align-items: center;
  padding: 0 16px;
  gap: 8px;
}

.sidebar-header.is-collapsed {
  justify-content: center;
  padding: 0;
}

.sidebar-logo {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
}

.sidebar-title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.5px;
  white-space: nowrap;
  overflow: hidden;
}

.sidebar-middle {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.history-title {
  flex-shrink: 0;
  font-size: 12px;
  padding: 12px 16px 8px;
  color: #888;
  white-space: nowrap;
}

.history-search {
  flex-shrink: 0;
  padding: 0 12px 12px;
}

.history-title-collapsed {
  flex-shrink: 0;
  display: flex;
  justify-content: center;
  padding: 16px 0 8px;
  color: #888;
}

.history-scrollbar {
  flex: 1;
  min-height: 0;
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 8px 8px;
}

.history-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  color: #888;
  font-size: 13px;
  gap: 8px;
}

.history-item {
  display: flex;
  align-items: center;
  padding: 8px;
  border-radius: 6px;
  cursor: pointer;
  color: inherit;
  transition: background-color 0.2s;
  overflow: hidden;
  position: relative;
}

.history-item:hover {
  background-color: rgba(128, 128, 128, 0.12);
}

.history-item.is-active {
  background-color: rgba(128, 128, 128, 0.18);
}

.history-item-icon {
  flex-shrink: 0;
}

.history-item-text {
  padding-left: 8px;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}

/* 右侧操作按钮：默认隐藏，hover 时显示 */
.history-item-actions {
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.2s;
}

.history-item:hover .history-item-actions,
.history-item.is-active .history-item-actions {
  opacity: 1;
}

.sidebar-bottom {
  flex-shrink: 0;
  display: flex;
  justify-content: center;
  padding: 12px 0;
}
</style>
