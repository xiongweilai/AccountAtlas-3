<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  RELATION_LABEL,
  listAllAccounts,
  listAllEmails,
  listAllRelations,
  listSoftware,
  relationPurposes,
  type AccountRow,
  type EmailRow,
  type RelationRow,
  type SoftwareRow
} from '../lib/api'

const router = useRouter()
const q = ref('')
const software = ref<SoftwareRow[]>([])
const accounts = ref<AccountRow[]>([])
const emails = ref<EmailRow[]>([])
const relations = ref<RelationRow[]>([])
const loading = ref(true)

const key = computed(() => q.value.trim().toLowerCase())

const softwareById = computed(() => new Map(software.value.map((s) => [s.id, s])))
const emailById = computed(() => new Map(emails.value.map((e) => [e.id, e])))
const accountById = computed(() => new Map(accounts.value.map((a) => [a.id, a])))

/** 某账号关联的邮箱（含用途） */
function emailsOfAccount(accountId: string) {
  const out: { address: string; purposes: string }[] = []
  for (const r of relations.value) {
    const isEmailSource = r.source_type === 'email' && r.target_type === 'account' && r.target_id === accountId
    const isAccountSource = r.source_type === 'account' && r.source_id === accountId && r.target_type === 'email'
    if (!isEmailSource && !isAccountSource) continue
    const emailId = isEmailSource ? r.source_id : r.target_id
    const email = emailById.value.get(emailId)
    if (!email) continue
    out.push({ address: email.address, purposes: purposesText(r) })
  }
  return out
}

/** 某邮箱关联的账号（含用途） */
function accountsOfEmail(emailId: string) {
  const out: { nickname: string; softwareName: string; purposes: string }[] = []
  for (const r of relations.value) {
    const isEmailSource = r.source_type === 'email' && r.source_id === emailId && r.target_type === 'account'
    const isAccountSource = r.source_type === 'account' && r.target_type === 'email' && r.target_id === emailId
    if (!isEmailSource && !isAccountSource) continue
    const accountId = isEmailSource ? r.target_id : r.source_id
    const acc = accountById.value.get(accountId)
    if (!acc) continue
    out.push({
      nickname: acc.nickname,
      softwareName: softwareById.value.get(acc.software_id)?.name ?? '未知软件',
      purposes: purposesText(r)
    })
  }
  return out
}

function purposesText(r: RelationRow) {
  return relationPurposes(r)
    .map((p) => RELATION_LABEL[p] ?? p)
    .join(' / ')
}

const hitSoftware = computed(() =>
  key.value
    ? software.value.filter((s) => [s.name, s.category, s.official_url, s.note].join(' ').toLowerCase().includes(key.value))
    : []
)
const hitAccounts = computed(() =>
  key.value
    ? accounts.value.filter((a) =>
        [a.nickname, a.username, a.login_method, a.note, softwareById.value.get(a.software_id)?.name ?? '']
          .join(' ')
          .toLowerCase()
          .includes(key.value)
      )
    : []
)
const hitEmails = computed(() =>
  key.value ? emails.value.filter((e) => [e.address, e.provider, e.note].join(' ').toLowerCase().includes(key.value)) : []
)
const empty = computed(() => key.value && !hitSoftware.value.length && !hitAccounts.value.length && !hitEmails.value.length)
const total = computed(() => hitSoftware.value.length + hitAccounts.value.length + hitEmails.value.length)

onMounted(async () => {
  try {
    const [s, a, e, r] = await Promise.all([listSoftware(), listAllAccounts(), listAllEmails(), listAllRelations()])
    software.value = s
    // 搜索范围包含已归档资产（任务书 §9.4），列表里会明确标出
    accounts.value = a
    emails.value = e
    relations.value = r
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="aa-page">
    <div class="d-flex align-center mb-4">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()" aria-label="返回" />
      <div class="mx-auto text-center"><span class="text-body-2 font-weight-medium" style="color: var(--aa-text-2)">搜索</span></div>
      <div style="width: 36px" />
    </div>

    <h1 class="aa-sr-only">搜索</h1>
    <v-text-field
      v-model="q"
      placeholder="搜索软件、账号、邮箱、备注"
      prepend-inner-icon="mdi-magnify"
      clearable
      autofocus
      aria-label="搜索软件、账号、邮箱、备注"
      data-testid="search-input"
    />

    <v-card v-if="loading"><v-card-text class="text-center py-8"><v-progress-circular indeterminate size="26" /></v-card-text></v-card>

    <template v-else>
      <p v-if="key && total" class="aa-subtitle mb-3" data-testid="search-total">共 {{ total }} 条结果</p>

      <template v-if="hitSoftware.length">
        <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">软件 · {{ hitSoftware.length }}</p>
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
        <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">账号 · {{ hitAccounts.length }}</p>
        <v-card class="mb-4">
          <v-list>
            <v-list-item
              v-for="a in hitAccounts"
              :key="a.id"
              :data-testid="`search-account-${a.id}`"
              @click="router.push(`/accounts/${a.id}`)"
            >
              <template #prepend><v-avatar size="36" color="var(--aa-surface-2)"><v-icon icon="mdi-account-outline" size="16" style="color: var(--aa-text-2)" /></v-avatar></template>
              <v-list-item-title class="d-flex align-center" style="gap: 6px">
                {{ a.nickname }}
                <v-chip v-if="a.archived_at" size="x-small" class="aa-chip" :data-testid="`search-archived-${a.id}`">已归档</v-chip>
              </v-list-item-title>
              <v-list-item-subtitle>
                {{ softwareById.get(a.software_id)?.name ?? '未知软件' }}{{ a.username ? ' · ' + a.username : '' }}
              </v-list-item-subtitle>
              <div v-if="emailsOfAccount(a.id).length" class="aa-field-hint mt-1">
                邮箱：
                <span v-for="(l, i) in emailsOfAccount(a.id)" :key="l.address + i">
                  {{ l.address }}<template v-if="l.purposes">（{{ l.purposes }}）</template>{{ i < emailsOfAccount(a.id).length - 1 ? '，' : '' }}
                </span>
              </div>
            </v-list-item>
          </v-list>
        </v-card>
      </template>

      <template v-if="hitEmails.length">
        <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">邮箱 · {{ hitEmails.length }}</p>
        <v-card class="mb-4">
          <v-list>
            <v-list-item
              v-for="e in hitEmails"
              :key="e.id"
              :data-testid="`search-email-${e.id}`"
              @click="router.push(`/emails/${e.id}`)"
            >
              <template #prepend><v-avatar size="36" color="var(--aa-surface-2)"><v-icon icon="mdi-email-outline" size="16" style="color: var(--aa-text-2)" /></v-avatar></template>
              <v-list-item-title>{{ e.address }}</v-list-item-title>
              <v-list-item-subtitle>{{ e.provider || '未填服务商' }}</v-list-item-subtitle>
              <div v-if="accountsOfEmail(e.id).length" class="aa-field-hint mt-1">
                关联账号：
                <span v-for="(l, i) in accountsOfEmail(e.id)" :key="l.nickname + i">
                  {{ l.softwareName }} · {{ l.nickname }}<template v-if="l.purposes">（{{ l.purposes }}）</template>{{ i < accountsOfEmail(e.id).length - 1 ? '，' : '' }}
                </span>
              </div>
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
