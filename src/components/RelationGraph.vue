<script setup lang="ts">
/**
 * 关系网络图（Canvas 2D）
 *
 * 布局：一次性力导向求解（斥力 + 连边弹簧 + 向心引力），求解完直接绘制，
 * 不做 rAF 常驻动画 —— 手机上更省电，也让界面冒烟可以稳定截图。
 * 用固定种子的伪随机，保证同一份数据每次布局一致。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AccountRow, EmailRow, RelationRow } from '../lib/api'

const props = defineProps<{
  accounts: AccountRow[]
  emails: EmailRow[]
  relations: RelationRow[]
  softwareNameById: Map<string, string>
}>()

const emit = defineEmits<{ (e: 'open-account', id: string): void }>()

const host = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const hovered = ref('')
const size = ref({ w: 360, h: 420 })

interface GNode {
  id: string
  kind: 'account' | 'email'
  label: string
  sub: string
  x: number
  y: number
  vx: number
  vy: number
  r: number
}

interface GLink {
  source: string
  target: string
  type: string
}

const EDGE_COLOR: Record<string, string> = {
  login_email: '#1768D6',
  bound_email: '#0D9488',
  notification_email: '#E37400',
  billing_email: '#9333EA',
  recovery_email: '#188038',
  login_phone: '#1768D6',
  bound_phone: '#0D9488',
  recovery_phone: '#188038',
  security_key: '#9333EA'
}

const LEGEND = [
  { type: 'login_email', label: '登录邮箱' },
  { type: 'bound_email', label: '绑定邮箱' },
  { type: 'notification_email', label: '通知邮箱' },
  { type: 'billing_email', label: '账单邮箱' },
  { type: 'recovery_email', label: '恢复邮箱' }
]

const graph = computed(() => {
  const accountIds = new Set(props.accounts.map((a) => a.id))
  const emailIds = new Set(props.emails.map((e) => e.id))
  const links: GLink[] = []
  for (const r of props.relations) {
    if (r.source_type === 'account' && r.target_type === 'email' && accountIds.has(r.source_id) && emailIds.has(r.target_id)) {
      links.push({ source: r.source_id, target: r.target_id, type: r.relation_type })
    }
  }
  // 只画有关系牵涉到的节点，避免大量孤立点挤成毛球
  const usedAccounts = new Set(links.map((l) => l.source))
  const usedEmails = new Set(links.map((l) => l.target))
  const accounts = props.accounts.filter((a) => usedAccounts.has(a.id))
  const emails = props.emails.filter((e) => usedEmails.has(e.id))
  return { accounts, emails, links }
})

const isEmpty = computed(() => graph.value.links.length === 0)

/* ---------------- 布局求解 ---------------- */

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function layout(width: number, height: number): { nodes: GNode[]; links: GLink[] } {
  const { accounts, emails, links } = graph.value
  const rand = mulberry32(20261129)
  const cx = width / 2
  const cy = height / 2
  const span = Math.min(width, height) * 0.34

  const nodes: GNode[] = [
    ...accounts.map((a) => ({
      id: a.id,
      kind: 'account' as const,
      label: a.nickname || '未命名账号',
      sub: props.softwareNameById.get(a.software_id) ?? '未知软件',
      x: cx + (rand() - 0.5) * span * 0.8,
      y: cy + (rand() - 0.5) * span * 0.8,
      vx: 0,
      vy: 0,
      r: 19
    })),
    ...emails.map((e) => ({
      id: e.id,
      kind: 'email' as const,
      label: e.address,
      sub: e.provider || '邮箱',
      x: cx + (rand() - 0.5) * span * 1.7,
      y: cy + (rand() - 0.5) * span * 1.7,
      vx: 0,
      vy: 0,
      r: 12
    }))
  ]

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const pairs = links.map((l) => ({ a: byId.get(l.source)!, b: byId.get(l.target)!, type: l.type })).filter((p) => p.a && p.b)

  const PAD = 34
  const REPULSE = 3200
  const SPRING_LEN = 96
  const SPRING_K = 0.014
  const CENTER_K = 0.005
  const DAMP = 0.86
  const TICKS = 360

  for (let tick = 0; tick < TICKS; tick++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let d2 = dx * dx + dy * dy
        if (d2 < 1) {
          dx = (rand() - 0.5) * 2
          dy = (rand() - 0.5) * 2
          d2 = 1
        }
        const d = Math.sqrt(d2)
        const f = REPULSE / d2
        const ux = dx / d
        const uy = dy / d
        a.vx -= ux * f
        a.vy -= uy * f
        b.vx += ux * f
        b.vy += uy * f
      }
    }

    for (const p of pairs) {
      const dx = p.b.x - p.a.x
      const dy = p.b.y - p.a.y
      const d = Math.max(Math.hypot(dx, dy), 0.001)
      const f = (d - SPRING_LEN) * SPRING_K
      const ux = dx / d
      const uy = dy / d
      p.a.vx += ux * f
      p.a.vy += uy * f
      p.b.vx -= ux * f
      p.b.vy -= uy * f
    }

    for (const n of nodes) {
      n.vx += (cx - n.x) * CENTER_K
      n.vy += (cy - n.y) * CENTER_K
      n.vx *= DAMP
      n.vy *= DAMP
      n.x += n.vx
      n.y += n.vy
      n.x = Math.min(width - PAD, Math.max(PAD, n.x))
      n.y = Math.min(height - PAD, Math.max(PAD, n.y))
    }
  }

  return { nodes, links }
}

/* ---------------- 绘制 ---------------- */

let cache: { nodes: GNode[]; links: GLink[] } = { nodes: [], links: [] }

function draw() {
  const el = canvas.value
  if (!el) return
  const ctx = el.getContext('2d')
  if (!ctx) return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const { w, h } = size.value
  el.width = Math.round(w * dpr)
  el.height = Math.round(h * dpr)
  el.style.width = `${w}px`
  el.style.height = `${h}px`
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  const dark = document.documentElement.dataset.theme === 'dark'
  // 与 v-card 的 surface 对齐，避免画布在卡片里露出一块更深的矩形
  const bg = dark ? '#1C1C1F' : '#FFFFFF'
  const ink = dark ? '#F5F5F7' : '#1D1D1F'
  const ink2 = dark ? '#9A9AA0' : '#6E6E73'
  const mailFill = dark ? '#26262A' : '#F2F2F5'
  const mailStroke = dark ? '#3A3A40' : '#E6E6EB'

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  if (isEmpty.value) return

  cache = layout(w, h)
  const { nodes, links } = cache
  const byId = new Map(nodes.map((n) => [n.id, n]))

  // 连边
  for (const l of links) {
    const a = byId.get(l.source)
    const b = byId.get(l.target)
    if (!a || !b) continue
    const active = !hovered.value || hovered.value === a.id || hovered.value === b.id
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = EDGE_COLOR[l.type] ?? '#B0B0B6'
    ctx.globalAlpha = active ? 0.75 : 0.16
    ctx.lineWidth = active ? 1.8 : 1.2
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  // 节点
  for (const n of nodes) {
    const dim = hovered.value && hovered.value !== n.id
    ctx.globalAlpha = dim ? 0.45 : 1

    ctx.beginPath()
    ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
    if (n.kind === 'account') {
      ctx.fillStyle = '#1768D6'
      ctx.fill()
    } else {
      ctx.fillStyle = mailFill
      ctx.fill()
      ctx.strokeStyle = mailStroke
      ctx.lineWidth = 1.4
      ctx.stroke()
    }

    // 节点内字符：账号取首字，邮箱统一画 @（地址首字母常重复，没有信息量）
    ctx.fillStyle = n.kind === 'account' ? '#FFFFFF' : ink2
    ctx.font = n.kind === 'account'
      ? '13px Inter, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
      : '14px Inter, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(n.kind === 'account' ? n.label.slice(0, 1).toUpperCase() : '@', n.x, n.y + 0.5)

    ctx.globalAlpha = 1
  }

  // 标签
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  for (const n of nodes) {
    const dim = hovered.value && hovered.value !== n.id
    ctx.globalAlpha = dim ? 0.35 : 1
    ctx.fillStyle = hovered.value === n.id ? '#1A73E8' : ink
    ctx.font = `${n.kind === 'account' ? 12 : 10.5}px Inter, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
    if (n.kind === 'account') {
      ctx.fillText(n.label, n.x, n.y + n.r + 6)
      ctx.fillStyle = ink2
      ctx.font = '10px Inter, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
      ctx.fillText(n.sub, n.x, n.y + n.r + 21)
    } else {
      // 邮箱只显示 @ 前的名字，避免长地址互相压住
      const short = n.label.includes('@') ? n.label.split('@')[0] : n.label
      ctx.fillText(short, n.x, n.y + n.r + 5)
    }
    ctx.globalAlpha = 1
  }
}

/* ---------------- 交互 ---------------- */

function hitTest(clientX: number, clientY: number): string {
  const el = canvas.value
  if (!el) return ''
  const rect = el.getBoundingClientRect()
  const x = clientX - rect.left
  const y = clientY - rect.top
  let best = ''
  let bestD = Infinity
  for (const n of cache.nodes) {
    const d = Math.hypot(n.x - x, n.y - y)
    if (d <= n.r + 6 && d < bestD) {
      best = n.id
      bestD = d
    }
  }
  return best
}

function onMove(e: PointerEvent) {
  const id = hitTest(e.clientX, e.clientY)
  if (id !== hovered.value) {
    hovered.value = id
    draw()
  }
  if (canvas.value) canvas.value.style.cursor = id ? 'pointer' : 'default'
}

function onLeave() {
  if (hovered.value) {
    hovered.value = ''
    draw()
  }
}

function onClick(e: PointerEvent) {
  const id = hitTest(e.clientX, e.clientY)
  if (!id) return
  const node = cache.nodes.find((n) => n.id === id)
  if (node?.kind === 'account') emit('open-account', id)
}

let observer: ResizeObserver | null = null

function measure() {
  const el = host.value
  if (!el) return
  const w = el.clientWidth || 360
  // 画布高度随节点数走：3 个点不该占满一屏，20 个点也不该挤成一团
  const n = graph.value.accounts.length + graph.value.emails.length
  const h = Math.max(280, Math.min(520, Math.round(96 + n * 66)))
  size.value = { w, h }
  draw()
}

onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && host.value) {
    observer = new ResizeObserver(() => measure())
    observer.observe(host.value)
  }
  // canvas 拿不到 CSS 变量，主题切换后必须重画
  window.addEventListener('aa-theme-change', draw)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('aa-theme-change', draw)
})

watch(graph, () => measure())
</script>

<template>
  <div ref="host" class="aa-graph">
    <canvas
      ref="canvas"
      class="aa-graph-canvas"
      aria-label="账号与邮箱关系网络图"
      @pointermove="onMove"
      @pointerleave="onLeave"
      @click="onClick"
    />
    <div v-if="isEmpty" class="aa-graph-empty">
      <div class="aa-empty-icon"><v-icon icon="mdi-link-variant" size="24" /></div>
      <div class="aa-empty-title">还没有可画的关联</div>
      <div class="aa-empty-desc">建立账号与邮箱的关联后，这里会画出关系网络。</div>
    </div>
    <div v-else class="aa-graph-legend">
      <span v-for="l in LEGEND" :key="l.type" class="aa-graph-legend-item">
        <i :style="{ background: EDGE_COLOR[l.type] }" />{{ l.label }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.aa-graph {
  position: relative;
  width: 100%;
}

.aa-graph-canvas {
  display: block;
  width: 100%;
  border-radius: 18px;
  touch-action: manipulation;
}

.aa-graph-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.aa-graph-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 10px 4px 0;
  font-size: 11.5px;
  color: var(--aa-text-2);
}

.aa-graph-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.aa-graph-legend-item i {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
}
</style>
