<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  VERIFICATION_LABEL,
  USAGE_LABEL,
  countEmailAccounts,
  getPrimaryEmailId,
  createEmail,
  deleteEmail,
  listEmails,
  type EmailRow,
  type VerificationStatus
} from '../lib/api'

const rows = ref<EmailRow[]>([])
const boundCounts = ref(new Map<string, number>())
const primaryId = ref<string | null>(null)
const loading = ref(true)
const dialog = ref(false)
const busy = ref(false)
const error = ref('')
const snack = ref({ show: false, text: '' })

const form = ref({ address: '', provider: '', purpose: '日常', verification_status: 'unverified' as VerificationStatus })

async function load() {
  loading.value = true
  try {
    rows.value = await listEmails()
    const [counts, primary] = await Promise.all([countEmailAccounts(), getPrimaryEmailId().catch(() => null)])
    boundCounts.value = counts
    primaryId.value = primary
  } catch (e) {
    show(e)
  } finally {
    loading.value = false
  }
}

function show(e: unknown) {
  snack.value = { show: true, text: friendlyError(e, '操作失败') }
}

function openAdd() {
  form.value = { address: '', provider: '', purpose: '日常', verification_status: 'unverified' }
  error.value = ''
  dialog.value = true
}

async function submit() {
  error.value = ''
  if (!form.value.address.trim()) {
    error.value = '邮箱地址不能为空'
    return
  }
  busy.value = true
  try {
    await createEmail({
      address: form.value.address,
      provider: form.value.provider,
      purpose: form.value.purpose ? [form.value.purpose] : [],
      verification_status: form.value.verification_status
    })
    dialog.value = false
    await load()
  } catch (e) {
    error.value = friendlyError(e, '保存失败')
  } finally {
    busy.value = false
  }
}

async function remove(row: EmailRow) {
  if (!window.confirm(`删除邮箱 ${row.address}？与它相关的关联关系会一并移除。`)) return
  try {
    await deleteEmail(row.id)
    await load()
  } catch (e) {
    show(e)
  }
}

const route = useRoute()
const router = useRouter()

function openDetail(row: EmailRow) {
  router.push(`/emails/${row.id}`)
}

onMounted(async () => {
  await load()
  if (route.query.new === '1') openAdd()
})

watch(
  () => route.query.new,
  (v) => {
    if (v === '1') openAdd()
  }
)
</script>

<template>
  <div class="aa-page">
    <header class="d-flex align-center mb-5">
      <div class="flex-grow-1">
        <h1 class="text-h5 font-weight-bold mb-1">邮箱</h1>
        <p class="aa-subtitle mb-0">{{ rows.length }} 个邮箱 · 数据在 Supabase</p>
      </div>
      <v-btn icon="mdi-plus" color="primary" size="small" elevation="2" data-testid="email-add" @click="openAdd"  aria-label="添加" />
    </header>

    <v-card v-if="loading">
      <v-card-text class="d-flex justify-center py-10"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <v-card v-else-if="rows.length">
      <v-list>
        <template v-for="(row, i) in rows" :key="row.id">
          <v-list-item :data-testid="`email-row-${row.id}`" @click="openDetail(row)">
            <template #prepend>
              <v-avatar size="40" color="var(--aa-surface-2)">
                <span class="text-body-2 font-weight-bold" style="color: var(--aa-text-2)">{{ row.address.slice(0, 1).toUpperCase() }}</span>
              </v-avatar>
            </template>
            <v-list-item-title class="d-flex align-center" style="gap: 6px">
              {{ row.address }}
              <v-chip v-if="primaryId === row.id" size="x-small" color="primary" data-testid="email-primary-chip">主邮箱</v-chip>
            </v-list-item-title>
            <v-list-item-subtitle>
              {{ row.provider || '未填服务商' }} · {{ row.purpose.join(' / ') || '未分类' }} ·
              {{ VERIFICATION_LABEL[row.verification_status] }} · {{ USAGE_LABEL[row.usage_status] }}
            </v-list-item-subtitle>
            <template #append>
              <v-chip size="x-small" class="aa-chip me-2" :class="{ 'aa-chip-warn': !boundCounts.get(row.id) }">
                {{ boundCounts.get(row.id) ? boundCounts.get(row.id) + ' 个账号' : '未绑定' }}
              </v-chip>
              <v-btn icon="mdi-delete-outline" size="small" variant="text" class="aa-icon-muted" data-testid="email-delete" @click.stop="remove(row)"  aria-label="删除" />
              <v-icon icon="mdi-chevron-right" size="18" style="color: var(--aa-text-3)" />
            </template>
          </v-list-item>
          <v-divider v-if="i < rows.length - 1" class="ms-16" />
        </template>
      </v-list>
    </v-card>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-email-plus-outline" size="24" /></div>
        <div class="aa-empty-title">还没有邮箱</div>
        <div class="aa-empty-desc">邮箱档案保存用途、服务商、验证状态与关联账号。</div>
        <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" class="mt-4" @click="openAdd">添加邮箱</v-btn>
      </div>
    </v-card>

    <AaSheet
      v-model="dialog"
      title="新增邮箱"
      subtitle="先记下地址，之后在详情页里就能把它绑到各个软件上。"
      submit-text="保存邮箱"
      submit-test-id="email-save"
      :busy="busy"
      @submit="submit"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">1. 邮箱地址 <span class="aa-req">*</span></div>
          <v-text-field
            v-model="form.address"
            label="邮箱地址"
            type="email"
            placeholder="name@example.com"
            hide-details="auto"
            data-testid="email-address"
          />
        </div>
        <div>
          <div class="aa-section-label">2. 服务商</div>
          <v-text-field v-model="form.provider" label="Gmail / Outlook / 自建" hide-details="auto" />
        </div>
        <div>
          <div class="aa-section-label">用途</div>
          <v-text-field v-model="form.purpose" label="AI / 开发 / 日常" hide-details="auto" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">3. 验证状态</div>
          <v-select
            v-model="form.verification_status"
            :items="[
              { title: '未验证', value: 'unverified' },
              { title: '用户确认', value: 'user_confirmed' },
              { title: '已验证', value: 'verified' },
              { title: '无效', value: 'invalid' }
            ]"
            hide-details="auto"
          />
          <p class="aa-field-hint">这里只记录你看到的实际情况，之后随时可改。</p>
        </div>
      </div>
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
    </AaSheet>

    <v-snackbar v-model="snack.show" color="error" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
