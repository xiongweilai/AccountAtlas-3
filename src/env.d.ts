/// <reference types="vite/client" />

/**
 * 项目此前没有任何 .d.ts，导致 `tsc --noEmit` 对每个 .vue 导入都报
 * TS2307（Cannot find module '*.vue'）。Vite 打包时不做类型检查，
 * 所以这个洞一直没被发现。这里补上 shim。
 */
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}

/** vuetify 内部 deep import 没有随包类型 */
declare module 'vuetify/lib/composables/icons.mjs'
