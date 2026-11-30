<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AaSheet from '../components/AaSheet.vue'
import {
  createUserTodo,
  listAllAccounts,
  listSoftware,
  listTodoStates,
  listUserTodos,
  setTodoState,
  setUserTodoStatus,
  type TodoState,
  type UserTodoRow
} from '../lib/api'
import { deriveTodos, type DerivedTodo } from '../lib/todos'

const router = useRouter()
const derived = ref<DerivedTodo[]>([])
const userTodos = ref<UserTodoRow[]>([])
const states = ref(new Map<string, TodoState>())
const accounts = ref<{ id: string; nickname: string }[]>([])
const software = ref<{ id: string; name: string }[]>([])
const loading = ref(true)
const busyKey = ref('')
const snack = ref({ show: false, text: '' })

const addOpen = ref(false)
const addBusy = ref(false)
const addError = ref('')
const addForm = ref({ title: '', action: '', doneWhen: '', targetId: '' })

interface Row {
  key: string
  source: 'registration' | 'user'
  title: string
  detail: string
  action: string
  doneWhen: string
  route: string
}

/** 派生的注册待办（已完成/已忽略的不再显示） */
const activeDerived = computed(() =>
  derived.value
    .filter((t) => !['completed', 'dismissed'].includes(states.value.get(t.id) ?? 'pending'))
    .map<Row>((t) => ({
      key: t.id,
      source: 'registration',
      title: t.title,
      detail: t.detail,
      action: t.action,
      doneWhen: t.doneWhen,
      route: t.route
    }))
)

/** 用户自己创建的任务 */
const activeUser = computed(() =>
  userTodos.value
    .filter((t) => t.status === 'pending' || t.status === 'snoozed')
    .map<Row>((t) => ({
      key: `user:${t.id}`,
      source: 'user',
      title: t.title,
      detail: t.detail,
      action: t.action,
      doneWhen: t.done_when,
      route: t.route
    }))
)

const rows = computed<Row[]>(() => [...activeUser.value, ...activeDerived.value])

function show(e: unknown) {
  snack.value = { show: true, text: friendlyError(e, '操作失败') }
}

async function load() {
  loading.value = true
  try {
    const [sw, accs, todoStates, users] = await Promise.all([
      listSoftware(),
      listAllAccounts(),
      listTodoStates(),
      listUserTodos()
    ])
    software.value = sw
    accounts.value = accs.map((a) => ({ id: a.id, nickname: a.nickname }))
    derived.value = deriveTodos({ accounts: accs, software: sw })
    states.value = todoStates
    userTodos.value = users
  } catch (e) {
    show(e)
  } finally {
    loading.value = false
  }
}

function userTodoId(key: string) {
  return key.startsWith('user:') ? key.slice(5) : ''
}

/** 完成：用户任务直接标完成；注册待办则引导去改注册状态（由真实业务结果决定） */
async function complete(row: Row) {
  if (row.source === 'user') {
    busyKey.value = row.key
    try {
      await setUserTodoStatus(userTodoId(row.key), 'completed')
      userTodos.value = await listUserTodos()
    } catch (e) {
      show(e)
    } finally {
      busyKey.value = ''
    }
    return
  }
  router.push(row.route)
}

async function dismiss(row: Row) {
  busyKey.value = row.key
  try {
    if (row.source === 'user') {
      await setUserTodoStatus(userTodoId(row.key), 'dismissed')
      userTodos.value = await listUserTodos()
    } else {
      await setTodoState(row.key, 'dismissed')
      states.value = await listTodoStates()
    }
  } catch (e) {
    show(e)
  } finally {
    busyKey.value = ''
  }
}

function openAdd() {
  addForm.value = { title: '', action: '', doneWhen: '', targetId: '' }
  addError.value = ''
  addOpen.value = true
}

async function submitAdd() {
  addError.value = ''
  if (!addForm.value.title.trim()) {
    addError.value = '任务名称不能为空'
    return
  }
  addBusy.value = true
  try {
    const target = accounts.value.find((a) => a.id === addForm.value.targetId)
    const { existed } = await createUserTodo({
      title: addForm.value.title,
      action: addForm.value.action,
      doneWhen: addForm.value.doneWhen,
      targetType: target ? 'account' : 'none',
      targetId: target ? target.id : null,
      targetField: 'manual',
      route: target ? `/accounts/${target.id}` : ''
    })
    addOpen.value = false
    await load()
    snack.value = {
      show: true,
      text: existed ? '这个账号已经有一条活动任务，没有重复创建' : '任务已创建'
    }
  } catch (e) {
    addError.value = friendlyError(e, '创建失败')
  } finally {
    addBusy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="aa-page">
    <header class="d-flex align-start mb-5">
      <div class="flex-grow-1">
        <h1 class="text-h5 font-weight-bold mb-1">待办</h1>
        <p class="aa-subtitle mb-0">
          任务只来自三处：你自己创建的任务、你发起的注册流程、满足明确规则的系统提醒。
        </p>
      </div>
      <v-btn color="primary" variant="tonal" size="small" prepend-icon="mdi-plus" data-testid="todo-new" @click="openAdd">
        新建任务
      </v-btn>
    </header>

    <v-card v-if="loading">
      <v-card-text class="text-center py-8"><v-progress-circular indeterminate size="26" /></v-card-text>
    </v-card>

    <v-card v-else-if="rows.length">
      <v-list class="aa-todo">
        <template v-for="(t, i) in rows" :key="t.key">
          <v-list-item class="aa-todo-row" :data-testid="`todo-row-${t.key}`">
            <template #prepend>
              <v-avatar size="36" color="var(--aa-surface-2)">
                <v-icon :icon="t.source === 'user' ? 'mdi-checkbox-marked-circle-outline' : 'mdi-clipboard-text-outline'" size="17" style="color: var(--aa-text-2)" />
              </v-avatar>
            </template>
            <div class="py-2">
              <div class="text-body-1 font-weight-medium">
                {{ t.title }}
                <v-chip v-if="t.source === 'user'" size="x-small" class="aa-chip ms-1" data-testid="todo-source-user">自建</v-chip>
              </div>
              <div v-if="t.detail" class="aa-subtitle mt-1">{{ t.detail }}</div>
              <div v-if="t.action" class="aa-todo-action mt-1">
                <v-icon icon="mdi-chevron-right" size="16" class="me-1" />
                {{ t.action }}
              </div>
              <div v-if="t.doneWhen" class="aa-field-hint">完成条件：{{ t.doneWhen }}</div>
            </div>
            <template #append>
              <div class="d-flex align-center" style="gap: 6px">
                <v-btn
                  v-if="t.route"
                  size="small"
                  variant="tonal"
                  color="primary"
                  data-testid="todo-go"
                  @click="router.push(t.route)"
                >
                  去处理
                </v-btn>
                <v-btn
                  v-if="t.source === 'user'"
                  size="small"
                  variant="text"
                  :loading="busyKey === t.key"
                  data-testid="todo-complete"
                  @click="complete(t)"
                >
                  完成
                </v-btn>
                <v-btn
                  size="small"
                  variant="text"
                  :loading="busyKey === t.key"
                  data-testid="todo-dismiss"
                  @click="dismiss(t)"
                >
                  忽略
                </v-btn>
              </div>
            </template>
          </v-list-item>
          <v-divider v-if="i < rows.length - 1" class="ms-14" />
        </template>
      </v-list>
    </v-card>

    <v-card v-else>
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-check-circle-outline" size="24" /></div>
        <div class="aa-empty-title">没有待处理的事</div>
        <div class="aa-empty-desc">待办只来自你主动创建的任务和你发起的注册流程。</div>
      </div>
    </v-card>

    <AaSheet
      v-model="addOpen"
      title="新建任务"
      subtitle="给自己记一条要处理的事，可以挂到某个账号上。"
      submit-text="创建任务"
      submit-test-id="todo-save"
      :busy="addBusy"
      @submit="submitAdd"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">任务名称 <span class="aa-req">*</span></div>
          <v-text-field v-model="addForm.title" label="例如：三天后更换恢复邮箱" hide-details="auto" data-testid="todo-title" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">要做什么</div>
          <v-text-field v-model="addForm.action" label="具体动作" hide-details="auto" data-testid="todo-action" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">完成条件</div>
          <v-text-field v-model="addForm.doneWhen" label="满足什么条件算完成" hide-details="auto" data-testid="todo-done-when" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">挂到哪个账号（可选）</div>
          <v-select
            v-model="addForm.targetId"
            :items="[{ title: '不挂到具体账号', value: '' }, ...accounts.map((a) => ({ title: a.nickname, value: a.id }))]"
            label="选择账号"
            filterable
            hide-details="auto"
            data-testid="todo-target"
          />
        </div>
      </div>
      <v-alert v-if="addError" type="error" variant="tonal" density="compact" class="mt-3">{{ addError }}</v-alert>
    </AaSheet>

    <v-snackbar v-model="snack.show" color="primary" timeout="3000">{{ snack.text }}</v-snackbar>
  </div>
</template>
