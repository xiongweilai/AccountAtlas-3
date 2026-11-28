/**
 * 复制到剪贴板，并在指定秒数后清空，避免敏感内容长期停留在系统剪贴板。
 */
export async function copyWithClear(text: string, seconds = 30): Promise<void> {
  if (!navigator.clipboard) throw new Error('当前浏览器不支持剪贴板写入')
  await navigator.clipboard.writeText(text)
  if (seconds <= 0) return
  window.setTimeout(async () => {
    try {
      await navigator.clipboard.writeText('')
    } catch {
      /* 页面失焦时浏览器会拒绝，忽略 */
    }
  }, seconds * 1000)
}
