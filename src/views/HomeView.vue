<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { loadCounts, type Counts } from '../lib/api'

const router = useRouter()
const counts = ref<Counts>({ emails: 0, software: 0, accounts: 0, incomplete: 0 })

const centers = [
  { path: '/emails', title: '邮箱中心', desc: '邮箱、用途与关联', icon: 'mdi-email-outline', color: '#3478F6' },
  { path: '/software', title: '软件中心', desc: '软件与多个账号', icon: 'mdi-apps', color: '#8B5CF6' },
  { path: '/relations', title: '关联中心', desc: '查看身份关系', icon: 'mdi-link-variant', color: '#0D9488' },
  { path: '/vault', title: '安全保险库', desc: '加密敏感资料', icon: 'mdi-shield-lock-outline', color: '#188038' }
]

const quick = [
  { label: '添加邮箱', icon: 'mdi-plus', to: { path: '/emails', query: { new: '1' } } },
  { label: '添加软件', icon: 'mdi-plus', to: { path: '/software', query: { new: '1' } } },
  { label: '导入数据', icon: 'mdi-tray-arrow-up', to: { path: '/data' } }
]

onMounted(async () => {
  try {
    counts.value = await loadCounts()
  } catch {
    /* 未登录或网络异常时保持 0 */
  }
})
</script>

<template>
  <div class="aa-page">
    <header class="d-flex align-start mb-5">
      <div class="flex-grow-1">
        <p class="aa-overline">PERSONAL DIGITAL ASSETS</p>
        <h1 class="aa-display">Account Atlas</h1>
      </div>
      <v-btn icon="mdi-shield-check-outline" variant="flat" color="#F2F2F5" size="small" @click="router.push('/vault')" />
    </header>

    <v-card class="pa-5 mb-6">
      <div class="d-flex align-center justify-space-between mb-4">
        <span class="aa-section-label">数字资产概览</span>
        <span class="aa-section-label">Supabase</span>
      </div>
      <div class="d-flex">
        <div class="flex-grow-1">
          <div class="aa-big-number">{{ counts.accounts }}</div>
          <div class="aa-big-label">软件账号</div>
        </div>
        <div class="flex-grow-1">
          <div class="aa-big-number">{{ counts.emails }}</div>
          <div class="aa-big-label">邮箱</div>
        </div>
        <div class="flex-grow-1">
          <div class="aa-big-number">{{ counts.incomplete }}</div>
          <div class="aa-big-label">待完善</div>
        </div>
      </div>
    </v-card>

    <h2 class="aa-h2 mb-3">资产中心</h2>
    <v-row dense>
      <v-col v-for="c in centers" :key="c.path" cols="6">
        <v-card class="aa-grid-card" @click="router.push(c.path)">
          <div>
            <v-icon :icon="c.icon" :color="c.color" size="24" />
            <div class="aa-grid-title">{{ c.title }}</div>
            <div class="aa-grid-desc">{{ c.desc }}</div>
          </div>
        </v-card>
      </v-col>
    </v-row>

    <v-card class="pa-4 mt-4" @click="router.push('/relations')">
      <div class="d-flex align-center">
        <v-icon icon="mdi-clipboard-text-outline" size="20" class="me-2" style="color: #6e6e73" />
        <span class="text-body-1 font-weight-bold" style="letter-spacing: -0.01em">注册与完善</span>
        <v-spacer />
        <v-chip size="small" class="aa-chip-warn">{{ counts.incomplete }} 项待处理</v-chip>
      </div>
      <v-divider class="my-3" />
      <div class="d-flex align-center">
        <span class="aa-subtitle">尚未完成的软件账号登记</span>
        <v-spacer />
        <v-icon icon="mdi-chevron-right" size="18" color="#C4C4C9" />
      </div>
    </v-card>

    <v-card class="pa-4 mt-4">
      <div class="d-flex align-center mb-3">
        <v-icon icon="mdi-plus-circle-outline" size="20" class="me-2" style="color: #3478F6" />
        <span class="text-body-1 font-weight-bold" style="letter-spacing: -0.01em">快速操作</span>
      </div>
      <div class="d-flex flex-wrap" style="gap: 8px">
        <v-chip
          v-for="q in quick"
          :key="q.label"
          class="aa-chip"
          :prepend-icon="q.icon"
          @click="router.push(q.to)"
        >
          {{ q.label }}
        </v-chip>
      </div>
    </v-card>
  </div>
</template>
