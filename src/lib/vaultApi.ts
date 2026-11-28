import { supabase } from './supabase'
import type { VaultConfig } from './vault'

export type VaultItemType = 'password' | 'totp' | 'recovery_code' | 'backup_code' | 'token' | 'note'

export const VAULT_ITEM_LABEL: Record<VaultItemType, string> = {
  password: '密码',
  totp: '验证码器',
  recovery_code: '恢复码',
  backup_code: '备用验证码',
  token: '令牌',
  note: '加密备注'
}

export interface VaultItemRow {
  id: string
  item_type: VaultItemType
  label: string
  cipher_iv: string
  cipher_ct: string
  remaining_count: number | null
  created_at: number
  updated_at: number
}

interface ConfigRow {
  vault_version: number
  kdf_params: { m: number; t: number; p: number }
  salt: string
  wrapped_dek_pass: string
  wrapped_dek_recovery: string
  verifier: string
}

export async function loadVaultConfig(): Promise<VaultConfig | null> {
  const res = await supabase.from('vault_configs').select('*').maybeSingle()
  if (res.error) throw new Error(res.error.message)
  const row = res.data as ConfigRow | null
  if (!row) return null
  const recovery = JSON.parse(row.wrapped_dek_recovery) as { salt: string; blob: { iv: string; ct: string } }
  return {
    version: 1,
    kdf: row.kdf_params,
    salt: row.salt,
    recoverySalt: recovery.salt,
    wrappedPass: JSON.parse(row.wrapped_dek_pass),
    wrappedRecovery: recovery.blob,
    verifier: JSON.parse(row.verifier)
  }
}

/**
 * 保存保险库配置。salt 列复用为"口令盐"，恢复密钥盐打包进 wrapped_dek_recovery 前缀，
 * 避免为 P2 再改表结构。
 */
export async function saveVaultConfig(config: VaultConfig): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const t = Date.now()
  const res = await supabase.from('vault_configs').upsert({
    user_id: userId,
    vault_version: 1,
    kdf_algorithm: 'argon2id',
    kdf_params: config.kdf,
    salt: config.salt,
    wrapped_dek_pass: JSON.stringify(config.wrappedPass),
    wrapped_dek_recovery: JSON.stringify({ salt: config.recoverySalt, blob: config.wrappedRecovery }),
    verifier: JSON.stringify(config.verifier),
    created_at: t,
    updated_at: t
  })
  if (res.error) throw new Error(res.error.message)
}

export async function listVaultItems(): Promise<VaultItemRow[]> {
  const res = await supabase
    .from('vault_items')
    .select('id,item_type,label,cipher_iv,cipher_ct,remaining_count,created_at,updated_at')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as VaultItemRow[]
}

/** 某个账号 / 邮箱名下的密文条目 */
export async function listVaultItemsFor(ownerType: 'account' | 'email' | 'software' | 'other', ownerId: string): Promise<VaultItemRow[]> {
  const res = await supabase
    .from('vault_items')
    .select('id,item_type,label,cipher_iv,cipher_ct,remaining_count,created_at,updated_at')
    .eq('owner_type', ownerType)
    .eq('owner_id', ownerId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as VaultItemRow[]
}

export async function insertVaultItem(input: {
  id: string
  type: VaultItemType
  label: string
  iv: string
  ct: string
  ownerType?: 'account' | 'email' | 'software' | 'other'
  ownerId?: string | null
}): Promise<void> {
  const { data: userData } = await supabase.auth.getUser()
  const userId = userData.user?.id
  if (!userId) throw new Error('未登录')
  const t = Date.now()
  const res = await supabase.from('vault_items').insert({
    id: input.id,
    user_id: userId,
    owner_type: input.ownerType ?? 'other',
    owner_id: input.ownerId ?? null,
    item_type: input.type,
    label: input.label,
    cipher_iv: input.iv,
    cipher_ct: input.ct,
    remaining_count: null,
    created_at: t,
    updated_at: t,
    version: 1
  })
  if (res.error) throw new Error(res.error.message)
}

export async function deleteVaultItem(id: string): Promise<void> {
  const res = await supabase.from('vault_items').update({ deleted_at: Date.now() }).eq('id', id)
  if (res.error) throw new Error(res.error.message)
}
