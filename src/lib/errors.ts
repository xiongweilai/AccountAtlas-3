/**
 * 把底层异常翻译成用户能看懂的一句话。
 *
 * 背景：后端不可达时 supabase-js 抛的是 `TypeError: Failed to fetch`，
 * 直接显示给用户就是一句英文技术报错。集中在这里处理，避免每个 catch 各写一套。
 */

/** Supabase GoTrue 的常见英文报错 → 中文。按顺序匹配，先具体后笼统 */
const AUTH_MESSAGES: Array<[RegExp, string]> = [
  [/invalid login credentials/i, '邮箱或密码不正确'],
  [/email not confirmed/i, '邮箱还没验证，请先点邮件里的确认链接'],
  [/user already registered/i, '这个邮箱已经注册过了，请直接登录'],
  [/password should be at least (\d+)/i, '密码太短，至少 $1 位'],
  [/invalid email/i, '邮箱格式不正确'],
  [/email rate limit exceeded|over_email_send_rate_limit/i, '发送太频繁，请稍后再试'],
  [/signup requires a valid password/i, '请填写有效的密码'],
  [/user not found/i, '这个邮箱还没有注册'],
  [/jwt expired|session.*expired/i, '登录状态已过期，请重新登录']
]

export function friendlyError(e: unknown, fallback: string): string {
  if (!(e instanceof Error)) return fallback
  const msg = (e.message || '').trim()
  if (!msg) return fallback

  // 网络层失败：fetch / XHR / 离线 / 超时
  if (/failed to fetch|networkerror|network request failed|load failed|err_internet|err_network|timed? ?out/i.test(msg)) {
    return '网络不可用，请检查连接后重试'
  }

  // 认证类英文报错翻译成中文
  for (const [re, text] of AUTH_MESSAGES) {
    const m = re.exec(msg)
    if (m) return text.replace('$1', m[1] ?? '')
  }

  // 其余保留原始信息，但去掉 JS 异常类型前缀
  return msg.replace(/^(TypeError|Error|FetchError):\s*/i, '')
}
