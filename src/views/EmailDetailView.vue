<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  RELATION_LABEL,
  USAGE_LABEL,
  VERIFICATION_LABEL,
  applyEmailBatch,
  createAccount,
  createSoftware,
  EMAIL_ROLE_PRESETS,
  getEmail,
  getPrimaryEmailId,
  linkAccountEmail,
  listAccountsWithoutEmail,
  listAllAccounts,
  planEmailBatch,
  listEmailAccounts,
  listSoftware,
  normalizeRoles,
  relationPurposes,
  setPrimaryEmail,
  unlinkRelation,
  updateEmailRoles,
  type AccountRow,
  type BatchPlanItem,
  type BatchResultItem,
  type EmailAccountLink,
  type EmailRow,
  type RelationType,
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
const form = ref({ softwareId: '', accountId: '', nickname: '', loginMethod: '邮箱密码' })
const formError = ref('')
/** 'pick' 选已有软件 / 'new' 就地新建（软件库为空时也能继续） */
const bindMode = ref<'pick' | 'new'>('pick')
const newSoftware = ref({ name: '', category: '' })
const softwareLoading = ref(false)
const softwareError = ref('')

/** 选好软件后，列出该软件下尚未与该邮箱建立关系的账号 */
const availableAccounts = ref<AccountRow[]>([])
/** 该软件下已经和这个邮箱绑定的账号（用于拦截重复绑定） */
const alreadyLinked = ref<EmailAccountLink[]>([])
const accountsLoading = ref(false)
/** 'existing' 关联已有账号 / 'create' 新建账号 */
const accountMode = ref<'existing' | 'create'>('existing')
const PURPOSES = Object.keys(RELATION_LABEL) as RelationType[]
const purposeLabels = RELATION_LABEL
const selectedPurposes = ref<RelationType[]>(['login_email'])

function show(e: unknown) {
  snack.value = { show: true, text: friendlyError(e, '操作失败') }
}

const primaryId = ref<string | null>(null)

/* 批量关联 */
const batchOpen = ref(false)
const batchStep = ref<'pick' | 'preview' | 'done'>('pick')
const batchBusy = ref(false)
const batchError = ref('')
const batchPlan = ref<BatchPlanItem[]>([])
const batchSelected = ref<string[]>([])
const batchPurposes = ref<RelationType[]>(['login_email'])
const batchResults = ref<BatchResultItem[]>([])
const batchTotal = computed(() => batchSelected.value.length)
const rolesOpen = ref(false)
const roleDraft = ref<string[]>([])
const customRole = ref('')
const rolesBusy = ref(false)

const isPrimary = computed(() => Boolean(primaryId.value) && primaryId.value === id)
const rolePresets = EMAIL_ROLE_PRESETS

function openRoles() {
  roleDraft.value = [...(email.value?.roles ?? [])]
  customRole.value = ''
  rolesOpen.value = true
}

function toggleRole(r: string) {
  roleDraft.value = roleDraft.value.includes(r)
    ? roleDraft.value.filter((x) => x !== r)
    : [...roleDraft.value, r]
}

function addCustomRole() {
  const v = customRole.value.trim()
  if (!v) return
  roleDraft.value = normalizeRoles([...roleDraft.value, v])
  customRole.value = ''
}

async function saveRoles() {
  rolesBusy.value = true
  try {
    await updateEmailRoles(id, roleDraft.value)
    rolesOpen.value = false
    await load()
    snack.value = { show: true, text: '角色已保存' }
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '保存失败') }
  } finally {
    rolesBusy.value = false
  }
}

async function makePrimary() {
  try {
    await setPrimaryEmail(id)
    primaryId.value = id
    snack.value = { show: true, text: '已设为主邮箱' }
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '设置失败') }
  }
}

async function load() {
  loading.value = true
  try {
    // 两个查询互不依赖，并行能把等待砍一半（直连 Supabase 每次往返几百毫秒）
    const [mail, linkList, primary] = await Promise.all([
      getEmail(id),
      listEmailAccounts(id),
      getPrimaryEmailId().catch(() => null)
    ])
    email.value = mail
    links.value = linkList
    primaryId.value = primary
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

async function loadAvailableAccounts() {
  const softwareId = form.value.softwareId
  availableAccounts.value = []
  alreadyLinked.value = []
  if (!softwareId) return
  accountsLoading.value = true
  try {
    // 现查一次关系，避免用可能过期的缓存判断"是否已经关联过"
    const freshLinks = await listEmailAccounts(id)
    links.value = freshLinks
    alreadyLinked.value = freshLinks.filter((l) => l.software?.id === softwareId)
    availableAccounts.value = await listAccountsWithoutEmail(softwareId, id)
    // 有可复用账号就默认选"关联已有"，否则默认新建
    accountMode.value = availableAccounts.value.length ? 'existing' : 'create'
    if (availableAccounts.value.length) form.value.accountId = availableAccounts.value[0].id
  } catch (e) {
    formError.value = friendlyError(e, '账号列表加载失败')
  } finally {
    accountsLoading.value = false
  }
}

async function openBatch() {
  batchStep.value = 'pick'
  batchError.value = ''
  batchResults.value = []
  batchSelected.value = []
  batchPurposes.value = ['login_email']
  batchOpen.value = true
  batchBusy.value = true
  try {
    const accounts = await listAllAccounts()
    batchPlan.value = await planEmailBatch(id, accounts.map((a) => a.id), batchPurposes.value)
    batchSelected.value = batchPlan.value.filter((p) => p.status === 'new').map((p) => p.accountId)
  } catch (e) {
    batchError.value = friendlyError(e, '候选账号加载失败')
  } finally {
    batchBusy.value = false
  }
}

function toggleBatchAccount(accountId: string) {
  batchSelected.value = batchSelected.value.includes(accountId)
    ? batchSelected.value.filter((x) => x !== accountId)
    : [...batchSelected.value, accountId]
}

async function toPreview() {
  batchError.value = ''
  if (!batchSelected.value.length) {
    batchError.value = '先选至少一个账号'
    return
  }
  if (!batchPurposes.value.length) {
    batchError.value = '至少选一个用途'
    return
  }
  batchBusy.value = true
  try {
    batchPlan.value = await planEmailBatch(id, batchSelected.value, batchPurposes.value)
    batchStep.value = 'preview'
  } catch (e) {
    batchError.value = friendlyError(e, '预览失败')
  } finally {
    batchBusy.value = false
  }
}

async function runBatch() {
  batchBusy.value = true
  batchError.value = ''
  try {
    batchResults.value = await applyEmailBatch(id, batchPlan.value)
    batchStep.value = 'done'
    await load()
  } catch (e) {
    batchError.value = friendlyError(e, '执行失败')
  } finally {
    batchBusy.value = false
  }
}

async function retryFailedBatch() {
  const failed = batchResults.value.filter((r) => r.outcome === 'failed')
  if (!failed.length) return
  batchBusy.value = true
  try {
    const items = failed.map((r) => {
      const plan = batchPlan.value.find((p) => p.accountId === r.accountId)
      return {
        accountId: r.accountId,
        nickname: r.nickname,
        purposes: plan?.purposes ?? batchPurposes.value,
        status: plan?.status ?? ('new' as const)
      }
    })
    const retried = await applyEmailBatch(id, items)
    // 用重试结果替换对应项，未重试的保留
    const map = new Map(retried.map((r) => [r.accountId, r]))
    batchResults.value = batchResults.value.map((r) => map.get(r.accountId) ?? r)
    await load()
  } catch (e) {
    batchError.value = friendlyError(e, '重试失败')
  } finally {
    batchBusy.value = false
  }
}

async function openBind() {
  form.value = { softwareId: '', accountId: '', nickname: '', loginMethod: '邮箱密码' }
  newSoftware.value = { name: '', category: '' }
  availableAccounts.value = []
  alreadyLinked.value = []
  selectedPurposes.value = ['login_email']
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
  // 同一个软件下已经关联过：直接拦下，避免又建一个重复账号
  if (alreadyLinked.value.length) {
    formError.value = `这个邮箱已经关联过该软件下的账号「${alreadyLinked.value[0].account.nickname}」，无需重复关联`
    return
  }
  if (!creating && accountMode.value === 'existing' && !form.value.accountId) {
    formError.value = '先选一个账号，或切到「新建账号」'
    return
  }
  if (!selectedPurposes.value.length) {
    formError.value = '至少选一个用途'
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
      accountMode.value = 'create'
    }

    let accountId = form.value.accountId
    if (accountMode.value === 'create') {
      // 新建账号：名称留空时用「软件名 账号」
      const nickname =
        form.value.nickname.trim() ||
        `${softwareList.value.find((s) => s.id === targetId)?.name ?? '新'} 账号`
      const acc = await createAccount(targetId, {
        nickname,
        login_method: form.value.loginMethod || '邮箱密码',
        register_status: 'created',
        usage_status: 'active'
      })
      accountId = acc.id
    }

    await linkAccountEmail(accountId, id, selectedPurposes.value)
    await load()
    dialog.value = false
    snack.value = { show: true, text: accountMode.value === 'existing' ? '已关联（未新建账号）' : '已新建账号并关联' }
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
          <div class="d-flex align-center flex-wrap mb-1" style="gap: 6px">
            <p class="aa-subtitle mb-0 me-2">绑定在 {{ boundSoftwareCount }} 个软件上 · 共 {{ links.length }} 个账号</p>
            <v-chip v-if="isPrimary" size="x-small" color="primary" data-testid="email-primary-badge">主邮箱</v-chip>
            <v-btn
              v-else
              size="x-small"
              variant="text"
              color="primary"
              data-testid="email-make-primary"
              @click="makePrimary"
            >
              设为主邮箱
            </v-btn>
          </div>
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
      <v-btn
        block
        variant="text"
        prepend-icon="mdi-format-list-checks"
        class="mt-2"
        data-testid="email-batch-open"
        @click="openBatch"
      >
        批量关联账号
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
        <v-divider class="my-3" />
        <div class="d-flex align-center flex-wrap" style="gap: 8px">
          <span class="aa-subtitle me-1">邮箱角色</span>
          <v-chip
            v-for="r in email?.roles ?? []"
            :key="r"
            size="small"
            class="aa-chip"
            data-testid="email-role-chip"
          >
            {{ r }}
          </v-chip>
          <span v-if="!(email?.roles ?? []).length" class="aa-field-hint">还没有角色</span>
          <v-spacer />
          <v-btn size="small" variant="text" color="primary" data-testid="email-roles-edit" @click="openRoles">
            编辑角色
          </v-btn>
        </div>
        <p class="aa-field-hint mt-1">角色描述邮箱本身（个人/工作/注册专用…）；关联用途描述它在某个账号里的作用，两者分开。</p>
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
      v-model="batchOpen"
      :title="batchStep === 'pick' ? '批量关联账号' : batchStep === 'preview' ? '确认要执行的操作' : '执行结果'"
      :subtitle="batchStep === 'pick' ? '从已有账号里多选，一次建立多条关系；预览确认后才执行。' : '部分失败不影响其他项，失败项可以单独重试。'"
      :submit-text="batchStep === 'pick' ? '预览' : batchStep === 'preview' ? '确认执行' : '完成'"
      submit-test-id="batch-submit"
      :busy="batchBusy"
      @submit="batchStep === 'pick' ? toPreview() : batchStep === 'preview' ? runBatch() : (batchOpen = false)"
    >
      <template v-if="batchStep === 'pick'">
        <div class="aa-section-label">1. 用途（对本次选中的账号统一生效）</div>
        <div class="aa-purpose-row mb-3">
          <button
            v-for="p in PURPOSES"
            :key="p"
            type="button"
            :data-testid="`batch-purpose-${p}`"
            :class="['aa-purpose', { active: batchPurposes.includes(p) }]"
            @click="
              batchPurposes.includes(p)
                ? (batchPurposes = batchPurposes.filter((x) => x !== p))
                : batchPurposes.push(p)
            "
          >
            {{ purposeLabels[p] }}
          </button>
        </div>

        <div class="aa-section-label">2. 选择账号（已关联的会显示为「已存在」）</div>
        <p v-if="batchBusy" class="aa-field-hint">加载中…</p>
        <p v-else-if="!batchPlan.length" class="aa-field-hint">还没有可选的账号，请先在软件里创建账号。</p>
        <div v-else class="aa-batch-list">
          <button
            v-for="item in batchPlan"
            :key="item.accountId"
            type="button"
            :class="['aa-batch-row', { disabled: item.status !== 'new', selected: batchSelected.includes(item.accountId) }]"
            :data-testid="`batch-option-${item.accountId}`"
            :disabled="item.status !== 'new'"
            @click="toggleBatchAccount(item.accountId)"
          >
            <v-icon
              :icon="batchSelected.includes(item.accountId) ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'"
              size="20"
            />
            <span class="flex-grow-1 text-start">
              <span class="text-body-2">{{ item.nickname }}</span>
              <span class="aa-field-hint ms-2">{{ item.softwareName }}{{ item.username ? ' · ' + item.username : '' }}</span>
            </span>
            <v-chip v-if="item.status === 'exists'" size="x-small" class="aa-chip">已存在</v-chip>
            <v-chip v-else-if="item.status === 'invalid'" size="x-small" class="aa-chip-warn">不可用</v-chip>
          </button>
        </div>
        <p class="aa-field-hint mt-2">已选 {{ batchTotal }} 个</p>
      </template>

      <template v-else-if="batchStep === 'preview'">
        <div class="aa-batch-summary mb-3">
          <span class="aa-chip-ok">新增 {{ batchPlan.filter((p) => p.status === 'new').length }}</span>
          <span class="aa-chip">已存在 {{ batchPlan.filter((p) => p.status === 'exists').length }}</span>
          <span class="aa-chip-warn">不可执行 {{ batchPlan.filter((p) => p.status === 'invalid').length }}</span>
        </div>
        <div class="aa-batch-list">
          <div v-for="item in batchPlan" :key="item.accountId" class="aa-batch-row" :data-testid="`batch-preview-${item.accountId}`">
            <span class="flex-grow-1">
              <span class="text-body-2">{{ item.nickname }}</span>
              <span class="aa-field-hint ms-2">{{ item.softwareName }}</span>
            </span>
            <span class="aa-field-hint">{{ item.status === 'new' ? '将新建' : item.status === 'exists' ? '已存在' : '不可执行' }}</span>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="aa-batch-summary mb-3">
          <span class="aa-chip-ok">成功 {{ batchResults.filter((r) => r.outcome === 'created' || r.outcome === 'merged').length }}</span>
          <span class="aa-chip-warn">失败 {{ batchResults.filter((r) => r.outcome === 'failed').length }}</span>
          <span class="aa-chip">跳过 {{ batchResults.filter((r) => r.outcome === 'skipped').length }}</span>
        </div>
        <div class="aa-batch-list">
          <div v-for="r in batchResults" :key="r.accountId" class="aa-batch-row" :data-testid="`batch-result-${r.accountId}`">
            <span class="flex-grow-1">
              <span class="text-body-2">{{ r.nickname }}</span>
              <span v-if="r.error" class="aa-field-hint ms-2">{{ r.error }}</span>
            </span>
            <span class="aa-field-hint">
              {{ r.outcome === 'created' ? '已新增' : r.outcome === 'merged' ? '已合并用途' : r.outcome === 'skipped' ? '已跳过' : '失败' }}
            </span>
          </div>
        </div>
        <v-btn
          v-if="batchResults.some((r) => r.outcome === 'failed')"
          variant="tonal"
          class="mt-3"
          data-testid="batch-retry"
          :loading="batchBusy"
          @click="retryFailedBatch"
        >
          重试失败项
        </v-btn>
      </template>

      <v-alert v-if="batchError" type="error" variant="tonal" density="compact" class="mt-3">{{ batchError }}</v-alert>
    </AaSheet>

    <AaSheet
      v-model="rolesOpen"
      title="邮箱角色"
      subtitle="一个邮箱可以同时是「个人」和「商务」。角色不影响任何账号的登录邮箱。"
      submit-text="保存角色"
      submit-test-id="email-roles-save"
      :busy="rolesBusy"
      @submit="saveRoles"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">预设角色（可多选）</div>
          <div class="aa-purpose-row">
            <button
              v-for="r in rolePresets"
              :key="r"
              type="button"
              :data-testid="`email-role-${r}`"
              :class="['aa-purpose', { active: roleDraft.includes(r) }]"
              @click="toggleRole(r)"
            >
              {{ r }}
            </button>
          </div>
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">自定义角色</div>
          <div class="d-flex" style="gap: 8px">
            <v-text-field
              v-model="customRole"
              label="例如：游戏专用 / 域名注册"
              hide-details="auto"
              class="flex-grow-1"
              data-testid="email-role-custom"
              @keyup.enter="addCustomRole"
            />
            <v-btn variant="tonal" data-testid="email-role-add" @click="addCustomRole">添加</v-btn>
          </div>
          <div class="aa-purpose-row mt-3">
            <button
              v-for="r in roleDraft.filter((x) => !rolePresets.includes(x))"
              :key="r"
              type="button"
              class="aa-purpose active"
              @click="toggleRole(r)"
            >
              {{ r }} ✕
            </button>
          </div>
        </div>
      </div>
    </AaSheet>

    <AaSheet
      v-model="dialog"
      title="把这个邮箱关联到软件账号"
      subtitle="优先关联已有账号；只有确实没有时才新建。一条关系可以同时有多个用途。"
      submit-text="确认关联"
      submit-test-id="email-bind-save"
      :busy="busy"
      @submit="submitBind"
    >
      <v-alert v-if="softwareError" type="warning" variant="tonal" density="compact" class="mb-3">
        {{ softwareError }}
        <a href="javascript:void 0" class="text-decoration-underline ms-1" @click="loadSoftware">重试</a>
      </v-alert>

      <div class="aa-seg mb-3">
        <button type="button" :class="['aa-seg-btn', { active: bindMode === 'pick' }]" @click="bindMode = 'pick'">
          已有软件
        </button>
        <button type="button" :class="['aa-seg-btn', { active: bindMode === 'new' }]" @click="bindMode = 'new'">
          新建软件
        </button>
      </div>

      <div class="aa-form-grid">
        <template v-if="bindMode === 'pick'">
          <div class="aa-span-2">
            <div class="aa-section-label">1. 软件 <span class="aa-req">*</span></div>
            <v-select
              v-model="form.softwareId"
              :label="softwareLoading ? '正在加载软件…' : '选择软件'"
              :items="softwareList.map((s) => ({ title: `${s.name} · ${s.category || '未分类'}`, value: s.id }))"
              :no-data-text="softwareLoading ? '正在加载…' : '还没有软件，切到「新建软件」'"
              :loading="softwareLoading"
              hide-details="auto"
              data-testid="email-bind-software"
              @update:model-value="loadAvailableAccounts"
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

        <div class="aa-span-2">
          <v-alert v-if="alreadyLinked.length" type="info" variant="tonal" density="compact" class="mb-2" data-testid="email-bind-already">
            这个邮箱已经和该软件下的「{{ alreadyLinked[0].account.nickname }}」关联，无需重复关联。
          </v-alert>
          <div class="aa-section-label">2. 账号 <span class="aa-req">*</span></div>
          <template v-if="availableAccounts.length">
            <v-select
              v-model="form.accountId"
              label="选择该软件下已有的账号"
              :items="availableAccounts.map((a) => ({ title: `${a.nickname}${a.username ? ' · ' + a.username : ''}`, value: a.id }))"
              hide-details="auto"
              data-testid="email-bind-account"
              @update:model-value="accountMode = 'existing'"
            />
            <p class="aa-field-hint">
              关联已有账号不会新建账号。要新增一个账号，点下面的「新建账号」。
            </p>
          </template>
          <p v-else-if="accountsLoading" class="aa-field-hint">账号加载中…</p>
          <p v-else class="aa-field-hint">该软件下还没有可关联的账号，将为你新建一个。</p>

          <div class="d-flex mt-2" style="gap: 8px">
            <v-btn
              size="small"
              :variant="accountMode === 'existing' && availableAccounts.length ? 'tonal' : 'text'"
              :disabled="!availableAccounts.length"
              @click="accountMode = 'existing'"
            >
              关联已有
            </v-btn>
            <v-btn size="small" :variant="accountMode === 'create' ? 'tonal' : 'text'" data-testid="email-bind-mode-create" @click="accountMode = 'create'">
              新建账号
            </v-btn>
          </div>
        </div>

        <template v-if="accountMode === 'create'">
          <div>
            <div class="aa-section-label">3. 账号名称</div>
            <v-text-field v-model="form.nickname" label="留空则用「软件名 账号」" hide-details="auto" data-testid="email-bind-nickname" />
          </div>
          <div>
            <div class="aa-section-label">登录方式</div>
            <v-text-field v-model="form.loginMethod" label="登录方式" hide-details="auto" data-testid="email-bind-method" />
          </div>
        </template>

        <div class="aa-span-2">
          <div class="aa-section-label">4. 用途（可多选） <span class="aa-req">*</span></div>
          <div class="aa-purpose-row">
            <button
              v-for="p in PURPOSES"
              :key="p"
              type="button"
              :data-testid="`email-purpose-${p}`"
              :class="['aa-purpose', { active: selectedPurposes.includes(p) }]"
              @click="
                selectedPurposes.includes(p)
                  ? (selectedPurposes = selectedPurposes.filter((x) => x !== p))
                  : selectedPurposes.push(p)
              "
            >
              {{ purposeLabels[p] }}
            </button>
          </div>
          <p class="aa-field-hint">用途描述"这个邮箱在该账号里扮演什么角色"，可以同时是登录和恢复。</p>
        </div>
      </div>
      <v-alert v-if="formError" type="error" variant="tonal" density="compact" class="mt-3">{{ formError }}</v-alert>
    </AaSheet>

    <v-snackbar v-model="snack.show" :color="snack.text.startsWith('这个软件下已有账号') || snack.text === '已绑定' ? 'success' : 'error'" timeout="3500">
      {{ snack.text }}
    </v-snackbar>
  </div>
</template>
