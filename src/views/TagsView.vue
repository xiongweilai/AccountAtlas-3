<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { createTag, deleteTag, listTags, renameTag, type TagRow } from '../lib/api'

const router = useRouter()
const tags = ref<TagRow[]>([])
const name = ref('')
const busy = ref(false)
const error = ref('')
const renameOpen = ref(false)
const renaming = ref<TagRow | null>(null)
const renameValue = ref('')
const renameBusy = ref(false)

async function load() {
  try {
    tags.value = await listTags()
  } catch (e) {
    error.value = friendlyError(e, '加载失败')
  }
}

async function add() {
  error.value = ''
  if (!name.value.trim()) {
    error.value = '标签名不能为空'
    return
  }
  busy.value = true
  try {
    await createTag(name.value)
    name.value = ''
    await load()
  } catch (e) {
    error.value = friendlyError(e, '创建失败')
  } finally {
    busy.value = false
  }
}

function openRename(tag: TagRow) {
  renaming.value = tag
  renameOpen.value = true
  renameValue.value = tag.name
  error.value = ''
}

async function submitRename() {
  if (!renaming.value) return
  if (!renameValue.value.trim()) {
    error.value = '标签名不能为空'
    return
  }
  renameBusy.value = true
  try {
    await renameTag(renaming.value.id, renameValue.value)
    renameOpen.value = false
    renaming.value = null
    await load()
  } catch (e) {
    error.value = friendlyError(e, '改名失败')
  } finally {
    renameBusy.value = false
  }
}

async function remove(tag: TagRow) {
  if (!window.confirm(`删除标签「${tag.name}」？已关联的资产不会删除，只解除标签。`)) return
  try {
    await deleteTag(tag.id)
    await load()
  } catch (e) {
    error.value = friendlyError(e, '删除失败')
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <div class="d-flex align-center mb-3">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()"  aria-label="返回" />
      <div class="mx-auto text-center"><span class="text-body-2 font-weight-medium" style="color: var(--aa-text-2)">标签</span></div>
      <div style="width: 36px" />
    </div>

    <h1 class="text-h5 font-weight-bold mb-1">标签</h1>
    <p class="aa-subtitle mb-5">给账号或软件打标签，用来按自己的习惯分类</p>

    <v-card class="pa-4 mb-4">
      <div class="d-flex" style="gap: 10px">
        <v-text-field v-model="name" label="新标签" placeholder="工作 / 备用 / 重要" hide-details />
        <v-btn color="primary" :loading="busy" @click="add">添加</v-btn>
      </div>
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
    </v-card>

    <v-card v-if="tags.length">
      <v-list>
        <template v-for="(t, i) in tags" :key="t.id">
          <v-list-item>
            <template #prepend>
              <v-avatar size="32" color="var(--aa-surface-2)"><v-icon icon="mdi-circle" size="12" color="primary" /></v-avatar>
            </template>
            <v-list-item-title>{{ t.name }}</v-list-item-title>
            <template #append>
              <v-btn size="small" variant="text" color="primary" :data-testid="`tag-rename-${t.id}`" @click="openRename(t)">改名</v-btn>
              <v-btn icon="mdi-delete-outline" size="small" variant="text" class="aa-icon-muted" @click="remove(t)"  aria-label="删除" />
            </template>
          </v-list-item>
          <v-divider v-if="i < tags.length - 1" class="ms-14" />
        </template>
      </v-list>
    </v-card>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-circle" size="20" /></div>
        <div class="aa-empty-title">还没有标签</div>
        <div class="aa-empty-desc">先建几个，比如「工作」「备用」「客户」。</div>
      </div>
    </v-card>
    <AaSheet
      v-model="renameOpen"
      title="标签改名"
      subtitle="改名只影响标签本身，已关联的账号不受影响。"
      submit-text="保存"
      submit-test-id="tag-rename-save"
      :busy="renameBusy"
      @submit="submitRename"
    >
      <v-text-field v-model="renameValue" label="标签名称" hide-details="auto" data-testid="tag-rename-input" />
    </AaSheet>
  </div>
</template>
