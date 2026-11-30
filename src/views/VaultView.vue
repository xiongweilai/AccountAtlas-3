<script setup lang="ts">
import { friendlyError } from '../lib/errors'
import AaSheet from '../components/AaSheet.vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useVaultStore } from '../stores/vault'
import { VAULT_ITEM_LABEL, type VaultItemType } from '../lib/vaultApi'
import { copyWithClear } from '../lib/clipboard'
import { totpCode, type TotpParams } from '../lib/totp'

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
const notice = ref('')

const changeOpen = ref(false)
const changeBusy = ref(false)
const changeError = ref('')
const changeForm = ref({ old: '', next: '', confirm: '' })

/** TOTP 条目的实时验证码：解锁状态下每秒刷新，锁定时清空 */
const codes = ref<Record<string, { code: string; remaining: number }>>({})
let ticker = 0

async function refreshCodes() {
  if (!vault.unlocked) return
  for (const item of vault.items) {
    if (item.item_type !== 'totp') continue
    try {
      const payload = JSON.parse(await vault.reveal(item.id)) as TotpParams
      codes.value[item.id] = await totpCode(payload)
    } catch {
      codes.value[item.id] = { code: '——', remaining: 0 }
    }
  }
}

function startTicker() {
  window.clearInterval(ticker)
  ticker = window.setInterval(() => {
    if (vault.unlocked && vault.items.some((i) => i.item_type === 'totp')) void refreshCodes()
  }, 1000)
}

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
    error.value = friendlyError(e, '创建失败')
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
    await refreshCodes()
  } catch (e) {
    addError.value = friendlyError(e, '保存失败')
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
    error.value = friendlyError(e, '无法解密')
  }
}

async function copyItem(id: string) {
  try {
    // TOTP 复制的是"当前验证码"，不是密钥本身——否则粘到别处是个不能用的字符串
    const item = vault.items.find((i) => i.id === id)
    const text = item?.item_type === 'totp' ? (codes.value[id]?.code ?? '') : await vault.reveal(id)
    if (!text) throw new Error('验证码还没算出来，稍等一下')
    await copyWithClear(text, 30)
  } catch (e) {
    error.value = friendlyError(e, '复制失败')
  }
}

async function removeItem(id: string) {
  if (!window.confirm('删除这条密文？删除后只能靠备份恢复。')) return
  await vault.remove(id)
}

async function copyRecoveryKey() {
  await copyWithClear(vault.recoveryKey, 0)
}

async function submitChange() {
  changeError.value = ''
  notice.value = ''
  if (changeForm.value.next.length < 8) {
    changeError.value = '新口令至少 8 位'
    return
  }
  if (changeForm.value.next !== changeForm.value.confirm) {
    changeError.value = '两次输入不一致'
    return
  }
  changeBusy.value = true
  try {
    await vault.changePassphrase(changeForm.value.old, changeForm.value.next)
    changeOpen.value = false
    changeForm.value = { old: '', next: '', confirm: '' }
    notice.value = '安全口令已更新，已加密的条目无需重新加密。'
  } catch (e) {
    changeError.value = friendlyError(e, '修改失败')
  } finally {
    changeBusy.value = false
  }
}

onMounted(async () => {
  // ready 只表示"配置读过了"；每次回到页面都要重新拉一次列表，
  // 否则在别处删/恢复的条目在这页看不到变化。
  if (!vault.ready) await vault.init()
  else if (vault.unlocked) await vault.refresh()
  startTicker()
  if (vault.unlocked) void refreshCodes()
})

onBeforeUnmount(() => {
  window.clearInterval(ticker)
})
</script>

<template>
  <div class="aa-page">
    <header class="d-flex align-center mb-4">
      <v-btn icon="mdi-chevron-left" variant="text" size="small" @click="router.back()"  aria-label="返回" />
      <div class="mx-auto text-center">
        <div class="text-body-2 font-weight-medium" style="color: var(--aa-text-2)">安全保险库</div>
      </div>
      <v-btn icon="mdi-lock-outline" variant="text" size="small" :disabled="!vault.unlocked" @click="vault.lock()"  aria-label="锁定保险库" />
    </header>

    <h1 class="aa-sr-only">保险库</h1>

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
      <v-text-field v-model="pass" label="安全口令（至少 8 位）" type="password" autocomplete="new-password" data-testid="vault-pass" />
      <v-text-field
        v-model="confirmPass"
        label="再输入一次"
        type="password"
        autocomplete="new-password"
        data-testid="vault-pass-confirm"
      />
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
      <v-btn block color="primary" size="large" :loading="busy" data-testid="vault-create" @click="create">创建保险库</v-btn>
    </v-card>

    <!-- 一次性恢复密钥 -->
    <v-card v-else-if="vault.recoveryKey" class="pa-5">
      <div class="text-body-1 font-weight-bold mb-1">这是你的恢复密钥</div>
      <div class="aa-subtitle mb-4">只显示这一次。抄写到离线位置，不要截图存在网盘里。</div>
      <div class="pa-4 mb-4" style="background: #1d1d1f; border-radius: 12px; text-align: center">
        <span class="mono" style="color: #fff; letter-spacing: 0.12em; font-size: 15px" data-testid="vault-recovery-key">{{
          vault.recoveryKey
        }}</span>
      </div>
      <div class="d-flex" style="gap: 10px">
        <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-content-copy" @click="copyRecoveryKey">复制</v-btn>
        <v-btn color="primary" class="flex-grow-1" data-testid="vault-recovery-saved" @click="vault.recoveryKey = ''">我已保存</v-btn>
      </div>
    </v-card>

    <!-- 解锁 -->
    <v-card v-else-if="!vault.unlocked" class="pa-5">
      <v-tabs v-model="mode" grow density="compact" class="mb-4">
        <v-tab value="pass">安全口令</v-tab>
        <v-tab value="recovery">恢复密钥</v-tab>
      </v-tabs>
      <v-text-field
        v-if="mode === 'pass'"
        v-model="pass"
        label="安全口令"
        type="password"
        autocomplete="current-password"
        data-testid="vault-unlock-pass"
        @keyup.enter="unlock"
      />
      <v-text-field
        v-else
        v-model="recoveryInput"
        label="恢复密钥"
        placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX"
        data-testid="vault-unlock-recovery"
        @keyup.enter="unlock"
      />
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3" data-testid="vault-error">{{ error }}</v-alert>
      <v-btn block color="primary" size="large" :loading="busy" data-testid="vault-unlock" @click="unlock">解锁</v-btn>
      <div class="aa-subtitle mt-3" style="text-align: center">15 分钟无操作会自动锁定</div>
    </v-card>

    <!-- 已解锁 -->
    <template v-else>
      <div class="d-flex align-center mb-2">
        <h2 class="aa-h2">密文条目</h2>
        <v-spacer />
        <v-btn variant="text" size="small" color="primary" prepend-icon="mdi-plus" data-testid="vault-add" @click="addOpen = true">新增</v-btn>
      </div>

      <v-card v-if="vault.items.length" class="mb-4">
        <v-list>
          <template v-for="(item, i) in vault.items" :key="item.id">
            <v-list-item>
              <template #prepend>
                <v-avatar size="40" color="var(--aa-surface-2)">
                  <v-icon icon="mdi-key-outline" size="18" style="color: var(--aa-text-2)" />
                </v-avatar>
              </template>
              <v-list-item-title>{{ item.label }}</v-list-item-title>
              <v-list-item-subtitle>
                <template v-if="item.item_type === 'totp'">
                  {{ VAULT_ITEM_LABEL[item.item_type] }} ·
                  <span class="mono" data-testid="vault-totp-code" style="letter-spacing: 0.1em">{{
                    codes[item.id]?.code ?? '——————'
                  }}</span>
                  <span class="ms-1" data-testid="vault-totp-remaining">{{ codes[item.id]?.remaining ?? 0 }}s</span>
                </template>
                <template v-else>
                  {{ VAULT_ITEM_LABEL[item.item_type] }} ·
                  {{ revealId === item.id ? revealed : '••••••••' }}
                </template>
              </v-list-item-subtitle>
              <template #append>
                <v-btn
                  v-if="item.item_type !== 'totp'"
                  icon="mdi-eye-outline"
                  size="small"
                  variant="text"
                  data-testid="vault-reveal"
                  @click="reveal(item.id)"
                  aria-label="显示或隐藏"
                />
                <v-btn icon="mdi-content-copy" size="small" variant="text" data-testid="vault-copy" @click="copyItem(item.id)"  aria-label="复制" />
                <v-btn icon="mdi-delete-outline" size="small" variant="text" class="aa-icon-muted" data-testid="vault-item-delete" @click="removeItem(item.id)"  aria-label="删除" />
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
      <v-alert v-if="notice" type="success" variant="tonal" density="compact" class="mb-3" data-testid="vault-notice">{{ notice }}</v-alert>
      <v-btn block variant="text" prepend-icon="mdi-lock-outline" class="mb-2" data-testid="vault-change-pass" @click="changeOpen = true">
        修改安全口令
      </v-btn>
      <v-btn block variant="outlined" prepend-icon="mdi-lock-outline" data-testid="vault-lock" @click="vault.lock()">立即锁定</v-btn>
    </template>

    <AaSheet
      v-model="addOpen"
      title="新增密文"
      subtitle="内容在浏览器里加密后才上云，密钥不会离开这台设备。"
      submit-text="加密保存"
      submit-test-id="vault-item-save"
      :busy="busy"
      @submit="addItem"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">1. 类型</div>
          <v-select
            v-model="form.type"
            :items="Object.entries(VAULT_ITEM_LABEL).map(([value, title]) => ({ value, title }))"
            hide-details="auto"
            data-testid="vault-item-type"
          />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">2. 标题</div>
          <v-text-field v-model="form.label" label="例如：GitHub 恢复码" hide-details="auto" data-testid="vault-item-label" />
        </div>
        <div class="aa-span-2">
          <div class="aa-section-label">3. 内容</div>
          <v-textarea v-model="form.content" label="粘贴密码 / 恢复码 / 密钥" rows="4" spellcheck="false" hide-details="auto" data-testid="vault-item-content" />
        </div>
      </div>
      <v-alert v-if="addError" type="error" variant="tonal" density="compact" class="mt-3">{{ addError }}</v-alert>
    </AaSheet>

    <AaSheet
      v-model="changeOpen"
      title="修改安全口令"
      subtitle="只重新包裹密钥，已加密的条目不会重写；恢复密钥仍然有效。"
      submit-text="保存新口令"
      submit-test-id="vault-change-save"
      :busy="changeBusy"
      @submit="submitChange"
    >
      <div class="aa-form-grid">
        <div class="aa-span-2">
          <div class="aa-section-label">1. 当前口令 <span class="aa-req">*</span></div>
          <v-text-field v-model="changeForm.old" label="当前口令" type="password" hide-details="auto" data-testid="vault-old-pass" />
        </div>
        <div>
          <div class="aa-section-label">2. 新口令（至少 8 位）</div>
          <v-text-field v-model="changeForm.next" label="新口令" type="password" hide-details="auto" data-testid="vault-new-pass" />
        </div>
        <div>
          <div class="aa-section-label">再输入一次</div>
          <v-text-field v-model="changeForm.confirm" label="确认新口令" type="password" hide-details="auto" data-testid="vault-new-pass-confirm" />
        </div>
      </div>
      <v-alert v-if="changeError" type="error" variant="tonal" density="compact" class="mt-3">{{ changeError }}</v-alert>
    </AaSheet>
  </div>
</template>
