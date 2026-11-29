<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { listAllAccounts, listAllEmails, listAllRelations, listSoftware } from '../lib/api'
import { listVaultItems } from '../lib/vaultApi'
import { deriveTodos, type DerivedTodo } from '../lib/todos'

const router = useRouter()
const todos = ref<DerivedTodo[]>([])
const loading = ref(true)

onMounted(async () => {
  try {
    const [software, accounts, emails, relations, secrets] = await Promise.all([
      listSoftware(),
      listAllAccounts(),
      listAllEmails(),
      listAllRelations(),
      listVaultItems().catch(() => [])
    ])
    todos.value = deriveTodos({ software, accounts, emails, relations, secrets })
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="aa-page">
    <h1 class="text-h5 font-weight-bold mb-1">待办</h1>
    <p class="aa-subtitle mb-5">全部由真实数据状态推导，完成对应操作后自动消失</p>

    <v-card v-if="loading"><v-card-text class="text-center py-8"><v-progress-circular indeterminate size="26" /></v-card-text></v-card>

    <v-card v-else-if="todos.length">
      <v-list class="aa-todo">
        <template v-for="(t, i) in todos" :key="t.id">
          <v-list-item @click="router.push(t.route)">
            <template #prepend>
              <v-avatar size="36" color="var(--aa-surface-2)">
                <v-icon
                  :icon="t.kind === 'register' ? 'mdi-clipboard-text-outline' : t.kind === 'verify' ? 'mdi-email-outline' : t.kind === 'email' ? 'mdi-link-variant' : 'mdi-shield-lock-outline'"
                  size="17"
                  style="color: var(--aa-text-2)"
                />
              </v-avatar>
            </template>
            <v-list-item-title>{{ t.title }}</v-list-item-title>
            <v-list-item-subtitle>{{ t.detail }}</v-list-item-subtitle>
            <template #append>
              <v-chip size="x-small" :class="t.severity === 'warn' ? 'aa-chip-warn' : 'aa-chip'">{{ t.severity === 'warn' ? '待处理' : '可完善' }}</v-chip>
              <v-icon icon="mdi-chevron-right" size="16" color="var(--aa-text-3)" class="ms-2" />
            </template>
          </v-list-item>
          <v-divider v-if="i < todos.length - 1" class="ms-14" />
        </template>
      </v-list>
    </v-card>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-check-circle-outline" size="24" /></div>
        <div class="aa-empty-title">没有待办</div>
        <div class="aa-empty-desc">所有账号都有邮箱关联、密码已入库、注册状态已完善。</div>
      </div>
    </v-card>
  </div>
</template>
