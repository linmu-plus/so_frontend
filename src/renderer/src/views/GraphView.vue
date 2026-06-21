<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from 'vue'
import {
  NButton,
  NIcon,
  NSpin,
  NEmpty,
  NTag,
  NModal,
  NSpace,
  NProgress,
  NScrollbar,
  NSlider,
  useMessage,
  useDialog,
} from 'naive-ui'
import {
  CloudUploadOutline,
  TrashOutline,
  DocumentTextOutline,
  RefreshOutline,
  CheckmarkCircleOutline,
  AlertCircleOutline,
  GitNetworkOutline,
  FolderOutline,
  CloseOutline,
  LocateOutline,
  SettingsOutline,
} from '@vicons/ionicons5'
import { useGraphStore } from '@/stores/graph'
import { useAppStore } from '@/stores/app'
import type { GraphEntity, GraphRelationship } from '@/types'

const graphStore = useGraphStore()
const appStore = useAppStore()
const message = useMessage()
const dialog = useDialog()

// ===== 子界面切换 =====
/** 当前激活的子界面：'docs' 文档管理 / 'graph' 图谱可视化 */
const activeTab = ref<'docs' | 'graph'>('docs')

// ===== 上传相关 =====
/** 是否显示上传弹窗 */
const showUploadModal = ref(false)
/** 上传进度信息 */
const uploadProgress = ref<{ total: number; done: number; errors: string[] }>({
  total: 0,
  done: 0,
  errors: [],
})

// ===== 图谱可视化相关 =====
/** Canvas 元素引用 */
const canvasRef = ref<HTMLCanvasElement | null>(null)
/** 图谱可视化容器引用 */
const graphContainerRef = ref<HTMLDivElement | null>(null)
/** 是否正在加载图谱数据 */
const isGraphLoading = ref(false)
/** 是否显示详情面板 */
const showDetailPanel = ref(false)

// ===== 力导向图模拟状态 =====
/** 节点位置映射（entityId → { x, y, vx, vy }） */
const nodePositions = ref<Map<number, { x: number; y: number; vx: number; vy: number }>>(new Map())
/** 画布偏移（平移） */
const panOffset = ref({ x: 0, y: 0 })
/** 画布缩放 */
const zoomLevel = ref(1)
/** 动画帧 ID */
let animationFrameId: number | null = null
/** 是否正在拖拽节点 */
const draggingNodeId = ref<number | null>(null)
/** 是否正在平移画布 */
const isPanning = ref(false)
/** 上一次鼠标位置（用于平移计算） */
let lastMouseX = 0
let lastMouseY = 0
/** 鼠标按下时的屏幕坐标（用于区分点击和拖拽） */
let mouseDownScreenX = 0
let mouseDownScreenY = 0
/** 鼠标按下时是否点中了节点（用于区分点击和拖拽） */
let mouseDownHitNode: GraphEntity | null = null
/** 鼠标按下时是否点中了边（用于防止 mouseUp 时清除选中） */
let mouseDownHitEdge = false
/** 模拟是否正在运行 */
let simulationRunning = false
/** 模拟冷却计数器（逐渐降低速度直到停止） */
let alpha = 1.0
/** 当前聚焦的节点 ID（null 表示显示全部） */
const focusedNodeId = ref<number | null>(null)

/** ===== 力导向图物理参数（可通过面板调节） ===== */
/** 斥力常数：值越大节点间排斥越强，布局越分散 */
const repulsionConstant = ref(800)
/** 弹簧目标距离：有边连接的节点之间的期望距离（px） */
const springTargetDist = ref(200)
/** 弹簧系数：值越大连接节点间的吸引力越强 */
const springStrength = ref(0.008)
/** 中心引力系数：值越大所有节点越被拉向画布中心 */
const centerGravity = ref(0.005)
/** 拖拽时重新激活模拟的 alpha 值 */
const dragAlpha = ref(0.3)
/** 是否显示物理参数面板 */
const showPhysicsPanel = ref(false)

/**
 * 实体类型对应的颜色。
 * 不同类型的实体使用不同颜色，便于在图谱中快速区分。
 */
const entityTypeColors: Record<string, string> = {
  Person: '#e74c3c',
  Organization: '#3498db',
  Location: '#2ecc71',
  Event: '#f39c12',
  Concept: '#9b59b6',
  Artifact: '#1abc9c',
  NaturalObject: '#e67e22',
  Organism: '#27ae60',
}

/** 获取实体类型对应的颜色 */
function getEntityColor(type: string): string {
  return entityTypeColors[type] || '#888'
}

/**
 * 根据 docId 查找文档名称。
 * 从图谱文档列表中匹配，找不到时返回 "未知文档"。
 */
function getDocName(docId: number): string {
  const doc = graphStore.documents.find((d) => d.id === docId)
  return doc ? doc.fileName : `未知文档(#${docId})`
}

/**
 * 根据 entityId 查找实体名称。
 * 从当前已加载的实体列表中匹配，找不到时返回 "entity#id"。
 */
function getEntityName(entityId: number): string {
  const entity = graphStore.entities.find((e) => e.id === entityId)
  return entity ? entity.name : `entity#${entityId}`
}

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
 * 获取文件扩展名。
 */
function getFileExt(fileName: string): string {
  return fileName.split('.').pop()?.toLowerCase() || ''
}

/**
 * 根据文件扩展名返回对应的标签颜色。
 */
function getFileExtColor(ext: string): string {
  const colorMap: Record<string, string> = {
    md: '#42b883', txt: '#888', json: '#f1e05a', py: '#3572A5',
    js: '#f1e05a', ts: '#3178c6', java: '#b07219', html: '#e34c26',
    css: '#563d7c', go: '#00ADD8', rs: '#dea584', yaml: '#cb171e',
    yml: '#cb171e', xml: '#f26522', sql: '#e38c00',
  }
  return colorMap[ext] || '#888'
}

// ===== 文档管理操作 =====

/** 加载文档列表 */
async function loadDocuments(): Promise<void> {
  try {
    await graphStore.fetchDocuments()
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    message.error(`加载文档列表失败: ${errMsg}`)
  }
}

/** 删除文档（带确认弹窗） */
function handleDelete(doc: { id: number; fileName: string; filePath: string; entityCount: number }): void {
  dialog.warning({
    title: '删除图谱文档',
    content: `确定要删除"${doc.fileName}"吗？此操作将移除文档及关联的 ${doc.entityCount} 个实体和所有关系。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await graphStore.deleteDocument(doc.filePath)
        message.success(`已删除: ${doc.fileName}`)
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error)
        message.error(`删除失败: ${errMsg}`)
      }
    },
  })
}

// ===== 上传操作 =====

const fileInputRef = ref<HTMLInputElement | null>(null)

function handleUploadClick(): void {
  fileInputRef.value?.click()
}

/** 处理文件上传 */
async function handleFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files || files.length === 0) return

  uploadProgress.value = { total: files.length, done: 0, errors: [] }
  showUploadModal.value = true

  for (let i = 0; i < files.length; i++) {
    try {
      const result = await graphStore.uploadDocument(files[i])
      uploadProgress.value.done++
      if (result) {
        message.success(`上传成功: ${result.originalName}（${result.entityCount} 个实体, ${result.relationshipCount} 个关系）`)
      }
    } catch (error) {
      uploadProgress.value.errors.push(files[i].name)
      const errMsg = error instanceof Error ? error.message : String(error)
      message.error(`上传失败: ${files[i].name} - ${errMsg}`)
    }
  }

  input.value = ''
}

/** 关闭上传弹窗 */
function handleCloseUploadModal(): void {
  showUploadModal.value = false
}

// ===== 图谱可视化操作 =====

/**
 * 加载图谱数据并初始化可视化。
 * 先获取所有实体和关系，等 Canvas 挂载后再初始化力导向图模拟。
 */
async function loadGraphVisualization(): Promise<void> {
  // 刷新图谱时重置聚焦状态
  focusedNodeId.value = null

  isGraphLoading.value = true
  try {
    await graphStore.fetchFullGraph()
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    message.error(`加载图谱数据失败: ${errMsg}`)
  } finally {
    isGraphLoading.value = false
  }

  // 数据加载完毕后，isGraphLoading=false 会让 Canvas 渲染到 DOM
  // 需要等 nextTick 确保 Canvas 已挂载，再初始化模拟
  if (graphStore.entities.length > 0) {
    await nextTick()
    resizeCanvas()
    initSimulation()
    startSimulation()

    // 监听容器尺寸变化，自动调整 canvas 大小
    if (resizeObserver) resizeObserver.disconnect()
    const container = graphContainerRef.value
    if (container) {
      resizeObserver = new ResizeObserver(() => {
        resizeCanvas()
      })
      resizeObserver.observe(container)
    }
  }
}

/**
 * 初始化力导向图模拟。
 * 为每个节点分配随机初始位置，设置初始速度为 0。
 */
function initSimulation(): void {
  const canvas = canvasRef.value
  if (!canvas) return

  const centerX = canvas.width / 2
  const centerY = canvas.height / 2

  nodePositions.value.clear()

  // 为每个实体节点分配随机初始位置（围绕画布中心散布）
  graphStore.entities.forEach((entity) => {
    const angle = Math.random() * Math.PI * 2
    const radius = 100 + Math.random() * 200
    nodePositions.value.set(entity.id, {
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    })
  })

  // 重置模拟参数
  alpha = 1.0
  panOffset.value = { x: 0, y: 0 }
  zoomLevel.value = 1
}

/**
 * 力导向图模拟的一步迭代。
 *
 * 模拟三种力：
 * 1. 斥力：所有节点对之间互相排斥（库仑力）
 * 2. 引力：有边连接的节点之间互相吸引（弹簧力）
 * 3. 中心引力：所有节点被轻微拉向画布中心，防止漂移
 */
function simulationStep(): void {
  if (alpha < 0.001) {
    simulationRunning = false
    return
  }

  const positions = nodePositions.value
  const entities = graphStore.entities
  const rels = graphStore.relationships
  const canvas = canvasRef.value
  if (!canvas) return

  const centerX = canvas.width / 2
  const centerY = canvas.height / 2

  // 1. 斥力：所有节点对之间的排斥力
  for (let i = 0; i < entities.length; i++) {
    for (let j = i + 1; j < entities.length; j++) {
      const posA = positions.get(entities[i].id)
      const posB = positions.get(entities[j].id)
      if (!posA || !posB) continue

      let dx = posA.x - posB.x
      let dy = posA.y - posB.y
      let dist = Math.sqrt(dx * dx + dy * dy)
      if (dist < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; dist = 1 }

      // 斥力大小与距离成反比，斥力常数越大节点越分散
      const force = (repulsionConstant.value * alpha) / (dist * dist)
      const fx = (dx / dist) * force
      const fy = (dy / dist) * force

      posA.vx += fx
      posA.vy += fy
      posB.vx -= fx
      posB.vy -= fy
    }
  }

  // 2. 引力：有边连接的节点之间的弹簧力
  for (const rel of rels) {
    const posA = positions.get(rel.subjectId)
    const posB = positions.get(rel.objectId)
    if (!posA || !posB) continue

    let dx = posB.x - posA.x
    let dy = posB.y - posA.y
    let dist = Math.sqrt(dx * dx + dy * dy)
    if (dist < 1) dist = 1

    // 弹簧力：距离越远吸引力越大，目标距离和弹簧系数可调
    const force = (dist - springTargetDist.value) * springStrength.value * alpha
    const fx = (dx / dist) * force
    const fy = (dy / dist) * force

    posA.vx += fx
    posA.vy += fy
    posB.vx -= fx
    posB.vy -= fy
  }

  // 3. 中心引力：轻微拉向画布中心，防止整体漂移
  for (const entity of entities) {
    const pos = positions.get(entity.id)
    if (!pos) continue

    pos.vx += (centerX - pos.x) * centerGravity.value * alpha
    pos.vy += (centerY - pos.y) * centerGravity.value * alpha
  }

  // 更新位置，应用速度衰减
  for (const entity of entities) {
    const pos = positions.get(entity.id)
    if (!pos) continue
    // 如果正在拖拽该节点，不更新位置
    if (draggingNodeId.value === entity.id) continue

    pos.vx *= 0.6  // 速度衰减
    pos.vy *= 0.6
    pos.x += pos.vx
    pos.y += pos.vy
  }

  // 冷却：逐渐降低模拟强度
  alpha *= 0.99
}

/**
 * 绘制图谱。
 * 在 Canvas 上绘制所有节点和边，包括标签和箭头。
 * 根据当前主题（暗色/亮色）自动调整绘制颜色。
 */
function drawGraph(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = window.devicePixelRatio || 1
  const isDark = appStore.isDark

  // 主题相关颜色常量
  const edgeColor = isDark ? 'rgba(180, 180, 180, 0.35)' : 'rgba(128, 128, 128, 0.3)'
  const edgeSelectedColor = '#18a058'
  const arrowColor = isDark ? 'rgba(180, 180, 180, 0.55)' : 'rgba(128, 128, 128, 0.5)'
  const edgeLabelColor = isDark ? 'rgba(200, 200, 200, 0.75)' : 'rgba(128, 128, 128, 0.7)'
  const nodeLabelColor = isDark ? '#ddd' : '#333'
  const nodeLabelSelectedColor = isDark ? '#fff' : '#000'

  // 清空画布
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.scale(dpr, dpr)

  // 应用平移和缩放变换
  ctx.translate(panOffset.value.x, panOffset.value.y)
  ctx.scale(zoomLevel.value, zoomLevel.value)

  const positions = nodePositions.value
  const rels = graphStore.relationships

  // 计算可见的节点 ID 集合（聚焦模式下只显示聚焦节点及其邻居）
  const visibleEntityIds = new Set<number>()
  if (focusedNodeId.value !== null) {
    visibleEntityIds.add(focusedNodeId.value)
    for (const info of graphStore.neighbors) {
      visibleEntityIds.add(info.neighbor.id)
    }
  }

  // ===== 绘制边 =====
  for (const rel of rels) {
    // 聚焦模式下只绘制两端节点都可见的边
    if (visibleEntityIds.size > 0 && (!visibleEntityIds.has(rel.subjectId) || !visibleEntityIds.has(rel.objectId))) continue
    const posA = positions.get(rel.subjectId)
    const posB = positions.get(rel.objectId)
    if (!posA || !posB) continue

    const isSelected = graphStore.selectedRelationship?.id === rel.id

    ctx.beginPath()
    ctx.moveTo(posA.x, posA.y)
    ctx.lineTo(posB.x, posB.y)
    ctx.strokeStyle = isSelected ? edgeSelectedColor : edgeColor
    ctx.lineWidth = isSelected ? 2.5 : 1.5
    ctx.stroke()

    // 绘制箭头（表示方向）
    const angle = Math.atan2(posB.y - posA.y, posB.x - posA.x)
    const arrowLen = 10
    // 箭头位于目标节点前（留出节点半径的空间）
    const nodeRadius = 20
    const arrowX = posB.x - Math.cos(angle) * (nodeRadius + 5)
    const arrowY = posB.y - Math.sin(angle) * (nodeRadius + 5)

    ctx.beginPath()
    ctx.moveTo(arrowX, arrowY)
    ctx.lineTo(
      arrowX - arrowLen * Math.cos(angle - Math.PI / 6),
      arrowY - arrowLen * Math.sin(angle - Math.PI / 6)
    )
    ctx.lineTo(
      arrowX - arrowLen * Math.cos(angle + Math.PI / 6),
      arrowY - arrowLen * Math.sin(angle + Math.PI / 6)
    )
    ctx.closePath()
    ctx.fillStyle = isSelected ? edgeSelectedColor : arrowColor
    ctx.fill()

    // 绘制边标签（关系类型）
    const midX = (posA.x + posB.x) / 2
    const midY = (posA.y + posB.y) / 2
    ctx.font = '10px sans-serif'
    ctx.fillStyle = isSelected ? edgeSelectedColor : edgeLabelColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(rel.relationType, midX, midY - 8)
  }

  // ===== 绘制节点 =====
  for (const entity of graphStore.entities) {
    // 聚焦模式下只绘制可见节点
    if (visibleEntityIds.size > 0 && !visibleEntityIds.has(entity.id)) continue
    const pos = positions.get(entity.id)
    if (!pos) continue

    const isSelected = graphStore.selectedEntity?.id === entity.id
    const color = getEntityColor(entity.type)
    const radius = isSelected ? 24 : 18

    // 节点圆形
    ctx.beginPath()
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2)
    ctx.fillStyle = isSelected ? color : color + '40'
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = isSelected ? 3 : 1.5
    ctx.stroke()

    // 节点名称标签
    ctx.font = `${isSelected ? 'bold ' : ''}11px sans-serif`
    ctx.fillStyle = isSelected ? nodeLabelSelectedColor : nodeLabelColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // 截断过长的名称
    const displayName = entity.name.length > 8 ? entity.name.slice(0, 7) + '…' : entity.name
    ctx.fillText(displayName, pos.x, pos.y + radius + 14)
  }

  ctx.restore()
}

/** 动画循环：持续运行绘制，模拟步骤仅在 simulationRunning 时执行 */
function animate(): void {
  if (simulationRunning) {
    simulationStep()
  }
  drawGraph()
  animationFrameId = requestAnimationFrame(animate)
}

/** 启动模拟和动画 */
function startSimulation(): void {
  simulationRunning = true
  alpha = 1.0
  if (!animationFrameId) {
    animate()
  }
}

/** 停止动画循环 */
function stopAnimation(): void {
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId)
    animationFrameId = null
  }
  simulationRunning = false
}

/**
 * 调整 Canvas 尺寸以匹配容器。
 * 处理高 DPI 屏幕。
 */
function resizeCanvas(): void {
  const canvas = canvasRef.value
  const container = graphContainerRef.value
  if (!canvas || !container) return

  const dpr = window.devicePixelRatio || 1
  // 使用 clientWidth/clientHeight 获取内容区域尺寸（不含边框和滚动条）
  const width = container.clientWidth
  const height = container.clientHeight
  canvas.width = width * dpr
  canvas.height = height * dpr
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
}

/** ResizeObserver 实例，用于监听容器尺寸变化并自动调整 canvas */
let resizeObserver: ResizeObserver | null = null

// ===== Canvas 交互事件 =====

/**
 * 将屏幕坐标转换为图谱坐标（考虑平移和缩放）。
 */
function screenToGraph(screenX: number, screenY: number): { x: number; y: number } {
  const canvas = canvasRef.value
  if (!canvas) return { x: screenX, y: screenY }
  const rect = canvas.getBoundingClientRect()
  return {
    x: (screenX - rect.left - panOffset.value.x) / zoomLevel.value,
    y: (screenY - rect.top - panOffset.value.y) / zoomLevel.value,
  }
}

/**
 * 获取当前可见的实体 ID 集合。
 * 聚焦模式下返回聚焦节点及其邻居，否则返回空集合（表示全部可见）。
 */
function getVisibleEntityIds(): Set<number> {
  const ids = new Set<number>()
  if (focusedNodeId.value !== null) {
    ids.add(focusedNodeId.value)
    for (const info of graphStore.neighbors) {
      ids.add(info.neighbor.id)
    }
  }
  return ids
}

/**
 * 查找指定坐标下的节点。
 * 遍历所有节点，检查点击位置是否在节点半径内。
 * 聚焦模式下只检测可见节点。
 */
function findNodeAt(graphX: number, graphY: number): GraphEntity | null {
  for (const entity of graphStore.entities) {
    // 聚焦模式下跳过不可见节点
    if (focusedNodeId.value !== null) {
      const visibleIds = getVisibleEntityIds()
      if (!visibleIds.has(entity.id)) continue
    }
    const pos = nodePositions.value.get(entity.id)
    if (!pos) continue
    const dx = graphX - pos.x
    const dy = graphY - pos.y
    if (dx * dx + dy * dy <= 20 * 20) {
      return entity
    }
  }
  return null
}

/**
 * 查找指定坐标下的边。
 * 检查点击位置是否靠近某条边（距离阈值 8px）。
 * 聚焦模式下只检测可见边。
 */
function findEdgeAt(graphX: number, graphY: number): GraphRelationship | null {
  const visibleIds = focusedNodeId.value !== null ? getVisibleEntityIds() : null
  for (const rel of graphStore.relationships) {
    // 聚焦模式下跳过不可见边
    if (visibleIds && (!visibleIds.has(rel.subjectId) || !visibleIds.has(rel.objectId))) continue
    const posA = nodePositions.value.get(rel.subjectId)
    const posB = nodePositions.value.get(rel.objectId)
    if (!posA || !posB) continue

    // 计算点到线段的距离
    const dx = posB.x - posA.x
    const dy = posB.y - posA.y
    const len2 = dx * dx + dy * dy
    if (len2 === 0) continue

    let t = ((graphX - posA.x) * dx + (graphY - posA.y) * dy) / len2
    t = Math.max(0, Math.min(1, t))
    const projX = posA.x + t * dx
    const projY = posA.y + t * dy
    const distX = graphX - projX
    const distY = graphY - projY
    const dist = Math.sqrt(distX * distX + distY * distY)

    if (dist <= 8) {
      return rel
    }
  }
  return null
}

/** 鼠标按下事件 */
function handleMouseDown(event: MouseEvent): void {
  const { x, y } = screenToGraph(event.clientX, event.clientY)

  // 记录鼠标按下位置，用于区分点击和拖拽
  mouseDownScreenX = event.clientX
  mouseDownScreenY = event.clientY
  mouseDownHitEdge = false

  // 先检查是否点击了节点
  const node = findNodeAt(x, y)
  if (node) {
    draggingNodeId.value = node.id
    mouseDownHitNode = node
    // 拖拽节点时重新激活物理模拟，让连接的节点跟随调整位置
    alpha = Math.max(alpha, dragAlpha.value)
    simulationRunning = true
    return
  }

  mouseDownHitNode = null

  // 再检查是否点击了边
  const edge = findEdgeAt(x, y)
  if (edge) {
    mouseDownHitEdge = true
    // 边不能拖拽，直接选中
    graphStore.selectRelationship(edge)
    showDetailPanel.value = true
    return
  }

  // 都没点到，开始平移画布
  isPanning.value = true
  lastMouseX = event.clientX
  lastMouseY = event.clientY
}

/** 鼠标移动事件 */
function handleMouseMove(event: MouseEvent): void {
  if (draggingNodeId.value !== null) {
    // 拖拽节点
    const { x, y } = screenToGraph(event.clientX, event.clientY)
    const pos = nodePositions.value.get(draggingNodeId.value)
    if (pos) {
      pos.x = x
      pos.y = y
      pos.vx = 0
      pos.vy = 0
    }
  } else if (isPanning.value) {
    // 平移画布
    panOffset.value.x += event.clientX - lastMouseX
    panOffset.value.y += event.clientY - lastMouseY
    lastMouseX = event.clientX
    lastMouseY = event.clientY
  }
}

/** 鼠标释放事件 */
function handleMouseUp(event: MouseEvent): void {
  // 判断是否为"点击"（鼠标移动距离很小）
  const dx = event.clientX - mouseDownScreenX
  const dy = event.clientY - mouseDownScreenY
  const isClick = Math.sqrt(dx * dx + dy * dy) < 5

  if (isClick && mouseDownHitNode) {
    // 点击节点 → 选中并展开详情
    graphStore.selectEntity(mouseDownHitNode)
    showDetailPanel.value = true
  } else if (isClick && !mouseDownHitNode && !mouseDownHitEdge && draggingNodeId.value === null && !isPanning.value) {
    // 点击空白区域 → 清除选中
    graphStore.clearSelection()
    showDetailPanel.value = false
  }
  // 注意：点击边时 mouseDownHitEdge=true，不会进入清除选中的分支

  draggingNodeId.value = null
  isPanning.value = false
  mouseDownHitNode = null
  mouseDownHitEdge = false
}

/** 鼠标离开画布事件（仅清理拖拽/平移状态，不触发选中逻辑） */
function handleMouseLeave(): void {
  draggingNodeId.value = null
  isPanning.value = false
  mouseDownHitNode = null
  mouseDownHitEdge = false
}

/** 双击节点事件（聚焦该节点及其邻居） */
function handleDoubleClick(event: MouseEvent): void {
  const { x, y } = screenToGraph(event.clientX, event.clientY)
  const node = findNodeAt(x, y)
  if (node) {
    focusOnNode(node.id)
  }
}

/** 鼠标滚轮事件（缩放） */
function handleWheel(event: WheelEvent): void {
  event.preventDefault()
  const delta = event.deltaY > 0 ? 0.9 : 1.1
  const newZoom = zoomLevel.value * delta
  // 限制缩放范围
  if (newZoom < 0.1 || newZoom > 5) return

  // 以鼠标位置为中心缩放
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const mouseX = event.clientX - rect.left
  const mouseY = event.clientY - rect.top

  panOffset.value.x = mouseX - (mouseX - panOffset.value.x) * delta
  panOffset.value.y = mouseY - (mouseY - panOffset.value.y) * delta
  zoomLevel.value = newZoom
}

/** 重置视图（居中 + 1x 缩放） */
function resetView(): void {
  panOffset.value = { x: 0, y: 0 }
  zoomLevel.value = 1
}

/**
 * 聚焦节点：只显示该节点及其直接邻居。
 * 再次点击同一节点则取消聚焦，恢复显示全部。
 * 双击节点也会触发此功能。
 */
async function focusOnNode(entityId: number): Promise<void> {
  // 如果已经聚焦该节点，取消聚焦
  if (focusedNodeId.value === entityId) {
    focusedNodeId.value = null
    message.info('已恢复显示全部节点')
    return
  }

  try {
    await graphStore.fetchNeighbors(entityId)
    focusedNodeId.value = entityId

    // 将邻居节点添加到位置映射中（如果尚不存在）
    const centerPos = nodePositions.value.get(entityId)
    if (centerPos && graphStore.neighborCenter) {
      for (const info of graphStore.neighbors) {
        if (!nodePositions.value.has(info.neighbor.id)) {
          const angle = Math.random() * Math.PI * 2
          nodePositions.value.set(info.neighbor.id, {
            x: centerPos.x + Math.cos(angle) * 120,
            y: centerPos.y + Math.sin(angle) * 120,
            vx: 0,
            vy: 0,
          })
        }
      }
    }

    // 重新激活模拟
    alpha = 0.5
    simulationRunning = true
    message.success('已聚焦节点，仅显示该节点及其邻居')
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error)
    message.error(`聚焦节点失败: ${errMsg}`)
  }
}

// ===== 切换到图谱视图时自动加载数据 =====
watch(activeTab, async (tab) => {
  if (tab === 'graph') {
    await nextTick()
    resizeCanvas()
    await loadGraphVisualization()
  }
})

// ===== 生命周期 =====
onMounted(() => {
  loadDocuments()
})

onUnmounted(() => {
  stopAnimation()
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
})
</script>

<template>
  <div class="graph-view">
    <!-- ===== 顶部操作栏 ===== -->
    <div class="header-bar">
      <div class="header-left">
        <h2 class="view-title">知识图谱</h2>
        <!-- 子界面切换标签 -->
        <div class="tab-group">
          <button
            class="tab-btn"
            :class="{ active: activeTab === 'docs' }"
            @click="activeTab = 'docs'"
          >
            <NIcon size="16"><FolderOutline /></NIcon>
            文档管理
          </button>
          <button
            class="tab-btn"
            :class="{ active: activeTab === 'graph' }"
            @click="activeTab = 'graph'"
          >
            <NIcon size="16"><GitNetworkOutline /></NIcon>
            图谱可视化
          </button>
        </div>
      </div>
      <NSpace class="header-actions" align="center">
        <NTag v-if="activeTab === 'docs'" :bordered="false" size="small" type="info">
          {{ graphStore.total }} 个文档
        </NTag>
        <NTag v-else :bordered="false" size="small" type="info">
          {{ graphStore.entities.length }} 个实体 · {{ graphStore.relationships.length }} 个关系
        </NTag>
      </NSpace>
    </div>

    <!-- ===== 文档管理子界面 ===== -->
    <div v-if="activeTab === 'docs'" class="docs-panel">
      <div class="docs-toolbar">
        <NSpace align="center">
          <NButton secondary circle size="small" :loading="graphStore.isLoading" @click="loadDocuments">
            <template #icon><NIcon><RefreshOutline /></NIcon></template>
          </NButton>
          <NButton type="primary" size="small" @click="handleUploadClick">
            <template #icon><NIcon><CloudUploadOutline /></NIcon></template>
            上传文件
          </NButton>
          <input
            ref="fileInputRef"
            type="file"
            multiple
            style="display: none"
            @change="handleFileChange"
          />
        </NSpace>
      </div>

      <!-- 加载中 -->
      <div v-if="graphStore.isLoading && graphStore.documents.length === 0" class="loading-container">
        <NSpin size="large" />
        <span class="loading-text">加载文档列表中...</span>
      </div>

      <!-- 空状态 -->
      <NEmpty
        v-else-if="graphStore.documents.length === 0"
        description="暂无图谱文档，点击上方按钮上传文件"
        style="padding-top: 80px"
      >
        <template #icon>
          <NIcon size="48" :depth="3"><GitNetworkOutline /></NIcon>
        </template>
      </NEmpty>

      <!-- 文档列表 -->
      <NScrollbar v-else class="docs-scrollbar">
        <div class="doc-list">
          <div
            v-for="doc in graphStore.documents"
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
                <NTag size="tiny" :bordered="false" type="info">{{ doc.entityCount }} 实体</NTag>
                <NTag size="tiny" :bordered="false" type="success">{{ doc.relationshipCount }} 关系</NTag>
                <span class="doc-date">{{ doc.createdAt }}</span>
              </div>
            </div>

            <!-- 删除按钮 -->
            <NButton
              quaternary
              circle
              size="small"
              class="doc-delete-btn"
              @click="handleDelete(doc)"
            >
              <template #icon>
                <NIcon><TrashOutline /></NIcon>
              </template>
            </NButton>
          </div>
        </div>
      </NScrollbar>
    </div>

    <!-- ===== 图谱可视化子界面 ===== -->
    <div v-else class="graph-panel">
      <!-- 加载中 -->
      <div v-if="isGraphLoading" class="loading-container">
        <NSpin size="large" />
        <span class="loading-text">加载图谱数据中...</span>
      </div>

      <!-- 空状态 -->
      <NEmpty
        v-else-if="graphStore.entities.length === 0"
        description="暂无图谱数据，请先在文档管理中上传文件"
        style="padding-top: 80px"
      >
        <template #icon>
          <NIcon size="48" :depth="3"><GitNetworkOutline /></NIcon>
        </template>
      </NEmpty>

      <!-- 图谱画布 -->
      <template v-else>
        <div ref="graphContainerRef" class="graph-canvas-container">
          <canvas
            ref="canvasRef"
            @mousedown="handleMouseDown"
            @mousemove="handleMouseMove"
            @mouseup="handleMouseUp"
            @mouseleave="handleMouseLeave"
            @dblclick="handleDoubleClick"
            @wheel.prevent="handleWheel"
          />
        </div>

        <!-- 图谱工具栏（浮动在画布左上角） -->
        <div class="graph-toolbar">
          <NButton quaternary circle size="small" @click="resetView" title="重置视图">
            <template #icon><NIcon><LocateOutline /></NIcon></template>
          </NButton>
          <NButton quaternary circle size="small" @click="loadGraphVisualization" title="刷新图谱">
            <template #icon><NIcon><RefreshOutline /></NIcon></template>
          </NButton>
          <NButton quaternary circle size="small" @click="showPhysicsPanel = !showPhysicsPanel" title="物理参数">
            <template #icon><NIcon><SettingsOutline /></NIcon></template>
          </NButton>
        </div>

        <!-- 实体类型图例（浮动在画布左下角） -->
        <div class="graph-legend">
          <div
            v-for="(color, type) in entityTypeColors"
            :key="type"
            class="legend-item"
          >
            <span class="legend-dot" :style="{ backgroundColor: color }"></span>
            <span class="legend-label">{{ type }}</span>
          </div>
        </div>

        <!-- 物理参数面板（浮动在画布左下角，图例上方） -->
        <Transition name="slide-up">
          <div v-if="showPhysicsPanel" class="physics-panel">
            <div class="physics-panel-header">
              <span class="physics-panel-title">物理参数</span>
              <NButton quaternary circle size="tiny" @click="showPhysicsPanel = false">
                <template #icon><NIcon><CloseOutline /></NIcon></template>
              </NButton>
            </div>
            <div class="physics-param">
              <div class="physics-param-label">
                <span>斥力常数</span>
                <span class="physics-param-value">{{ repulsionConstant }}</span>
              </div>
              <NSlider v-model:value="repulsionConstant" :min="100" :max="3000" :step="50" />
            </div>
            <div class="physics-param">
              <div class="physics-param-label">
                <span>弹簧目标距离</span>
                <span class="physics-param-value">{{ springTargetDist }}px</span>
              </div>
              <NSlider v-model:value="springTargetDist" :min="50" :max="500" :step="10" />
            </div>
            <div class="physics-param">
              <div class="physics-param-label">
                <span>弹簧系数</span>
                <span class="physics-param-value">{{ springStrength.toFixed(3) }}</span>
              </div>
              <NSlider v-model:value="springStrength" :min="0.001" :max="0.1" :step="0.001" />
            </div>
            <div class="physics-param">
              <div class="physics-param-label">
                <span>中心引力</span>
                <span class="physics-param-value">{{ centerGravity.toFixed(3) }}</span>
              </div>
              <NSlider v-model:value="centerGravity" :min="0" :max="0.05" :step="0.001" />
            </div>
            <div class="physics-param">
              <div class="physics-param-label">
                <span>拖拽激活强度</span>
                <span class="physics-param-value">{{ dragAlpha.toFixed(1) }}</span>
              </div>
              <NSlider v-model:value="dragAlpha" :min="0.05" :max="1.0" :step="0.05" />
            </div>
          </div>
        </Transition>

        <!-- 详情面板（浮动在画布右侧） -->
        <Transition name="slide-right">
          <div v-if="showDetailPanel && (graphStore.selectedEntity || graphStore.selectedRelationship)" class="detail-panel">
            <div class="detail-panel-header">
              <span class="detail-panel-title">
                {{ graphStore.selectedEntity ? '实体详情' : '关系详情' }}
              </span>
              <NButton quaternary circle size="tiny" @click="showDetailPanel = false; graphStore.clearSelection()">
                <template #icon><NIcon><CloseOutline /></NIcon></template>
              </NButton>
            </div>

            <!-- 实体详情 -->
            <NScrollbar v-if="graphStore.selectedEntity" class="detail-content">
              <div class="detail-inner">
              <div class="detail-section">
                <div class="detail-field">
                  <span class="detail-label">名称</span>
                  <span class="detail-value">{{ graphStore.selectedEntity.name }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">类型</span>
                  <NTag size="small" :bordered="false" :color="{ color: getEntityColor(graphStore.selectedEntity.type) + '20', textColor: getEntityColor(graphStore.selectedEntity.type) }">
                    {{ graphStore.selectedEntity.type }}
                  </NTag>
                </div>
                <div class="detail-field">
                  <span class="detail-label">ID</span>
                  <span class="detail-value detail-value-mono">{{ graphStore.selectedEntity.id }}</span>
                </div>
                <div v-if="graphStore.selectedEntity.description" class="detail-field">
                  <span class="detail-label">描述</span>
                  <span class="detail-value">{{ graphStore.selectedEntity.description }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">来源文档</span>
                  <span class="detail-value">{{ getDocName(graphStore.selectedEntity.sourceDocId) }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">创建时间</span>
                  <span class="detail-value">{{ graphStore.selectedEntity.createdAt }}</span>
                </div>
              </div>
              <NButton
                size="small"
                secondary
                block
                @click="focusOnNode(graphStore.selectedEntity!.id)"
                :loading="graphStore.isLoadingNeighbors"
              >
                <template #icon><NIcon><GitNetworkOutline /></NIcon></template>
                {{ focusedNodeId === graphStore.selectedEntity!.id ? '取消聚焦' : '聚焦节点' }}
              </NButton>
              </div>
            </NScrollbar>

            <!-- 关系详情 -->
            <NScrollbar v-else-if="graphStore.selectedRelationship" class="detail-content">
              <div class="detail-inner">
              <div class="detail-section">
                <div class="detail-field">
                  <span class="detail-label">关系类型</span>
                  <NTag size="small" :bordered="false" type="info">
                    {{ graphStore.selectedRelationship.relationType }}
                  </NTag>
                </div>
                <div class="detail-field">
                  <span class="detail-label">ID</span>
                  <span class="detail-value detail-value-mono">{{ graphStore.selectedRelationship.id }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">主体</span>
                  <span class="detail-value">{{ getEntityName(graphStore.selectedRelationship.subjectId) }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">客体</span>
                  <span class="detail-value">{{ getEntityName(graphStore.selectedRelationship.objectId) }}</span>
                </div>
                <div v-if="graphStore.selectedRelationship.description" class="detail-field">
                  <span class="detail-label">描述</span>
                  <span class="detail-value">{{ graphStore.selectedRelationship.description }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">来源文档</span>
                  <span class="detail-value">{{ getDocName(graphStore.selectedRelationship.sourceDocId) }}</span>
                </div>
                <div class="detail-field">
                  <span class="detail-label">创建时间</span>
                  <span class="detail-value">{{ graphStore.selectedRelationship.createdAt }}</span>
                </div>
              </div>
              </div>
            </NScrollbar>
          </div>
        </Transition>
      </template>
    </div>

    <!-- ===== 上传进度弹窗 ===== -->
    <NModal
      v-model:show="showUploadModal"
      preset="card"
      title="上传文件到知识图谱"
      :mask-closable="false"
      style="width: 400px"
    >
      <div class="upload-progress-content">
        <NProgress
          type="line"
          :percentage="uploadProgress.total > 0 ? Math.round((uploadProgress.done / uploadProgress.total) * 100) : 0"
          :status="uploadProgress.errors.length > 0 ? 'warning' : 'success'"
        />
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
        <div v-if="uploadProgress.errors.length > 0" class="upload-error-list">
          <div v-for="name in uploadProgress.errors" :key="name" class="upload-error-item">
            {{ name }}
          </div>
        </div>
      </div>
      <template #footer>
        <NSpace justify="end">
          <NButton :disabled="graphStore.isUploading" @click="handleCloseUploadModal">
            {{ graphStore.isUploading ? '上传中...' : '关闭' }}
          </NButton>
        </NSpace>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.graph-view {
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
  padding: 24px 24px 16px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.15);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 16px;
}

.view-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}

/* ===== 子界面切换标签 ===== */
.tab-group {
  display: flex;
  gap: 4px;
  background-color: rgba(128, 128, 128, 0.08);
  border-radius: 8px;
  padding: 3px;
}

.tab-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #888;
  font-size: 13px;
  cursor: pointer;
  transition: all 0.2s;
  white-space: nowrap;
}

.tab-btn:hover {
  color: #555;
}

.tab-btn.active {
  background-color: var(--n-color);
  color: var(--n-text-color);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  font-weight: 500;
}

/* ===== 文档管理子界面 ===== */
.docs-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.docs-toolbar {
  flex-shrink: 0;
  padding: 16px 24px 12px;
}

.docs-scrollbar {
  flex: 1;
  min-height: 0;
}

.doc-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
  padding: 0 24px 32px;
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
  gap: 6px;
  margin-top: 4px;
  font-size: 12px;
  color: #888;
  flex-wrap: wrap;
}

.doc-size,
.doc-date {
  white-space: nowrap;
}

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

/* ===== 图谱可视化子界面 ===== */
.graph-panel {
  flex: 1;
  position: relative;
  overflow: hidden;
}

.graph-canvas-container {
  width: 100%;
  height: 100%;
}

.graph-canvas-container canvas {
  display: block;
  cursor: grab;
}

.graph-canvas-container canvas:active {
  cursor: grabbing;
}

/* 图谱工具栏（浮动左上角） */
.graph-toolbar {
  position: absolute;
  top: 12px;
  left: 12px;
  display: flex;
  gap: 4px;
  padding: 4px;
  background-color: var(--n-color, rgba(255, 255, 255, 0.85));
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, 0.15));
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  backdrop-filter: blur(8px);
}

/* 实体类型图例（浮动左下角） */
/* ===== 物理参数面板（浮动左下角） ===== */
.physics-panel {
  position: absolute;
  bottom: 60px;
  left: 12px;
  width: 260px;
  padding: 14px 16px;
  background-color: var(--n-color, rgba(255, 255, 255, 0.95));
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, 0.15));
  border-radius: 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.physics-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.physics-panel-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--n-text-color);
}

.physics-param {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.physics-param-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--n-text-color, #555);
}

.physics-param-value {
  font-family: monospace;
  font-size: 11px;
  color: var(--n-text-color, #888);
}

/* 面板展开/收起动画 */
.slide-up-enter-active,
.slide-up-leave-active {
  transition: all 0.25s ease;
}
.slide-up-enter-from,
.slide-up-leave-to {
  opacity: 0;
  transform: translateY(20px);
}

.graph-legend {
  position: absolute;
  bottom: 12px;
  left: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  background-color: var(--n-color, rgba(255, 255, 255, 0.85));
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, 0.15));
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  backdrop-filter: blur(8px);
  max-width: 400px;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--n-text-color, #555);
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

/* ===== 详情面板（浮动右侧） ===== */
.detail-panel {
  position: absolute;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: 280px;
  background-color: var(--n-color, rgba(255, 255, 255, 0.95));
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, 0.15));
  border-radius: 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.detail-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 16px;
  border-bottom: 1px solid var(--n-border-color, rgba(128, 128, 128, 0.1));
  flex-shrink: 0;
}

.detail-panel-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--n-text-color);
}

.detail-content {
  flex: 1;
}

/* 详情内容内边距容器，确保所有内容与面板边框保持距离 */
.detail-inner {
  padding: 16px 20px;
}

.detail-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 16px;
}

.detail-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-label {
  font-size: 11px;
  color: #888;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.detail-value {
  font-size: 13px;
  line-height: 1.5;
  word-break: break-all;
  color: var(--n-text-color);
  padding-left: 2px;
}

.detail-value-mono {
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 12px;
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

/* ===== 详情面板滑入动画 ===== */
.slide-right-enter-active,
.slide-right-leave-active {
  transition: transform 0.3s ease, opacity 0.3s ease;
}

.slide-right-enter-from,
.slide-right-leave-to {
  transform: translateX(20px);
  opacity: 0;
}
</style>
