import { reactive } from 'vue'

/**
 * 同步状态（任务书 §12.2）。
 *
 * 本应用没有本地库：每次保存都是一次云端写入，并且界面只在写入返回后才提示"已保存"。
 * 所以这里要区分的是写入过程本身的四种状态，而不是把"我点了保存"当成"云端已保存"：
 *
 *   idle    还没发生过写入
 *   syncing 正在写云端
 *   synced  云端确认成功（带时间戳）
 *   failed  云端写入失败（带原因，界面必须提示失败而不是成功）
 */
export type SyncState = 'idle' | 'syncing' | 'synced' | 'failed'

export const syncStatus = reactive<{
  state: SyncState
  at: number
  message: string
}>({
  state: 'idle',
  at: 0,
  message: ''
})

export const SYNC_LABEL: Record<SyncState, string> = {
  idle: '尚未同步',
  syncing: '正在同步…',
  synced: '已同步到云端',
  failed: '同步失败'
}

/** 写入开始：界面应显示"正在同步" */
export function markSyncing() {
  syncStatus.state = 'syncing'
  syncStatus.at = Date.now()
  syncStatus.message = ''
}

/** 云端确认成功 */
export function markSynced() {
  syncStatus.state = 'synced'
  syncStatus.at = Date.now()
}

/** 云端写入失败：必须把失败原因带上，界面据此提示失败而不是成功 */
export function markFailed(message: string) {
  syncStatus.state = 'failed'
  syncStatus.at = Date.now()
  syncStatus.message = message
}
