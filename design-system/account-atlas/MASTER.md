# Design System · Account Atlas

> 来源：`ui-ux-pro-max` 检索结果 + 用户偏好（Apple / Google 取向）
> 生成时间：2026-11-29

## 检索结论

| 维度 | 来源 | 采用 |
|---|---|---|
| Style | `--domain style`："minimal apple clean productivity" → **Minimalism & Swiss Style**；"dashboard" → **Soft UI Evolution** | Soft UI Evolution：细边框、极轻阴影、清晰层级、无重装饰 |
| Typography | `--design-system` + `--domain typography` → **Inter**（heading/body 同族，swiss/minimal） | Inter Latin 子集自托管（fontsource），中文走系统 PingFang / 雅黑 |
| Color | `--domain color` 返回 Teal/Orange（生产力工具）与 Indigo（Soft UI） | **不采用**：按用户偏好改为中性灰 + Google 蓝 |

> 说明：`--design-system` 两次返回的都是营销落地页模式（Hero + Testimonials），与工具型应用不符，已按 skill 规则改用显式 domain 检索。

## Tokens

```
背景      #F5F5F7
卡片      #FFFFFF
卡片描边  #E6E6EB
主文字    #1D1D1F
次文字    #6E6E73
弱文字    #8E8E93
主色      #1A73E8
主色底    rgba(26,115,232,.09)
危险      #D93025
成功      #188038
圆角      卡片 18 / 按钮 12 / 图标块 13
字体      Inter, -apple-system, PingFang SC, Microsoft YaHei
字距      标题 -0.02em，正文 -0.006em
行高      正文 1.6，标题 1.25
```

## 组件规则

- **App Bar**：56px，白色半透明 + 背景模糊，底部 1px 细线，左侧品牌图标
- **底部导航**：62px，五个入口，选中仅换色不铺底
- **卡片**：白底、1px 边框、无阴影、18px 圆角
- **列表**：行高 ≥64px，40px 圆形首字母头像，副标题 12.5px 双色
- **按钮**：主操作实心蓝、次操作 tonal、危险操作 tonal 红；统一 12px 圆角
- **输入**：outlined，聚焦描边蓝色，标签常显
- **空状态**：56px 圆形图标底 + 标题 + 一句解释（≤320px 宽）
- **图标**：`@mdi/js` 内联 SVG，模板仍写 `mdi-xxx`，46 个按需打包

## 禁止

- 不用 emoji 当图标
- 不用重阴影/渐变堆装饰
- 不把状态色当装饰色
- 不在暗色模式下简单反色（后续单独适配）

## 无障碍基线

- 正文对比度 ≥ 4.5:1
- 可点击区域 ≥ 44×44（列表行 64px）
- 焦点可见（Vuetify 默认 focus ring 保留）
- 尊重 `prefers-reduced-motion`
