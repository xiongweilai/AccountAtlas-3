<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import RelationGraph from '../components/RelationGraph.vue'
import {
  RELATION_LABEL,
  listAllAccounts,
  listAllRelations,
  listEmails,
  listSoftware,
  unlinkRelation,
  type AccountRow,
  type EmailRow,
  type RelationRow,
  type SoftwareRow
} from '../lib/api'

const router = useRouter()
const loading = ref(true)
const view = ref<'list' | 'graph'>('list')
const relations = ref<RelationRow[]>([])
const accounts = ref<AccountRow[]>([])
const emails = ref<EmailRow[]>([])
const software = ref<SoftwareRow[]>([])
const removing = ref('')
const snack = ref({ show: false, text: '' })

const emailById = computed(() => new Map(emails.value.map((e) => [e.id, e])))
const accountById = computed(() => new Map(accounts.value.map((a) => [a.id, a])))
const softwareNameById = computed(() => new Map(software.value.map((s) => [s.id, s.name])))

interface Link {
  rel: RelationRow
  email: EmailRow | undefined
}

interface Group {
  account: AccountRow
  softwareName: string
  links: Link[]
}

/**
 * 按账号分组。只把 "account → email" 且有对应账号的关系归组，
 * 其余（数据里可能存在 account→phone 之类）单独列出，避免静默丢失。
 */
const grouped = computed(() => {
  const byAccount = new Map<string, RelationRow[]>()
  const others: RelationRow[] = []

  for (const r of relations.value) {
    if (r.source_type === 'account' && r.target_type === 'email') {
      // 账号已被删除的关系直接跳过：留着会被误当成"其他关系"显示出来
      if (!accountById.value.has(r.source_id)) continue
      const list = byAccount.get(r.source_id) ?? []
      list.push(r)
      byAccount.set(r.source_id, list)
    } else {
      others.push(r)
    }
  }

  const groups: Group[] = []
  for (const [accountId, rels] of byAccount) {
    const account = accountById.value.get(accountId)
    if (!account) continue
    groups.push({
      account,
      softwareName: softwareNameById.value.get(account.software_id) ?? '未知软件',
      links: rels
        .map((rel) => ({ rel, email: emailById.value.get(rel.target_id) }))
        .sort((a, b) => a.rel.created_at - b.rel.created_at)
    })
  }

  groups.sort((a, b) => b.links.length - a.links.length || a.account.nickname.localeCompare(b.account.nickname))
  return { groups, others }
})

const unlinked = computed(() => {
  const linked = new Set(grouped.value.groups.map((g) => g.account.id))
  return accounts.value.filter((a) => !linked.has(a.id))
})

const totals = computed(() => {
  // 只统计真正展示出来的：残条不该让顶部数字和页面内容对不上
  const shown = grouped.value.groups.reduce((n, g) => n + g.links.length, 0) + grouped.value.others.length
  return {
    relations: shown,
    accounts: grouped.value.groups.length,
    emails: new Set(grouped.value.groups.flatMap((g) => g.links.map((l) => l.rel.target_id))).size
  }
})

function labelOf(type: string): string {
  return RELATION_LABEL[type as keyof typeof RELATION_LABEL] ?? type
}

function openAccount(id: string) {
  router.push(`/accounts/${id}`)
}

async function load() {
  loading.value = true
  try {
    const [rels, accs, mails, sw] = await Promise.all([
      listAllRelations(),
      listAllAccounts(),
      listEmails(),
      listSoftware()
    ])
    relations.value = rels
    accounts.value = accs
    emails.value = mails
    software.value = sw
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '加载失败') }
  } finally {
    loading.value = false
  }
}

async function remove(rel: RelationRow, address: string) {
  if (!window.confirm(`解除与 ${address || '该邮箱'} 的「${labelOf(rel.relation_type)}」关系？`)) return
  removing.value = rel.id
  try {
    await unlinkRelation(rel.id)
    relations.value = relations.value.filter((r) => r.id !== rel.id)
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '解除失败') }
  } finally {
    removing.value = ''
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <header class="d-flex align-center mb-5">
      <div class="flex-grow-1">
        <h1 class="text-h5 font-weight-bold mb-1">关联中心</h1>
        <p class="aa-subtitle mb-0">
          {{ totals.relations }} 条关系 · {{ totals.accounts }} 个账号 · {{ totals.emails }} 个邮箱
        </p>
      </div>
      <v-btn-toggle v-model="view" density="compact" variant="outlined" divided mandatory class="mr-1">
        <v-btn value="list" size="small" icon="mdi-format-list-bulleted" aria-label="列表视图" />
        <v-btn value="graph" size="small" icon="mdi-graph-outline" aria-label="关系图视图" />
      </v-btn-toggle>
      <v-btn icon="mdi-refresh" variant="text" size="small" :loading="loading" @click="load"  aria-label="刷新" />
    </header>

    <v-card v-if="loading">
      <v-card-text class="d-flex justify-center py-10"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <template v-else-if="relations.length">
      <v-card v-if="view === 'graph'" class="mb-3">
        <v-card-text class="pt-4">
          <RelationGraph
            :accounts="accounts"
            :emails="emails"
            :relations="relations"
            :software-name-by-id="softwareNameById"
            @open-account="openAccount"
          />
        </v-card-text>
      </v-card>

      <template v-if="view === 'list'">
        <v-card v-for="g in grouped.groups" :key="g.account.id" class="mb-3">
          <v-card-text class="pb-2">
            <div class="d-flex align-center">
              <div class="aa-icon-tile mr-3">
                <v-icon icon="mdi-account-outline" size="20" />
              </div>
              <div class="flex-grow-1" style="min-width: 0">
                <router-link
                  :to="`/accounts/${g.account.id}`"
                  class="d-block text-body-1 font-weight-bold text-decoration-none"
                  style="color: inherit"
                >
                  {{ g.account.nickname || '未命名账号' }}
                </router-link>
                <div class="aa-subtitle text-truncate">{{ g.softwareName }} · {{ g.account.username || '未填用户标识' }}</div>
              </div>
              <v-chip size="small" class="aa-chip">{{ g.links.length }} 个邮箱</v-chip>
            </div>

            <v-divider class="my-3" />

            <div
              v-for="(l, i) in g.links"
              :key="l.rel.id"
              class="d-flex align-center py-2"
              :style="i < g.links.length - 1 ? 'border-bottom: 1px solid var(--aa-border)' : ''"
            >
              <v-icon icon="mdi-email-outline" size="16" class="mr-2" style="color: var(--aa-text-3)" />
              <div class="flex-grow-1" style="min-width: 0">
                <div class="text-body-2 text-truncate">{{ l.email?.address || '（邮箱已删除）' }}</div>
              </div>
              <v-chip size="x-small" class="aa-chip mr-1">{{ labelOf(l.rel.relation_type) }}</v-chip>
              <v-btn
                icon="mdi-link-variant-off"
                size="x-small"
                variant="text"
                class="aa-icon-muted"
                :loading="removing === l.rel.id"
                @click="remove(l.rel, l.email?.address ?? '')"
              />
            </div>
          </v-card-text>
        </v-card>

        <v-card v-if="grouped.others.length" class="mb-3">
          <v-card-text>
            <div class="aa-section-label mb-2">其他关系（非 账号→邮箱）</div>
            <div v-for="r in grouped.others" :key="r.id" class="aa-kv">
              <span class="aa-kv-label">{{ r.source_type }} → {{ r.target_type }}</span>
              <span class="aa-kv-value">{{ labelOf(r.relation_type) }}</span>
            </div>
          </v-card-text>
        </v-card>

        <v-card v-if="unlinked.length">
          <v-card-text>
            <div class="aa-section-label mb-2">尚未关联邮箱的账号（{{ unlinked.length }}）</div>
            <div class="d-flex flex-wrap ga-2">
              <v-chip
                v-for="a in unlinked"
                :key="a.id"
                size="small"
                class="aa-chip"
                @click="openAccount(a.id)"
              >
                {{ a.nickname || '未命名账号' }}
              </v-chip>
            </div>
          </v-card-text>
        </v-card>
      </template>
    </template>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-link-variant" size="24" /></div>
        <div class="aa-empty-title">{{ accounts.length ? '还没有建立关联' : '还没有账号可关联' }}</div>
        <div class="aa-empty-desc">
          {{
            accounts.length
              ? '进账号详情，把登录邮箱、绑定邮箱、恢复邮箱分别挂上去。三条关系相互独立。'
              : '先建软件与账号，再回到这里把账号和邮箱连起来。'
          }}
        </div>
        <v-btn
          color="primary"
          variant="tonal"
          class="mt-4"
          :prepend-icon="accounts.length ? 'mdi-account-outline' : 'mdi-plus'"
          @click="$router.push(accounts.length ? `/accounts/${accounts[0].id}` : '/software')"
        >
          {{ accounts.length ? '去第一个账号' : '添加软件' }}
        </v-btn>
      </div>
    </v-card>

    <v-snackbar v-model="snack.show" color="error" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
