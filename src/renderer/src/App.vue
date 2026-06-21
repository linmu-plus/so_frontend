<script setup lang="ts">
import { NConfigProvider, NLayout, NLayoutContent, NMessageProvider, NDialogProvider } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import Sidebar from '@/components/Sidebar.vue'
import ChatView from '@/views/ChatView.vue'
import ConfigView from '@/views/ConfigView.vue'
import DocumentView from '@/views/DocumentView.vue'
import GraphView from '@/views/GraphView.vue'

const appStore = useAppStore()
</script>

<template>
  <NConfigProvider :theme="appStore.theme">
    <NMessageProvider>
      <NDialogProvider>
      <NLayout has-sider style="height: 100vh">
        <Sidebar />
        <NLayoutContent>
          <ChatView v-if="appStore.currentView === 'chat'" />
          <ConfigView v-else-if="appStore.currentView === 'config'" />
          <DocumentView v-else-if="appStore.currentView === 'documents'" />
          <GraphView v-else-if="appStore.currentView === 'graph'" />
        </NLayoutContent>
      </NLayout>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>

<style>
body {
  margin: 0;
  padding: 0;
  overflow: hidden;
}

#app {
  width: 100vw;
  height: 100vh;
}

/* ===== 全局滚动条：半透明 + 悬浮高亮 ===== */

::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

::-webkit-scrollbar-track {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  background: rgba(128, 128, 128, 0.25);
  border-radius: 4px;
  transition: background 0.2s ease;
}

::-webkit-scrollbar-thumb:hover {
  background: rgba(128, 128, 128, 0.5);
}

::-webkit-scrollbar-corner {
  background: transparent;
}
</style>