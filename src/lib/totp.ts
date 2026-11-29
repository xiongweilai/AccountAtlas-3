/** TOTP（RFC 6238）与 otpauth:// 解析，全部在浏览器本地完成 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export interface TotpParams {
  secret: string
  issuer: string
  account: string
  digits: number
  period: number
  algorithm: 'SHA1' | 'SHA256' | 'SHA512'
}

export function base32Decode(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.replace(/[\s-]/g, '').toUpperCase().replace(/=+$/, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch)
    if (idx === -1) throw new Error('密钥不是合法的 Base32')
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  if (!out.length) throw new Error('密钥为空')
  return new Uint8Array(out)
}

export async function totpCode(params: TotpParams, atMs: number = Date.now()): Promise<{ code: string; remaining: number }> {
  const keyBytes = base32Decode(params.secret)
  const counter = Math.floor(atMs / 1000 / params.period)
  const buf = new ArrayBuffer(8)
  const view = new DataView(buf)
  view.setUint32(0, Math.floor(counter / 0x100000000))
  view.setUint32(4, counter >>> 0)

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: params.algorithm === 'SHA256' ? 'SHA-256' : params.algorithm === 'SHA512' ? 'SHA-512' : 'SHA-1' },
    false,
    ['sign']
  )
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf))
  const offset = sig[sig.length - 1] & 0x0f
  const bin =
    ((sig[offset] & 0x7f) << 24) | ((sig[offset + 1] & 0xff) << 16) | ((sig[offset + 2] & 0xff) << 8) | (sig[offset + 3] & 0xff)
  const code = String(bin % 10 ** params.digits).padStart(params.digits, '0')
  const remaining = params.period - (Math.floor(Date.now() / 1000) % params.period)
  return { code, remaining }
}

/** 解析 otpauth://totp/Issuer:account?secret=... */
export function parseOtpauth(uri: string): TotpParams | null {
  let url: URL
  try {
    url = new URL(uri.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'otpauth:' || url.host !== 'totp') return null
  const label = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const [labelIssuer, labelAccount] = label.includes(':') ? label.split(':') : ['', label]
  const q = url.searchParams
  const secret = (q.get('secret') ?? '').replace(/\s/g, '')
  if (!secret) return null
  const algorithm = (q.get('algorithm') ?? 'SHA1').toUpperCase()
  return {
    secret: secret.toUpperCase(),
    issuer: q.get('issuer') ?? labelIssuer.trim(),
    account: labelAccount.trim(),
    digits: Number(q.get('digits') ?? 6),
    period: Number(q.get('period') ?? 30),
    algorithm: algorithm === 'SHA256' ? 'SHA256' : algorithm === 'SHA512' ? 'SHA512' : 'SHA1'
  }
}

export function buildOtpauthUri(params: TotpParams): string {
  const label = encodeURIComponent(params.issuer ? `${params.issuer}:${params.account}` : params.account)
  const q = new URLSearchParams({ secret: params.secret, issuer: params.issuer, algorithm: params.algorithm, digits: String(params.digits), period: String(params.period) })
  return `otpauth://totp/${label}?${q.toString()}`
}
