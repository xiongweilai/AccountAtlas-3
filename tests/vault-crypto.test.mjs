import fs from 'node:fs'
/**
 * 加密原语单元测试：AES-256-GCM 的往返、AAD 绑定、以及被篡改时必须报错。
 *
 * 为什么单独一个套件：保险库的安全属性（"密文不能被挪用到别的条目"）此前
 * 只有界面流程覆盖，而界面只测"能用"，测不出"绑定失效"——把 sealItem 和
 * openItem 的 AAD 都改成空串，界面照样一切正常，但绑定已经没了。
 * 这个套件直接对着原语断言，快（毫秒级）且确定性高。
 *
 * 用法：npm run test:vault
 */
import { decrypt, encrypt, importDek, randomBytes, utf8, fromUtf8, b64, unb64 } from '../.tmp/crypto.mjs'

const results = []
let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed++
  results.push({ name, pass: Boolean(ok), detail: extra })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  → ' + extra : ''}`)
}
const throws = async (fn) => {
  try {
    await fn()
    return false
  } catch {
    return true
  }
}

const rawKey = randomBytes(32)
const key = await importDek(rawKey)
const plaintext = '数据库密码：correct horse battery staple'

// 1. 基本往返
const blob = await encrypt(key, utf8(plaintext), 'item-a')
const back = fromUtf8(await decrypt(key, blob, 'item-a'))
check('加解密往返一致', back === plaintext, back.slice(0, 12))

// 2. AAD 绑定：这是"密文不能被挪用"的核心
check('AAD 不匹配时解密必须失败', await throws(() => decrypt(key, blob, 'item-b')))
check('缺少 AAD 时解密必须失败', await throws(() => decrypt(key, blob)))
check('AAD 少一个字符也必须失败', await throws(() => decrypt(key, blob, 'item-')))
check('相同 AAD 仍能解开（排除上一条被误判）', fromUtf8(await decrypt(key, blob, 'item-a')) === plaintext)

// 3. 错误密钥必须失败
const otherKey = await importDek(randomBytes(32))
check('错误密钥解密必须失败', await throws(() => decrypt(otherKey, blob, 'item-a')))

// 4. 篡改密文必须失败（GCM 认证标签）
const rawCt = unb64(blob.ct)
rawCt[0] = rawCt[0] ^ 0xff
check('篡改密文必须失败', await throws(() => decrypt(key, { ...blob, ct: b64(rawCt) }, 'item-a')))

// 5. 篡改 IV 必须失败
const rawIv = unb64(blob.iv)
rawIv[0] = rawIv[0] ^ 0xff
check('篡改 IV 必须失败', await throws(() => decrypt(key, { ...blob, iv: b64(rawIv) }, 'item-a')))

// 6. 每次加密的 IV 不同（否则同明文可被看出相同）
const blob2 = await encrypt(key, utf8(plaintext), 'item-a')
check('两次加密的 IV 不同', blob.iv !== blob2.iv, `${blob.iv.slice(0, 8)}… vs ${blob2.iv.slice(0, 8)}…`)
check('两次加密的密文不同', blob.ct !== blob2.ct)
check('同明文两次加密都能解开', fromUtf8(await decrypt(key, blob2, 'item-a')) === plaintext)

console.log(`\n${results.length - failed}/${results.length} 通过`)
fs.writeFileSync(
  new URL('./vault-last-run.json', import.meta.url),
  JSON.stringify({ at: new Date().toISOString(), pass: results.length - failed, fail: failed, results }, null, 2)
)
process.exit(failed ? 1 : 0)
