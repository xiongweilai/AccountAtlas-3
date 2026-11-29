import fs from 'node:fs'
/**
 * P2.5 单元测试：TOTP 对齐 RFC 6238 测试向量；二维码解码链路。
 * 运行：node .tmp/test-totp.mjs（需先 esbuild 打包）
 */
import { totpCode, parseOtpauth, base32Decode } from '../.tmp/totp.mjs'
import { decodeQrMatrix } from './qr-core.mjs'

const results = []
const check = (name, ok, extra = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  → ' + extra : ''}`)
}

// RFC 6238 附录 B：secret = "12345678901234567890"（ASCII），SHA1
const SECRET_B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

const vectors = [
  { t: 59, expected: '94287082' },
  { t: 1111111109, expected: '07081804' }
]

for (const v of vectors) {
  const { code } = await totpCode({ secret: SECRET_B32, issuer: '', account: '', digits: 8, period: 30, algorithm: 'SHA1' }, v.t * 1000)
  check(`RFC 6238 T=${v.t}`, code === v.expected, `${code} vs ${v.expected}`)
}

// Base32 解码正确性
const raw = base32Decode(SECRET_B32)
check('Base32 解码长度', raw.length === 20, String(raw.length))
check('Base32 首字节', raw[0] === 0x31, raw[0].toString(16))

// otpauth 解析
const uri = 'otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30'
const parsed = parseOtpauth(uri)
check('otpauth 解析 issuer', parsed?.issuer === 'GitHub', parsed?.issuer ?? 'null')
check('otpauth 解析 account', parsed?.account === 'alice@example.com', parsed?.account ?? 'null')
check('otpauth 拒绝非法链接', parseOtpauth('https://example.com') === null)

// 二维码矩阵解码（不依赖图片文件：直接构造 RGBA）
const qrUri = 'otpauth://totp/Cloudflare:bob%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Cloudflare'
const decoded = decodeQrMatrix(qrUri)
check('二维码解码回读一致', decoded === qrUri, decoded ?? 'null')
check('解码结果可解析', parseOtpauth(decoded ?? '')?.issuer === 'Cloudflare')

const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} 通过`)
fs.writeFileSync(new URL('./totp-last-run.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed }, null, 2))
process.exit(failed ? 1 : 0)
