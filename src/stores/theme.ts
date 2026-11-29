import { defineStore } from 'pinia'
import vuetify from '../plugins/vuetify'

export type ThemeMode = 'auto' | 'light' | 'dark'

const STORAGE_KEY = 'aa-theme'
const MEDIA = '(prefers-color-scheme: dark)'

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MEDIA).matches
}

/**
 * 主题：auto 跟随系统，light / dark 手动锁定。
 * 生效方式有两层，必须同时改，否则会出现"文字变了底色没变"：
 *   1. <html data-theme="dark">  → src/styles/app.css 里的 CSS 变量
 *   2. Vuetify 主题名 → atlasDark → 组件库自身的颜色
 */
export const useThemeStore = defineStore('theme', {
  state: () => ({
    mode: 'auto' as ThemeMode,
    systemDark: false
  }),

  getters: {
    isDark: (s): boolean => (s.mode === 'auto' ? s.systemDark : s.mode === 'dark')
  },

  actions: {
    /** 在 app.mount 之后调用；挂载前 main.ts 已先写过一次 data-theme 防闪烁 */
    init() {
      const saved = localStorage.getItem(STORAGE_KEY)
      this.mode = saved === 'light' || saved === 'dark' ? saved : 'auto'
      this.systemDark = systemPrefersDark()

      if (typeof window !== 'undefined') {
        const mq = window.matchMedia(MEDIA)
        const onSystemChange = (e: MediaQueryListEvent) => {
          this.systemDark = e.matches
          if (this.mode === 'auto') this.apply()
        }
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSystemChange)
        else mq.addListener(onSystemChange)
      }

      this.apply()
    },

    set(mode: ThemeMode) {
      this.mode = mode
      localStorage.setItem(STORAGE_KEY, mode)
      this.apply()
    },

    apply() {
      const dark = this.isDark
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light'

      const name = dark ? 'atlasDark' : 'atlasLight'
      if (vuetify.theme.global.name.value !== name) vuetify.theme.global.name.value = name

      // canvas（关系图）等非 DOM 渲染需要知道该重画了
      window.dispatchEvent(new CustomEvent('aa-theme-change', { detail: { dark } }))
    }
  }
})
