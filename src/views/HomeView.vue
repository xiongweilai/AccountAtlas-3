<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { listAllAccounts, listAllEmails, listAllRelations, listSoftware, listTodoStates } from '../lib/api'
import { listVaultItems } from '../lib/vaultApi'
import { deriveTodos, type DerivedTodo } from '../lib/todos'
import { useSessionStore } from '../stores/session'
import NeuralSphere from '../components/NeuralSphere.vue'

const router = useRouter()
const session = useSessionStore()
const counts = ref({ software: 0, accounts: 0, emails: 0, incomplete: 0 })
const todos = ref<DerivedTodo[]>([])
/**
 * 球上"重要"的账号：这里用「已开启两步验证」作为判断依据——
 * 开启 2FA 的账号一旦丢失最难找回，值得在网络里更亮更大。
 * 想换别的规则（比如收藏、指定 ID），只改这一行即可。
 */
const importantAccounts = ref<number[]>([])
/** 账号名：球上 hover 时显示 */
const accountLabels = ref<string[]>([])

const centers = [
  { path: '/emails', title: '邮箱中心', desc: '邮箱、用途与关联', icon: 'mdi-email-outline', color: '#3478F6' },
  { path: '/software', title: '软件中心', desc: '软件与多个账号', icon: 'mdi-apps', color: '#8B5CF6' },
  { path: '/relations', title: '关联中心', desc: '登录 / 绑定 / 恢复关系', icon: 'mdi-link-variant', color: '#0D9488' },
  { path: '/todos', title: '待办中心', desc: '该补的、该验证的', icon: 'mdi-clipboard-text-outline', color: '#E37400' },
  { path: '/vault', title: '安全保险库', desc: '密码与验证码', icon: 'mdi-shield-lock-outline', color: '#188038' },
  { path: '/data', title: '导入与备份', desc: '表格导入、导出恢复', icon: 'mdi-database-arrow-down-outline', color: '#5F6368' }
]

onMounted(async () => {
  try {
    const [software, accounts, emails, relations, secrets, todoStates] = await Promise.all([
      listSoftware(),
      listAllAccounts(),
      listAllEmails(),
      listAllRelations(),
      listVaultItems().catch(() => []),
      listTodoStates().catch(() => new Map())
    ])
    counts.value = {
      software: software.length,
      accounts: accounts.length,
      emails: emails.length,
      incomplete: accounts.filter((a) => a.register_status !== 'completed').length
    }
    accountLabels.value = accounts.map((a) => a.nickname || '未命名账号')
    importantAccounts.value = accounts
      .map((a, i) => (a.twofa_status === 'enabled' ? i : -1))
      .filter((i) => i >= 0)
    // 待办只来自用户主动发起的注册流程；已忽略/已完成的不再计入
    todos.value = deriveTodos({ accounts, software }).filter(
      (t) => !['completed', 'dismissed'].includes(todoStates.get(t.id) ?? 'pending')
    )
  } catch {
    /* 未登录或无网络时保持空 */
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
      <v-btn icon="mdi-magnify" variant="flat" color="var(--aa-surface-2)" size="small" class="me-2" @click="router.push('/search')"  aria-label="搜索" />
      <v-btn icon="mdi-shield-check-outline" variant="flat" color="var(--aa-surface-2)" size="small" @click="router.push('/vault')"  aria-label="保险库" />
    </header>

    <!-- 账号网络：账号越多，球越大越密 -->
    <v-card class="aa-neural-card mb-6" :class="{ 'aa-neural-empty': counts.accounts === 0 }">
      <template v-if="counts.accounts === 0">
        <div class="aa-neural-empty-body">
          <h2 class="aa-neural-title">添加你的第一个软件账号吧！</h2>
          <p class="aa-subtitle mb-4">每多一个账号，这张网络就长大一点。</p>
          <v-btn color="primary" rounded="pill" size="large" data-testid="home-add-first" @click="router.push('/software?new=1')">
            添加软件
          </v-btn>
        </div>
      </template>
      <template v-else>
        <NeuralSphere
          :count="counts.accounts"
          :important="importantAccounts"
          :labels="accountLabels"
          :height="300"
        />
        <div class="aa-neural-caption">
          <span>{{ counts.accounts }} 个账号 · {{ counts.software }} 个软件</span>
          <span class="aa-field-hint">
            网络随账号增长<template v-if="importantAccounts.length"> · {{ importantAccounts.length }} 个高价值账号更亮</template>
            · 悬停查看账号名
          </span>
        </div>
      </template>
    </v-card>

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

    <v-card class="pa-4 mt-4" @click="router.push('/todos')">
      <div class="d-flex align-center">
        <v-icon icon="mdi-clipboard-text-outline" size="20" class="me-2" style="color: var(--aa-text-2)" />
        <span class="text-body-1 font-weight-bold" style="letter-spacing: -0.01em">待办</span>
        <v-spacer />
        <v-chip size="small" :class="todos.length ? 'aa-chip-warn' : 'aa-chip'">{{ todos.length }} 项待处理</v-chip>
      </div>
      <v-divider class="my-3" />
      <div v-if="todos.length">
        <div v-for="(t, i) in todos.slice(0, 3)" :key="t.id" class="d-flex align-center py-2" :style="i < Math.min(3, todos.length) - 1 ? 'border-bottom: 1px solid var(--aa-border)' : ''">
          <span class="text-body-2 flex-grow-1" style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ t.title }}</span>
          <v-icon icon="mdi-chevron-right" size="16" color="var(--aa-text-3)" />
        </div>
        <div class="aa-subtitle mt-2">还有 {{ Math.max(0, todos.length - 3) }} 项，进入待办中心查看</div>
      </div>
      <div v-else class="aa-subtitle">所有账号都处于完整状态。</div>
    </v-card>
  </div>
</template>
