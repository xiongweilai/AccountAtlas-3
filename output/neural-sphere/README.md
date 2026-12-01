# NeuralSphere · 数字神经网络球（零依赖）

给后端/前端都能直接用的独立动效文件。**不需要构建、不需要框架、不联网、不上报数据。**

```
neural-sphere/
├── neural-sphere.js   单文件组件（约 30KB，未压缩）
├── index.html         直接双击就能看的预览页
└── README.md          本文件
```

## 一、最简接入

```html
<div id="stage" style="height: 320px"></div>
<script src="/static/neural-sphere.js"></script>
<script>
  const net = new NeuralSphere(document.getElementById('stage'), {
    count: 12,                 // 账号总数
    labels: ['GitHub', 'Google', 'Steam', ...],  // 账号名，按账号顺序
    important: [0, 3],         // 需要强调的账号下标（从 0 开始）
    height: 320
  })
</script>
```

数据变化时不要重建实例，调用方法即可：

```js
net.setCount(newCount)          // 账号数变化 → 球体平滑长大/缩小
net.setLabels(newLabels)        // 账号名变化
net.setImportant(newImportant)  // 重要账号变化 → 节点更大更亮、连线出现能量流
net.destroy()                   // 卸载时调用，释放 WebGL 与事件
```

## 二、构造参数

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `count` | number | 0 | 账号总数。`0` 时不画球（此时请显示你自己的空态） |
| `labels` | string[] | `[]` | 账号名，hover 时显示。缺省显示「账号 N」 |
| `important` | number[] | `[]` | 重要账号下标。节点更大更亮，连线有光点流动 |
| `height` | number | 320 | 画布高度（px）。宽度跟随容器 |
| `dark` | boolean | 自动 | 不传则读 `<html class="...atlasDark">` 或系统深色偏好 |
| `onHover` | (index) => void | — | 悬停命中/离开时回调，`index = -1` 表示离开 |

## 三、方法

| 方法 | 说明 |
|---|---|
| `setCount(n)` | 更新账号数（内部有 0.08 的缓动，节点是"长出来"而不是跳变） |
| `setLabels(arr)` | 更新账号名 |
| `setImportant(arr)` | 更新重要账号，会重建连线亮度与能量流 |
| `setOptions(obj)` | 批量更新上面任意参数 |
| `destroy()` | 停止动画、移除事件与 DOM。**组件卸载时必须调用** |

## 四、行为说明

- **空态**：`count = 0` 时组件不绘制任何东西。空态文案与按钮由业务侧渲染（预览页有示例）。
- **规模**：节点数 = `24 + count × 8`，上限 256；连线按当前节点数动态算近邻。
- **交互**：
  - 自转 + 呼吸（半径 ±5.5%）
  - 鼠标/手指拖动可转球，松手带惯性
  - 悬停节点：放大提亮 + 显示账号名浮层
  - 触摸设备：按下即选中，浮层保留 3.2 秒
- **性能**：单个 `requestAnimationFrame`，256 节点 + 约 700 条线；无每帧 DOM 更新（浮层只在 hover 时更新位置）。
- **无障碍**：画布 `aria-hidden`；请务必在页面上用文字同时呈现账号总数与重要账号数。
- **减少动效**：检测到 `prefers-reduced-motion: reduce` 时只画一帧静态画面。
- **WebGL 不可用**：容器会被隐藏（不报错、不留白），页面其余部分正常。

## 五、浏览器

Chrome / Edge / Firefox / Safari 15+（需要 WebGL1）。移动端 Safari 与 Chrome 均可。

## 六、给后端的三点注意

1. **不要 CDN 引入**：这是单文件，直接放静态资源目录即可。
2. **数据后到没关系**：先 `count: 0` 创建，拿到数据后 `setCount()`；预览页就是这么做的（2 秒后模拟数据到达）。
3. **SPA 路由切换记得 `destroy()`**，否则 rAF 会一直跑。

## 七、本地验证

```bash
# 任意静态服务器，或直接双击 index.html
python -m http.server 8080
# 打开 http://localhost:8080/output/neural-sphere/index.html
```

预览页里可以：拖滑块改账号数、拖球旋转、悬停节点看名字、点「标记重要」看能量流。
