<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  USAGE_LABEL,
  VERIFICATION_LABEL,
  bindEmailToSoftware,
  createSoftware,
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
/** 'pick' 选已有软件 / 'new' 就地新建（软件库为空时也能继续） */
const bindMode = ref<'pick' | 'new'>('pick')
const newSoftware = ref({ name: '', category: '' })
const softwareLoading = ref(false)
const softwareError = ref('')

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

async function loadSoftware() {
  softwareLoading.value = true
  softwareError.value = ''
  try {
    softwareList.value = await listSoftware()
  } catch (e) {
    softwareError.value = friendlyError(e, '软件列表加载失败')
  } finally {
    softwareLoading.value = false
  }
}

async function openBind() {
  form.value = { softwareId: '', nickname: '', loginMethod: '邮箱密码' }
  newSoftware.value = { name: '', category: '' }
  formError.value = ''
  // 立即打开抽屉（响应优先），再根据软件列表决定模式：
  // 之前把"打开"放在 await 之后，网络一慢抽屉就迟迟不出现。
  bindMode.value = 'pick'
  dialog.value = true
  if (!softwareList.value.length) {
    await loadSoftware()
    // 偶发失败重试一次：网络抖动不该把用户直接踢进"新建"模式
    if (!softwareList.value.length && !softwareError.value) await loadSoftware()
  }
  // 只有"确认加载完、确实一条都没有、也没有报错"才切到新建；
  // 加载失败时留在选择模式并显示错误与重试，避免误判成"没有软件"
  if (!softwareList.value.length && !softwareLoading.value && !softwareError.value) bindMode.value = 'new'
}

async function submitBind() {
  formError.value = ''
  const creating = bindMode.value === 'new'
  if (creating && !newSoftware.value.name.trim()) {
    formError.value = '先填软件名称'
    return
  }
  if (!creating && !form.value.softwareId) {
    formError.value = '先选一个软件，或切到「新建软件」'
    return
  }
  busy.value = true
  try {
    let targetId = form.value.softwareId
    if (creating) {
      const created = await createSoftware({
        name: newSoftware.value.name.trim(),
        category: newSoftware.value.category.trim()
      })
      targetId = created.id
      await loadSoftware()
    }
    await bindEmailToSoftware(id, targetId, {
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

onMounted(async () => {
  await load()
  await loadSoftware()
})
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
      subtitle="选定软件后会新建一个账号并自动绑定；也可以在这里直接新建软件。"
      submit-text="确认绑定"
      submit-test-id="email-bind-save"
      :busy="busy"
      @submit="submitBind"
    >
      <v-alert v-if="softwareError" type="warning" variant="tonal" density="compact" class="mb-3">
        {{ softwareError }}
        <a href="javascript:void 0" class="text-decoration-underline ms-1" @click="loadSoftware">重试</a>
      </v-alert>

      <!-- 两种来源：选已有 / 就地新建，避免"软件库为空就卡死" -->
      <div class="aa-seg mb-3">
        <button type="button" :class="['aa-seg-btn', { active: bindMode === 'pick' }]" @click="bindMode = 'pick'">
          选择已有软件
        </button>
        <button type="button" :class="['aa-seg-btn', { active: bindMode === 'new' }]" @click="bindMode = 'new'">
          新建软件
        </button>
      </div>

      <div class="aa-form-grid">
        <template v-if="bindMode === 'pick'">
          <div class="aa-span-2">
            <div class="aa-section-label">1. 绑定到哪个软件 <span class="aa-req">*</span></div>
            <v-select
              v-model="form.softwareId"
              :label="softwareLoading ? '正在加载软件…' : '选择软件'"
              :items="softwareList.map((s) => ({ title: `${s.name} · ${s.category || '未分类'}`, value: s.id }))"
              :no-data-text="softwareLoading ? '正在加载…' : '还没有软件，切到「新建软件」'"
              :loading="softwareLoading"
              hide-details="auto"
              data-testid="email-bind-software"
            />

          </div>
        </template>
        <template v-else>
          <div class="aa-span-2">
            <div class="aa-section-label">1. 新软件名称 <span class="aa-req">*</span></div>
            <v-text-field v-model="newSoftware.name" label="例如：GitHub / Steam" hide-details="auto" data-testid="email-bind-new-name" />
          </div>
          <div class="aa-span-2">
            <div class="aa-section-label">分类（可留空）</div>
            <v-text-field v-model="newSoftware.category" label="开发工具 / 游戏平台 / 社交" hide-details="auto" data-testid="email-bind-new-category" />
          </div>
        </template>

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
