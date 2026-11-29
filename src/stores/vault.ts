import { defineStore } from 'pinia'
import {
  createVault,
  isUnlocked,
  lockVault,
  openItem,
  rewrapWithNewPassphrase,
  sealItem,
  unlockVault,
  unlockWithRecoveryKey,
  type VaultConfig
} from '../lib/vault'
import {
  deleteVaultItem,
  insertVaultItem,
  listVaultItems,
  loadVaultConfig,
  saveVaultConfig,
  type VaultItemRow,
  type VaultItemType
} from '../lib/vaultApi'

function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const useVaultStore = defineStore('vault', {
  state: () => ({
    config: null as VaultConfig | null,
    unlocked: false,
    items: [] as VaultItemRow[],
    recoveryKey: '',
    lastActivity: Date.now(),
    ready: false
  }),

  actions: {
    async init() {
      this.config = await loadVaultConfig()
      this.unlocked = isUnlocked()
      if (this.unlocked) await this.refresh()
      this.ready = true
    },

    async create(passphrase: string) {
      const { config, recoveryKey } = await createVault(passphrase)
      await saveVaultConfig(config)
      this.config = config
      this.recoveryKey = recoveryKey
      this.unlocked = true
      this.touch()
      await this.refresh()
    },

    async unlock(passphrase: string) {
      if (!this.config) throw new Error('还没有创建保险库')
      await unlockVault(passphrase, this.config)
      this.unlocked = true
      this.touch()
      await this.refresh()
    },

    async unlockWithRecovery(key: string) {
      if (!this.config) throw new Error('还没有创建保险库')
      await unlockWithRecoveryKey(key, this.config)
      this.unlocked = true
      this.touch()
      await this.refresh()
    },

    lock() {
      lockVault()
      this.unlocked = false
      this.items = []
      this.recoveryKey = ''
    },

    async changePassphrase(oldPassphrase: string, newPassphrase: string) {
      if (!this.config) throw new Error('还没有创建保险库')
      const next = await rewrapWithNewPassphrase(oldPassphrase, newPassphrase, this.config)
      await saveVaultConfig(next)
      this.config = next
      this.touch()
    },

    touch() {
      this.lastActivity = Date.now()
    },

    /** 无操作超过 minutes 自动锁定 */
    checkAutoLock(minutes = 15) {
      if (!this.unlocked) return false
      if (Date.now() - this.lastActivity > minutes * 60_000) {
        this.lock()
        return true
      }
      return false
    },

    async refresh() {
      if (!this.unlocked) return
      this.items = await listVaultItems()
    },

    async addItem(type: VaultItemType, label: string, content: string) {
      const id = uuid()
      const blob = await sealItem(id, content)
      await insertVaultItem({ id, type, label, iv: blob.iv, ct: blob.ct })
      await this.refresh()
    },

    async reveal(id: string): Promise<string> {
      const row = this.items.find((i) => i.id === id)
      if (!row) throw new Error('条目不存在')
      return openItem(row.id, { iv: row.cipher_iv, ct: row.cipher_ct })
    },

    async remove(id: string) {
      await deleteVaultItem(id)
      await this.refresh()
    }
  }
})
