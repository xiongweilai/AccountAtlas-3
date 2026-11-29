<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { onMounted, ref } from 'vue'
import {
  autoMap,
  exportBackup,
  listBatches,
  parseWorkbook,
  readBackupFile,
  restoreBackup,
  runImport,
  undoBatch,
  type BackupPreview,
  type BatchRow,
  type ColumnMapping,
  type ParsedSheet
} from '../lib/data'

const exportBusy = ref(false)
const snack = ref({ show: false, text: '' })
const fileInput = ref<HTMLInputElement | null>(null)
const sheet = ref<ParsedSheet | null>(null)
const mapping = ref<ColumnMapping>({ email: '', software: '', nickname: '', username: '', loginMethod: '', note: '' })
const importBusy = ref(false)
const result = ref<{ inserted: number; skipped: number } | null>(null)
const batches = ref<BatchRow[]>([])
const error = ref('')

const backupInput = ref<HTMLInputElement | null>(null)
const backupPreview = ref<BackupPreview | null>(null)
const backupBusy = ref(false)
const backupResult = ref<{ inserted: number; skipped: number } | null>(null)
const backupError = ref('')

const fields: { key: keyof ColumnMapping; label: string }[] = [
  { key: 'email', label: '邮箱列' },
  { key: 'software', label: '软件列' },
  { key: 'nickname', label: '账号名称列' },
  { key: 'username', label: '用户名列' },
  { key: 'loginMethod', label: '登录方式列' },
  { key: 'note', label: '备注列' }
]

function notify(text: string) {
  snack.value = { show: true, text }
}

async function loadBatches() {
  try {
    batches.value = await listBatches()
  } catch {
    batches.value = []
  }
}

async function doExport() {
  exportBusy.value = true
  try {
    const n = await exportBackup()
    notify(`已导出 ${n} 条记录（含密文）`)
  } catch (e) {
    notify(friendlyError(e, '导出失败'))
  } finally {
    exportBusy.value = false
  }
}

function pickFile() {
  fileInput.value?.click()
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = ''
  result.value = null
  try {
    const parsed = await parseWorkbook(file)
    if (!parsed.rows.length) throw new Error('文件里没有数据行')
    sheet.value = parsed
    mapping.value = autoMap(parsed.headers)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '解析失败'
  }
}

async function doImport() {
  if (!sheet.value) return
  error.value = ''
  importBusy.value = true
  try {
    const r = await runImport(sheet.value, mapping.value)
    result.value = { inserted: r.inserted, skipped: r.skipped }
    sheet.value = null
    await loadBatches()
    notify(`导入完成：新增 ${r.inserted}，跳过 ${r.skipped}`)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '导入失败'
  } finally {
    importBusy.value = false
  }
}

async function undo(batch: BatchRow) {
  if (!window.confirm(`撤销这次导入？会把该批次新增的 ${batch.inserted} 条记录移入回收站。`)) return
  try {
    const n = await undoBatch(batch.id)
    await loadBatches()
    notify(`已撤销 ${n} 条`)
  } catch (err) {
    notify(err instanceof Error ? err.message : '撤销失败')
  }
}

function pickBackup() {
  backupInput.value?.click()
}

async function onBackupFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  backupError.value = ''
  backupResult.value = null
  try {
    backupPreview.value = await readBackupFile(file)
  } catch (err) {
    backupError.value = err instanceof Error ? err.message : '读取失败'
  }
}

async function doRestore() {
  if (!backupPreview.value) return
  backupError.value = ''
  backupBusy.value = true
  try {
    backupResult.value = await restoreBackup(backupPreview.value)
    backupPreview.value = null
    notify(`恢复完成：新增 ${backupResult.value.inserted}，跳过 ${backupResult.value.skipped}`)
  } catch (err) {
    backupError.value = err instanceof Error ? err.message : '恢复失败'
  } finally {
    backupBusy.value = false
  }
}

onMounted(loadBatches)
</script>

<template>
  <div class="aa-page">
    <h1 class="text-h5 font-weight-bold mb-1">导入与备份</h1>
    <p class="aa-subtitle mb-5">导出整库；导入 XLSX / CSV / JSON / TXT，先预览再写入</p>

    <v-card class="pa-5 mb-4">
      <div class="d-flex align-center">
        <v-icon icon="mdi-database-arrow-down-outline" size="20" class="me-2" style="color: var(--aa-text-2)" />
        <span class="text-body-1 font-weight-bold flex-grow-1">导出备份</span>
        <v-btn color="primary" variant="tonal" :loading="exportBusy" data-testid="backup-export" @click="doExport">导出 JSON</v-btn>
      </div>
      <v-divider class="my-3" />
      <div class="aa-subtitle">
        包含软件、账号、邮箱、关系、标签、登录方式与保险库密文（备份格式 v3）。密文需要原口令才能解开，导出文件请离线保存。
      </div>
    </v-card>

    <v-card class="pa-5 mb-4">
      <div class="d-flex align-center">
        <v-icon icon="mdi-tray-arrow-up" size="20" class="me-2" style="color: var(--aa-text-2)" />
        <span class="text-body-1 font-weight-bold flex-grow-1">导入数据</span>
        <v-btn color="primary" variant="tonal" prepend-icon="mdi-plus" @click="pickFile">选择文件</v-btn>
      </div>
      <v-divider class="my-3" />
      <input ref="fileInput" type="file" accept=".xlsx,.xls,.csv,.json,.txt" style="display: none" data-testid="import-input" @change="onFile" />

      <div v-if="!sheet" class="aa-subtitle">
        支持的列会自动识别：邮箱、软件、账号名称、用户名、登录方式、备注。导入不会覆盖已有记录，重复项按“同软件 + 同账号名”跳过。
      </div>

      <template v-else>
        <div class="d-flex align-center mb-2">
          <span class="text-body-2 font-weight-medium">{{ sheet.filename }}</span>
          <v-chip size="x-small" class="aa-chip ms-2">{{ sheet.rows.length }} 行</v-chip>
          <v-spacer />
          <v-btn variant="text" size="small" @click="sheet = null">取消</v-btn>
        </div>

        <div class="d-flex flex-wrap" style="gap: 10px">
          <v-select
            v-for="f in fields"
            :key="f.key"
            v-model="mapping[f.key]"
            :label="f.label"
            :items="[{ title: '不导入', value: '' }, ...sheet.headers.map((h) => ({ title: h, value: h }))]"
            style="max-width: 200px; min-width: 150px"
            density="compact"
          />
        </div>

        <div class="aa-subtitle mt-3 mb-1">预览前 3 行</div>
        <div style="overflow-x: auto">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px">
            <thead>
              <tr>
                <th v-for="h in sheet.headers" :key="h" style="text-align: left; padding: 6px; border-bottom: 1px solid var(--aa-border); white-space: nowrap">{{ h }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in sheet.rows.slice(0, 3)" :key="i">
                <td v-for="h in sheet.headers" :key="h" style="padding: 6px; border-bottom: 1px solid var(--aa-border); white-space: nowrap">{{ row[h] }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <v-btn class="mt-4" color="primary" :loading="importBusy" data-testid="import-run" @click="doImport">执行导入</v-btn>
      </template>

      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
      <v-alert v-if="result" type="success" variant="tonal" density="compact" class="mt-3">
        已新增 {{ result.inserted }} 条，跳过重复 {{ result.skipped }} 条
      </v-alert>
    </v-card>

    <v-card class="pa-5 mb-4">
      <div class="d-flex align-center">
        <v-icon icon="mdi-cached" size="20" class="me-2" style="color: var(--aa-text-2)" />
        <span class="text-body-1 font-weight-bold flex-grow-1">从备份恢复</span>
        <v-btn color="primary" variant="tonal" @click="pickBackup">选择备份</v-btn>
      </div>
      <v-divider class="my-3" />
      <input ref="backupInput" type="file" accept=".json" style="display: none" data-testid="backup-input" @change="onBackupFile" />
      <div v-if="!backupPreview" class="aa-subtitle">
        选择之前导出的 JSON。恢复会保留原有结构、跳过重复项，保险库密文原样带回（仍需原口令解锁）。
      </div>
      <template v-else>
        <div class="d-flex flex-wrap" style="gap: 8px">
          <v-chip size="small" class="aa-chip">软件 {{ backupPreview.counts.software }}</v-chip>
          <v-chip size="small" class="aa-chip">账号 {{ backupPreview.counts.accounts }}</v-chip>
          <v-chip size="small" class="aa-chip">邮箱 {{ backupPreview.counts.emails }}</v-chip>
          <v-chip size="small" class="aa-chip">关系 {{ backupPreview.counts.relations }}</v-chip>
          <v-chip size="small" class="aa-chip">标签 {{ backupPreview.counts.tags }}</v-chip>
          <v-chip size="small" class="aa-chip">登录方式 {{ backupPreview.counts.methods }}</v-chip>
          <v-chip size="small" class="aa-chip">密文 {{ backupPreview.counts.secrets }}</v-chip>
        </div>
        <v-alert v-if="backupPreview.legacy" type="warning" variant="tonal" density="compact" class="mt-3">
          这是旧版备份（v2），不含标签与登录方式；恢复后这两类数据为空。
        </v-alert>
        <div class="d-flex mt-3" style="gap: 8px">
          <v-btn variant="text" @click="backupPreview = null">取消</v-btn>
          <v-btn color="primary" :loading="backupBusy" data-testid="backup-restore" @click="doRestore">确认恢复</v-btn>
        </div>
      </template>
      <v-alert v-if="backupError" type="error" variant="tonal" density="compact" class="mt-3">{{ backupError }}</v-alert>
      <v-alert v-if="backupResult" type="success" variant="tonal" density="compact" class="mt-3">
        已新增 {{ backupResult.inserted }} 条，跳过 {{ backupResult.skipped }} 条
      </v-alert>
    </v-card>

    <v-card class="pa-5">
      <div class="text-body-1 font-weight-bold mb-1">导入批次</div>
      <div class="aa-subtitle mb-3">每次导入都留档，可以整批撤销</div>
      <div v-if="batches.length">
        <div v-for="(b, i) in batches" :key="b.id" class="d-flex align-center py-3" :style="i < batches.length - 1 ? 'border-bottom: 1px solid var(--aa-border)' : ''">
          <div class="flex-grow-1" style="min-width: 0">
            <div class="text-body-2 font-weight-medium" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ b.filename }}</div>
            <div class="aa-subtitle">{{ b.format }} · 新增 {{ b.inserted }} · 跳过 {{ b.skipped }} · {{ new Date(b.created_at).toLocaleString('zh-CN') }}</div>
          </div>
          <v-chip v-if="b.undone_at" size="x-small" class="aa-chip">已撤销</v-chip>
          <v-btn v-else variant="text" size="small" color="error" data-testid="batch-undo" @click="undo(b)">撤销</v-btn>
        </div>
      </div>
      <div v-else class="aa-subtitle">还没有导入记录</div>
    </v-card>

    <v-snackbar v-model="snack.show" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
