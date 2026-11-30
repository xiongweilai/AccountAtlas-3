<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  createSoftware,
  deleteSoftware,
  listSoftware,
  listTemplates,
  toLines,
  type SoftwareRow,
  type SoftwareTemplateRow
} from '../lib/api'

const rows = ref<SoftwareRow[]>([])
const loading = ref(true)
const dialog = ref(false)
const busy = ref(false)
const error = ref('')
const snack = ref({ show: false, text: '' })
const form = ref({ name: '', category: '', official_url: '', signup_url: '' })
const templates = ref<SoftwareTemplateRow[]>([])
const templateId = ref('')

/** 选中的模板：用来在弹窗里直接展示注册引导 */
const selectedTemplate = computed(() => templates.value.find((t) => t.id === templateId.value) ?? null)

function applyTemplate(id: string) {
  const t = templates.value.find((x) => x.id === id)
  templateId.value = id
  if (!t) return
  form.value = { name: t.name, category: t.category, official_url: t.official_url, signup_url: t.signup_url }
}

async function load() {
  loading.value = true
  try {
    rows.value = await listSoftware()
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
  form.value = { name: '', category: '', official_url: '', signup_url: '' }
  templateId.value = ''
  error.value = ''
  dialog.value = true
}

async function submit() {
  error.value = ''
  if (!form.value.name.trim()) {
    error.value = '软件名称不能为空'
    return
  }
  busy.value = true
  try {
    await createSoftware({
      ...form.value,
      templateId: templateId.value || null,
      intro: selectedTemplate.value?.description ?? ''
    })
    dialog.value = false
    await load()
  } catch (e) {
    error.value = friendlyError(e, '保存失败')
  } finally {
    busy.value = false
  }
}

async function remove(row: SoftwareRow) {
  if (!window.confirm(`删除软件「${row.name}」？它下面的账号不会被级联删除。`)) return
  try {
    await deleteSoftware(row.id)
    await load()
  } catch (e) {
    show(e)
  }
}

const route = useRoute()
const router = useRouter()

onMounted(async () => {
  await load()
  try {
    templates.value = await listTemplates()
  } catch {
    /* 模板加载失败不阻塞手动添加 */
  }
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
        <h1 class="text-h5 font-weight-bold mb-1">软件</h1>
        <p class="aa-subtitle mb-0">{{ rows.length }} 个软件 · 一个软件可有多个账号</p>
      </div>
      <v-btn icon="mdi-plus" color="primary" size="small" elevation="2" data-testid="software-add" @click="openAdd"  aria-label="添加" />
    </header>

    <v-card v-if="loading">
      <v-card-text class="d-flex justify-center py-10"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <v-card v-else-if="rows.length">
      <v-list>
        <template v-for="(row, i) in rows" :key="row.id">
          <v-list-item @click="router.push(`/software/${row.id}`)">
            <template #prepend>
              <v-avatar size="40" color="var(--aa-surface-2)">
                <span class="text-body-2 font-weight-bold" style="color: var(--aa-text-2)">{{ row.name.slice(0, 1).toUpperCase() }}</span>
              </v-avatar>
            </template>
            <v-list-item-title>{{ row.name }}</v-list-item-title>
            <v-list-item-subtitle>{{ row.category || '未分类' }}{{ row.official_url ? ' · ' + row.official_url : '' }}</v-list-item-subtitle>
            <template #append>
              <v-icon icon="mdi-chevron-right" size="18" color="var(--aa-text-3)" />
            </template>
          </v-list-item>
          <v-divider v-if="i < rows.length - 1" class="ms-16" />
        </template>
      </v-list>
    </v-card>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-apps" size="24" /></div>
        <div class="aa-empty-title">还没有登记软件</div>
        <div class="aa-empty-desc">可以先建软件条目，账号按四步流程再登记。</div>
        <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" class="mt-4" @click="openAdd">添加软件</v-btn>
      </div>
    </v-card>

    <AaSheet
      v-model="dialog"
      title="添加软件"
      subtitle="可以直接从模板开始，模板会带上注册步骤与安全建议。"
      submit-text="保存软件"
      submit-test-id="software-save"
      :busy="busy"
      @submit="submit"
    >
      <div class="aa-form-grid">
        <div v-if="templates.length" class="aa-span-2">
          <div class="aa-section-label">1. 从模板开始（可选）</div>
          <v-select
            :model-value="templateId"
            label="搜索或选择模板"
            :items="templates.map((t) => ({ title: `${t.name} · ${t.category}`, value: t.id }))"
            filterable
            hide-details="auto"
            data-testid="software-template"
            @update:model-value="applyTemplate"
          />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">2. 软件名称 <span class="aa-req">*</span></div>
          <v-text-field v-model="form.name" label="软件名称" placeholder="Cloudflare / ChatGPT" hide-details="auto" data-testid="software-name" />
        </div>
        <div>
          <div class="aa-section-label">3. 分类</div>
          <v-text-field v-model="form.category" label="云服务 / AI" hide-details="auto" />
        </div>
        <div>
          <div class="aa-section-label">官方网站</div>
          <v-text-field v-model="form.official_url" label="https://" hide-details="auto" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">注册入口</div>
          <v-text-field v-model="form.signup_url" label="https://" hide-details="auto" />
        </div>

        <div v-if="selectedTemplate" class="aa-span-2">
          <v-card variant="tonal" class="pa-3" data-testid="template-guide">
            <div class="text-body-2 font-weight-medium mb-1">注册引导 · {{ selectedTemplate.name }}</div>
            <div v-if="selectedTemplate.description" class="aa-subtitle mb-2">{{ selectedTemplate.description }}</div>
            <template v-if="toLines(selectedTemplate.prerequisites).length">
              <div class="aa-subtitle">需要先准备</div>
              <ul class="aa-guide-list mb-2">
                <li v-for="(p, i) in toLines(selectedTemplate.prerequisites)" :key="'p' + i">{{ p }}</li>
              </ul>
            </template>
            <template v-if="toLines(selectedTemplate.registration_steps).length">
              <div class="aa-subtitle">注册步骤</div>
              <ol class="aa-guide-list mb-2">
                <li v-for="(s, i) in toLines(selectedTemplate.registration_steps)" :key="'s' + i">{{ s }}</li>
              </ol>
            </template>
            <template v-if="toLines(selectedTemplate.security_guidance).length">
              <div class="aa-subtitle">安全建议</div>
              <ul class="aa-guide-list">
                <li v-for="(g, i) in toLines(selectedTemplate.security_guidance)" :key="'g' + i">{{ g }}</li>
              </ul>
            </template>
          </v-card>
        </div>
      </div>
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
    </AaSheet>

    <v-snackbar v-model="snack.show" color="error" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
