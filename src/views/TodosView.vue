<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { listAllAccounts, listSoftware, listTodoStates, setTodoState, type TodoState } from '../lib/api'
import { deriveTodos, type DerivedTodo } from '../lib/todos'

const router = useRouter()
const all = ref<DerivedTodo[]>([])
const states = ref(new Map<string, TodoState>())
const loading = ref(true)
const busyKey = ref('')
const snack = ref({ show: false, text: '' })

/** 只把还没完成/没被忽略的显示为活动任务 */
const todos = computed(() => all.value.filter((t) => !['completed', 'dismissed'].includes(states.value.get(t.id) ?? 'pending')))
const doneCount = computed(() => all.value.filter((t) => states.value.get(t.id) === 'completed').length)

function show(e: unknown) {
  snack.value = { show: true, text: friendlyError(e, '操作失败') }
}

async function load() {
  loading.value = true
  try {
    const [software, accounts, todoStates] = await Promise.all([listSoftware(), listAllAccounts(), listTodoStates()])
    all.value = deriveTodos({ accounts, software })
    states.value = todoStates
  } catch (e) {
    show(e)
  } finally {
    loading.value = false
  }
}

async function mark(todo: DerivedTodo, state: TodoState) {
  busyKey.value = todo.id
  try {
    await setTodoState(todo.id, state)
    states.value = await listTodoStates()
  } catch (e) {
    show(e)
  } finally {
    busyKey.value = ''
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <header class="mb-5">
      <h1 class="text-h5 font-weight-bold mb-1">待办</h1>
      <p class="aa-subtitle mb-0">
        只有你主动发起的注册流程会产生待办；普通资产缺少资料不会自动变成待办。
      </p>
    </header>

    <v-card v-if="loading">
      <v-card-text class="text-center py-8"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <v-card v-else-if="todos.length">
      <v-list class="aa-todo">
        <template v-for="(t, i) in todos" :key="t.id">
          <v-list-item class="aa-todo-row">
            <template #prepend>
              <v-avatar size="36" color="var(--aa-surface-2)">
                <v-icon icon="mdi-clipboard-text-outline" size="17" style="color: var(--aa-text-2)" />
              </v-avatar>
            </template>
            <div class="py-2">
              <div class="text-body-1 font-weight-medium">{{ t.title }}</div>
              <div class="aa-subtitle mt-1">{{ t.detail }}</div>
              <div class="aa-todo-action mt-1">
                <v-icon icon="mdi-chevron-right" size="16" class="me-1" />
                {{ t.action }}
              </div>
              <div class="aa-field-hint">完成条件：{{ t.doneWhen }}</div>
            </div>
            <template #append>
              <div class="d-flex align-center" style="gap: 6px">
                <v-btn size="small" variant="tonal" color="primary" data-testid="todo-go" @click="router.push(t.route)">
                  去处理
                </v-btn>
                <v-btn
                  size="small"
                  variant="text"
                  :loading="busyKey === t.id"
                  data-testid="todo-dismiss"
                  @click="mark(t, 'dismissed')"
                >
                  忽略
                </v-btn>
              </div>
            </template>
          </v-list-item>
          <v-divider v-if="i < todos.length - 1" class="ms-14" />
        </template>
      </v-list>
    </v-card>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-check-circle-outline" size="24" /></div>
        <div class="aa-empty-title">没有待处理的事</div>
        <div class="aa-empty-desc">
          待办只来自你主动发起的注册流程。{{ doneCount ? `已忽略或完成 ${doneCount} 项。` : '' }}
        </div>
      </div>
    </v-card>

    <v-snackbar v-model="snack.show" color="error" timeout="2500">{{ snack.text }}</v-snackbar>
  </div>
</template>
