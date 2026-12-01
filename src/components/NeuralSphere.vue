<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * 数字神经网络球
 *
 * 用法：<NeuralSphere :count="账号数" />
 *   - count = 0 时不画球，交给父组件显示欢迎语
 *   - count 越大，节点越多、连线越密、球体越大
 *
 * 实现要点：
 *   · 节点位置用 Fibonacci 球面均匀分布，预计算最大数量；
 *     账号增加时只是"点亮"更多已存在的点，所以球面不会跳变。
 *   · 每个节点连最近的若干个邻居，形成网。
 *   · 整个球绕 Y 轴匀速自转 + 轻微 X 轴摆动，靠深度做大小/透明度衰减。
 */

const props = withDefaults(
  defineProps<{
    /** 账号数量，决定节点规模 */
    count: number
    /** 画布高度（CSS 像素） */
    height?: number
    /** 是否显示在深色背景上（不传则自动判断） */
    dark?: boolean
  }>(),
  { height: 300 }
)

const canvas = ref<HTMLCanvasElement | null>(null)
const reduced = ref(false)

/** 节点数随账号增长：0 个账号也要有一点点"胚芽"，但为空时父组件不渲染 */
const targetNodes = computed(() => {
  const c = Math.max(0, props.count)
  if (c === 0) return 0
  // 最少 24 个点：太少会显成多边形而不是球
  return Math.min(MAX_NODES, 24 + c * 8)
})

const MAX_NODES = 256
const K_NEIGHBORS = 3
/** 弦长上限（单位球）：超过就不连，避免连线横穿球心 */
const MAX_CHORD = 0.75

interface P3 {
  x: number
  y: number
  z: number
}

/**
 * 节点位置：Fibonacci 球面 + 位反转顺序。
 *
 * 直接用斐波那契序列的前 N 个点会挤成"极冠"（球顶一小片），
 * 位反转排列的性质是：任意前缀都均匀铺满整个区间。
 * 所以账号从 1 个涨到 200 个，节点始终铺满球面，而不是从顶部往下堆。
 */
function bitReverse(x: number, bits: number) {
  let r = 0
  for (let i = 0; i < bits; i++) {
    r = (r << 1) | (x & 1)
    x >>= 1
  }
  return r
}

const points: P3[] = (() => {
  const ga = Math.PI * (3 - Math.sqrt(5))
  const bits = Math.log2(MAX_NODES)
  const fib: P3[] = []
  for (let i = 0; i < MAX_NODES; i++) {
    const y = 1 - (i / (MAX_NODES - 1)) * 2
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    const a = ga * i
    fib.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r })
  }
  // 位反转：前缀均匀
  return Array.from({ length: MAX_NODES }, (_, i) => fib[bitReverse(i, bits)])
})()

/**
 * 邻居对按"当前节点数"现算：位反转顺序下，前 N 个点在全局邻居表里
 * 可能找不到彼此，会只剩边缘几条线。所以按实际出现在球面上的点重算。
 * 结果按 n 缓存，只在节点数变化时计算一次。
 */
const edgeCache = new Map<number, [number, number][]>()

function edgesFor(n: number): [number, number][] {
  if (n < 2) return []
  const cached = edgeCache.get(n)
  if (cached) return cached
  const pairs: [number, number][] = []
  const seen = new Set<string>()
  for (let i = 0; i < n; i++) {
    const near = points
      .slice(0, n)
      .map((p, j) => ({ j, d: (p.x - points[i].x) ** 2 + (p.y - points[i].y) ** 2 + (p.z - points[i].z) ** 2 }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, K_NEIGHBORS)
    for (const o of near) {
      if (o.d > MAX_CHORD * MAX_CHORD) continue
      const key = i < o.j ? `${i}-${o.j}` : `${o.j}-${i}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push([Math.min(i, o.j), Math.max(i, o.j)])
    }
  }
  edgeCache.set(n, pairs)
  return pairs
}

let raf = 0
let startTs = 0
let visibleNodes = 0
let stopFlag = false

function palette() {
  const isDark = props.dark ?? document.documentElement.classList.contains('v-theme--atlasDark')
  return isDark
    ? { nodeFront: 'rgba(125, 211, 252, 0.95)', nodeBack: 'rgba(129, 140, 248, 0.45)', edge: '109, 176, 255', core: 'rgba(56, 189, 248, 0.16)', limb: 'rgba(56, 189, 248, 0.07)' }
    : { nodeFront: 'rgba(23, 104, 214, 0.95)', nodeBack: 'rgba(79, 70, 229, 0.4)', edge: '23, 104, 214', core: 'rgba(23, 104, 214, 0.10)', limb: 'rgba(23, 104, 214, 0.06)' }
}

function draw(ts: number) {
  if (stopFlag) return
  const el = canvas.value
  if (!el) return
  const ctx = el.getContext('2d')
  if (!ctx) return

  if (!startTs) startTs = ts
  const t = (ts - startTs) / 1000

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = el.clientWidth
  const h = el.clientHeight
  if (el.width !== Math.floor(w * dpr) || el.height !== Math.floor(h * dpr)) {
    el.width = Math.floor(w * dpr)
    el.height = Math.floor(h * dpr)
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)

  const target = targetNodes.value
  // 节点数平滑增长/收缩
  visibleNodes += (target - visibleNodes) * 0.06
  if (Math.abs(target - visibleNodes) < 0.5) visibleNodes = target
  const n = Math.floor(visibleNodes)
  const pal = palette()

  const cx = w / 2
  const cy = h / 2
  // 球半径随数量增大，但留出边距
  const grow = Math.min(1, n / MAX_NODES)
  const R = Math.min(w, h) * (0.24 + grow * 0.16)

  const ry = t * 0.45
  const rx = Math.sin(t * 0.35) * 0.22
  const cosY = Math.cos(ry)
  const sinY = Math.sin(ry)
  const cosX = Math.cos(rx)
  const sinX = Math.sin(rx)

  const proj = (p: P3) => {
    // Y 轴旋转
    let x = p.x * cosY - p.z * sinY
    let z = p.x * sinY + p.z * cosY
    // X 轴轻微摆动
    let y = p.y * cosX - z * sinX
    z = p.y * sinX + z * cosX
    const persp = 2.6 / (2.6 + z)
    return { x: cx + x * R * persp, y: cy + y * R * persp, z, s: persp }
  }

  const pts = points.slice(0, Math.max(0, n)).map(proj)

  // 球体边缘光：给人"这是一个球"的轮廓感
  const limb = ctx.createRadialGradient(cx, cy, R * 0.72, cx, cy, R * 1.02)
  limb.addColorStop(0, 'rgba(56, 189, 248, 0)')
  limb.addColorStop(0.72, pal.limb)
  limb.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = limb
  ctx.beginPath()
  ctx.arc(cx, cy, R * 1.02, 0, Math.PI * 2)
  ctx.fill()

  // 核心光晕
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.35)
  glow.addColorStop(0, pal.core)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(cx, cy, R * 1.35, 0, Math.PI * 2)
  ctx.fill()

  // 连线：只画两端都已出现的边
  ctx.lineWidth = 1
  for (const [a, b] of edgesFor(n)) {
    const pa = pts[a]
    const pb = pts[b]
    const depth = (pa.z + pb.z) / 2 // -1 远，1 近
    const alpha = 0.12 + (1 - (depth + 1) / 2) * 0.20 + 0.05 * Math.sin(t * 1.4 + a)
    ctx.strokeStyle = `rgba(${pal.edge}, ${Math.max(0.04, alpha).toFixed(3)})`
    ctx.beginPath()
    ctx.moveTo(pa.x, pa.y)
    ctx.lineTo(pb.x, pb.y)
    ctx.stroke()
  }

  // 节点：按深度排序，远的先画
  const order = pts.map((p, i) => ({ i, ...p })).sort((a, b) => a.z - b.z)
  for (const p of order) {
    const depth01 = (p.z + 1) / 2 // 0 远 → 1 近
    const r = (1.4 + depth01 * 2.4) * p.s
    const pulse = 0.85 + 0.15 * Math.sin(t * 2.2 + p.i * 0.7)
    ctx.beginPath()
    ctx.fillStyle = depth01 > 0.5 ? pal.nodeFront : pal.nodeBack
    ctx.globalAlpha = (0.35 + depth01 * 0.65) * pulse
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  }

  raf = requestAnimationFrame(draw)
}

function start() {
  stopFlag = false
  startTs = 0
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(draw)
}

function stop() {
  stopFlag = true
  cancelAnimationFrame(raf)
}

onMounted(() => {
  reduced.value = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  if (reduced.value) {
    // 尊重"减少动效"：只画一帧静态画面
    start()
    setTimeout(() => stop(), 120)
  } else {
    start()
  }
})

onBeforeUnmount(stop)

watch(
  () => props.count,
  () => {
    /* 节点数变化由下一帧平滑过渡处理，这里不需要重启动画 */
  }
)
</script>

<template>
  <div class="aa-neural" :style="{ height: `${height}px` }">
    <canvas ref="canvas" class="aa-neural-canvas" aria-hidden="true" />
  </div>
</template>

<style scoped>
.aa-neural {
  position: relative;
  width: 100%;
  overflow: hidden;
}
.aa-neural-canvas {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
