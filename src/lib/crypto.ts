import { argon2id } from '@noble/hashes/argon2.js'

export interface KdfParams {
  m: number
  t: number
  p: number
}

/** OWASP 下限档：19 MiB / 2 轮 / 1 并行 */
export const DEFAULT_KDF: KdfParams = { m: 19456, t: 2, p: 1 }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

export function unb64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  crypto.getRandomValues(out)
  return out
}

export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text)
}

export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

export interface CipherBlob {
  iv: string
  ct: string
}

/** 口令 / 恢复密钥 → AES-256 KEK（Argon2id） */
export async function deriveKek(secret: string, salt: Uint8Array, kdf: KdfParams = DEFAULT_KDF): Promise<CryptoKey> {
  // 复制一份：@noble 返回 Uint8Array<ArrayBufferLike>，WebCrypto 只接受 ArrayBuffer 支撑的视图
  const raw = new Uint8Array(argon2id(utf8(secret), salt, { m: kdf.m, t: kdf.t, p: kdf.p, dkLen: 32 }))
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

export async function importDek(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

function gcmParams(iv: Uint8Array<ArrayBuffer>, aad?: string): AesGcmParams {
  const params: AesGcmParams = { name: 'AES-GCM', iv }
  if (aad !== undefined) (params as { additionalData?: Uint8Array }).additionalData = utf8(aad)
  return params
}

export async function encrypt(key: CryptoKey, data: Uint8Array<ArrayBuffer>, aad?: string): Promise<CipherBlob> {
  const iv = randomBytes(12)
  const buf = await crypto.subtle.encrypt(gcmParams(iv, aad), key, data)
  return { iv: b64(iv), ct: b64(new Uint8Array(buf)) }
}

export async function decrypt(key: CryptoKey, blob: CipherBlob, aad?: string): Promise<Uint8Array<ArrayBuffer>> {
  const buf = await crypto.subtle.decrypt(gcmParams(unb64(blob.iv), aad), key, unb64(blob.ct))
  return new Uint8Array(buf)
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** 24 字符恢复密钥，去掉易混淆字符 */
export function newRecoveryKey(): string {
  const bytes = randomBytes(24)
  let out = ''
  for (let i = 0; i < 24; i++) {
    if (i > 0 && i % 6 === 0) out += '-'
    out += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length]
  }
  return out
}

export function normalizeRecoveryKey(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
}
