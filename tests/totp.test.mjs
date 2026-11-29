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

// 默认参数：链接里没写 period/digits/algorithm 时，必须按 RFC 默认值
// （period=30、digits=6、SHA1）。这些默认值直接决定验证码是否正确——
// 之前没有任何断言覆盖，变异检查把默认 period 改成 60 也测不出来。
const bare = parseOtpauth('otpauth://totp/Example:bob%40example.com?secret=JBSWY3DPEHPK3PXP')
check('otpauth 默认 period = 30', bare?.period === 30, String(bare?.period))
check('otpauth 默认 digits = 6', bare?.digits === 6, String(bare?.digits))
check('otpauth 默认 algorithm = SHA1', bare?.algorithm === 'SHA1', String(bare?.algorithm))

// 默认值必须真的进入计算：同一 secret 在 T=59s，period 30 与 60 的计数器不同，
// 生成的 6 位码也应当不同（若默认值失效，这条会挂）
if (bare) {
  const atDefault = await totpCode(bare, 59_000)
  const atShort = await totpCode({ ...bare, period: 15 }, 59_000)
  check('默认 period 参与计算（与 period=15 结果不同）', atDefault.code !== atShort.code, `${atDefault.code} vs ${atShort.code}`)
}

// 显式 period 必须被尊重
const explicit = parseOtpauth('otpauth://totp/Example:bob%40example.com?secret=JBSWY3DPEHPK3PXP&period=60&digits=8')
check('otpauth 显式 period = 60', explicit?.period === 60, String(explicit?.period))
check('otpauth 显式 digits = 8', explicit?.digits === 8, String(explicit?.digits))

// 二维码矩阵解码（不依赖图片文件：直接构造 RGBA）
const qrUri = 'otpauth://totp/Cloudflare:bob%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Cloudflare'
const decoded = decodeQrMatrix(qrUri)
check('二维码解码回读一致', decoded === qrUri, decoded ?? 'null')
check('解码结果可解析', parseOtpauth(decoded ?? '')?.issuer === 'Cloudflare')

const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} 通过`)
fs.writeFileSync(new URL('./totp-last-run.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed }, null, 2))
process.exit(failed ? 1 : 0)
