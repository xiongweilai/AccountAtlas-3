<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { listAllAccounts, listAllEmails, listSoftware, type AccountRow, type EmailRow, type SoftwareRow } from '../lib/api'

const router = useRouter()
const q = ref('')
const software = ref<SoftwareRow[]>([])
const accounts = ref<AccountRow[]>([])
const emails = ref<EmailRow[]>([])
const loading = ref(true)

const key = computed(() => q.value.trim().toLowerCase())

const hitSoftware = computed(() => (key.value ? software.value.filter((s) => [s.name, s.category, s.official_url].join(' ').toLowerCase().includes(key.value)) : []))
const hitAccounts = computed(() =>
  key.value ? accounts.value.filter((a) => [a.nickname, a.username, a.login_method].join(' ').toLowerCase().includes(key.value)) : []
)
const hitEmails = computed(() => (key.value ? emails.value.filter((e) => [e.address, e.provider].join(' ').toLowerCase().includes(key.value)) : []))
const empty = computed(() => key.value && !hitSoftware.value.length && !hitAccounts.value.length && !hitEmails.value.length)

function softwareName(id: string) {
  return software.value.find((s) => s.id === id)?.name ?? '未知软件'
}

onMounted(async () => {
  try {
    const [s, a, e] = await Promise.all([listSoftware(), listAllAccounts(), listAllEmails()])
    software.value = s
    accounts.value = a
    emails.value = e
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="aa-page">
    <div class="d-flex align-center mb-4">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()"  aria-label="返回" />
      <div class="mx-auto text-center"><span class="text-body-2 font-weight-medium" style="color: var(--aa-text-2)">搜索</span></div>
      <div style="width: 36px" />
    </div>

    <h1 class="aa-sr-only">搜索</h1>
    <v-text-field
      v-model="q"
      placeholder="搜索软件、账号、邮箱"
      prepend-inner-icon="mdi-magnify"
      clearable
      autofocus
      aria-label="搜索软件、账号、邮箱"
    />

    <v-card v-if="loading"><v-card-text class="text-center py-8"><v-progress-circular indeterminate size="26" /></v-card-text></v-card>

    <template v-else>
      <template v-if="hitSoftware.length">
        <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">软件</p>
        <v-card class="mb-4">
          <v-list>
            <v-list-item v-for="s in hitSoftware" :key="s.id" @click="router.push(`/software/${s.id}`)">
              <template #prepend><v-avatar size="36" color="var(--aa-surface-2)"><span class="text-body-2 font-weight-bold" style="color: var(--aa-text-2)">{{ s.name.slice(0, 1) }}</span></v-avatar></template>
              <v-list-item-title>{{ s.name }}</v-list-item-title>
              <v-list-item-subtitle>{{ s.category || '未分类' }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </v-card>
      </template>

      <template v-if="hitAccounts.length">
        <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">账号</p>
        <v-card class="mb-4">
          <v-list>
            <v-list-item v-for="a in hitAccounts" :key="a.id" @click="router.push(`/accounts/${a.id}`)">
              <template #prepend><v-avatar size="36" color="var(--aa-surface-2)"><v-icon icon="mdi-account-outline" size="16" style="color: var(--aa-text-2)" /></v-avatar></template>
              <v-list-item-title>{{ a.nickname }}</v-list-item-title>
              <v-list-item-subtitle>{{ softwareName(a.software_id) }}{{ a.username ? ' · ' + a.username : '' }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </v-card>
      </template>

      <template v-if="hitEmails.length">
        <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">邮箱</p>
        <v-card class="mb-4">
          <v-list>
            <v-list-item v-for="e in hitEmails" :key="e.id" @click="router.push('/emails')">
              <template #prepend><v-avatar size="36" color="var(--aa-surface-2)"><v-icon icon="mdi-email-outline" size="16" style="color: var(--aa-text-2)" /></v-avatar></template>
              <v-list-item-title>{{ e.address }}</v-list-item-title>
              <v-list-item-subtitle>{{ e.provider || '未填服务商' }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </v-card>
      </template>

      <v-card v-if="empty">
        <div class="aa-empty">
          <div class="aa-empty-icon"><v-icon icon="mdi-magnify" size="24" /></div>
          <div class="aa-empty-title">没有找到</div>
          <div class="aa-empty-desc">换个关键词试试，或者到软件 / 邮箱页添加。</div>
        </div>
      </v-card>

      <div v-if="!key" class="aa-subtitle text-center mt-6">输入关键字开始搜索</div>
    </template>
  </div>
</template>
