<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useVaultStore } from '../stores/vault'
import { insertVaultItem, listVaultItemsFor, deleteVaultItem, VAULT_ITEM_LABEL, type VaultItemRow, type VaultItemType } from '../lib/vaultApi'
import { openItem, sealItem } from '../lib/vault'
import { copyWithClear } from '../lib/clipboard'
import { startCameraScan, decodeQrFromFile, type CameraScanner } from '../lib/qr'
import { totpCode, parseOtpauth, buildOtpauthUri, type TotpParams } from '../lib/totp'

const props = defineProps<{ ownerId: string }>()
const vault = useVaultStore()
const router = useRouter()

const items = ref<VaultItemRow[]>([])
const revealed = ref<Record<string, string>>({})
const codes = ref<Record<string, { code: string; remaining: number }>>({})
const error = ref('')
const busy = ref(false)
const addOpen = ref(false)
const addType = ref<VaultItemType>('password')
const label = ref('')
const value = ref('')
const totpTab = ref<'scan' | 'image' | 'manual'>('scan')
const manual = ref({ issuer: '', account: '', secret: '' })
const qrParams = ref<TotpParams | null>(null)
const scanning = ref(false)

const fileInput = ref<HTMLInputElement | null>(null)
const videoEl = ref<HTMLVideoElement | null>(null)
let scanner: CameraScanner | null = null
let timer = 0

const canUseVault = computed(() => Boolean(vault.config) && vault.unlocked)

async function load() {
  if (!canUseVault.value) {
    items.value = []
    return
  }
  error.value = ''
  try {
    items.value = await listVaultItemsFor('account', props.ownerId)
    await refreshCodes()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  }
}

async function refreshCodes() {
  for (const item of items.value) {
    if (item.item_type !== 'totp') continue
    try {
      const payload = JSON.parse(await openItem(item.id, { iv: item.cipher_iv, ct: item.cipher_ct })) as TotpParams
      codes.value[item.id] = await totpCode(payload)
    } catch {
      codes.value[item.id] = { code: '——', remaining: 0 }
    }
  }
}

function startTicker() {
  window.clearInterval(timer)
  timer = window.setInterval(() => {
    if (canUseVault.value && items.value.some((i) => i.item_type === 'totp')) void refreshCodes()
  }, 1000)
}

async function toggleReveal(item: VaultItemRow) {
  if (revealed.value[item.id]) {
    const next = { ...revealed.value }
    delete next[item.id]
    revealed.value = next
    return
  }
  try {
    const text = await openItem(item.id, { iv: item.cipher_iv, ct: item.cipher_ct })
    revealed.value = { ...revealed.value, [item.id]: item.item_type === 'totp' ? '已加密保存' : text }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '解密失败'
  }
}

async function copy(item: VaultItemRow) {
  try {
    let text = ''
    if (item.item_type === 'totp') text = codes.value[item.id]?.code ?? ''
    else text = await openItem(item.id, { iv: item.cipher_iv, ct: item.cipher_ct })
    if (!text) throw new Error('没有可复制的内容')
    await copyWithClear(text, 30)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '复制失败'
  }
}

async function remove(item: VaultItemRow) {
  if (!window.confirm(`删除「${item.label}」？`)) return
  await deleteVaultItem(item.id)
  await load()
}

function uid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `v-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function openAdd() {
  addType.value = 'password'
  label.value = ''
  value.value = ''
  manual.value = { issuer: '', account: '', secret: '' }
  qrParams.value = null
  totpTab.value = 'scan'
  error.value = ''
  addOpen.value = true
}

async function save() {
  error.value = ''
  busy.value = true
  try {
    let payload = value.value
    let finalLabel = label.value.trim()
    if (addType.value === 'totp') {
      const params: TotpParams =
        qrParams.value ??
        {
          secret: manual.value.secret.trim().toUpperCase(),
          issuer: manual.value.issuer.trim(),
          account: manual.value.account.trim(),
          digits: 6,
          period: 30,
          algorithm: 'SHA1'
        }
      if (!params.secret) throw new Error('请扫码或填写密钥')
      parseOtpauth(buildOtpauthUri(params))
      payload = JSON.stringify(params)
      finalLabel = finalLabel || `${params.issuer || '验证码器'}${params.account ? ' · ' + params.account : ''}`
    }
    if (!finalLabel) throw new Error('标题不能为空')
    if (addType.value !== 'totp' && !payload.trim()) throw new Error('内容不能为空')
    const id = uid()
    const blob = await sealItem(id, payload)
    await insertVaultItem({ id, type: addType.value, label: finalLabel, iv: blob.iv, ct: blob.ct, ownerType: 'account', ownerId: props.ownerId })
    addOpen.value = false
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    busy.value = false
  }
}

async function startScan() {
  error.value = ''
  if (!videoEl.value) return
  try {
    scanning.value = true
    scanner = await startCameraScan(videoEl.value, (params) => {
      qrParams.value = params
      scanning.value = false
    })
  } catch (e) {
    scanning.value = false
    error.value = e instanceof Error ? e.message : '无法打开摄像头'
  }
}

function stopScan() {
  scanner?.stop()
  scanner = null
  scanning.value = false
}

function pickImage() {
  fileInput.value?.click()
}

async function onImage(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    qrParams.value = await decodeQrFromFile(file)
    error.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : '识别失败'
  }
}

function closeDialog() {
  stopScan()
  addOpen.value = false
}

watch(canUseVault, () => void load())
onMounted(() => {
  void load()
  startTicker()
})
onBeforeUnmount(() => {
  stopScan()
  window.clearInterval(timer)
})
</script>

<template>
  <v-card class="pa-4">
    <div class="d-flex align-center">
      <v-icon icon="mdi-shield-lock-outline" size="20" class="me-2" style="color: #188038" />
      <span class="text-body-1 font-weight-bold">安全资料</span>
      <v-spacer />
      <v-btn v-if="canUseVault" variant="text" size="small" color="primary" prepend-icon="mdi-plus" @click="openAdd">添加</v-btn>
    </div>
    <v-divider class="my-3" />

    <div v-if="!vault.config" class="d-flex align-center">
      <span class="aa-subtitle flex-grow-1">先创建保险库，密码与验证码都保存在密文里。</span>
      <v-btn variant="text" size="small" color="primary" @click="router.push('/vault')">去创建</v-btn>
    </div>

    <div v-else-if="!vault.unlocked" class="d-flex align-center">
      <span class="aa-subtitle flex-grow-1">保险库已锁定，解锁后才能读取密码与验证码。</span>
      <v-btn variant="text" size="small" color="primary" @click="router.push('/vault')">去解锁</v-btn>
    </div>

    <div v-else-if="items.length">
      <div v-for="(item, i) in items" :key="item.id" class="py-3" :style="i < items.length - 1 ? 'border-bottom: 1px solid var(--aa-border)' : ''">
        <div class="d-flex align-center">
          <div class="flex-grow-1" style="min-width: 0; padding-right: 8px">
            <div class="text-body-2 font-weight-medium" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{ item.label }}</div>
            <div class="aa-subtitle">{{ VAULT_ITEM_LABEL[item.item_type] }}</div>
          </div>
          <template v-if="item.item_type === 'totp'">
            <div class="mono aa-totp-code me-2" style="font-size: 20px; letter-spacing: 0.12em">{{ codes[item.id]?.code ?? '——————' }}</div>
            <v-chip size="x-small" class="aa-chip">{{ codes[item.id]?.remaining ?? 0 }}s</v-chip>
          </template>
          <div v-else class="mono me-2" style="font-size: 13px">{{ revealed[item.id] ?? '••••••••' }}</div>
          <v-btn v-if="item.item_type !== 'totp'" icon="mdi-eye-outline" size="small" variant="text" class="aa-reveal" @click="toggleReveal(item)"  aria-label="显示或隐藏" />
          <v-btn icon="mdi-content-copy" size="small" variant="text" @click="copy(item)"  aria-label="复制" />
          <v-btn icon="mdi-delete-outline" size="small" variant="text" class="aa-icon-muted" @click="remove(item)"  aria-label="删除" />
        </div>
      </div>
    </div>

    <div v-else class="aa-subtitle py-2">还没有安全资料。可以存密码，也可以扫码绑定 2FA 验证码器。</div>
    <div v-if="error" class="aa-subtitle mt-2" style="color: var(--aa-danger)">{{ error }}</div>
  </v-card>

  <v-dialog v-model="addOpen" persistent max-width="460">
    <v-card>
      <v-card-title class="text-body-1 font-weight-bold pt-5 px-5">添加安全资料</v-card-title>
      <v-card-text class="px-5">
        <v-select
          v-model="addType"
          label="类型"
          :items="[
            { title: '密码', value: 'password' },
            { title: '验证码器（TOTP）', value: 'totp' },
            { title: '恢复码', value: 'recovery_code' }
          ]"
        />

        <template v-if="addType !== 'totp'">
          <v-text-field v-model="label" label="标题" placeholder="例如 登录密码" />
          <v-textarea v-model="value" label="内容" rows="3" spellcheck="false" />
        </template>

        <template v-else>
          <v-tabs v-model="totpTab" grow density="compact" class="mb-3">
            <v-tab value="scan">扫码</v-tab>
            <v-tab value="image">图片</v-tab>
            <v-tab value="manual">手输</v-tab>
          </v-tabs>

          <div v-if="totpTab === 'scan'">
            <video ref="videoEl" style="width: 100%; border-radius: 12px; background: #000" muted playsinline />
            <div class="d-flex mt-2" style="gap: 8px">
              <v-btn size="small" variant="tonal" @click="startScan">打开摄像头</v-btn>
              <v-btn size="small" variant="text" @click="stopScan">停止</v-btn>
            </div>
            <div class="aa-subtitle mt-2">需要 HTTPS 或 localhost；手机上用 IP 访问时请改用「图片」。</div>
          </div>

          <div v-else-if="totpTab === 'image'">
            <input ref="fileInput" type="file" accept="image/*" style="display: none" @change="onImage" />
            <v-btn variant="tonal" prepend-icon="mdi-plus" @click="pickImage">选择二维码图片</v-btn>
          </div>

          <div v-else>
            <v-text-field v-model="manual.issuer" label="平台" placeholder="GitHub" />
            <v-text-field v-model="manual.account" label="账号" placeholder="you@example.com" />
            <v-text-field v-model="manual.secret" label="密钥（Base32）" placeholder="JBSWY3DPEHPK3PXP" />
          </div>

          <v-alert v-if="qrParams" type="success" variant="tonal" density="compact" class="mt-2">
            已识别：{{ qrParams.issuer || '未命名' }} {{ qrParams.account }}
          </v-alert>
        </template>

        <v-text-field v-if="addType === 'totp'" v-model="label" label="标题（可选）" class="mt-3" />
        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-2">{{ error }}</v-alert>
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="closeDialog">取消</v-btn>
        <v-btn color="primary" :loading="busy" @click="save">加密保存</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
