<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  USAGE_LABEL,
  VERIFICATION_LABEL,
  bindEmailToSoftware,
  getEmail,
  listEmailAccounts,
  listSoftware,
  unlinkRelation,
  type EmailAccountLink,
  type EmailRow,
  type SoftwareRow
} from '../lib/api'

const route = useRoute()
const router = useRouter()
const id = String(route.params.id)

const email = ref<EmailRow | null>(null)
const links = ref<EmailAccountLink[]>([])
const softwareList = ref<SoftwareRow[]>([])
const loading = ref(true)
const snack = ref({ show: false, text: '' })

/** 同一个软件可能挂了多个账号，按软件分组展示更贴近"这个邮箱用在哪" 的直觉 */
const grouped = computed(() => {
  const groups = new Map<string, { software: SoftwareRow | null; items: EmailAccountLink[] }>()
  for (const link of links.value) {
    const key = link.software?.id ?? `unknown-${link.account.software_id}`
    if (!groups.has(key)) groups.set(key, { software: link.software, items: [] })
    groups.get(key)!.items.push(link)
  }
  return [...groups.values()]
})

const boundSoftwareCount = computed(() => grouped.value.length)

const dialog = ref(false)
const busy = ref(false)
const form = ref({ softwareId: '', nickname: '', loginMethod: '邮箱密码' })
const formError = ref('')

function show(e: unknown) {
  snack.value = { show: true, text: friendlyError(e, '操作失败') }
}

async function load() {
  loading.value = true
  try {
    // 两个查询互不依赖，并行能把等待砍一半（直连 Supabase 每次往返几百毫秒）
    const [mail, linkList] = await Promise.all([getEmail(id), listEmailAccounts(id)])
    email.value = mail
    links.value = linkList
  } catch (e) {
    show(e)
  } finally {
    loading.value = false
  }
}

async function openBind() {
  form.value = { softwareId: '', nickname: '', loginMethod: '邮箱密码' }
  formError.value = ''
  dialog.value = true
  try {
    softwareList.value = await listSoftware()
  } catch (e) {
    formError.value = friendlyError(e, '软件列表加载失败')
  }
}

async function submitBind() {
  formError.value = ''
  if (!form.value.softwareId) {
    formError.value = '先选一个软件'
    return
  }
  busy.value = true
  try {
    await bindEmailToSoftware(id, form.value.softwareId, {
      nickname: form.value.nickname,
      loginMethod: form.value.loginMethod
    })
    // 先把列表刷新好再关弹窗：否则用户会看到"弹窗消失 → 白屏转圈"的闪断
    await load()
    dialog.value = false
    snack.value = { show: true, text: '已绑定' }
  } catch (e) {
    formError.value = friendlyError(e, '绑定失败')
  } finally {
    busy.value = false
  }
}

async function unbind(link: EmailAccountLink) {
  if (!window.confirm(`解除「${link.account.nickname}」与这个邮箱的绑定？账号本身不会被删除。`)) return
  try {
    await unlinkRelation(link.relation.id)
    await load()
  } catch (e) {
    show(e)
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <header class="mb-5">
      <div class="d-flex align-center mb-3">
        <v-btn icon="mdi-chevron-left" variant="text" class="me-2" aria-label="返回" @click="router.back()" />
        <div class="flex-grow-1" style="min-width: 0">
          <h1 class="text-h6 font-weight-bold mb-1 text-truncate" data-testid="email-detail-address">
            {{ email?.address || '邮箱详情' }}
          </h1>
          <p class="aa-subtitle mb-0">绑定在 {{ boundSoftwareCount }} 个软件上 · 共 {{ links.length }} 个账号</p>
        </div>
      </div>
      <v-btn
        block
        color="primary"
        variant="tonal"
        prepend-icon="mdi-link-variant"
        data-testid="email-bind-open"
        @click="openBind"
      >
        绑定软件
      </v-btn>
    </header>

    <v-card v-if="loading">
      <v-card-text class="d-flex justify-center py-10"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <template v-else>
      <v-card class="pa-4 mb-4">
        <div class="d-flex flex-wrap align-center mb-2" style="gap: 8px">
          <v-chip v-if="email?.provider" size="small" class="aa-chip">{{ email.provider }}</v-chip>
          <v-chip v-for="p in email?.purpose ?? []" :key="p" size="small" class="aa-chip">{{ p }}</v-chip>
          <v-chip v-if="email" size="small" class="aa-chip">{{ VERIFICATION_LABEL[email.verification_status] }}</v-chip>
          <v-chip v-if="email" size="small" class="aa-chip">{{ USAGE_LABEL[email.usage_status] }}</v-chip>
        </div>
        <div v-if="email?.note" class="aa-subtitle">{{ email.note }}</div>
      </v-card>

      <div class="d-flex align-center mb-2">
        <h2 class="aa-h2">绑定的软件与账号</h2>
        <v-spacer />
        <span class="aa-subtitle">点账号可继续完善资料</span>
      </div>

      <v-card v-if="grouped.length" class="mb-4">
        <template v-for="(group, gi) in grouped" :key="gi">
          <div class="px-4 pt-4 pb-1 d-flex align-center">
            <v-icon icon="mdi-apps" size="18" class="me-2" style="color: var(--aa-text-2)" />
            <span class="text-body-2 font-weight-medium">{{ group.software?.name || '未知软件' }}</span>
            <v-spacer />
            <span class="aa-subtitle">{{ group.items.length }} 个账号</span>
          </div>
          <v-list density="compact">
            <v-list-item
              v-for="link in group.items"
              :key="link.relation.id"
              :data-testid="`email-account-${link.account.id}`"
              @click="router.push(`/accounts/${link.account.id}`)"
            >
              <v-list-item-title>{{ link.account.nickname }}</v-list-item-title>
              <v-list-item-subtitle>
                {{ link.account.username || '未填用户标识' }} · {{ link.account.login_method || '未填登录方式' }}
              </v-list-item-subtitle>
              <template #append>
                <v-btn
                  icon="mdi-link-variant-off"
                  size="small"
                  variant="text"
                  class="aa-icon-muted"
                  aria-label="解除绑定"
                  :data-testid="`email-unbind-${link.account.id}`"
                  @click.stop="unbind(link)"
                />
              </template>
            </v-list-item>
          </v-list>
          <v-divider v-if="gi < grouped.length - 1" />
        </template>
      </v-card>

      <v-card v-else>
        <div class="aa-empty">
          <div class="aa-empty-icon"><v-icon icon="mdi-link-variant" size="24" /></div>
          <div class="aa-empty-title">这个邮箱还没绑定任何软件</div>
          <div class="aa-empty-desc">绑定后能一眼看出它用在哪里，登录、找回、通知都能顺藤摸瓜。</div>
          <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" class="mt-4" data-testid="email-bind-empty" @click="openBind">
            绑定第一个软件
          </v-btn>
        </div>
      </v-card>
    </template>

    <AaSheet
      v-model="dialog"
      title="把这个邮箱绑定到软件"
      subtitle="会在所选软件下新建一个账号，并自动把这个邮箱绑定上去。"
      submit-text="确认绑定"
      submit-test-id="email-bind-save"
      :busy="busy"
      @submit="submitBind"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">1. 绑定到哪个软件 <span class="aa-req">*</span></div>
          <v-select
            v-model="form.softwareId"
            label="选择软件"
            :items="softwareList.map((s) => ({ title: `${s.name} · ${s.category || '未分类'}`, value: s.id }))"
            hide-details="auto"
            data-testid="email-bind-software"
          />
          <v-alert v-if="!softwareList.length" type="info" variant="tonal" density="compact" class="mt-2">
            还没有登记任何软件，先去
            <a href="#/software" class="text-decoration-underline">软件页</a>
            建一个。
          </v-alert>
        </div>
        <div>
          <div class="aa-section-label">2. 账号名称</div>
          <v-text-field v-model="form.nickname" label="留空则用「软件名 账号」" hide-details="auto" data-testid="email-bind-nickname" />
        </div>
        <div>
          <div class="aa-section-label">登录方式</div>
          <v-text-field v-model="form.loginMethod" label="登录方式" hide-details="auto" data-testid="email-bind-method" />
        </div>
      </div>
      <v-alert v-if="formError" type="error" variant="tonal" density="compact" class="mt-3">{{ formError }}</v-alert>
    </AaSheet>

    <v-snackbar v-model="snack.show" :color="snack.text === '已绑定' ? 'success' : 'error'" timeout="2500">
      {{ snack.text }}
    </v-snackbar>
  </div>
</template>
