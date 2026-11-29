import { createApp } from 'vue'
import { createPinia } from 'pinia'
import 'vuetify/styles'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import './styles/app.css'
import App from './App.vue'
import router from './router'
import vuetify from './plugins/vuetify'
import { useThemeStore } from './stores/theme'

/**
 * 挂载前先把主题落到 <html data-theme>，避免"先白后黑"的闪烁。
 * 这里只做最小同步计算，监听系统变化交给 stores/theme.ts。
 */
const saved = localStorage.getItem('aa-theme')
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
const initialDark = saved === 'dark' || (saved !== 'light' && prefersDark)
document.documentElement.dataset.theme = initialDark ? 'dark' : 'light'
document.documentElement.style.colorScheme = initialDark ? 'dark' : 'light'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(vuetify)
app.mount('#app')

useThemeStore().init()

/**
 * PWA：生产构建下注册 Service Worker，让 App 可"添加到主屏幕"、断网时至少能开壳。
 * 开发模式不注册，避免 SW 缓存干扰热更新。
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* 注册失败不影响正常使用 */
    })
  })
}
