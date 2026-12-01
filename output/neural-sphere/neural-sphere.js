/**
 * NeuralSphere — 数字神经网络球（零依赖，原生 JS + WebGL）
 *
 * 用法：
 *   const net = new NeuralSphere(document.getElementById('stage'), {
 *     count: 12,
 *     labels: ['GitHub', 'Google', ...],   // 按账号顺序，hover 时显示
 *     important: [0, 3],                   // 需要高亮的账号下标
 *     height: 320
 *   })
 *
 * 方法：setCount(n) / setLabels(arr) / setImportant(arr) / setOptions({...}) / destroy()
 *
 * 特性：三维球面 + 透视 + 深度衰减 + 加法发光；自转 + 呼吸；
 *       拖拽转球（惯性）；重要节点更大更亮且连线有能量流动；hover 高亮 + 名字浮层。
 *
 * 不依赖任何库，不发起网络请求，不上报任何数据。
 */
(function (global) {
  'use strict'

  var MAX_NODES = 256
  var K_NEIGHBORS = 3
  var MAX_CHORD = 0.75

  /* ---------------- 几何：斐波那契球面 + 位反转顺序 ---------------- */

  function bitReverse(x, bits) {
    var r = 0
    for (var i = 0; i < bits; i++) {
      r = (r << 1) | (x & 1)
      x >>= 1
    }
    return r
  }

  var POINTS = (function () {
    var ga = Math.PI * (3 - Math.sqrt(5))
    var bits = Math.round(Math.log(MAX_NODES) / Math.LN2)
    var fib = []
    for (var i = 0; i < MAX_NODES; i++) {
      var y = 1 - (i / (MAX_NODES - 1)) * 2
      var r = Math.sqrt(Math.max(0, 1 - y * y))
      var a = ga * i
      fib.push([Math.cos(a) * r, y, Math.sin(a) * r])
    }
    var out = new Float32Array(MAX_NODES * 3)
    for (var k = 0; k < MAX_NODES; k++) {
      var p = fib[bitReverse(k, bits)]
      out[k * 3] = p[0]
      out[k * 3 + 1] = p[1]
      out[k * 3 + 2] = p[2]
    }
    return out
  })()

  /** 邻居按当前节点数现算；弦长超限不连，避免横穿球心 */
  var edgeCache = {}
  function edgesFor(n) {
    if (n < 2) return []
    if (edgeCache[n]) return edgeCache[n]
    var pairs = []
    var seen = {}
    for (var i = 0; i < n; i++) {
      var ix = POINTS[i * 3]
      var iy = POINTS[i * 3 + 1]
      var iz = POINTS[i * 3 + 2]
      var near = []
      for (var j = 0; j < n; j++) {
        if (j === i) continue
        var dx = POINTS[j * 3] - ix
        var dy = POINTS[j * 3 + 1] - iy
        var dz = POINTS[j * 3 + 2] - iz
        near.push({ j: j, d: dx * dx + dy * dy + dz * dz })
      }
      near.sort(function (a, b) {
        return a.d - b.d
      })
      var want = near.slice(0, K_NEIGHBORS)
      for (var m = 0; m < want.length; m++) {
        var o = want[m]
        if (o.d > MAX_CHORD * MAX_CHORD) continue
        var key = i < o.j ? i + '-' + o.j : o.j + '-' + i
        if (seen[key]) continue
        seen[key] = 1
        pairs.push([Math.min(i, o.j), Math.max(i, o.j)])
      }
    }
    edgeCache[n] = pairs
    return pairs
  }

  /* ---------------- 着色器 ---------------- */

  var VS_POINT = [
    'attribute vec3 aPos; attribute float aImp; attribute float aHover;',
    'uniform mat3 uRot; uniform float uScale; uniform vec2 uAspect; uniform float uPointSize;',
    'varying float vDepth; varying float vImp; varying float vHover;',
    'void main() {',
    '  vec3 p = uRot * (aPos * uScale);',
    '  float persp = 2.4 / (3.2 - p.z);',
    '  gl_Position = vec4(p.x * persp * uAspect.x, p.y * persp, 0.0, 1.0);',
    '  vDepth = p.z; vImp = aImp; vHover = aHover;',
    '  float depthScale = 0.55 + (p.z + 1.0) * 0.38;',
    '  gl_PointSize = uPointSize * depthScale * (0.85 + aImp * 1.15) * (0.85 + (uScale - 0.945) * 2.8) * (1.0 + aHover * 1.0);',
    '}'
  ].join('\n')

  var FS_POINT = [
    'precision mediump float;',
    'varying float vDepth; varying float vImp; varying float vHover;',
    'uniform vec3 uColorBase; uniform vec3 uColorHot;',
    'void main() {',
    '  vec2 d = gl_PointCoord - vec2(0.5);',
    '  float r = length(d) * 2.0;',
    '  if (r > 1.0) discard;',
    '  float glow = pow(smoothstep(1.0, 0.0, r), 2.0);',
    '  float depth01 = (vDepth + 1.0) * 0.5;',
    '  vec3 col = mix(uColorBase, uColorHot, vImp);',
    '  float alpha = glow * (0.55 + depth01 * 0.45) * (0.85 + vImp * 1.2) * (1.0 + vHover * 0.8);',
    '  col = mix(col, vec3(1.0), vHover * 0.6);',
    '  gl_FragColor = vec4(col * (1.15 + vImp * 1.0), alpha);',
    '}'
  ].join('\n')

  var VS_LINE = [
    'attribute vec3 aPos; attribute float aImp; attribute float aT;',
    'uniform mat3 uRot; uniform float uScale; uniform vec2 uAspect;',
    'varying float vDepth; varying float vImp; varying float vT;',
    'void main() {',
    '  vec3 p = uRot * (aPos * uScale);',
    '  float persp = 2.4 / (3.2 - p.z);',
    '  gl_Position = vec4(p.x * persp * uAspect.x, p.y * persp, 0.0, 1.0);',
    '  vDepth = p.z; vImp = aImp; vT = aT;',
    '}'
  ].join('\n')

  var FS_LINE = [
    'precision mediump float;',
    'varying float vDepth; varying float vImp; varying float vT;',
    'uniform vec3 uColorBase; uniform vec3 uColorHot; uniform float uTime;',
    'void main() {',
    '  float depth01 = (vDepth + 1.0) * 0.5;',
    '  float wave = sin((vT * 3.0 - uTime * 0.9) * 6.2831853);',
    '  float flow = smoothstep(0.35, 1.0, wave * 0.5 + 0.5);',
    '  vec3 col = mix(uColorBase, uColorHot, vImp * (0.35 + flow * 0.65));',
    '  float alpha = (0.20 + depth01 * 0.38) * (0.9 + vImp * 0.9) + vImp * flow * 0.55;',
    '  gl_FragColor = vec4(col, alpha);',
    '}'
  ].join('\n')

  var VS_FLOW = [
    'attribute vec3 aA; attribute vec3 aB; attribute float aSeed;',
    'uniform mat3 uRot; uniform float uScale; uniform vec2 uAspect;',
    'uniform float uTime; uniform float uPointSize;',
    'varying float vDepth;',
    'void main() {',
    '  float ph = fract(uTime * 0.42 + aSeed);',
    '  vec3 p = uRot * (mix(aA, aB, ph) * uScale);',
    '  float persp = 2.4 / (3.2 - p.z);',
    '  gl_Position = vec4(p.x * persp * uAspect.x, p.y * persp, 0.0, 1.0);',
    '  vDepth = p.z;',
    '  float depthScale = 0.55 + (p.z + 1.0) * 0.38;',
    '  gl_PointSize = uPointSize * 0.55 * depthScale;',
    '}'
  ].join('\n')

  var FS_FLOW = [
    'precision mediump float;',
    'varying float vDepth;',
    'uniform vec3 uColorHot;',
    'void main() {',
    '  vec2 d = gl_PointCoord - vec2(0.5);',
    '  float r = length(d) * 2.0;',
    '  if (r > 1.0) discard;',
    '  float glow = pow(smoothstep(1.0, 0.0, r), 1.8);',
    '  float depth01 = (vDepth + 1.0) * 0.5;',
    '  gl_FragColor = vec4(uColorHot * 1.6, glow * (0.55 + depth01 * 0.45));',
    '}'
  ].join('\n')

  var PALETTE_DARK = { base: [0.34, 0.58, 0.95], hot: [0.88, 0.97, 1.0] }
  var PALETTE_LIGHT = { base: [0.1, 0.34, 0.78], hot: [0.36, 0.3, 0.92] }

  /* ---------------- 组件 ---------------- */

  function NeuralSphere(container, options) {
    if (!container) throw new Error('NeuralSphere: 需要一个容器元素')
    this.container = container
    this.options = Object.assign({ count: 0, labels: [], important: [], height: 320 }, options || {})
    this.visible = 0
    this.hoverIdx = -1
    this.dragging = false
    this.autoYaw = 0
    this.dragYaw = 0
    this.dragPitch = 0
    this.velYaw = 0
    this.velPitch = 0
    this.lastX = 0
    this.lastY = 0
    this.lastTs = 0
    this.pinUntil = 0
    this.builtEdgesFor = -1
    this.lineCount = 0
    this.flowCount = 0
    this.raf = 0
    this.startTs = 0
    this.destroyed = false
    this.m = null
    this.breath = 1
    this.aspect = 1
    this.w = 0
    this.h = 0
    this._init()
  }

  NeuralSphere.prototype._init = function () {
    var self = this
    var el = document.createElement('canvas')
    el.className = 'neural-sphere-canvas'
    el.setAttribute('aria-hidden', 'true')
    el.style.cssText =
      'display:block;width:100%;height:100%;touch-action:none;cursor:grab;' +
      'background:transparent;'
    var box = document.createElement('div')
    box.className = 'neural-sphere'
    box.style.cssText = 'position:relative;width:100%;overflow:hidden;height:' + this.options.height + 'px'
    box.appendChild(el)

    var tip = document.createElement('div')
    tip.className = 'neural-sphere-tip'
    tip.style.cssText =
      'position:absolute;left:0;top:0;transform:translate(-50%,-140%);display:inline-flex;' +
      'align-items:center;gap:6px;padding:6px 10px;border-radius:8px;' +
      'background:rgba(12,20,36,.92);border:1px solid rgba(125,211,252,.35);color:#dbeafe;' +
      'font-size:12px;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s ease;' +
      'box-shadow:0 8px 24px rgba(0,0,0,.35);z-index:2;'
    var dot = document.createElement('span')
    dot.style.cssText = 'width:6px;height:6px;border-radius:50%;background:#7dd3fc;box-shadow:0 0 8px #7dd3fc;'
    var label = document.createElement('span')
    tip.appendChild(dot)
    tip.appendChild(label)
    box.appendChild(tip)

    this.container.appendChild(box)
    this.root = box
    this.canvas = el
    this.tip = tip
    this.tipLabel = label

    var gl = el.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false })
    if (!gl) {
      // 不支持 WebGL：退化为纯文字提示，不阻塞页面
      box.style.height = '0'
      box.style.display = 'none'
      this.disabled = true
      return
    }
    this.gl = gl
    this.progPoint = this._compile(VS_POINT, FS_POINT)
    this.progLine = this._compile(VS_LINE, FS_LINE)
    this.progFlow = this._compile(VS_FLOW, FS_FLOW)

    this.nodeBuf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeBuf)
    gl.bufferData(gl.ARRAY_BUFFER, POINTS, gl.STATIC_DRAW)

    this.impBuf = gl.createBuffer()
    this._uploadImportance()

    this.hoverBuf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.hoverBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(MAX_NODES), gl.DYNAMIC_DRAW)

    this.linePosBuf = gl.createBuffer()
    this.lineImpBuf = gl.createBuffer()
    this.lineTBuf = gl.createBuffer()
    this.flowBuf = gl.createBuffer()

    this._onDown = function (e) {
      self.dragging = true
      self.lastX = e.clientX
      self.lastY = e.clientY
      self.velYaw = 0
      self.velPitch = 0
      var hit = self._pick(e.clientX, e.clientY)
      if (hit >= 0) {
        self._setHover(hit)
        self.pinUntil = performance.now() + 3200
      }
      if (el.setPointerCapture) el.setPointerCapture(e.pointerId)
    }
    this._onMove = function (e) {
      if (!self.dragging) {
        self._setHover(self._pick(e.clientX, e.clientY))
        self._moveTip()
        return
      }
      var dx = e.clientX - self.lastX
      var dy = e.clientY - self.lastY
      self.lastX = e.clientX
      self.lastY = e.clientY
      self.dragYaw += dx * 0.006
      self.dragPitch = Math.max(-1.15, Math.min(1.15, self.dragPitch + dy * 0.005))
      self.velYaw = dx * 0.0016
      self.velPitch = dy * 0.0013
    }
    this._onUp = function (e) {
      self.dragging = false
      if (el.releasePointerCapture) el.releasePointerCapture(e.pointerId)
    }
    this._onLeave = function () {
      if (performance.now() > self.pinUntil) self._setHover(-1)
    }
    el.addEventListener('pointerdown', this._onDown)
    el.addEventListener('pointermove', this._onMove)
    el.addEventListener('pointerup', this._onUp)
    el.addEventListener('pointercancel', this._onUp)
    el.addEventListener('pointerleave', this._onLeave)

    this._ro = null
    if (global.ResizeObserver) {
      this._ro = new ResizeObserver(function () {})
      this._ro.observe(box)
    }

    var reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches
    this._reduced = !!reduced
    var loop = function (ts) { self._frame(ts) }
    this._raf = requestAnimationFrame(loop)
  }

  NeuralSphere.prototype._compile = function (vsSrc, fsSrc) {
    var gl = this.gl
    function mk(type, src) {
      var s = gl.createShader(type)
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    var p = gl.createProgram()
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vsSrc))
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fsSrc))
    gl.linkProgram(p)
    return p
  }

  NeuralSphere.prototype._palette = function () {
    if (this.options.dark !== undefined) return this.options.dark ? PALETTE_DARK : PALETTE_LIGHT
    var darkClass = document.documentElement.className.indexOf('atlasDark') >= 0
    var sysDark = global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches
    return darkClass || sysDark ? PALETTE_DARK : PALETTE_LIGHT
  }

  NeuralSphere.prototype._targetNodes = function () {
    var c = Math.max(0, this.options.count | 0)
    return c === 0 ? 0 : Math.min(MAX_NODES, 24 + c * 8)
  }

  NeuralSphere.prototype._importance = function (n) {
    var arr = new Float32Array(MAX_NODES)
    var imp = this.options.important || []
    for (var i = 0; i < n; i++) arr[i] = imp.indexOf(i) >= 0 ? 1 : 0
    return arr
  }

  NeuralSphere.prototype._uploadImportance = function () {
    var gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.impBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this._importance(MAX_NODES), gl.DYNAMIC_DRAW)
    this.builtEdgesFor = -1
  }

  NeuralSphere.prototype._buildEdges = function (n) {
    var gl = this.gl
    var pairs = edgesFor(n)
    this.lineCount = pairs.length * 2
    var pos = new Float32Array(this.lineCount * 3)
    var imp = new Float32Array(this.lineCount)
    var tArr = new Float32Array(this.lineCount)
    var impArr = this._importance(n)
    var flowVerts = []

    for (var i = 0; i < pairs.length; i++) {
      var a = pairs[i][0]
      var b = pairs[i][1]
      pos[i * 6] = POINTS[a * 3]
      pos[i * 6 + 1] = POINTS[a * 3 + 1]
      pos[i * 6 + 2] = POINTS[a * 3 + 2]
      pos[i * 6 + 3] = POINTS[b * 3]
      pos[i * 6 + 4] = POINTS[b * 3 + 1]
      pos[i * 6 + 5] = POINTS[b * 3 + 2]
      var hot = Math.max(impArr[a], impArr[b])
      imp[i * 2] = hot
      imp[i * 2 + 1] = hot
      tArr[i * 2] = 0
      tArr[i * 2 + 1] = 1
      if (hot >= 0.5) {
        flowVerts.push(
          POINTS[a * 3], POINTS[a * 3 + 1], POINTS[a * 3 + 2],
          POINTS[b * 3], POINTS[b * 3 + 1], POINTS[b * 3 + 2],
          (i * 0.37) % 1
        )
      }
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.linePosBuf)
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineImpBuf)
    gl.bufferData(gl.ARRAY_BUFFER, imp, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineTBuf)
    gl.bufferData(gl.ARRAY_BUFFER, tArr, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.flowBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(flowVerts), gl.DYNAMIC_DRAW)
    this.flowCount = flowVerts.length / 7
    this.builtEdgesFor = n
  }

  NeuralSphere.prototype._project = function (i) {
    if (!this.m) return null
    var m = this.m
    var px = POINTS[i * 3] * this.breath
    var py = POINTS[i * 3 + 1] * this.breath
    var pz = POINTS[i * 3 + 2] * this.breath
    var x = m[0] * px + m[1] * py + m[2] * pz
    var y = m[3] * px + m[4] * py + m[5] * pz
    var z = m[6] * px + m[7] * py + m[8] * pz
    var persp = 2.4 / (3.2 - z)
    return {
      x: this.w / 2 + ((x * persp * this.aspect) * this.w) / 2,
      y: this.h / 2 - ((y * persp) * this.h) / 2,
      z: z
    }
  }

  NeuralSphere.prototype._pick = function (clientX, clientY) {
    var rect = this.canvas.getBoundingClientRect()
    var mx = clientX - rect.left
    var my = clientY - rect.top
    var n = Math.max(0, Math.round(this.visible))
    var best = -1
    var bestScore = 22
    for (var i = 0; i < n; i++) {
      var p = this._project(i)
      if (!p) continue
      var d = Math.sqrt((p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my))
      var score = d - (p.z + 1) * 4
      if (score < bestScore) {
        bestScore = score
        best = i
      }
    }
    return best
  }

  NeuralSphere.prototype._setHover = function (idx) {
    if (idx === this.hoverIdx) return
    this.hoverIdx = idx
    var arr = new Float32Array(MAX_NODES)
    if (idx >= 0) arr[idx] = 1
    var gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.hoverBuf)
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW)
    this.canvas.style.cursor = idx >= 0 ? 'pointer' : 'grab'
    this.tip.style.opacity = idx >= 0 ? '1' : '0'
    if (idx >= 0) {
      var labels = this.options.labels || []
      this.tipLabel.textContent = labels[idx] || '账号 ' + (idx + 1)
    }
    if (typeof this.options.onHover === 'function') this.options.onHover(idx)
  }

  NeuralSphere.prototype._moveTip = function () {
    if (this.hoverIdx < 0) return
    var p = this._project(this.hoverIdx)
    if (!p) return
    this.tip.style.left = p.x + 'px'
    this.tip.style.top = p.y + 'px'
  }

  NeuralSphere.prototype._frame = function (ts) {
    if (this.destroyed || this.disabled) return
    var self = this
    var gl = this.gl
    var el = this.canvas
    if (!this.startTs) this.startTs = ts
    var t = (ts - this.startTs) / 1000

    var dpr = Math.min(global.devicePixelRatio || 1, 2)
    var w = el.clientWidth
    var h = el.clientHeight
    if (el.width !== Math.floor(w * dpr) || el.height !== Math.floor(h * dpr)) {
      el.width = Math.floor(w * dpr)
      el.height = Math.floor(h * dpr)
      gl.viewport(0, 0, el.width, el.height)
    }

    var target = this._targetNodes()
    this.visible += (target - this.visible) * 0.08
    if (Math.abs(target - this.visible) < 0.4) this.visible = target
    var n = Math.max(0, Math.round(this.visible))

    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)

    var breath = 1 + Math.sin(t * 1.05) * 0.055
    var dt = this.lastTs ? Math.min(0.06, (ts - this.lastTs) / 1000) : 0
    this.lastTs = ts
    if (!this.dragging) {
      this.autoYaw += 0.5 * dt
      this.dragYaw += this.velYaw
      this.dragPitch = Math.max(-1.15, Math.min(1.15, this.dragPitch + this.velPitch))
      this.velYaw *= 0.94
      this.velPitch *= 0.94
      if (Math.abs(this.velYaw) < 0.0002) this.velYaw = 0
      if (Math.abs(this.velPitch) < 0.0002) this.velPitch = 0
    }
    var yaw = this.autoYaw + this.dragYaw
    var pitch = Math.sin(t * 0.32) * 0.18 + this.dragPitch
    var cy = Math.cos(yaw), sy = Math.sin(yaw)
    var cp = Math.cos(pitch), sp = Math.sin(pitch)
    var ry = [cy, 0, -sy, 0, 1, 0, sy, 0, cy]
    var rx = [1, 0, 0, 0, cp, -sp, 0, sp, cp]
    var m = new Float32Array(9)
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        var s = 0
        for (var k = 0; k < 3; k++) s += rx[r * 3 + k] * ry[k * 3 + c]
        m[r * 3 + c] = s
      }
    }
    this.m = m
    this.breath = breath
    this.aspect = h / w
    this.w = w
    this.h = h

    if (this.hoverIdx >= 0) {
      if (performance.now() > this.pinUntil && !this.dragging && this.hoverIdx >= n) this._setHover(-1)
      else this._moveTip()
    }

    if (n < 1) {
      this._raf = requestAnimationFrame(function (x) { self._frame(x) })
      return
    }

    if (this.builtEdgesFor !== n) this._buildEdges(n)

    var minSide = Math.min(w, h)
    var pointSize = minSide * 0.024 * Math.min(1.6, Math.max(0.8, 900 / Math.max(w, 1)))
    var pal = this._palette()

    // 连线
    gl.useProgram(this.progLine)
    gl.uniformMatrix3fv(gl.getUniformLocation(this.progLine, 'uRot'), false, m)
    gl.uniform1f(gl.getUniformLocation(this.progLine, 'uScale'), breath)
    gl.uniform2f(gl.getUniformLocation(this.progLine, 'uAspect'), this.aspect, 1)
    gl.uniform3fv(gl.getUniformLocation(this.progLine, 'uColorBase'), pal.base)
    gl.uniform3fv(gl.getUniformLocation(this.progLine, 'uColorHot'), pal.hot)
    gl.uniform1f(gl.getUniformLocation(this.progLine, 'uTime'), t)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.linePosBuf)
    var aPosL = gl.getAttribLocation(this.progLine, 'aPos')
    gl.enableVertexAttribArray(aPosL)
    gl.vertexAttribPointer(aPosL, 3, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineImpBuf)
    var aImpL = gl.getAttribLocation(this.progLine, 'aImp')
    gl.enableVertexAttribArray(aImpL)
    gl.vertexAttribPointer(aImpL, 1, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineTBuf)
    var aTL = gl.getAttribLocation(this.progLine, 'aT')
    gl.enableVertexAttribArray(aTL)
    gl.vertexAttribPointer(aTL, 1, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.LINES, 0, this.lineCount)

    // 重要连线上的流动光点
    if (this.flowCount > 0) {
      var stride = 7 * 4
      gl.useProgram(this.progFlow)
      gl.uniformMatrix3fv(gl.getUniformLocation(this.progFlow, 'uRot'), false, m)
      gl.uniform1f(gl.getUniformLocation(this.progFlow, 'uScale'), breath)
      gl.uniform2f(gl.getUniformLocation(this.progFlow, 'uAspect'), this.aspect, 1)
      gl.uniform1f(gl.getUniformLocation(this.progFlow, 'uTime'), t)
      gl.uniform1f(gl.getUniformLocation(this.progFlow, 'uPointSize'), pointSize * dpr * 1.6)
      gl.uniform3fv(gl.getUniformLocation(this.progFlow, 'uColorHot'), pal.hot)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.flowBuf)
      var fA = gl.getAttribLocation(this.progFlow, 'aA')
      gl.enableVertexAttribArray(fA)
      gl.vertexAttribPointer(fA, 3, gl.FLOAT, false, stride, 0)
      var fB = gl.getAttribLocation(this.progFlow, 'aB')
      gl.enableVertexAttribArray(fB)
      gl.vertexAttribPointer(fB, 3, gl.FLOAT, false, stride, 12)
      var fS = gl.getAttribLocation(this.progFlow, 'aSeed')
      gl.enableVertexAttribArray(fS)
      gl.vertexAttribPointer(fS, 1, gl.FLOAT, false, stride, 24)
      gl.drawArrays(gl.POINTS, 0, this.flowCount)
    }

    // 节点
    gl.useProgram(this.progPoint)
    gl.uniformMatrix3fv(gl.getUniformLocation(this.progPoint, 'uRot'), false, m)
    gl.uniform1f(gl.getUniformLocation(this.progPoint, 'uScale'), breath)
    gl.uniform2f(gl.getUniformLocation(this.progPoint, 'uAspect'), this.aspect, 1)
    gl.uniform1f(gl.getUniformLocation(this.progPoint, 'uPointSize'), pointSize * dpr)
    gl.uniform3fv(gl.getUniformLocation(this.progPoint, 'uColorBase'), pal.base)
    gl.uniform3fv(gl.getUniformLocation(this.progPoint, 'uColorHot'), pal.hot)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeBuf)
    var aPosP = gl.getAttribLocation(this.progPoint, 'aPos')
    gl.enableVertexAttribArray(aPosP)
    gl.vertexAttribPointer(aPosP, 3, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.impBuf)
    var aImpP = gl.getAttribLocation(this.progPoint, 'aImp')
    gl.enableVertexAttribArray(aImpP)
    gl.vertexAttribPointer(aImpP, 1, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.hoverBuf)
    var aHoverP = gl.getAttribLocation(this.progPoint, 'aHover')
    gl.enableVertexAttribArray(aHoverP)
    gl.vertexAttribPointer(aHoverP, 1, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.POINTS, 0, n)

    if (this._reduced) {
      // 减少动效：画完这一帧就停
      this.destroyed = true
      return
    }
    this._raf = requestAnimationFrame(function (x) { self._frame(x) })
  }

  /* ---------------- 对外方法 ---------------- */

  NeuralSphere.prototype.setCount = function (n) {
    this.options.count = Math.max(0, n | 0)
  }

  NeuralSphere.prototype.setLabels = function (labels) {
    this.options.labels = labels || []
  }

  NeuralSphere.prototype.setImportant = function (ids) {
    this.options.important = ids || []
    if (this.gl) this._uploadImportance()
  }

  NeuralSphere.prototype.setOptions = function (opts) {
    Object.assign(this.options, opts || {})
    if (this.gl) this._uploadImportance()
  }

  NeuralSphere.prototype.destroy = function () {
    this.destroyed = true
    if (this._raf) cancelAnimationFrame(this._raf)
    if (this._ro) this._ro.disconnect()
    var el = this.canvas
    if (el) {
      el.removeEventListener('pointerdown', this._onDown)
      el.removeEventListener('pointermove', this._onMove)
      el.removeEventListener('pointerup', this._onUp)
      el.removeEventListener('pointercancel', this._onUp)
      el.removeEventListener('pointerleave', this._onLeave)
    }
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root)
  }

  if (typeof module === 'object' && module.exports) module.exports = NeuralSphere
  global.NeuralSphere = NeuralSphere
})(typeof window !== 'undefined' ? window : this)
