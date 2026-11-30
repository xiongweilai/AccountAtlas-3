<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ACCOUNT_USAGE_LABEL,
  REGISTRATION_STATUS_LABEL,
  convertRegistrationTask,
  createRegistrationTask,
  listRegistrationTasks,
  updateRegistrationTask,
  type RegistrationStatus,
  type RegistrationTaskRow,
  REGISTER_LABEL,
  createAccount,
  deleteSoftware,
  archiveGroup,
  createGroup,
  deleteGroup,
  getSoftware,
  listGroups,
  getTemplate,
  listAccounts,
  listSoftwareEmails,
  renameGroup,
  reorderGroups,
  setAccountGroup,
  toLines,
  type AccountRow,
  type EmailRow,
  type RegisterStatus,
  type SoftwareRow,
  type SoftwareTemplateRow
} from '../lib/api'

const route = useRoute()
const router = useRouter()
const id = String(route.params.id)

const software = ref<SoftwareRow | null>(null)
const template = ref<SoftwareTemplateRow | null>(null)
const accounts = ref<AccountRow[]>([])
const groups = ref<{ id: string; name: string; sort_order: number; archived_at?: number | null }[]>([])
/* 注册任务 */
const tasks = ref<RegistrationTaskRow[]>([])
const taskOpen = ref(false)
const taskBusy = ref(false)
const taskError = ref('')
const taskForm = ref({ nickname: '', username: '', emailId: '', note: '' })
const convertOpen = ref(false)
const convertBusy = ref(false)
const convertError = ref('')
const convertTask = ref<RegistrationTaskRow | null>(null)
const convertForm = ref({ nickname: '', username: '', emailId: '', groupId: '' })

/** 是否显示已归档账号（默认隐藏，任务书 §9.3） */
const showArchived = ref(false)

const groupOpen = ref(false)
const groupBusy = ref(false)
const groupName = ref('')
const groupError = ref('')
const renaming = ref<{ id: string; name: string } | null>(null)

/** 按分组归类；未分组的归到 null 键 */
const groupedAccounts = computed(() => {
  const map = new Map<string | null, AccountRow[]>()
  for (const a of accounts.value) {
    const key = (a.group_id ?? null) as string | null
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(a)
  }
  // 空分组也要显示：否则刚建完分组会"看不见"，也没法管理
  const ordered: { key: string | null; name: string; items: AccountRow[] }[] = []
  for (const g of groups.value) {
    ordered.push({ key: g.id, name: g.name, items: map.get(g.id) ?? [] })
  }
  const ungrouped = map.get(null) ?? []
  if (ungrouped.length || ordered.length === 0) ordered.push({ key: null, name: '未分组', items: ungrouped })
  return ordered
})
const softwareEmails = ref<{ email: EmailRow; count: number }[]>([])
const loading = ref(true)
const dialog = ref(false)
const busy = ref(false)
const error = ref('')
const snack = ref({ show: false, text: '' })

const form = ref({
  nickname: '',
  username: '',
  login_method: '',
  register_status: 'not_planned' as RegisterStatus,
  usage_status: 'active' as 'active' | 'paused' | 'invalid' | 'archived',
  group_id: ''
})

const completed = computed(() => accounts.value.filter((a) => a.register_status === 'completed').length)
const incomplete = computed(() => accounts.value.length - completed.value)

async function toggleArchived() {
  showArchived.value = !showArchived.value
  await load()
}

async function openNewTask() {
  taskForm.value = { nickname: '', username: '', emailId: '', note: '' }
  taskError.value = ''
  taskOpen.value = true
}

async function submitTask() {
  taskError.value = ''
  taskBusy.value = true
  try {
    await createRegistrationTask(id, {
      nickname: taskForm.value.nickname,
      username: taskForm.value.username,
      emailId: taskForm.value.emailId || undefined,
      note: taskForm.value.note
    })
    taskOpen.value = false
    await load()
  } catch (e) {
    taskError.value = friendlyError(e, '创建失败')
  } finally {
    taskBusy.value = false
  }
}

async function setTaskStatus(task: RegistrationTaskRow, status: RegistrationStatus) {
  try {
    await updateRegistrationTask(task.id, { status })
    await load()
  } catch (e) {
    show(e)
  }
}

function openConvert(task: RegistrationTaskRow) {
  convertTask.value = task
  convertForm.value = {
    nickname: task.planned_nickname,
    username: task.planned_username,
    emailId: task.planned_email_id ?? '',
    groupId: ''
  }
  convertError.value = ''
  convertOpen.value = true
}

async function submitConvert() {
  if (!convertTask.value) return
  convertError.value = ''
  convertBusy.value = true
  try {
    await convertRegistrationTask(convertTask.value.id, {
      nickname: convertForm.value.nickname,
      username: convertForm.value.username,
      emailId: convertForm.value.emailId || undefined,
      groupId: convertForm.value.groupId || null
    })
    convertOpen.value = false
    await load()
    snack.value = { show: true, text: '已转换为正式账号' }
  } catch (e) {
    convertError.value = friendlyError(e, '转换失败，可重试')
  } finally {
    convertBusy.value = false
  }
}

async function submitGroup() {
  groupError.value = ''
  const name = groupName.value.trim()
  if (!name) {
    groupError.value = '分组名称不能为空'
    return
  }
  groupBusy.value = true
  try {
    if (renaming.value) await renameGroup(renaming.value.id, name)
    else await createGroup(id, name)
    groupOpen.value = false
    groupName.value = ''
    renaming.value = null
    await load()
  } catch (e) {
    groupError.value = friendlyError(e, '保存失败')
  } finally {
    groupBusy.value = false
  }
}

function openNewGroup() {
  renaming.value = null
  groupName.value = ''
  groupError.value = ''
  groupOpen.value = true
}

function openRenameGroup(g: { id: string; name: string }) {
  renaming.value = { id: g.id, name: g.name }
  groupName.value = g.name
  groupError.value = ''
  groupOpen.value = true
}

async function removeGroup(g: { id: string; name: string }) {
  if (!window.confirm(`删除分组「${g.name}」？组内账号不会被删除，会回到「未分组」。`)) return
  try {
    await deleteGroup(g.id)
    await load()
  } catch (e) {
    show(e)
  }
}

async function moveGroup(key: string | null, dir: -1 | 1) {
  if (!key) return
  const ids = groups.value.map((g) => g.id)
  const i = ids.indexOf(key)
  const j = i + dir
  if (i < 0 || j < 0 || j >= ids.length) return
  const next = [...ids]
  next[i] = ids[j]
  next[j] = ids[i]
  try {
    await reorderGroups(next)
    await load()
  } catch (e) {
    show(e)
  }
}

async function toggleArchiveGroup(g: { id: string; name: string; archived_at?: number | null }) {
  try {
    await archiveGroup(g.id, !g.archived_at)
    await load()
  } catch (e) {
    show(e)
  }
}

async function load() {
  loading.value = true
  try {
    software.value = await getSoftware(id)
    // 从模板创建时，把当时的注册引导一并带回来展示（模板被删也不影响主流程）
    template.value = software.value?.template_id ? await getTemplate(software.value.template_id) : null
    accounts.value = await listAccounts(id, { includeArchived: showArchived.value })
    groups.value = await listGroups(id).catch(() => [])
    softwareEmails.value = await listSoftwareEmails(id)
    tasks.value = await listRegistrationTasks(id).catch(() => [])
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
  form.value = { nickname: '', username: '', login_method: '', register_status: 'not_planned', usage_status: 'active', group_id: '' }
  error.value = ''
  dialog.value = true
}

async function submit() {
  error.value = ''
  if (!form.value.nickname.trim()) {
    error.value = '账号名称不能为空'
    return
  }
  busy.value = true
  try {
    const row = await createAccount(id, form.value)
    if (form.value.group_id) await setAccountGroup(row.id, form.value.group_id)
    dialog.value = false
    await load()
    router.push(`/accounts/${row.id}`)
  } catch (e) {
    error.value = friendlyError(e, '保存失败')
  } finally {
    busy.value = false
  }
}

async function removeSoftware() {
  if (!software.value) return
  if (!window.confirm(`删除软件「${software.value.name}」？下面的 ${accounts.value.length} 个账号不会一起删除。`)) return
  try {
    await deleteSoftware(id)
    router.replace('/software')
  } catch (e) {
    show(e)
  }
}

function openSite() {
  const url = software.value?.official_url || software.value?.signup_url
  if (url) window.open(url, '_blank', 'noopener')
}

/** 注册引导：打开官网并把状态置为“注册中”，Atlas 不代填也不验证 */
function openSignup() {
  const url = software.value?.signup_url
  if (!url) return
  window.open(url, '_blank', 'noopener')
  form.value.register_status = 'in_progress'
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <div class="d-flex align-center mb-3">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()"  aria-label="返回" />
      <span class="text-body-2 font-weight-medium mx-auto" style="color: var(--aa-text-2)">软件详情</span>
      <v-btn icon="mdi-delete-outline" variant="text" size="small" class="aa-icon-muted" @click="removeSoftware"  aria-label="删除" />
    </div>

    <v-card v-if="loading" class="pa-6 text-center"><v-progress-circular indeterminate size="26" /></v-card>

    <template v-else-if="software">
      <v-card class="pa-5 mb-4">
        <div class="d-flex">
          <v-avatar size="56" color="var(--aa-surface-2)" rounded="lg">
            <span class="text-h6 font-weight-bold" style="color: var(--aa-text-2)">{{ software.name.slice(0, 1).toUpperCase() }}</span>
          </v-avatar>
          <div class="ms-4 flex-grow-1" style="min-width: 0">
            <div class="aa-software-name">{{ software.name }}</div>
            <div class="aa-subtitle mt-1">{{ software.category || '未分类' }}</div>
            <div class="d-flex mt-2" style="gap: 6px">
              <v-chip size="small" class="aa-chip-ok">已登记</v-chip>
              <v-chip size="small" class="aa-chip">{{ accounts.length }} 个账号</v-chip>
            </div>
          </div>
        </div>

        <div class="d-flex mt-4" style="gap: 10px">
          <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-open-in-new" :disabled="!software.official_url" @click="openSite">
            打开官网
          </v-btn>
          <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-plus" data-testid="account-add" @click="openAdd">添加账号</v-btn>
        </div>
      </v-card>

      <v-card v-if="template" class="pa-4 mb-4" data-testid="template-guide-detail">
        <div class="d-flex align-center mb-2">
          <v-icon icon="mdi-clipboard-text-outline" size="20" class="me-2" style="color: var(--aa-text-2)" />
          <span class="text-body-1 font-weight-bold">注册引导</span>
          <v-spacer />
          <v-chip size="x-small" class="aa-chip">{{ template.name }}</v-chip>
        </div>
        <v-divider class="mb-3" />
        <div v-if="template.description" class="aa-subtitle mb-2">{{ template.description }}</div>
        <template v-if="toLines(template.prerequisites).length">
          <div class="aa-subtitle">需要先准备</div>
          <ul class="aa-guide-list mb-2">
            <li v-for="(p, i) in toLines(template.prerequisites)" :key="'p' + i">{{ p }}</li>
          </ul>
        </template>
        <template v-if="toLines(template.registration_steps).length">
          <div class="aa-subtitle">注册步骤</div>
          <ol class="aa-guide-list mb-2">
            <li v-for="(s, i) in toLines(template.registration_steps)" :key="'s' + i">{{ s }}</li>
          </ol>
        </template>
        <template v-if="toLines(template.security_guidance).length">
          <div class="aa-subtitle">安全建议</div>
          <ul class="aa-guide-list">
            <li v-for="(g, i) in toLines(template.security_guidance)" :key="'g' + i">{{ g }}</li>
          </ul>
        </template>
      </v-card>

      <div class="d-flex mb-4" style="gap: 10px">
        <v-card class="pa-4 flex-grow-1">
          <div class="aa-big-number">{{ accounts.length }}</div>
          <div class="aa-big-label">账号总数</div>
        </v-card>
        <v-card class="pa-4 flex-grow-1">
          <div class="aa-big-number">{{ completed }}</div>
          <div class="aa-big-label">已完成</div>
        </v-card>
        <v-card class="pa-4 flex-grow-1">
          <div class="aa-big-number">{{ incomplete }}</div>
          <div class="aa-big-label">待完善</div>
        </v-card>
      </div>

      <div class="d-flex align-center mb-2 mt-2">
        <h2 class="aa-h2">注册任务</h2>
        <v-spacer />
        <v-btn size="small" variant="text" color="primary" prepend-icon="mdi-clipboard-plus-outline" data-testid="task-new" @click="openNewTask">
          新建注册任务
        </v-btn>
      </div>
      <v-card class="mb-4">
        <v-list v-if="tasks.length" density="compact">
          <template v-for="(task, i) in tasks" :key="task.id">
            <v-list-item>
              <v-list-item-title data-testid="task-title">
                {{ task.planned_nickname || '未命名注册任务' }}
              </v-list-item-title>
              <v-list-item-subtitle>
                {{ REGISTRATION_STATUS_LABEL[task.status] }}
                <template v-if="task.planned_username"> · {{ task.planned_username }}</template>
                <template v-if="task.converted_at"> · 已于 {{ new Date(task.converted_at).toLocaleDateString('zh-CN') }} 转换</template>
              </v-list-item-subtitle>
              <template #append>
                <v-select
                  v-if="task.status !== 'converted'"
                  :model-value="task.status"
                  :items="[
                    { title: '未开始', value: 'not_started' },
                    { title: '准备中', value: 'preparing' },
                    { title: '注册中', value: 'registering' },
                    { title: '待验证', value: 'verifying' },
                    { title: '注册失败', value: 'failed' },
                    { title: '已取消', value: 'cancelled' },
                    { title: '待转换', value: 'ready_to_convert' }
                  ]"
                  density="compact"
                  variant="plain"
                  hide-details
                  class="me-2"
                  style="max-width: 130px"
                  :data-testid="`task-status-${task.id}`"
                  @update:model-value="setTaskStatus(task, $event)"
                />
                <v-btn
                  v-if="task.status !== 'converted'"
                  size="small"
                  variant="tonal"
                  color="primary"
                  :data-testid="`task-convert-${task.id}`"
                  @click="openConvert(task)"
                >
                  转换为正式账号
                </v-btn>
                <v-btn
                  v-else
                  size="small"
                  variant="text"
                  :data-testid="`task-open-account-${task.id}`"
                  @click="router.push(`/accounts/${task.converted_account_id}`)"
                >
                  查看账号
                </v-btn>
              </template>
            </v-list-item>
            <v-divider v-if="i < tasks.length - 1" class="ms-4" />
          </template>
        </v-list>
        <div v-else class="aa-empty py-6">
          <div class="aa-empty-icon"><v-icon icon="mdi-clipboard-outline" size="24" /></div>
          <div class="aa-empty-title">注册任务与正式账号是分开的</div>
          <div class="aa-empty-desc">准备注册时先建一条注册任务，确认注册成功后再转换为正式账号——过程记录会保留。</div>
        </div>
      </v-card>

      <div class="d-flex align-center mb-2">
        <h2 class="aa-h2">我的账号</h2>
        <v-spacer />
        <v-btn
          size="small"
          variant="text"
          :color="showArchived ? 'primary' : 'default'"
          :data-testid="'account-archived-toggle'"
          @click="toggleArchived"
        >
          {{ showArchived ? '隐藏已归档' : '显示已归档' }}
        </v-btn>
        <v-btn size="small" variant="text" color="primary" prepend-icon="mdi-folder-plus-outline" data-testid="group-new" @click="openNewGroup">
          新建分组
        </v-btn>
      </div>

      <template v-if="accounts.length">
        <v-card v-for="group in groupedAccounts" :key="group.key ?? 'ungrouped'" class="mb-4">
          <div class="d-flex align-center px-4 pt-3 pb-1">
            <v-icon :icon="group.key ? 'mdi-folder-outline' : 'mdi-folder-open-outline'" size="18" class="me-2" style="color: var(--aa-text-2)" />
            <span class="text-body-2 font-weight-medium" :data-testid="group.key ? `group-title-${group.key}` : 'group-title-ungrouped'">
              {{ group.name }}
            </span>
            <v-chip size="x-small" class="aa-chip ms-2">{{ group.items.length }}</v-chip>
            <v-spacer />
            <template v-if="group.key">
              <v-btn
                size="x-small"
                variant="text"
                :data-testid="`group-up-${group.key}`"
                :disabled="groups.findIndex((x) => x.id === group.key) === 0"
                @click="moveGroup(group.key, -1)"
              >
                上移
              </v-btn>
              <v-btn
                size="x-small"
                variant="text"
                :data-testid="`group-down-${group.key}`"
                :disabled="groups.findIndex((x) => x.id === group.key) === groups.length - 1"
                @click="moveGroup(group.key, 1)"
              >
                下移
              </v-btn>
              <v-btn size="x-small" variant="text" :data-testid="`group-rename-${group.key}`" @click="openRenameGroup({ id: group.key, name: group.name })">重命名</v-btn>
              <v-btn size="x-small" variant="text" color="error" :data-testid="`group-delete-${group.key}`" @click="removeGroup({ id: group.key, name: group.name })">删除</v-btn>
            </template>
          </div>
          <v-list density="compact">
          <template v-for="(a, i) in group.items" :key="a.id">
            <v-list-item @click="router.push(`/accounts/${a.id}`)">
              <template #prepend>
                <v-avatar size="40" color="var(--aa-surface-2)">
                  <v-icon icon="mdi-account-outline" size="18" style="color: var(--aa-text-2)" />
                </v-avatar>
              </template>
              <v-list-item-title class="d-flex align-center" style="gap: 6px">
                {{ a.nickname }}
                <v-chip v-if="a.archived_at" size="x-small" class="aa-chip" data-testid="account-archived-chip">已归档</v-chip>
              </v-list-item-title>
              <v-list-item-subtitle>{{ a.username || '未填写用户标识' }}</v-list-item-subtitle>
              <template #append>
                <v-chip
                  size="small"
                  :class="a.register_status === 'completed' ? 'aa-chip-ok' : 'aa-chip-warn'"
                >
                  {{ a.register_status === 'completed' ? ACCOUNT_USAGE_LABEL[a.usage_status] : '待完善' }}
                </v-chip>
                <v-icon icon="mdi-chevron-right" size="18" color="var(--aa-text-3)" class="ms-2" />
              </template>
            </v-list-item>
            <v-divider v-if="i < group.items.length - 1" class="ms-16" />
          </template>
          </v-list>
        </v-card>
      </template>

      <v-card v-else class="mb-4">
        <div class="aa-empty">
          <div class="aa-empty-icon"><v-icon icon="mdi-account-plus-outline" size="24" /></div>
          <div class="aa-empty-title">这个软件还没有账号</div>
          <div class="aa-empty-desc">一个软件可以拥有多个独立账号，登录身份与安全资料互不影响。</div>
          <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" class="mt-4" @click="openAdd">添加账号</v-btn>
        </div>
      </v-card>

      <v-card class="pa-4 mb-4">
        <div class="d-flex align-center mb-2">
          <v-icon icon="mdi-email-outline" size="20" class="me-2" style="color: var(--aa-text-2)" />
          <span class="text-body-1 font-weight-bold">关联邮箱</span>
          <v-spacer />
          <span class="aa-subtitle">{{ softwareEmails.length }} 个</span>
        </div>
        <v-divider class="mb-1" />
        <div v-if="softwareEmails.length">
          <div v-for="(e, i) in softwareEmails" :key="e.email.id" class="d-flex align-center py-3" :style="i < softwareEmails.length - 1 ? 'border-bottom: 1px solid var(--aa-border)' : ''">
            <v-avatar size="34" color="var(--aa-surface-2)" class="me-3">
              <v-icon icon="mdi-email-outline" size="16" style="color: var(--aa-text-2)" />
            </v-avatar>
            <div class="flex-grow-1" style="min-width: 0">
              <div class="text-body-2 font-weight-medium" style="word-break: break-all">{{ e.email.address }}</div>
              <div class="aa-subtitle">关联 {{ e.count }} 个账号</div>
            </div>
          </div>
        </div>
        <div v-else class="aa-subtitle py-3">还没有邮箱关联。到账号详情页建立登录 / 绑定 / 恢复关系。</div>
      </v-card>

      <v-card class="pa-4">
        <div class="d-flex align-center">
          <v-icon icon="mdi-clipboard-text-outline" size="20" class="me-2" style="color: var(--aa-text-2)" />
          <span class="text-body-1 font-weight-bold">注册与维护</span>
          <v-spacer />
          <v-icon icon="mdi-chevron-right" size="18" color="var(--aa-text-3)" />
        </div>
        <v-divider class="my-3" />
        <div class="aa-subtitle">注册状态、账号备注与最近维护时间会汇总在这里。</div>
      </v-card>
    </template>

    <AaSheet
      v-model="dialog"
      title="添加账号"
      :subtitle="`在「${software?.name ?? ''}」下新增一个账号记录`"
      submit-text="保存账号"
      submit-test-id="account-save"
      :busy="busy"
      @submit="submit"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">1. 账号名称 <span class="aa-req">*</span></div>
          <v-text-field v-model="form.nickname" label="账号名称" placeholder="例如：主账号 / 工作账号" hide-details="auto" data-testid="account-nickname" />
        </div>
        <div>
          <div class="aa-section-label">2. 用户标识</div>
          <v-text-field v-model="form.username" label="用户名 / 邮箱 / UID" hide-details="auto" data-testid="account-username" />
        </div>
        <div>
          <div class="aa-section-label">登录方式</div>
          <v-text-field v-model="form.login_method" label="邮箱密码 / Google" hide-details="auto" data-testid="account-login-method" />
        </div>
        <div>
          <div class="aa-section-label">3. 注册状态</div>
          <v-select
            v-model="form.register_status"
            :items="Object.entries(REGISTER_LABEL).map(([value, title]) => ({ value, title }))"
            hide-details="auto"
          />
        </div>
        <div>
          <div class="aa-section-label">使用状态</div>
          <v-select
            v-model="form.usage_status"
            :items="Object.entries(ACCOUNT_USAGE_LABEL).map(([value, title]) => ({ value, title }))"
            hide-details="auto"
          />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">4. 分组（可留空）</div>
          <v-select
            v-model="form.group_id"
            :items="[{ title: '未分组', value: '' }, ...groups.map((g) => ({ title: g.name, value: g.id }))]"
            label="归到哪个分组"
            hide-details="auto"
            data-testid="account-group"
          />
        </div>
        <div v-if="software?.signup_url" class="aa-span-2">
          <v-btn block variant="tonal" prepend-icon="mdi-open-in-new" @click="openSignup">
            还没注册？去官网注册（完成后回来选「已完成」）
          </v-btn>
        </div>
      </div>
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
    </AaSheet>

    <AaSheet
      v-model="groupOpen"
      :title="renaming ? '重命名分组' : '新建分组'"
      subtitle="分组是平级的，不能嵌套；一个账号只能属于一个分组。"
      submit-text="保存"
      submit-test-id="group-save"
      :busy="groupBusy"
      @submit="submitGroup"
    >
      <v-text-field v-model="groupName" label="分组名称（例如：个人 / 工作 / 备用）" hide-details="auto" data-testid="group-name" />
      <v-alert v-if="groupError" type="error" variant="tonal" density="compact" class="mt-3">{{ groupError }}</v-alert>
    </AaSheet>

    <AaSheet
      v-model="taskOpen"
      title="新建注册任务"
      subtitle="这一步只记录「准备注册什么」，不会创建任何正式账号。"
      submit-text="创建任务"
      submit-test-id="task-save"
      :busy="taskBusy"
      @submit="submitTask"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">预计账号名称</div>
          <v-text-field v-model="taskForm.nickname" label="例如：工作号" hide-details="auto" data-testid="task-nickname" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">预计登录标识</div>
          <v-text-field v-model="taskForm.username" label="例如：me@example.com" hide-details="auto" data-testid="task-username" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">计划使用的邮箱</div>
          <v-select
            v-model="taskForm.emailId"
            :items="[{ title: '暂不指定', value: '' }, ...softwareEmails.map((e) => ({ title: e.address, value: e.id }))]"
            label="选择邮箱"
            hide-details="auto"
            data-testid="task-email"
          />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">备注</div>
          <v-textarea v-model="taskForm.note" label="注册前要准备什么" rows="2" hide-details="auto" data-testid="task-note" />
        </div>
      </div>
      <v-alert v-if="taskError" type="error" variant="tonal" density="compact" class="mt-3">{{ taskError }}</v-alert>
    </AaSheet>

    <AaSheet
      v-model="convertOpen"
      title="确认为正式账号"
      subtitle="确认后才会创建正式账号，并把这条注册任务标记为已转换。重复确认不会重复建号。"
      submit-text="确认转换"
      submit-test-id="convert-save"
      :busy="convertBusy"
      @submit="submitConvert"
    >
      <div class="aa-form-grid">
        <div>
          <div class="aa-section-label">账号名称 <span class="aa-req">*</span></div>
          <v-text-field v-model="convertForm.nickname" label="账号名称" hide-details="auto" data-testid="convert-nickname" />
        </div>
        <div>
          <div class="aa-section-label">登录标识</div>
          <v-text-field v-model="convertForm.username" label="登录标识" hide-details="auto" data-testid="convert-username" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">关联邮箱</div>
          <v-select
            v-model="convertForm.emailId"
            :items="[{ title: '暂不关联', value: '' }, ...softwareEmails.map((e) => ({ title: e.address, value: e.id }))]"
            label="选择邮箱"
            hide-details="auto"
            data-testid="convert-email"
          />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">分组</div>
          <v-select
            v-model="convertForm.groupId"
            :items="[{ title: '未分组', value: '' }, ...groups.map((g) => ({ title: g.name, value: g.id }))]"
            label="归到哪个分组"
            hide-details="auto"
            data-testid="convert-group"
          />
        </div>
      </div>
      <v-alert v-if="convertError" type="error" variant="tonal" density="compact" class="mt-3">{{ convertError }}</v-alert>
    </AaSheet>

    <v-snackbar v-model="snack.show" color="error" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
