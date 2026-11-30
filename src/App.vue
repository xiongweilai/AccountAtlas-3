<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSessionStore } from './stores/session'
import { useVaultStore } from './stores/vault'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const vault = useVaultStore()

const tabs = [
  { path: '/', label: '首页' },
  { path: '/emails', label: '邮箱' },
  { path: '/software', label: '软件' },
  { path: '/vault', label: '保险库' },
  { path: '/settings', label: '设置' }
]

const active = computed(() => tabs.find((t) => t.path !== '/' && route.path.startsWith(t.path))?.path ?? '/')
const chrome = computed(() => !route.meta.hideNav && session.signedIn)

let timer = 0

function touch() {
  if (vault.unlocked) vault.touch()
}

onMounted(() => {
  window.addEventListener('pointerdown', touch, { passive: true })
  window.addEventListener('keydown', touch)
  timer = window.setInterval(() => vault.checkAutoLock(15), 30_000)
})

onUnmounted(() => {
  window.clearInterval(timer)
  window.removeEventListener('pointerdown', touch)
  window.removeEventListener('keydown', touch)
})

watch(
  () => session.signedIn,
  async (signedIn) => {
    if (signedIn) await vault.init()
    else vault.lock()
  },
  { immediate: true }
)
</script>

<template>
  <v-app>
    <v-main :class="chrome ? 'pb-16' : ''">
      <router-view v-slot="{ Component, route }">
        <!-- 只做进场：离场动画会让每次切页多等一个淡出，手感变慢 -->
        <!-- :key 用完整路径：从 /emails/A 直接跳到 /emails/B 时组件会重建。
             否则详情页读取的 route.params 仍是旧值，表现为"改了没生效" -->
        <Transition name="aa-page" appear>
          <component :is="Component" :key="route.fullPath" />
        </Transition>
      </router-view>
    </v-main>

    <v-bottom-navigation v-if="chrome" :model-value="active" grow height="56">
      <v-btn v-for="t in tabs" :key="t.path" :value="t.path" @click="router.push(t.path)">
        <span class="aa-tab-label">{{ t.label }}</span>
      </v-btn>
    </v-bottom-navigation>
  </v-app>
</template>
