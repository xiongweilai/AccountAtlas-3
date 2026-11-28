<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useVaultStore } from '../stores/vault'
import { VAULT_ITEM_LABEL, type VaultItemType } from '../lib/vaultApi'
import { copyWithClear } from '../lib/clipboard'

const vault = useVaultStore()
const router = useRouter()

const mode = ref<'pass' | 'recovery'>('pass')
const pass = ref('')
const confirmPass = ref('')
const recoveryInput = ref('')
const error = ref('')
const busy = ref(false)

const addOpen = ref(false)
const form = ref({ type: 'recovery_code' as VaultItemType, label: '', content: '' })
const addError = ref('')
const revealId = ref('')
const revealed = ref('')

const status = computed(() => (!vault.config ? '尚未创建' : vault.unlocked ? '已解锁' : '已锁定'))

async function create() {
  error.value = ''
  if (pass.value.length < 8) {
    error.value = '口令至少 8 位'
    return
  }
  if (pass.value !== confirmPass.value) {
    error.value = '两次输入不一致'
    return
  }
  busy.value = true
  try {
    await vault.create(pass.value)
    pass.value = ''
    confirmPass.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建失败'
  } finally {
    busy.value = false
  }
}

async function unlock() {
  error.value = ''
  busy.value = true
  try {
    if (mode.value === 'pass') await vault.unlock(pass.value)
    else await vault.unlockWithRecovery(recoveryInput.value)
    pass.value = ''
    recoveryInput.value = ''
  } catch {
    error.value = '口令或恢复密钥不正确'
  } finally {
    busy.value = false
  }
}

async function addItem() {
  addError.value = ''
  if (!form.value.content.trim()) {
    addError.value = '内容不能为空'
    return
  }
  busy.value = true
  try {
    await vault.addItem(form.value.type, form.value.label || VAULT_ITEM_LABEL[form.value.type], form.value.content)
    addOpen.value = false
    form.value = { type: 'recovery_code', label: '', content: '' }
  } catch (e) {
    addError.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    busy.value = false
  }
}

async function reveal(id: string) {
  try {
    if (revealId.value === id) {
      revealId.value = ''
      revealed.value = ''
      return
    }
    revealed.value = await vault.reveal(id)
    revealId.value = id
  } catch (e) {
    error.value = e instanceof Error ? e.message : '无法解密'
  }
}

async function copyItem(id: string) {
  try {
    const text = await vault.reveal(id)
    await copyWithClear(text, 30)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '复制失败'
  }
}

async function removeItem(id: string) {
  if (!window.confirm('删除这条密文？删除后只能靠备份恢复。')) return
  await vault.remove(id)
}

async function copyRecoveryKey() {
  await copyWithClear(vault.recoveryKey, 0)
}

onMounted(async () => {
  if (!vault.ready) await vault.init()
})
</script>

<template>
  <div class="aa-page">
    <header class="d-flex align-center mb-4">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()" />
      <div class="mx-auto text-center">
        <div class="text-body-2 font-weight-medium" style="color: var(--aa-text-2)">安全保险库</div>
      </div>
      <v-btn icon="mdi-lock-outline" variant="text" size="small" :disabled="!vault.unlocked" @click="vault.lock()" />
    </header>

    <v-card class="pa-5 mb-4">
      <div class="d-flex align-center">
        <div class="aa-icon-tile me-3" style="background: #e6f4ea; color: #188038">
          <v-icon icon="mdi-shield-lock-outline" size="22" />
        </div>
        <div class="flex-grow-1">
          <div class="text-body-1 font-weight-bold">恢复码与备用码</div>
          <div class="aa-subtitle">{{ status }} · 云端只保存密文</div>
        </div>
      </div>
    </v-card>

    <!-- 创建 -->
    <v-card v-if="!vault.config" class="pa-5">
      <div class="text-body-1 font-weight-bold mb-1">创建保险库</div>
      <div class="aa-subtitle mb-4">口令只用于派生密钥，不上传、不可找回。忘记口令时只能用恢复密钥。</div>
      <v-text-field v-model="pass" label="安全口令（至少 8 位）" type="password" autocomplete="new-password" />
      <v-text-field v-model="confirmPass" label="再输入一次" type="password" autocomplete="new-password" />
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
      <v-btn block color="primary" size="large" :loading="busy" @click="create">创建保险库</v-btn>
    </v-card>

    <!-- 一次性恢复密钥 -->
    <v-card v-else-if="vault.recoveryKey" class="pa-5">
      <div class="text-body-1 font-weight-bold mb-1">这是你的恢复密钥</div>
      <div class="aa-subtitle mb-4">只显示这一次。抄写到离线位置，不要截图存在网盘里。</div>
      <div class="pa-4 mb-4" style="background: #1d1d1f; border-radius: 12px; text-align: center">
        <span class="mono" style="color: #fff; letter-spacing: 0.12em; font-size: 15px">{{ vault.recoveryKey }}</span>
      </div>
      <div class="d-flex" style="gap: 10px">
        <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-content-copy" @click="copyRecoveryKey">复制</v-btn>
        <v-btn color="primary" class="flex-grow-1" @click="vault.recoveryKey = ''">我已保存</v-btn>
      </div>
    </v-card>

    <!-- 解锁 -->
    <v-card v-else-if="!vault.unlocked" class="pa-5">
      <v-tabs v-model="mode" grow density="compact" class="mb-4">
        <v-tab value="pass">安全口令</v-tab>
        <v-tab value="recovery">恢复密钥</v-tab>
      </v-tabs>
      <v-text-field v-if="mode === 'pass'" v-model="pass" label="安全口令" type="password" autocomplete="current-password" @keyup.enter="unlock" />
      <v-text-field v-else v-model="recoveryInput" label="恢复密钥" placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX" @keyup.enter="unlock" />
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
      <v-btn block color="primary" size="large" :loading="busy" @click="unlock">解锁</v-btn>
      <div class="aa-subtitle mt-3" style="text-align: center">15 分钟无操作会自动锁定</div>
    </v-card>

    <!-- 已解锁 -->
    <template v-else>
      <div class="d-flex align-center mb-2">
        <h2 class="aa-h2">密文条目</h2>
        <v-spacer />
        <v-btn variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="addOpen = true">新增</v-btn>
      </div>

      <v-card v-if="vault.items.length" class="mb-4">
        <v-list>
          <template v-for="(item, i) in vault.items" :key="item.id">
            <v-list-item>
              <template #prepend>
                <v-avatar size="40" color="#F2F2F5">
                  <v-icon icon="mdi-key-outline" size="18" style="color: #6e6e73" />
                </v-avatar>
              </template>
              <v-list-item-title>{{ item.label }}</v-list-item-title>
              <v-list-item-subtitle>
                {{ VAULT_ITEM_LABEL[item.item_type] }} ·
                {{ revealId === item.id ? revealed : '••••••••' }}
              </v-list-item-subtitle>
              <template #append>
                <v-btn icon="mdi-eye-outline" size="small" variant="text" @click="reveal(item.id)" />
                <v-btn icon="mdi-content-copy" size="small" variant="text" @click="copyItem(item.id)" />
                <v-btn icon="mdi-delete-outline" size="small" variant="text" class="aa-icon-muted" @click="removeItem(item.id)" />
              </template>
            </v-list-item>
            <v-divider v-if="i < vault.items.length - 1" class="ms-16" />
          </template>
        </v-list>
      </v-card>

      <v-card v-else class="mb-4">
        <div class="aa-empty">
          <div class="aa-empty-icon"><v-icon icon="mdi-key-outline" size="24" /></div>
          <div class="aa-empty-title">保险库是空的</div>
          <div class="aa-empty-desc">把 2FA 恢复码、备用验证码、令牌存进来，它们只以密文形式离开这台设备。</div>
        </div>
      </v-card>

      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
      <v-btn block variant="outlined" prepend-icon="mdi-lock-outline" @click="vault.lock()">立即锁定</v-btn>
    </template>

    <v-dialog v-model="addOpen" persistent>
      <v-card>
        <v-card-title class="text-body-1 font-weight-bold pt-5 px-5">新增密文</v-card-title>
        <v-card-text class="px-5">
          <v-select
            v-model="form.type"
            label="类型"
            :items="Object.entries(VAULT_ITEM_LABEL).map(([value, title]) => ({ value, title }))"
          />
          <v-text-field v-model="form.label" label="标题" placeholder="例如 GitHub 恢复码" />
          <v-textarea v-model="form.content" label="内容" rows="4" spellcheck="false" />
          <v-alert v-if="addError" type="error" variant="tonal" density="compact">{{ addError }}</v-alert>
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="addOpen = false">取消</v-btn>
          <v-btn color="primary" :loading="busy" @click="addItem">加密保存</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>
