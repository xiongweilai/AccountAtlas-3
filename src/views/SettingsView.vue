<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import { SYNC_LABEL, syncStatus } from '../lib/sync'
import { computed } from 'vue'
import AaSheet from '../components/AaSheet.vue'
import { useRouter } from 'vue-router'
import { hasConfig } from '../lib/supabase'
import { useSessionStore } from '../stores/session'
import { useThemeStore, type ThemeMode } from '../stores/theme'
import { ref } from 'vue'

const session = useSessionStore()
const theme = useThemeStore()
const router = useRouter()

const themeOptions: { label: string; value: ThemeMode }[] = [
  { label: '跟随系统', value: 'auto' },
  { label: '浅色', value: 'light' },
  { label: '深色', value: 'dark' }
]

const pwOpen = ref(false)
const pwBusy = ref(false)
const pwError = ref('')
const pwNotice = ref('')
const pwForm = ref({ current: '', next: '', confirm: '' })

function openPassword() {
  pwForm.value = { current: '', next: '', confirm: '' }
  pwError.value = ''
  pwNotice.value = ''
  pwOpen.value = true
}

async function submitPassword() {
  pwError.value = ''
  if (pwForm.value.next !== pwForm.value.confirm) {
    pwError.value = '两次输入不一致'
    return
  }
  pwBusy.value = true
  try {
    await session.changePassword(pwForm.value.current, pwForm.value.next)
    pwOpen.value = false
    pwForm.value = { current: '', next: '', confirm: '' }
    pwNotice.value = '登录密码已更新，下次登录请使用新密码。'
  } catch (e) {
    pwError.value = friendlyError(e, '修改失败')
  } finally {
    pwBusy.value = false
  }
}

async function signOut() {
  await session.signOut()
  router.replace('/login')
}
</script>

<template>
  <div class="aa-page">
    <h1 class="text-h5 font-weight-bold mb-5">设置</h1>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">外观</p>
    <v-card class="mb-5">
      <v-card-text>
        <div class="text-body-2 font-weight-medium">主题</div>
        <div class="aa-subtitle mb-3">跟随系统时，随设备的深浅色设置自动切换</div>
        <v-btn-toggle
          :model-value="theme.mode"
          density="compact"
          variant="outlined"
          divided
          mandatory
          class="d-flex w-100"
          @update:model-value="(v) => v && theme.set(v as ThemeMode)"
        >
          <v-btn v-for="o in themeOptions" :key="o.value" :value="o.value" size="small" class="flex-grow-1 text-none">
            {{ o.label }}
          </v-btn>
        </v-btn-toggle>
      </v-card-text>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">账号</p>
    <v-card class="mb-5">
      <v-list>
        <v-list-item prepend-icon="mdi-account-outline" title="登录邮箱" :subtitle="session.email || '未登录'" />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-cloud-outline"
          title="云端"
          :subtitle="hasConfig ? 'Supabase 已连接 · ca-central-1' : '未配置'"
        />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-lock-outline"
          title="修改登录密码"
          subtitle="进入 Atlas 的登录密码（与保险库口令相互独立）"
          data-testid="password-open"
          @click="openPassword"
        />
      </v-list>
      <v-card-actions class="px-4 pb-4">
        <v-alert v-if="pwNotice" type="success" variant="tonal" density="compact" class="mb-3" data-testid="password-notice">
          {{ pwNotice }}
        </v-alert>
        <v-btn block variant="tonal" color="error" prepend-icon="mdi-logout" @click="signOut">退出登录</v-btn>
      </v-card-actions>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">同步</p>
    <v-card class="mb-5">
      <v-list>
        <v-list-item
          prepend-icon="mdi-cloud-sync-outline"
          :title="SYNC_LABEL[syncStatus.state]"
          :subtitle="syncStatus.state === 'failed'
            ? syncStatus.message || '写入云端失败，请重试'
            : syncStatus.at
              ? '最近一次写入：' + new Date(syncStatus.at).toLocaleTimeString('zh-CN')
              : '还没有发生过写入'"
          :data-testid="'sync-state'"
        >
          <template #append>
            <v-chip
              size="small"
              :class="syncStatus.state === 'failed' ? 'aa-chip-warn' : syncStatus.state === 'synced' ? 'aa-chip-ok' : 'aa-chip'"
              :data-testid="'sync-state-chip'"
            >
              {{ SYNC_LABEL[syncStatus.state] }}
            </v-chip>
          </template>
        </v-list-item>
      </v-list>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">数据</p>
    <v-card class="mb-5">
      <v-list>
        <v-list-item
          prepend-icon="mdi-database-arrow-down-outline"
          title="导入与备份"
          subtitle="表格导入、导出与从备份恢复"
          @click="router.push('/data')"
        />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-clipboard-text-outline"
          title="待办"
          subtitle="该补的、该验证的"
          @click="router.push('/todos')"
        />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-link-variant"
          title="关联中心"
          subtitle="登录 / 绑定 / 恢复关系，列表与关系图"
          @click="router.push('/relations')"
        />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-magnify"
          title="全局搜索"
          subtitle="按名称、地址、用户标识查"
          @click="router.push('/search')"
        />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-circle"
          title="标签"
          subtitle="按自己的习惯分类"
          @click="router.push('/tags')"
        />
        <v-divider class="ms-16" />
        <v-list-item
          prepend-icon="mdi-delete-restore-outline"
          title="回收站"
          subtitle="恢复或彻底删除已删的软件、账号、邮箱"
          @click="router.push('/trash')"
        />
      </v-list>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">安全</p>
    <v-card class="mb-5">
      <v-list>
        <v-list-item
          prepend-icon="mdi-shield-lock-outline"
          title="保险库"
          subtitle="Argon2id 派生 · AES-256-GCM · 密文上云"
          @click="router.push('/vault')"
        />
      </v-list>
    </v-card>

    <v-alert type="info" variant="tonal" density="compact" icon="mdi-information-outline">
      Account Atlas 3 · 17 张表全部启用行级权限（RLS），只有你能读写自己的数据；保险库内容在浏览器内加密后才上云。
    </v-alert>

    <AaSheet
      v-model="pwOpen"
      title="修改登录密码"
      subtitle="这是进入 Atlas 的密码；保险库口令是另一套，需要在保险库页单独修改。"
      submit-text="保存密码"
      submit-test-id="password-save"
      :busy="pwBusy"
      @submit="submitPassword"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">1. 当前密码 <span class="aa-req">*</span></div>
          <v-text-field
            v-model="pwForm.current"
            label="当前密码"
            type="password"
            autocomplete="current-password"
            hide-details="auto"
            data-testid="password-current"
          />
        </div>
        <div>
          <div class="aa-section-label">2. 新密码（至少 8 位）</div>
          <v-text-field
            v-model="pwForm.next"
            label="新密码"
            type="password"
            autocomplete="new-password"
            hide-details="auto"
            data-testid="password-next"
          />
        </div>
        <div>
          <div class="aa-section-label">再输入一次</div>
          <v-text-field
            v-model="pwForm.confirm"
            label="确认新密码"
            type="password"
            autocomplete="new-password"
            hide-details="auto"
            data-testid="password-confirm"
          />
        </div>
      </div>
      <v-alert v-if="pwError" type="error" variant="tonal" density="compact" class="mt-3">{{ pwError }}</v-alert>
    </AaSheet>
  </div>
</template>
