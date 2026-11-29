/**
 * 轻量变异检查（一次性使用的脚本，不进 npm scripts）
 *
 * 目的：验证"断言真的会失败"。做法是逐个破坏被测实现，
 * 确认对应套件变红，然后立刻还原。
 *
 * 每条都做三步：备份 → 植入缺陷 → 跑套件（必须失败）→ 还原 → 复跑（必须通过）。
 * 任何一步不符合预期都记 FAIL。
 */

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const REPO = process.argv[2]
const IS_WIN = process.platform === 'win32'
const NPM = IS_WIN ? 'npm.cmd' : 'npm'

function run(script) {
  const r = spawnSync(NPM, ['run', script], { cwd: REPO, encoding: 'utf8', shell: IS_WIN })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  const m = /PASS (\d+) \/ (\d+)/.exec(out) || /(\d+)\/(\d+) 通过/.exec(out) || /^OK$/m.test(out) ? /PASS (\d+) \/ (\d+)/.exec(out) : null
  return { ok: r.status === 0, code: r.status, out, tail: out.trim().split('\n').slice(-6).join('\n') }
}

const cases = [
  {
    name: 'AAD 不再参与加密（密文可被挪用到别的条目）',
    file: 'src/lib/crypto.ts',
    mutate: (t) =>
      t.replace(
        "  if (aad !== undefined) (params as { additionalData?: Uint8Array }).additionalData = utf8(aad)",
        '  // 变异检查：故意忽略 AAD'
      ),
    suite: 'test:vault'
  },
  {
    name: 'TOTP 时间步长 30 → 60',
    file: 'src/lib/totp.ts',
    mutate: (t) => t.replace("period: Number(q.get('period') ?? 30),", "period: Number(q.get('period') ?? 60),"),
    suite: 'test:totp'
  },
  {
    name: '表格列名映射 邮箱 → 邮件',
    file: 'src/lib/sheet.ts',
    mutate: (t) => t.replace("{ key: 'email', words: ['邮箱', 'email', 'mail', 'e-mail'] },", "{ key: 'email', words: ['邮件', 'email', 'mail', 'e-mail'] },"),
    suite: 'test:sheet'
  },
  {
    name: '浅色次要文字改浅（对比度不达标）',
    file: 'src/styles/app.css',
    mutate: (t) => t.replace('  --aa-text-2: #5f5f66;', '  --aa-text-2: #b0b0b8;'),
    suite: 'test:contrast'
  },
  {
    name: '认证错误不再翻译成中文（friendlyError 映射失效）',
    file: 'src/lib/errors.ts',
    mutate: (t) => t.replace("[/invalid login credentials/i, '邮箱或密码不正确'],", "[/invalid login credentials/i, 'Invalid login credentials'],"),
    // 这个套件测的是构建产物：改完源码必须重建，否则变异根本没进入被测对象
    rebuild: true,
    suite: 'test:degraded'
  },
  {
    name: '少登记一个图标（界面会出现问号）',
    file: 'src/plugins/icons.ts',
    mutate: (t) => t.replace("  'mdi-plus': mdiPlus,", ''),
    suite: 'test:icons'
  },
  {
    name: '新增一个无人调用的导出（死代码）',
    file: 'src/lib/api.ts',
    mutate: (t) => t + '\nexport function mutationProbe(): number { return 1 }\n',
    suite: 'test:deadcode'
  },
  {
    name: '迁移文件删掉一列（schema 漂移）',
    file: 'supabase/migrations/0002_account_login_method.sql',
    mutate: (t) => t.replace(/ALTER TABLE[^;]*ADD COLUMN[^;]*;/i, '-- 故意删除：变异检查'),
    suite: 'test:schema'
  }
]

const results = []
for (const c of cases) {
  const full = path.join(REPO, c.file)
  const original = fs.readFileSync(full, 'utf8')
  const mutated = c.mutate(original)
  if (mutated === original) {
    results.push({ name: c.name, ok: false, detail: '变异未生效（替换未命中）' })
    continue
  }

  let planted = null
  let restored = null
  try {
    fs.writeFileSync(full, mutated, 'utf8')
    if (c.rebuild) run('build')
    planted = run(c.suite)
  } finally {
    fs.writeFileSync(full, original, 'utf8')
    if (c.rebuild) run('build')
  }
  restored = run(c.suite)

  const detected = planted && !planted.ok
  const clean = restored && restored.ok
  results.push({
    name: c.name,
    ok: Boolean(detected && clean),
    detail: `植入后 ${planted?.ok ? '仍然通过（未检出！）' : '如预期失败'}；还原后 ${clean ? '恢复通过' : '仍然失败（环境有问题）'}`
  })
}

console.log('\n变异检查结果')
console.log('='.repeat(60))
for (const r of results) {
  console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`)
  console.log(`        ${r.detail}`)
}
const failed = results.filter((r) => !r.ok)
console.log('='.repeat(60))
console.log(`${results.length - failed.length}/${results.length} 个变异被正确检出`)
process.exit(failed.length ? 1 : 0)
