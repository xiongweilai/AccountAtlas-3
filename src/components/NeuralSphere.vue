<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * 数字神经网络球（WebGL）
 *
 * 真三维：节点在球面上有真实 z 坐标，透视投影 + 深度衰减 + 加法混合发光，
 * 旋转时近处节点更大更亮、远处更小更暗，不是贴平面。
 *
 * 规模：节点数 = 24 + 账号数 × 8（上限 256）
 * 呼吸：整个球半径轻微起伏，节点大小同步脉动
 * 重要：props.important 里给出账号下标，对应节点明显更大更亮，连线也更亮
 */

const props = withDefaults(
  defineProps<{
    count: number
    height?: number
    /** 需要高亮的账号下标（从 0 开始，对应第 N 个账号） */
    important?: number[]
    /** 账号名，按账号顺序；hover 时显示 */
    labels?: string[]
    dark?: boolean
  }>(),
  { height: 320, important: () => [] }
)

const canvas = ref<HTMLCanvasElement | null>(null)
const tipEl = ref<HTMLDivElement | null>(null)
const tipVisible = ref(false)
const tipText = ref('')

/** 当前 hover 的节点（账号下标），-1 表示没有 */
let hoverIdx = -1
/** 触摸点按：短暂固定显示 */
let pinUntil = 0
/** 每帧记录投影参数，供鼠标命中检测复用 */
let lastMatrix: Float32Array | null = null
let lastBreath = 1
let lastAspect = 1
let lastW = 0
let lastH = 0

const MAX_NODES = 256
const K_NEIGHBORS = 3
const MAX_CHORD = 0.75

/* ---------- 节点几何：Fibonacci 球面 + 位反转顺序 ---------- */

function bitReverse(x: number, bits: number) {
  let r = 0
  for (let i = 0; i < bits; i++) {
    r = (r << 1) | (x & 1)
    x >>= 1
  }
  return r
}

const points: Float32Array = (() => {
  const ga = Math.PI * (3 - Math.sqrt(5))
  const bits = Math.log2(MAX_NODES)
  const fib: number[][] = []
  for (let i = 0; i < MAX_NODES; i++) {
    const y = 1 - (i / (MAX_NODES - 1)) * 2
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    const a = ga * i
    fib.push([Math.cos(a) * r, y, Math.sin(a) * r])
  }
  const out = new Float32Array(MAX_NODES * 3)
  for (let i = 0; i < MAX_NODES; i++) {
    const p = fib[bitReverse(i, bits)]
    out[i * 3] = p[0]
    out[i * 3 + 1] = p[1]
    out[i * 3 + 2] = p[2]
  }
  return out
})()

/** 邻居按当前节点数现算；弦长超限不连，避免横穿球心 */
const edgeCache = new Map<number, [number, number][]>()
function edgesFor(n: number): [number, number][] {
  if (n < 2) return []
  const cached = edgeCache.get(n)
  if (cached) return cached
  const pairs: [number, number][] = []
  const seen = new Set<string>()
  for (let i = 0; i < n; i++) {
    const ix = points[i * 3]
    const iy = points[i * 3 + 1]
    const iz = points[i * 3 + 2]
    const near: { j: number; d: number }[] = []
    for (let j = 0; j < n; j++) {
      if (j === i) continue
      const dx = points[j * 3] - ix
      const dy = points[j * 3 + 1] - iy
      const dz = points[j * 3 + 2] - iz
      near.push({ j, d: dx * dx + dy * dy + dz * dz })
    }
    near.sort((a, b) => a.d - b.d)
    for (const o of near.slice(0, K_NEIGHBORS)) {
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

/* ---------- 着色器 ---------- */

const VS_POINT = `
attribute vec3 aPos;
attribute float aImp;
attribute float aHover;
uniform mat3 uRot;
uniform float uScale;
uniform vec2 uAspect;
uniform float uPointSize;
varying float vDepth;
varying float vImp;
varying float vHover;
void main() {
  vec3 p = uRot * (aPos * uScale);
  float camZ = 3.2;
  float persp = 2.4 / (camZ - p.z);
  gl_Position = vec4(p.x * persp * uAspect.x, p.y * persp, 0.0, 1.0);
  vDepth = p.z;
  vImp = aImp;
  vHover = aHover;
  float depthScale = 0.55 + (p.z + 1.0) * 0.38;
  gl_PointSize = uPointSize * depthScale * (0.85 + aImp * 1.15) * (0.85 + (uScale - 0.945) * 2.8) * (1.0 + aHover * 1.0);
}`

const FS_POINT = `
precision mediump float;
varying float vDepth;
varying float vImp;
varying float vHover;
uniform vec3 uColorBase;
uniform vec3 uColorHot;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float core = smoothstep(1.0, 0.0, r);
  float glow = pow(core, 2.0);
  float depth01 = (vDepth + 1.0) * 0.5;
  vec3 col = mix(uColorBase, uColorHot, vImp);
  float alpha = glow * (0.55 + depth01 * 0.45) * (0.85 + vImp * 1.2) * (1.0 + vHover * 0.8);
  col = mix(col, vec3(1.0), vHover * 0.6);
  gl_FragColor = vec4(col * (1.15 + vImp * 1.0), alpha);
}`

const VS_LINE = `
attribute vec3 aPos;
attribute float aImp;
attribute float aT;
uniform mat3 uRot;
uniform float uScale;
uniform vec2 uAspect;
varying float vDepth;
varying float vImp;
varying float vT;
void main() {
  vec3 p = uRot * (aPos * uScale);
  float camZ = 3.2;
  float persp = 2.4 / (camZ - p.z);
  gl_Position = vec4(p.x * persp * uAspect.x, p.y * persp, 0.0, 1.0);
  vDepth = p.z;
  vImp = aImp;
  vT = aT;
}`

const FS_LINE = `
precision mediump float;
varying float vDepth;
varying float vImp;
varying float vT;
uniform vec3 uColorBase;
uniform vec3 uColorHot;
uniform float uTime;
void main() {
  float depth01 = (vDepth + 1.0) * 0.5;
  // 能量流：沿线段移动的亮带，只出现在"重要"的连线上
  float wave = sin((vT * 3.0 - uTime * 0.9) * 6.2831853);
  float flow = smoothstep(0.35, 1.0, wave * 0.5 + 0.5);
  vec3 col = mix(uColorBase, uColorHot, vImp * (0.35 + flow * 0.65));
  float base = (0.20 + depth01 * 0.38) * (0.9 + vImp * 0.9);
  float alpha = base + vImp * flow * 0.55;
  gl_FragColor = vec4(col, alpha);
}`

const VS_FLOW = `
attribute vec3 aA;
attribute vec3 aB;
attribute float aSeed;
uniform mat3 uRot;
uniform float uScale;
uniform vec2 uAspect;
uniform float uTime;
uniform float uPointSize;
varying float vDepth;
void main() {
  float ph = fract(uTime * 0.42 + aSeed);
  vec3 p = uRot * (mix(aA, aB, ph) * uScale);
  float persp = 2.4 / (3.2 - p.z);
  gl_Position = vec4(p.x * persp * uAspect.x, p.y * persp, 0.0, 1.0);
  vDepth = p.z;
  float depthScale = 0.55 + (p.z + 1.0) * 0.38;
  gl_PointSize = uPointSize * 0.55 * depthScale;
}`

const FS_FLOW = `
precision mediump float;
varying float vDepth;
uniform vec3 uColorHot;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float glow = pow(smoothstep(1.0, 0.0, r), 1.8);
  float depth01 = (vDepth + 1.0) * 0.5;
  gl_FragColor = vec4(uColorHot * 1.6, glow * (0.55 + depth01 * 0.45));
}`

/* ---------- 运行时 ---------- */

let gl: WebGLRenderingContext | null = null
let progPoint: WebGLProgram | null = null
let progLine: WebGLProgram | null = null
let nodeBuf: WebGLBuffer | null = null
let impBuf: WebGLBuffer | null = null
let hoverBuf: WebGLBuffer | null = null
let linePosBuf: WebGLBuffer | null = null
let lineImpBuf: WebGLBuffer | null = null
let lineTBuf: WebGLBuffer | null = null
let progFlow: WebGLProgram | null = null
let flowBuf: WebGLBuffer | null = null
let flowCount = 0
let raf = 0
let stopFlag = false
let startTs = 0
let visible = 0
let builtEdgesFor = -1
let lineCount = 0

/* 拖拽：手动转球，松手后按惯性继续，自动旋转从头累计 */
let dragging = false
let autoYaw = 0
let dragYaw = 0
let dragPitch = 0
let velYaw = 0
let velPitch = 0
let lastX = 0
let lastY = 0
let lastTs = 0

const clampPitch = (v: number) => Math.max(-1.15, Math.min(1.15, v))

function compile(vsSrc: string, fsSrc: string): WebGLProgram {
  const g = gl as WebGLRenderingContext
  const mk = (type: number, src: string) => {
    const s = g.createShader(type) as WebGLShader
    g.shaderSource(s, src)
    g.compileShader(s)
    return s
  }
  const p = g.createProgram() as WebGLProgram
  g.attachShader(p, mk(g.VERTEX_SHADER, vsSrc))
  g.attachShader(p, mk(g.FRAGMENT_SHADER, fsSrc))
  g.linkProgram(p)
  return p
}

function palette() {
  const isDark = props.dark ?? document.documentElement.classList.contains('v-theme--atlasDark')
  return isDark
    ? { base: [0.34, 0.58, 0.95], hot: [0.86, 0.96, 1.0] }
    : { base: [0.10, 0.34, 0.78], hot: [0.36, 0.30, 0.92] }
}

function importanceArray(n: number): Float32Array {
  const arr = new Float32Array(MAX_NODES)
  const set = new Set(props.important ?? [])
  for (let i = 0; i < n; i++) arr[i] = set.has(i) ? 1 : 0
  return arr
}

function buildEdges(n: number) {
  const pairs = edgesFor(n)
  lineCount = pairs.length * 2
  const pos = new Float32Array(lineCount * 3)
  const imp = new Float32Array(lineCount)
  const tArr = new Float32Array(lineCount)
  const impArr = importanceArray(n)
  pairs.forEach(([a, b], i) => {
    pos[i * 6] = points[a * 3]
    pos[i * 6 + 1] = points[a * 3 + 1]
    pos[i * 6 + 2] = points[a * 3 + 2]
    pos[i * 6 + 3] = points[b * 3]
    pos[i * 6 + 4] = points[b * 3 + 1]
    pos[i * 6 + 5] = points[b * 3 + 2]
    const hot = Math.max(impArr[a], impArr[b])
    imp[i * 2] = hot
    imp[i * 2 + 1] = hot
    tArr[i * 2] = 0
    tArr[i * 2 + 1] = 1
  })
  const g = gl as WebGLRenderingContext
  g.bindBuffer(g.ARRAY_BUFFER, linePosBuf)
  g.bufferData(g.ARRAY_BUFFER, pos, g.DYNAMIC_DRAW)
  g.bindBuffer(g.ARRAY_BUFFER, lineImpBuf)
  g.bufferData(g.ARRAY_BUFFER, imp, g.DYNAMIC_DRAW)
  g.bindBuffer(g.ARRAY_BUFFER, lineTBuf)
  g.bufferData(g.ARRAY_BUFFER, tArr, g.DYNAMIC_DRAW)

  // 流动光点：只沿"重要"连线走
  const flowVerts: number[] = []
  pairs.forEach(([a, b], i) => {
    const hot = Math.max(impArr[a], impArr[b])
    if (hot < 0.5) return
    flowVerts.push(
      points[a * 3], points[a * 3 + 1], points[a * 3 + 2],
      points[b * 3], points[b * 3 + 1], points[b * 3 + 2],
      ((i * 0.37) % 1)
    )
  })
  flowCount = flowVerts.length / 7
  g.bindBuffer(g.ARRAY_BUFFER, flowBuf)
  g.bufferData(g.ARRAY_BUFFER, new Float32Array(flowVerts), g.DYNAMIC_DRAW)

  builtEdgesFor = n
}

function frame(ts: number) {
  if (stopFlag || !gl) return
  const g = gl
  const el = canvas.value
  if (!el) return
  if (!startTs) startTs = ts
  const t = (ts - startTs) / 1000

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = el.clientWidth
  const h = el.clientHeight
  if (el.width !== Math.floor(w * dpr) || el.height !== Math.floor(h * dpr)) {
    el.width = Math.floor(w * dpr)
    el.height = Math.floor(h * dpr)
    g.viewport(0, 0, el.width, el.height)
  }

  const target = props.count === 0 ? 0 : Math.min(MAX_NODES, 24 + props.count * 8)
  visible += (target - visible) * 0.08
  if (Math.abs(target - visible) < 0.4) visible = target
  const n = Math.max(0, Math.round(visible))

  g.clearColor(0, 0, 0, 0)
  g.clear(g.COLOR_BUFFER_BIT)
  g.enable(g.BLEND)
  g.blendFunc(g.SRC_ALPHA, g.ONE) // 加法混合：发光叠加

  if (n < 1) {
    raf = requestAnimationFrame(frame)
    return
  }

  // 呼吸：整体缩放轻微起伏
  const breath = 1 + Math.sin(t * 1.05) * 0.055

  // 拖拽惯性 + 自动旋转
  const dt = lastTs ? Math.min(0.06, (ts - lastTs) / 1000) : 0
  lastTs = ts
  if (!dragging) {
    autoYaw += 0.5 * dt
    dragYaw += velYaw
    dragPitch = clampPitch(dragPitch + velPitch)
    velYaw *= 0.94
    velPitch *= 0.94
    if (Math.abs(velYaw) < 0.0002) velYaw = 0
    if (Math.abs(velPitch) < 0.0002) velPitch = 0
  }
  const yaw = autoYaw + dragYaw
  const pitch = Math.sin(t * 0.32) * 0.18 + dragPitch
  const cy = Math.cos(yaw), sy = Math.sin(yaw)
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  const rot = new Float32Array([
    cy, 0, -sy,
    0, 1, 0,
    sy, 0, cy
  ])
  const rot2 = new Float32Array([
    1, 0, 0,
    0, cp, -sp,
    0, sp, cp
  ])
  const m = new Float32Array(9)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let s = 0
      for (let k = 0; k < 3; k++) s += rot2[r * 3 + k] * rot[k * 3 + c]
      m[r * 3 + c] = s
    }
  }

  const aspect = h / w
  lastMatrix = m
  lastBreath = breath
  lastAspect = aspect
  lastW = w
  lastH = h
  const minSide = Math.min(w, h)
  const pointSize = minSide * 0.024 * (w > 0 ? Math.min(1.6, Math.max(0.8, 900 / Math.max(w, 1))) : 1)
  const pal = palette()

  if (hoverIdx >= 0) {
    if (performance.now() > pinUntil && !dragging && hoverIdx >= n) setHover(-1)
    else updateTipPosition()
  }

  // 连线
  if (builtEdgesFor !== n) buildEdges(n)
  g.useProgram(progLine)
  g.uniformMatrix3fv(g.getUniformLocation(progLine, 'uRot'), false, m)
  g.uniform1f(g.getUniformLocation(progLine, 'uScale'), breath)
  g.uniform2f(g.getUniformLocation(progLine, 'uAspect'), aspect, 1)
  g.uniform3fv(g.getUniformLocation(progLine, 'uColorBase'), pal.base)
  g.uniform3fv(g.getUniformLocation(progLine, 'uColorHot'), pal.hot)
  g.uniform1f(g.getUniformLocation(progLine, 'uTime'), t)
  g.bindBuffer(g.ARRAY_BUFFER, linePosBuf)
  const aPosL = g.getAttribLocation(progLine, 'aPos')
  g.enableVertexAttribArray(aPosL)
  g.vertexAttribPointer(aPosL, 3, g.FLOAT, false, 0, 0)
  g.bindBuffer(g.ARRAY_BUFFER, lineImpBuf)
  const aImpL = g.getAttribLocation(progLine, 'aImp')
  g.enableVertexAttribArray(aImpL)
  g.vertexAttribPointer(aImpL, 1, g.FLOAT, false, 0, 0)
  g.bindBuffer(g.ARRAY_BUFFER, lineTBuf)
  const aTL = g.getAttribLocation(progLine, 'aT')
  g.enableVertexAttribArray(aTL)
  g.vertexAttribPointer(aTL, 1, g.FLOAT, false, 0, 0)
  g.drawArrays(g.LINES, 0, lineCount)

  // 重要连线上的流动光点
  if (flowCount > 0) {
    g.useProgram(progFlow)
    g.uniformMatrix3fv(g.getUniformLocation(progFlow, 'uRot'), false, m)
    g.uniform1f(g.getUniformLocation(progFlow, 'uScale'), breath)
    g.uniform2f(g.getUniformLocation(progFlow, 'uAspect'), aspect, 1)
    g.uniform1f(g.getUniformLocation(progFlow, 'uTime'), t)
    g.uniform1f(g.getUniformLocation(progFlow, 'uPointSize'), pointSize * dpr * 1.6)
    g.uniform3fv(g.getUniformLocation(progFlow, 'uColorHot'), pal.hot)
    // 交错布局：每条连线 7 个 float（A xyz + B xyz + seed）
    const stride = 7 * 4
    g.bindBuffer(g.ARRAY_BUFFER, flowBuf)
    const aA = g.getAttribLocation(progFlow, 'aA')
    g.enableVertexAttribArray(aA)
    g.vertexAttribPointer(aA, 3, g.FLOAT, false, stride, 0)
    const aB = g.getAttribLocation(progFlow, 'aB')
    g.enableVertexAttribArray(aB)
    g.vertexAttribPointer(aB, 3, g.FLOAT, false, stride, 12)
    const aSeed = g.getAttribLocation(progFlow, 'aSeed')
    g.enableVertexAttribArray(aSeed)
    g.vertexAttribPointer(aSeed, 1, g.FLOAT, false, stride, 24)
    g.drawArrays(g.POINTS, 0, flowCount)
  }

  // 节点
  g.useProgram(progPoint)
  g.uniformMatrix3fv(g.getUniformLocation(progPoint, 'uRot'), false, m)
  g.uniform1f(g.getUniformLocation(progPoint, 'uScale'), breath)
  g.uniform2f(g.getUniformLocation(progPoint, 'uAspect'), aspect, 1)
  g.uniform1f(g.getUniformLocation(progPoint, 'uPointSize'), pointSize * dpr)
  g.uniform3fv(g.getUniformLocation(progPoint, 'uColorBase'), pal.base)
  g.uniform3fv(g.getUniformLocation(progPoint, 'uColorHot'), pal.hot)
  g.bindBuffer(g.ARRAY_BUFFER, nodeBuf)
  const aPosP = g.getAttribLocation(progPoint, 'aPos')
  g.enableVertexAttribArray(aPosP)
  g.vertexAttribPointer(aPosP, 3, g.FLOAT, false, 0, 0)
  g.bindBuffer(g.ARRAY_BUFFER, impBuf)
  const aImpP = g.getAttribLocation(progPoint, 'aImp')
  g.enableVertexAttribArray(aImpP)
  g.vertexAttribPointer(aImpP, 1, g.FLOAT, false, 0, 0)
  g.bindBuffer(g.ARRAY_BUFFER, hoverBuf)
  const aHoverP = g.getAttribLocation(progPoint, 'aHover')
  g.enableVertexAttribArray(aHoverP)
  g.vertexAttribPointer(aHoverP, 1, g.FLOAT, false, 0, 0)
  g.drawArrays(g.POINTS, 0, n)

  raf = requestAnimationFrame(frame)
}

function start() {
  stopFlag = false
  startTs = 0
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(frame)
}

function stop() {
  stopFlag = true
  cancelAnimationFrame(raf)
}

/** 把节点投影到屏幕坐标（与着色器同一套变换） */
function projectNode(i: number): { x: number; y: number; z: number } | null {
  if (!lastMatrix) return null
  const m = lastMatrix
  const px = points[i * 3] * lastBreath
  const py = points[i * 3 + 1] * lastBreath
  const pz = points[i * 3 + 2] * lastBreath
  const x = m[0] * px + m[1] * py + m[2] * pz
  const y = m[3] * px + m[4] * py + m[5] * pz
  const z = m[6] * px + m[7] * py + m[8] * pz
  const persp = 2.4 / (3.2 - z)
  return {
    x: lastW / 2 + ((x * persp * lastAspect) * lastW) / 2,
    y: lastH / 2 - ((y * persp) * lastH) / 2,
    z
  }
}

function setHover(idx: number) {
  if (idx === hoverIdx) return
  hoverIdx = idx
  const arr = new Float32Array(MAX_NODES)
  if (idx >= 0) arr[idx] = 1
  if (gl) {
    gl.bindBuffer(gl.ARRAY_BUFFER, hoverBuf)
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW)
  }
  const el = canvas.value
  if (el) el.style.cursor = idx >= 0 ? 'pointer' : 'grab'
  tipVisible.value = idx >= 0
  tipText.value = idx >= 0 ? props.labels?.[idx] || `账号 ${idx + 1}` : ''
}

/** 找出光标附近的节点 */
function pickAt(clientX: number, clientY: number): number {
  const el = canvas.value
  if (!el) return -1
  const rect = el.getBoundingClientRect()
  const mx = clientX - rect.left
  const my = clientY - rect.top
  const n = Math.max(0, Math.round(visible))
  let best = -1
  let bestD = 22 // 命中半径（CSS px）
  for (let i = 0; i < n; i++) {
    const p = projectNode(i)
    if (!p) continue
    const d = Math.hypot(p.x - mx, p.y - my)
    // 前方的点优先一点，避免背面的点抢命中
    const score = d - (p.z + 1) * 4
    if (score < bestD) {
      bestD = score
      best = i
    }
  }
  return best
}

function updateTipPosition() {
  const el = tipEl.value
  if (!el || hoverIdx < 0) return
  const p = projectNode(hoverIdx)
  if (!p) return
  el.style.left = `${p.x}px`
  el.style.top = `${p.y}px`
}

function onPointerDown(e: PointerEvent) {
  dragging = true
  // 触摸没有 hover：按下就先选中，松手后保留一会儿
  const hit = pickAt(e.clientX, e.clientY)
  if (hit >= 0) {
    setHover(hit)
    pinUntil = performance.now() + 3200
  }
  lastX = e.clientX
  lastY = e.clientY
  velYaw = 0
  velPitch = 0
  ;(e.currentTarget as HTMLCanvasElement).setPointerCapture?.(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) {
    // 未拖动时做 hover 命中
    setHover(pickAt(e.clientX, e.clientY))
    updateTipPosition()
    return
  }
  const dx = e.clientX - lastX
  const dy = e.clientY - lastY
  lastX = e.clientX
  lastY = e.clientY
  // 左右拖动转圈，上下拖动改俯仰
  dragYaw += dx * 0.006
  dragPitch = clampPitch(dragPitch + dy * 0.005)
  velYaw = dx * 0.0016
  velPitch = dy * 0.0013
}

function onPointerUp(e: PointerEvent) {
  dragging = false
  ;(e.currentTarget as HTMLCanvasElement).releasePointerCapture?.(e.pointerId)
}

function onPointerLeave() {
  // 鼠标离开画布：除非刚点过（触摸场景），否则收起浮层
  if (performance.now() > pinUntil) setHover(-1)
}

onMounted(() => {
  const el = canvas.value
  if (!el) return
  const ctx = el.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false })
  if (!ctx) return
  gl = ctx
  progPoint = compile(VS_POINT, FS_POINT)
  progLine = compile(VS_LINE, FS_LINE)
  progFlow = compile(VS_FLOW, FS_FLOW)
  flowBuf = gl.createBuffer()
  nodeBuf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, nodeBuf)
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW)
  impBuf = gl.createBuffer()
  hoverBuf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, hoverBuf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(MAX_NODES), gl.DYNAMIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, impBuf)
  gl.bufferData(gl.ARRAY_BUFFER, importanceArray(MAX_NODES), gl.DYNAMIC_DRAW)
  linePosBuf = gl.createBuffer()
  lineImpBuf = gl.createBuffer()
  lineTBuf = gl.createBuffer()

  el.addEventListener('pointerdown', onPointerDown)
  el.addEventListener('pointermove', onPointerMove)
  el.addEventListener('pointerup', onPointerUp)
  el.addEventListener('pointercancel', onPointerUp)
  el.addEventListener('pointerleave', onPointerLeave)

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  if (reduced) {
    start()
    setTimeout(() => stop(), 150)
  } else {
    start()
  }
})

onBeforeUnmount(() => {
  stop()
  const el = canvas.value
  el?.removeEventListener('pointerdown', onPointerDown)
  el?.removeEventListener('pointermove', onPointerMove)
  el?.removeEventListener('pointerup', onPointerUp)
  el?.removeEventListener('pointercancel', onPointerUp)
  el?.removeEventListener('pointerleave', onPointerLeave)
})

// 重要账号变化：重算节点权重与连线亮度（索引就是账号下标）
watch(
  () => props.important.join(','),
  () => {
    if (!gl) return
    gl.bindBuffer(gl.ARRAY_BUFFER, impBuf)
    gl.bufferData(gl.ARRAY_BUFFER, importanceArray(MAX_NODES), gl.DYNAMIC_DRAW)
    builtEdgesFor = -1 // 强制重建连线，让线也跟着变亮
  }
)
</script>

<template>
  <div class="aa-neural" :style="{ height: `${height}px` }">
    <canvas ref="canvas" class="aa-neural-canvas" aria-hidden="true" />
    <div ref="tipEl" class="aa-neural-tip" :class="{ show: tipVisible }">
      <span class="aa-neural-tip-dot" />
      <span>{{ tipText }}</span>
    </div>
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
  touch-action: none;
  cursor: grab;
}
.aa-neural-canvas:active {
  cursor: grabbing;
}
.aa-neural-tip {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate(-50%, -140%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(12, 20, 36, 0.92);
  border: 1px solid rgba(125, 211, 252, 0.35);
  color: #dbeafe;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.12s ease;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  z-index: 2;
}
.aa-neural-tip.show {
  opacity: 1;
}
.aa-neural-tip-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #7dd3fc;
  box-shadow: 0 0 8px #7dd3fc;
}
</style>
