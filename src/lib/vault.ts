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

/**
 * 换口令：只重新包裹 DEK，不动 DEK 本身。
 * 因此已加密的条目不用重写，恢复密钥也仍然有效（它包的是同一把 DEK）。
 * 盐同时换新，避免新旧口令共用同一份派生盐。
 */
export async function rewrapWithNewPassphrase(
  oldPassphrase: string,
  newPassphrase: string,
  config: VaultConfig
): Promise<VaultConfig> {
  if (newPassphrase.length < 8) throw new Error('新口令至少 8 位')

  const oldKek = await deriveKek(oldPassphrase, unb64(config.salt), config.kdf)
  let dekRaw: Uint8Array<ArrayBuffer>
  try {
    dekRaw = await decrypt(oldKek, config.wrappedPass)
  } catch {
    throw new Error('旧口令不正确')
  }

  const dek = await importDek(dekRaw)
  const check = fromUtf8(await decrypt(dek, config.verifier))
  if (check !== VERIFIER_TEXT) throw new Error('旧口令不正确')

  const salt = randomBytes(16)
  const newKek = await deriveKek(newPassphrase, salt, config.kdf)
  return {
    ...config,
    salt: b64(salt),
    wrappedPass: await encrypt(newKek, dekRaw)
  }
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
