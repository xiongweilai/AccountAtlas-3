/**
 * 把底层异常翻译成用户能看懂的一句话。
 *
 * 背景：后端不可达时 supabase-js 抛的是 `TypeError: Failed to fetch`，
 * 直接显示给用户就是一句英文技术报错。集中在这里处理，避免每个 catch 各写一套。
 */
export function friendlyError(e: unknown, fallback: string): string {
  if (!(e instanceof Error)) return fallback
  const msg = (e.message || '').trim()
  if (!msg) return fallback

  // 网络层失败：fetch / XHR / 离线 / 超时
  if (/failed to fetch|networkerror|network request failed|load failed|err_internet|err_network|timed? ?out/i.test(msg)) {
    return '网络不可用，请检查连接后重试'
  }

  // 其余保留原始信息，但去掉 JS 异常类型前缀
  return msg.replace(/^(TypeError|Error|FetchError):\s*/i, '')
}
