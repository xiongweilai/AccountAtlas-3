<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AccountSecrets from '../components/AccountSecrets.vue'
import {
  ACCOUNT_USAGE_LABEL,
  REGISTER_LABEL,
  RELATION_LABEL,
  deleteAccount,
  getAccount,
  getSoftware,
  linkAccountEmail,
  listAccountEmails,
  listEmails,
  listTagLinks,
  listTags,
  linkTag,
  unlinkTag,
  unlinkRelation,
  updateAccount,
  type AccountEmailLink,
  type AccountRow,
  type EmailRow,
  type RelationType,
  type SoftwareRow,
  type TagLinkRow,
  type TagRow
} from '../lib/api'

const route = useRoute()
const router = useRouter()
const id = String(route.params.id)

const account = ref<AccountRow | null>(null)
const software = ref<SoftwareRow | null>(null)
const links = ref<AccountEmailLink[]>([])
const emails = ref<EmailRow[]>([])
const linkDialog = ref(false)
const linkBusy = ref(false)
const linkError = ref('')
const linkForm = ref({ emailId: '', type: 'login_email' as RelationType })
const tags = ref<TagRow[]>([])
const tagLinks = ref<TagLinkRow[]>([])
const tagDialog = ref(false)
const selectedTag = ref('')
const loading = ref(true)
const dialog = ref(false)
const busy = ref(false)
const error = ref('')
const snack = ref({ show: false, text: '' })

const form = ref({
  nickname: '',
  username: '',
  login_method: '',
  register_status: 'not_planned' as AccountRow['register_status'],
  usage_status: 'active' as AccountRow['usage_status'],
  note: ''
})

const completed = computed(() => account.value?.register_status === 'completed')

async function load() {
  loading.value = true
  try {
    account.value = await getAccount(id)
    if (account.value) software.value = await getSoftware(account.value.software_id)
    links.value = await listAccountEmails(id)
    emails.value = await listEmails()
    tags.value = await listTags()
    tagLinks.value = await listTagLinks('account', id)
  } catch (e) {
    show(e)
  } finally {
    loading.value = false
  }
}

function show(e: unknown) {
  snack.value = { show: true, text: e instanceof Error ? e.message : '操作失败' }
}

function openEdit() {
  if (!account.value) return
  form.value = {
    nickname: account.value.nickname,
    username: account.value.username,
    login_method: account.value.login_method,
    register_status: account.value.register_status,
    usage_status: account.value.usage_status,
    note: account.value.note
  }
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
    await updateAccount(id, form.value)
    dialog.value = false
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    busy.value = false
  }
}

function openLink() {
  linkForm.value = { emailId: emails.value[0]?.id ?? '', type: 'login_email' }
  linkError.value = ''
  linkDialog.value = true
}

async function submitLink() {
  linkError.value = ''
  if (!linkForm.value.emailId) {
    linkError.value = '先选择一个邮箱'
    return
  }
  linkBusy.value = true
  try {
    await linkAccountEmail(id, linkForm.value.emailId, linkForm.value.type)
    linkDialog.value = false
    await load()
  } catch (e) {
    linkError.value = e instanceof Error ? e.message : '关联失败'
  } finally {
    linkBusy.value = false
  }
}

async function removeLink(relationId: string) {
  try {
    await unlinkRelation(relationId)
    await load()
  } catch (e) {
    show(e)
  }
}

function tagName(tagId: string) {
  return tags.value.find((t) => t.id === tagId)?.name ?? '标签'
}

function openTag() {
  selectedTag.value = tags.value.find((t) => !tagLinks.value.some((l) => l.tag_id === t.id))?.id ?? ''
  tagDialog.value = true
}

async function addTag() {
  if (!selectedTag.value) return
  try {
    await linkTag(selectedTag.value, 'account', id)
    tagDialog.value = false
    await load()
  } catch (e) {
    show(e)
  }
}

async function removeTag(linkId: string) {
  try {
    await unlinkTag(linkId)
    await load()
  } catch (e) {
    show(e)
  }
}

async function removeAccount() {
  if (!account.value) return
  if (!window.confirm(`删除账号「${account.value.nickname}」？只会删除 Atlas 里的记录。`)) return
  try {
    await deleteAccount(id)
    router.replace(`/software/${account.value.software_id}`)
  } catch (e) {
    show(e)
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <div class="d-flex align-center mb-3">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()" />
      <span class="text-body-2 font-weight-medium mx-auto" style="color: var(--aa-text-2)">账号详情</span>
      <v-btn icon="mdi-delete-outline" variant="text" size="small" class="aa-icon-muted" @click="removeAccount" />
    </div>

    <v-card v-if="loading" class="pa-6 text-center"><v-progress-circular indeterminate size="26" /></v-card>

    <template v-else-if="account">
      <v-card class="pa-5 mb-4">
        <div class="d-flex">
          <v-avatar size="56" color="#F2F2F5" rounded="lg">
            <v-icon icon="mdi-account-outline" size="24" style="color: #6e6e73" />
          </v-avatar>
          <div class="ms-4 flex-grow-1" style="min-width: 0">
            <div class="aa-software-name">{{ account.nickname }}</div>
            <div class="aa-subtitle mt-1">所属软件：{{ software?.name || '未知' }}</div>
            <div class="d-flex mt-2" style="gap: 6px">
              <v-chip size="small" :class="completed ? 'aa-chip-ok' : 'aa-chip-warn'">{{ REGISTER_LABEL[account.register_status] }}</v-chip>
              <v-chip size="small" class="aa-chip">{{ ACCOUNT_USAGE_LABEL[account.usage_status] }}</v-chip>
            </div>
          </div>
        </div>
        <div class="d-flex mt-4" style="gap: 10px">
          <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-open-in-new" :disabled="!software" @click="software && router.push(`/software/${software.id}`)">
            打开软件
          </v-btn>
          <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-shield-lock-outline" @click="router.push('/vault')">安全资料</v-btn>
        </div>
      </v-card>

      <v-card class="pa-4 mb-4">
        <div class="d-flex align-center mb-2">
          <h2 class="aa-h2">账号身份</h2>
          <v-spacer />
          <v-btn variant="text" size="small" color="primary" @click="openEdit">编辑</v-btn>
        </div>
        <v-divider class="mb-1" />
        <div class="aa-kv">
          <div class="aa-kv-label">账号名称</div>
          <div class="aa-kv-value">{{ account.nickname }}</div>
        </div>
        <v-divider />
        <div class="aa-kv">
          <div class="aa-kv-label">登录方式</div>
          <div class="aa-kv-value">{{ account.login_method || '未记录' }}</div>
        </div>
        <v-divider />
        <div class="aa-kv">
          <div class="aa-kv-label">用户标识</div>
          <div class="aa-kv-value">{{ account.username || '未记录' }}</div>
        </div>
      </v-card>

      <v-card class="pa-4 mb-4">
        <div class="d-flex align-center mb-2">
          <v-icon icon="mdi-email-outline" size="20" class="me-2" style="color: #6e6e73" />
          <span class="text-body-1 font-weight-bold">关联邮箱</span>
          <v-spacer />
          <v-btn variant="text" size="small" color="primary" :disabled="!emails.length" @click="openLink">添加关联</v-btn>
        </div>
        <v-divider class="mb-1" />
        <div v-if="links.length">
          <div v-for="(l, i) in links" :key="l.relation.id" class="d-flex align-center py-3" :style="i < links.length - 1 ? 'border-bottom: 1px solid #ececf1' : ''">
            <v-avatar size="34" color="#F2F2F5" class="me-3">
              <v-icon icon="mdi-email-outline" size="16" style="color: #6e6e73" />
            </v-avatar>
            <div class="flex-grow-1" style="min-width: 0">
              <div class="text-body-2 font-weight-medium" style="word-break: break-all">{{ l.email.address }}</div>
            </div>
            <v-chip size="small" class="aa-chip">{{ RELATION_LABEL[l.relation.relation_type] }}</v-chip>
            <v-btn icon="mdi-close" size="x-small" variant="text" class="aa-icon-muted aa-unlink ms-1" @click="removeLink(l.relation.id)" />
          </div>
        </div>
        <div v-else class="aa-subtitle py-3">
          {{ emails.length ? '还没有关联邮箱。登录、绑定、恢复可以分别记录。' : '邮箱中心还没有邮箱，先去添加一个。' }}
        </div>
      </v-card>

      <v-card class="pa-4 mb-4">
        <div class="d-flex align-center">
          <span class="text-body-1 font-weight-bold">注册状态</span>
          <v-spacer />
          <v-chip size="small" :class="completed ? 'aa-chip-ok' : 'aa-chip-warn'">{{ REGISTER_LABEL[account.register_status] }}</v-chip>
        </div>
        <v-divider class="my-3" />
        <div class="aa-kv" style="border: 0">
          <div class="aa-kv-label">最近更新</div>
          <div class="aa-kv-value">{{ new Date(account.updated_at).toLocaleDateString('zh-CN') }}</div>
        </div>
      </v-card>

      <v-card class="pa-4 mb-4">
        <div class="d-flex align-center mb-2">
          <v-icon icon="mdi-circle" size="14" color="#0D9488" class="me-2" />
          <span class="text-body-1 font-weight-bold">标签</span>
          <v-spacer />
          <v-btn variant="text" size="small" color="primary" @click="openTag">添加</v-btn>
        </div>
        <v-divider class="mb-3" />
        <div v-if="tagLinks.length" class="d-flex flex-wrap" style="gap: 8px">
          <v-chip v-for="l in tagLinks" :key="l.id" closable class="aa-chip" @click:close="removeTag(l.id)">{{ tagName(l.tag_id) }}</v-chip>
        </div>
        <div v-else class="aa-subtitle">{{ tags.length ? '还没有标签' : '还没有标签，先到 设置 → 标签 建一个' }}</div>
      </v-card>

      <AccountSecrets :owner-id="id" class="mb-4" />

      <v-card class="pa-4">
        <div class="d-flex align-center">
          <span class="text-body-1 font-weight-bold">备注</span>
          <v-spacer />
          <v-btn variant="text" size="small" color="primary" @click="openEdit">编辑</v-btn>
        </div>
        <v-divider class="my-3" />
        <div class="aa-subtitle" style="white-space: pre-wrap">{{ account.note || '还没有备注。用于记录账号用途、注意事项或个人说明。' }}</div>
      </v-card>
    </template>

    <v-dialog v-model="dialog" persistent>
      <v-card>
        <v-card-title class="text-body-1 font-weight-bold pt-5 px-5">编辑账号</v-card-title>
        <v-card-text class="px-5">
          <v-text-field v-model="form.nickname" label="账号名称" />
          <v-text-field v-model="form.username" label="用户标识" />
          <v-text-field v-model="form.login_method" label="登录方式" placeholder="邮箱密码 / Google / Apple" />
          <v-select
            v-model="form.register_status"
            label="注册状态"
            :items="Object.entries(REGISTER_LABEL).map(([value, title]) => ({ value, title }))"
          />
          <v-select
            v-model="form.usage_status"
            label="使用状态"
            :items="Object.entries(ACCOUNT_USAGE_LABEL).map(([value, title]) => ({ value, title }))"
          />
          <v-textarea v-model="form.note" label="备注" rows="3" />
          <v-alert v-if="error" type="error" variant="tonal" density="compact">{{ error }}</v-alert>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">取消</v-btn>
          <v-btn color="primary" :loading="busy" @click="submit">保存</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="linkDialog" persistent>
      <v-card>
        <v-card-title class="text-body-1 font-weight-bold pt-5 px-5">关联邮箱</v-card-title>
        <v-card-text class="px-5">
          <v-select
            v-model="linkForm.emailId"
            label="选择邮箱"
            :items="emails.map((e) => ({ title: e.address, value: e.id }))"
          />
          <v-select
            v-model="linkForm.type"
            label="用途"
            :items="Object.entries(RELATION_LABEL).map(([value, title]) => ({ value, title }))"
          />
          <v-alert v-if="linkError" type="error" variant="tonal" density="compact">{{ linkError }}</v-alert>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="linkDialog = false">取消</v-btn>
          <v-btn color="primary" :loading="linkBusy" @click="submitLink">建立关联</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="tagDialog" persistent max-width="420">
      <v-card>
        <v-card-title class="text-body-1 font-weight-bold pt-5 px-5">添加标签</v-card-title>
        <v-card-text class="px-5">
          <v-select v-model="selectedTag" label="标签" :items="tags.map((t) => ({ title: t.name, value: t.id }))" />
          <div v-if="!tags.length" class="aa-subtitle">还没有标签，先去 设置 → 标签 创建。</div>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="tagDialog = false">取消</v-btn>
          <v-btn color="primary" :disabled="!selectedTag" @click="addTag">添加</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack.show" color="error" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
