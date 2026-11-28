import {
  DEFAULT_KDF,
  b64,
  decrypt,
  deriveKek,
  encrypt,
  fromUtf8,
  importDek,
  newRecoveryKey,
  normalizeRecoveryKey,
  randomBytes,
  unb64,
  utf8,
  type CipherBlob,
  type KdfParams
} from './crypto'

const VERIFIER_TEXT = 'account-atlas|vault|v1'

export interface VaultConfig {
  version: 1
  kdf: KdfParams
  salt: string
  recoverySalt: string
  wrappedPass: CipherBlob
  wrappedRecovery: CipherBlob
  verifier: CipherBlob
}

/** DEK 只存在于内存，锁定时清空 */
let dekKey: CryptoKey | null = null

export function isUnlocked(): boolean {
  return dekKey !== null
}

export function lockVault(): void {
  dekKey = null
}

export async function createVault(passphrase: string): Promise<{ config: VaultConfig; recoveryKey: string }> {
  if (passphrase.length < 8) throw new Error('口令至少 8 位')

  const dekRaw = randomBytes(32)
  const dek = await importDek(dekRaw)
  const salt = randomBytes(16)
  const recoverySalt = randomBytes(16)
  const recoveryKey = newRecoveryKey()

  const kekPass = await deriveKek(passphrase, salt)
  const kekRecovery = await deriveKek(normalizeRecoveryKey(recoveryKey), recoverySalt)

  const config: VaultConfig = {
    version: 1,
    kdf: DEFAULT_KDF,
    salt: b64(salt),
    recoverySalt: b64(recoverySalt),
    wrappedPass: await encrypt(kekPass, dekRaw),
    wrappedRecovery: await encrypt(kekRecovery, dekRaw),
    verifier: await encrypt(dek, utf8(VERIFIER_TEXT))
  }

  dekKey = dek
  return { config, recoveryKey }
}

async function verifyAndMount(dek: CryptoKey, config: VaultConfig): Promise<void> {
  const text = fromUtf8(await decrypt(dek, config.verifier))
  if (text !== VERIFIER_TEXT) throw new Error('保险库校验失败')
  dekKey = dek
}

export async function unlockVault(passphrase: string, config: VaultConfig): Promise<void> {
  const kek = await deriveKek(passphrase, unb64(config.salt), config.kdf)
  const raw = await decrypt(kek, config.wrappedPass)
  const dek = await importDek(raw)
  await verifyAndMount(dek, config)
}

export async function unlockWithRecoveryKey(recoveryKey: string, config: VaultConfig): Promise<void> {
  const kek = await deriveKek(normalizeRecoveryKey(recoveryKey), unb64(config.recoverySalt), config.kdf)
  const raw = await decrypt(kek, config.wrappedRecovery)
  const dek = await importDek(raw)
  await verifyAndMount(dek, config)
}

/** 每条密文用 AAD 绑定自己的 id，防止被挪用到别的条目 */
export async function sealItem(itemId: string, plaintext: string): Promise<CipherBlob> {
  if (!dekKey) throw new Error('保险库未解锁')
  return encrypt(dekKey, utf8(plaintext), itemId)
}

export async function openItem(itemId: string, blob: CipherBlob): Promise<string> {
  if (!dekKey) throw new Error('保险库未解锁')
  return fromUtf8(await decrypt(dekKey, blob, itemId))
}
