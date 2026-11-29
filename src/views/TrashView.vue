<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  listTrash,
  purgeTrashItem,
  restoreTrashItem,
  trashKindLabel,
  type TrashItem,
  type TrashKind
} from '../lib/api'

const router = useRouter()
const items = ref<TrashItem[]>([])
const loading = ref(true)
const busy = ref('')
const snack = ref({ show: false, text: '' })

const groups = computed(() =>
  (['account', 'email', 'vault_item', 'software'] as TrashKind[])
    .map((kind) => ({ kind, label: trashKindLabel(kind), rows: items.value.filter((i) => i.kind === kind) }))
    .filter((g) => g.rows.length)
)

function fmt(ts: number) {
  return new Date(ts).toLocaleString('zh-CN')
}

async function load() {
  loading.value = true
  try {
    items.value = await listTrash()
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '加载失败') }
  } finally {
    loading.value = false
  }
}

async function restore(item: TrashItem) {
  busy.value = item.id
  try {
    const relations = await restoreTrashItem(item.kind, item.id)
    snack.value = { show: true, text: relations ? `已恢复，并带回 ${relations} 条关联关系` : '已恢复' }
    await load()
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '恢复失败') }
  } finally {
    busy.value = ''
  }
}

async function purge(item: TrashItem) {
  if (!window.confirm(`彻底删除「${item.title}」？此操作不可恢复。`)) return
  busy.value = item.id
  try {
    await purgeTrashItem(item.kind, item.id)
    snack.value = { show: true, text: '已彻底删除' }
    await load()
  } catch (e) {
    snack.value = { show: true, text: friendlyError(e, '删除失败') }
  } finally {
    busy.value = ''
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <div class="d-flex align-center mb-3">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()"  aria-label="返回" />
      <div class="mx-auto text-center">
        <span class="text-body-2 font-weight-medium" style="color: var(--aa-text-2)">回收站</span>
      </div>
      <div style="width: 36px" />
    </div>

    <h1 class="text-h5 font-weight-bold mb-1">回收站</h1>
    <p class="aa-subtitle mb-5">删除的软件、账号、邮箱、保险库条目会先留在这里，可以恢复；彻底删除后不可找回。</p>

    <v-card v-if="loading">
      <v-card-text class="d-flex justify-center py-10"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <template v-else-if="items.length">
      <v-card v-for="g in groups" :key="g.kind" class="mb-3">
        <v-card-text class="pb-2">
          <div class="aa-section-label mb-2">{{ g.label }}（{{ g.rows.length }}）</div>
          <div
            v-for="(item, i) in g.rows"
            :key="item.id"
            class="d-flex align-center py-2"
            :style="i < g.rows.length - 1 ? 'border-bottom: 1px solid var(--aa-border)' : ''"
          >
            <div class="flex-grow-1" style="min-width: 0">
              <div class="text-body-2 font-weight-medium text-truncate">{{ item.title }}</div>
              <div class="aa-subtitle">{{ item.subtitle }} · 删除于 {{ fmt(item.deletedAt) }}</div>
            </div>
            <v-btn
              variant="text"
              size="small"
              color="primary"
              :loading="busy === item.id"
              :data-testid="`trash-restore-${item.kind}`"
              @click="restore(item)"
            >
              恢复
            </v-btn>
            <v-btn
              icon="mdi-delete-outline"
              size="small"
              variant="text"
              class="aa-icon-muted"
              :data-testid="`trash-purge-${item.kind}`"
              @click="purge(item)"
            />
          </div>
        </v-card-text>
      </v-card>
    </template>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-delete-restore-outline" size="24" /></div>
        <div class="aa-empty-title">回收站是空的</div>
        <div class="aa-empty-desc">删除账号、邮箱或软件后，会先出现在这里，可以恢复。</div>
      </div>
    </v-card>

    <v-snackbar v-model="snack.show" color="primary" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
