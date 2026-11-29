<script setup lang="ts">
import { useRouter } from 'vue-router'
import { hasConfig } from '../lib/supabase'
import { useSessionStore } from '../stores/session'

const session = useSessionStore()
const router = useRouter()

async function signOut() {
  await session.signOut()
  router.replace('/login')
}
</script>

<template>
  <div class="aa-page">
    <h1 class="text-h5 font-weight-bold mb-5">设置</h1>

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
      </v-list>
      <v-card-actions class="px-4 pb-4">
        <v-btn block variant="tonal" color="error" prepend-icon="mdi-logout" @click="signOut">退出登录</v-btn>
      </v-card-actions>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">数据</p>
    <v-card class="mb-5">
      <v-list>
        <v-list-item prepend-icon="mdi-database-arrow-down-outline" title="导入与备份" subtitle="表格导入、导出与从备份恢复" @click="router.push('/data')" />
        <v-divider class="ms-16" />
        <v-list-item prepend-icon="mdi-clipboard-text-outline" title="待办" subtitle="该补的、该验证的" @click="router.push('/todos')" />
        <v-divider class="ms-16" />
        <v-list-item prepend-icon="mdi-link-variant" title="关联中心" subtitle="登录 / 绑定 / 恢复关系" @click="router.push('/relations')" />
        <v-divider class="ms-16" />
        <v-list-item prepend-icon="mdi-circle" title="标签" subtitle="按自己的习惯分类" @click="router.push('/tags')" />
      </v-list>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">安全</p>
    <v-card class="mb-5">
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-shield-lock-outline" size="24" /></div>
        <div class="aa-empty-title">保险库尚未初始化</div>
        <div class="aa-empty-desc">P2 接入口令、Argon2id 派生、AES-256-GCM 与恢复密钥。</div>
      </div>
    </v-card>

    <p class="text-caption font-weight-medium mb-2" style="color: var(--aa-text-2)">数据</p>
    <v-card class="mb-5">
      <div class="aa-empty">
        <div class="aa-empty-icon"><v-icon icon="mdi-database-arrow-down-outline" size="24" /></div>
        <div class="aa-empty-title">导入与备份</div>
        <div class="aa-empty-desc">P4 接入 XLSX / CSV / JSON / HTML / TXT 智能导入与批次撤销。</div>
      </div>
    </v-card>

    <v-alert type="info" variant="tonal" density="compact" icon="mdi-information-outline">
      Account Atlas 3 · P1 · 所有表启用行级权限，只有本人能读写自己的数据。
    </v-alert>
  </div>
</template>
